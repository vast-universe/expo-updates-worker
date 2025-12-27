import type { Env, ManifestCache, MultipartPart, Changelog, UpdateMetadata } from '../types';
import { sha256Hex, sha256Base64Url, convertSHA256HashToUUID, signRSASHA256, serializeSignatureDictionary } from '../utils/crypto';
import { readJsonFromBucket, readJsonFromBucketOptional, readArrayBuffer, getLatestUpdatePrefix, isRollbackUpdate, getObjectMeta } from '../utils/r2';
import { createMultipartResponse } from '../utils/multipart';
import { extToMime, getExtFromPath } from '../utils/mime';
import { errorResponse, notFound } from '../utils/response';

type Platform = 'ios' | 'android';

export async function handleManifest(request: Request, env: Env): Promise<Response> {
  const headers = request.headers;
  const url = new URL(request.url);

  // Parse protocol version
  const protocolVersionRaw = headers.get('expo-protocol-version');
  const protocolVersion = parseInt(protocolVersionRaw ?? '0', 10);

  // Validate platform
  const platform = (headers.get('expo-platform') ?? url.searchParams.get('platform')) as Platform | null;
  if (platform !== 'ios' && platform !== 'android') {
    return errorResponse('Unsupported platform. Expected either ios or android.');
  }

  // Validate runtime version
  const runtimeVersion = headers.get('expo-runtime-version') ?? url.searchParams.get('runtime-version');
  if (!runtimeVersion) {
    return errorResponse('No runtimeVersion provided.');
  }

  // Get latest update
  let updatePrefix: string;
  try {
    updatePrefix = await getLatestUpdatePrefix(env.UPDATES_BUCKET, runtimeVersion);
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    return notFound(message);
  }

  // Check update type
  const isRollback = await isRollbackUpdate(env.UPDATES_BUCKET, updatePrefix);

  try {
    if (isRollback) {
      if (protocolVersion === 0) {
        return errorResponse('Rollbacks not supported on protocol version 0', 404);
      }
      return buildRollbackResponse(request, env, updatePrefix);
    }

    return buildUpdateResponse(request, env, updatePrefix, runtimeVersion, platform, protocolVersion);
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    return notFound(message);
  }
}

async function buildUpdateResponse(
  request: Request,
  env: Env,
  updatePrefix: string,
  runtimeVersion: string,
  platform: Platform,
  protocolVersion: number
): Promise<Response> {
  const origin = new URL(request.url).origin;

  // Try to use cached manifest first
  const cachedManifest = await readJsonFromBucketOptional<ManifestCache>(
    env.UPDATES_BUCKET,
    `${updatePrefix}/manifest-cache.json`
  );

  let manifest: Record<string, unknown>;

  if (cachedManifest) {
    // Use pre-computed manifest cache
    manifest = await buildManifestFromCache(cachedManifest, updatePrefix, runtimeVersion, platform, origin, env);
  } else {
    // Fallback: compute on the fly (slower)
    manifest = await buildManifestFromMetadata(updatePrefix, runtimeVersion, platform, origin, env);
  }

  // Check if client already has this update
  const currentUpdateId = request.headers.get('expo-current-update-id');
  if (protocolVersion === 1 && currentUpdateId === manifest.id) {
    return buildNoUpdateResponse(request, env, protocolVersion);
  }

  // Build response parts
  const parts: MultipartPart[] = [];
  const manifestHeaders: Record<string, string> = {};

  // Sign manifest if private key is configured
  if (env.PRIVATE_KEY) {
    const signature = await signRSASHA256(JSON.stringify(manifest), env.PRIVATE_KEY);
    manifestHeaders['expo-signature'] = serializeSignatureDictionary(signature, 'main');
  }

  parts.push({
    name: 'manifest',
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(manifest),
    headers: manifestHeaders,
  });

  parts.push({
    name: 'extensions',
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ assetRequestHeaders: {} }),
    headers: {},
  });

  return createMultipartResponse(parts, protocolVersion);
}

async function buildManifestFromCache(
  cache: ManifestCache,
  updatePrefix: string,
  runtimeVersion: string,
  platform: Platform,
  origin: string,
  env: Env
): Promise<Record<string, unknown>> {
  const platformAssets = cache.assets[platform] || [];
  const launchAsset = cache.launchAsset[platform];

  if (!launchAsset) {
    throw new Error(`No launch asset found for platform: ${platform}`);
  }

  const expoConfig = await readJsonFromBucketOptional(env.UPDATES_BUCKET, `${updatePrefix}/expoConfig.json`);
  const changelog = await readJsonFromBucketOptional<Changelog>(env.UPDATES_BUCKET, `${updatePrefix}/changelog.json`);

  return {
    id: cache.id,
    createdAt: cache.createdAt,
    runtimeVersion,
    assets: platformAssets.map((asset) => ({
      hash: asset.hash,
      key: asset.key,
      fileExtension: asset.fileExtension,
      contentType: asset.contentType,
      url: `${origin}/api/assets?asset=${encodeURIComponent(`${updatePrefix}/${asset.path}`)}&runtimeVersion=${encodeURIComponent(runtimeVersion)}&platform=${platform}`,
    })),
    launchAsset: {
      hash: launchAsset.hash,
      key: launchAsset.key,
      fileExtension: launchAsset.fileExtension,
      contentType: launchAsset.contentType,
      url: `${origin}/api/assets?asset=${encodeURIComponent(`${updatePrefix}/${launchAsset.path}`)}&runtimeVersion=${encodeURIComponent(runtimeVersion)}&platform=${platform}`,
    },
    metadata: {},
    extra: {
      expoClient: expoConfig,
      ...(changelog ? { releaseNotes: changelog } : {}),
    },
  };
}

