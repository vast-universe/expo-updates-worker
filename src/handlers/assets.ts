import type { Env, UpdateMetadata } from '../types';
import { readJsonFromBucket } from '../utils/r2';
import { extToMime, getExtFromPath, isLaunchAsset } from '../utils/mime';
import { errorResponse, notFound } from '../utils/response';

export async function handleAssets(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const assetKey = url.searchParams.get('asset');
  const runtimeVersion = url.searchParams.get('runtimeVersion');
  const platform = url.searchParams.get('platform');

  if (!assetKey) {
    return errorResponse('No asset name provided.');
  }

  if (platform !== 'ios' && platform !== 'android') {
    return errorResponse('No platform provided. Expected "ios" or "android".');
  }

  if (!runtimeVersion) {
    return errorResponse('No runtimeVersion provided.');
  }

  // Get asset from R2
  const obj = await env.UPDATES_BUCKET.get(assetKey);
  if (!obj) {
    return notFound(`Asset "${assetKey}" does not exist.`);
  }

  // Determine content type
  let contentType: string;

  if (isLaunchAsset(assetKey)) {
    // JS bundle or Hermes bytecode
    const ext = getExtFromPath(assetKey);
    contentType = ext === 'hbc' ? 'application/octet-stream' : 'application/javascript';
  } else {
    // Try to get extension from metadata
    contentType = await getAssetContentType(env.UPDATES_BUCKET, assetKey, platform);
  }

  // Return asset with caching headers
  return new Response(obj.body, {
    status: 200,
    headers: {
      'content-type': contentType,
      'cache-control': 'public, max-age=31536000, immutable', // Assets are content-addressed
    },
  });
}

async function getAssetContentType(
  bucket: R2Bucket,
  assetKey: string,
  platform: string
): Promise<string> {
  try {
    // Extract update prefix from asset key
    const match = assetKey.match(/^(updates\/[^/]+\/[^/]+)/);
    if (!match) {
      return 'application/octet-stream';
    }

    const updatePrefix = match[1];
    const relativePath = assetKey.replace(`${updatePrefix}/`, '');

    // Read metadata to find asset extension
    const metadata = await readJsonFromBucket<UpdateMetadata>(bucket, `${updatePrefix}/metadata.json`);
    const platformMeta = metadata.fileMetadata[platform as 'ios' | 'android'];

    if (!platformMeta) {
      return 'application/octet-stream';
    }

    // Find matching asset
    const asset = platformMeta.assets.find((a) => a.path === relativePath);
    if (asset) {
      return extToMime(asset.ext);
    }

    // Fallback: guess from path
    const ext = getExtFromPath(assetKey);
    return extToMime(ext);
  } catch {
    return 'application/octet-stream';
  }
}