async function buildManifestFromMetadata(
  updatePrefix: string,
  runtimeVersion: string,
  platform: Platform,
  origin: string,
  env: Env
): Promise<Record<string, unknown>> {
  const metadata = await readJsonFromBucket<UpdateMetadata>(env.UPDATES_BUCKET, `${updatePrefix}/metadata.json`);
  const expoConfig = await readJsonFromBucketOptional(env.UPDATES_BUCKET, `${updatePrefix}/expoConfig.json`);
  const changelog = await readJsonFromBucketOptional<Changelog>(env.UPDATES_BUCKET, `${updatePrefix}/changelog.json`);

  const metadataObj = await getObjectMeta(env.UPDATES_BUCKET, `${updatePrefix}/metadata.json`);
  const createdAt = metadataObj?.uploaded?.toISOString() ?? new Date().toISOString();

  const metadataBuffer = await readArrayBuffer(env.UPDATES_BUCKET, `${updatePrefix}/metadata.json`);
  const metadataSha256Hex = await sha256Hex(metadataBuffer);
  const updateId = convertSHA256HashToUUID(metadataSha256Hex);

  const platformMeta = metadata.fileMetadata[platform];
  if (!platformMeta) {
    throw new Error(`No metadata for platform: ${platform}`);
  }

  // Compute assets (this is slow - should use cache)
  const assets = await Promise.all(
    platformMeta.assets.map(async (asset) => {
      const objectKey = `${updatePrefix}/${asset.path}`;
      const objectBuf = await readArrayBuffer(env.UPDATES_BUCKET, objectKey);
      const hash = await sha256Base64Url(objectBuf);
      const key = await sha256Hex(objectBuf);

      return {
        hash,
        key,
        fileExtension: `.${asset.ext}`,
        contentType: extToMime(asset.ext),
        url: `${origin}/api/assets?asset=${encodeURIComponent(objectKey)}&runtimeVersion=${encodeURIComponent(runtimeVersion)}&platform=${platform}`,
      };
    })
  );

  // Launch asset
  const launchKey = `${updatePrefix}/${platformMeta.bundle}`;
  const launchBuf = await readArrayBuffer(env.UPDATES_BUCKET, launchKey);
  const launchHash = await sha256Base64Url(launchBuf);
  const launchKeyHex = await sha256Hex(launchBuf);
  const launchExt = getExtFromPath(platformMeta.bundle) || 'bundle';
  const launchContentType = launchExt === 'hbc' ? 'application/octet-stream' : 'application/javascript';

  return {
    id: updateId,
    createdAt,
    runtimeVersion,
    assets,
    launchAsset: {
      hash: launchHash,
      key: launchKeyHex,
      fileExtension: `.${launchExt === 'js' ? 'bundle' : launchExt}`,
      contentType: launchContentType,
      url: `${origin}/api/assets?asset=${encodeURIComponent(launchKey)}&runtimeVersion=${encodeURIComponent(runtimeVersion)}&platform=${platform}`,
    },
    metadata: {},
    extra: {
      expoClient: expoConfig,
      ...(changelog ? { releaseNotes: changelog } : {}),
    },
  };
}

async function buildRollbackResponse(
  request: Request,
  env: Env,
  updatePrefix: string
): Promise<Response> {
  const embeddedUpdateId = request.headers.get('expo-embedded-update-id');
  if (!embeddedUpdateId) {
    return errorResponse('Invalid Expo-Embedded-Update-ID request header specified.');
  }

  const currentUpdateId = request.headers.get('expo-current-update-id');
  if (currentUpdateId === embeddedUpdateId) {
    return buildNoUpdateResponse(request, env, 1);
  }

  const rollbackMeta = await getObjectMeta(env.UPDATES_BUCKET, `${updatePrefix}/rollback`);
  const directive = {
    type: 'rollBackToEmbedded',
    parameters: {
      commitTime: rollbackMeta?.uploaded?.toISOString() ?? new Date().toISOString(),
    },
  };

  const parts: MultipartPart[] = [];
  const directiveHeaders: Record<string, string> = {};

  if (env.PRIVATE_KEY) {
    const signature = await signRSASHA256(JSON.stringify(directive), env.PRIVATE_KEY);
    directiveHeaders['expo-signature'] = serializeSignatureDictionary(signature, 'main');
  }

  parts.push({
    name: 'directive',
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(directive),
    headers: directiveHeaders,
  });

  return createMultipartResponse(parts, 1);
}

async function buildNoUpdateResponse(
  _request: Request,
  env: Env,
  protocolVersion: number
): Promise<Response> {
  if (protocolVersion === 0) {
    return errorResponse('NoUpdateAvailable directive not available in protocol version 0');
  }

  const directive = { type: 'noUpdateAvailable' };
  const parts: MultipartPart[] = [];
  const directiveHeaders: Record<string, string> = {};

  if (env.PRIVATE_KEY) {
    const signature = await signRSASHA256(JSON.stringify(directive), env.PRIVATE_KEY);
    directiveHeaders['expo-signature'] = serializeSignatureDictionary(signature, 'main');
  }

  parts.push({
    name: 'directive',
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(directive),
    headers: directiveHeaders,
  });

  return createMultipartResponse(parts, 1);
}
