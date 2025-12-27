#!/usr/bin/env node

/**
 * Upload exported update artifacts to Cloudflare R2.
 * 
 * Layout in bucket: updates/<runtimeVersion>/<timestamp>/
 *   - metadata.json
 *   - expoConfig.json
 *   - manifest-cache.json (pre-computed hashes for performance)
 *   - changelog.json (optional)
 *   - bundles/
 *   - assets/
 *
 * Usage:
 *   node scripts/upload-to-r2.mjs --dist ../client/dist --bucket my-bucket --app-json ../client/app.json
 *   node scripts/upload-to-r2.mjs --dist ../client/dist --runtime 1.0.0 --bucket my-bucket --ts 1758516145
 */

import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ============================================================================
// Argument parsing
// ============================================================================

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dist') args.dist = argv[++i];
    else if (a === '--bucket') args.bucket = argv[++i];
    else if (a === '--runtime') args.runtime = argv[++i];
    else if (a === '--ts') args.ts = argv[++i];
    else if (a === '--app-json') args.appJson = argv[++i];
    else if (a === '--notes-file') args.notesFile = argv[++i];
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--local') args.local = true;
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

function printHelp() {
  console.log(`
Upload Expo Updates export to R2 via Wrangler.

Required:
  --dist <dir>       Path to exported dist directory (e.g., ../client/dist)
  --bucket <name>    R2 bucket name

Optional:
  --runtime <str>    Runtime version (default: expo.runtimeVersion or expo.version from app.json)
  --ts <num>         Timestamp folder (default: now in seconds)
  --app-json <file>  Path to app.json (default: ../client/app.json)
  --notes-file <f>   Path to CHANGELOG.json (default: ../client/CHANGELOG.json)
  --dry-run          Print actions only, do not upload
  --local            Use local Miniflare instead of remote R2
`);
}

function assert(condition, msg) {
  if (!condition) {
    console.error(`Error: ${msg}`);
    process.exit(1);
  }
}

// ============================================================================
// File utilities
// ============================================================================

function readJSON(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function listFilesRecursive(rootDir) {
  const results = [];
  function walk(current, relBase) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const e of entries) {
      const abs = path.join(current, e.name);
      const rel = path.join(relBase, e.name);
      if (e.isDirectory()) walk(abs, rel);
      else results.push({ abs, rel });
    }
  }
  walk(rootDir, '');
  return results;
}

function run(cmd) {
  console.log(`  $ ${cmd}`);
  execSync(cmd, { stdio: 'inherit' });
}

// ============================================================================
// Hash utilities
// ============================================================================

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function sha256Base64Url(buffer) {
  const base64 = createHash('sha256').update(buffer).digest('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function convertSHA256HashToUUID(hex) {
  const v = hex.slice(0, 32);
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`;
}

// ============================================================================
// MIME types
// ============================================================================

const MIME_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  json: 'application/json',
  js: 'application/javascript',
  hbc: 'application/octet-stream',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

function extToMime(ext) {
  return MIME_TYPES[ext?.toLowerCase()] || 'application/octet-stream';
}

// ============================================================================
// Manifest cache generation
// ============================================================================

function generateManifestCache(distDir, metadata, runtimeVersion) {
  const metadataBuffer = fs.readFileSync(path.join(distDir, 'metadata.json'));
  const metadataSha256 = sha256Hex(metadataBuffer);
  const updateId = convertSHA256HashToUUID(metadataSha256);
  const createdAt = new Date().toISOString();

  const cache = {
    id: updateId,
    createdAt,
    runtimeVersion,
    assets: {},
    launchAsset: {},
  };

  for (const platform of ['ios', 'android']) {
    const platformMeta = metadata.fileMetadata?.[platform];
    if (!platformMeta) continue;

    // Process assets
    cache.assets[platform] = platformMeta.assets.map((asset) => {
      const filePath = path.join(distDir, asset.path);
      const buffer = fs.readFileSync(filePath);
      return {
        hash: sha256Base64Url(buffer),
        key: sha256Hex(buffer),
        fileExtension: `.${asset.ext}`,
        contentType: extToMime(asset.ext),
        path: asset.path,
      };
    });

    // Process launch asset
    const bundlePath = path.join(distDir, platformMeta.bundle);
    const bundleBuffer = fs.readFileSync(bundlePath);
    const bundleExt = path.extname(platformMeta.bundle).slice(1) || 'bundle';
    const isHbc = bundleExt === 'hbc';

    cache.launchAsset[platform] = {
      hash: sha256Base64Url(bundleBuffer),
      key: sha256Hex(bundleBuffer),
      fileExtension: `.${bundleExt === 'js' ? 'bundle' : bundleExt}`,
      contentType: isHbc ? 'application/octet-stream' : 'application/javascript',
      path: platformMeta.bundle,
    };
  }

  return cache;
}

// ============================================================================
// Main
// ============================================================================

(function main() {
  const args = parseArgs(process.argv);
  if (args.help) return printHelp();

  const projectRoot = process.cwd();
  const defaultAppJson = path.join(projectRoot, '..', 'expo-updates-client', 'app.json');
  const distDir = args.dist ? path.resolve(args.dist) : null;
  const bucket = args.bucket;
  const appJsonPath = args.appJson ? path.resolve(args.appJson) : defaultAppJson;

  assert(distDir && fs.existsSync(distDir), `dist directory not found: ${distDir}`);
  assert(bucket, 'bucket is required (--bucket)');
  assert(fs.existsSync(appJsonPath), `app.json not found: ${appJsonPath}`);

  const app = readJSON(appJsonPath);
  const expo = app.expo || {};
  const runtimeVersion = args.runtime || expo.runtimeVersion || expo.version || '1.0.0';
  const ts = args.ts || String(Math.floor(Date.now() / 1000));
  const prefix = `updates/${runtimeVersion}/${ts}`;
  const remoteFlag = args.local ? '' : ' --remote';

  console.log(`\n📦 Expo Updates Upload`);
  console.log(`   Runtime Version: ${runtimeVersion}`);
  console.log(`   Timestamp: ${ts}`);
  console.log(`   Bucket: ${bucket}`);
  console.log(`   Prefix: ${prefix}`);
  console.log(`   Mode: ${args.local ? 'local' : 'remote'}\n`);

  // Read metadata
  const metadataPath = path.join(distDir, 'metadata.json');
  assert(fs.existsSync(metadataPath), `metadata.json not found in dist directory`);
  const metadata = readJSON(metadataPath);

  // Generate manifest cache
  console.log('🔐 Generating manifest cache (pre-computing hashes)...');
  const manifestCache = generateManifestCache(distDir, metadata, runtimeVersion);
  const manifestCachePath = path.join(projectRoot, `.tmp-manifest-cache-${Date.now()}.json`);
  writeJSON(manifestCachePath, manifestCache);
  console.log(`   Update ID: ${manifestCache.id}\n`);

  // Upload all dist files
  console.log('📤 Uploading dist files...');
  const files = listFilesRecursive(distDir);
  for (const f of files) {
    if (f.rel === '.DS_Store' || f.rel.includes('.DS_Store')) continue;
    const key = `${prefix}/${f.rel.replace(/\\/g, '/')}`;
    const cmd = `npx wrangler r2 object put ${bucket}/${key} --file ${JSON.stringify(f.abs)}${remoteFlag}`;
    if (args.dryRun) console.log(`   [dry-run] ${key}`);
    else run(cmd);
  }

  // Upload manifest cache
  console.log('\n📤 Uploading manifest-cache.json...');
  const cacheKey = `${prefix}/manifest-cache.json`;
  const cacheCmd = `npx wrangler r2 object put ${bucket}/${cacheKey} --file ${JSON.stringify(manifestCachePath)}${remoteFlag}`;
  if (args.dryRun) console.log(`   [dry-run] ${cacheKey}`);
  else run(cacheCmd);
  try { fs.unlinkSync(manifestCachePath); } catch {}

  // Upload expoConfig.json
  console.log('\n📤 Uploading expoConfig.json...');
  const expoConfigPath = path.join(projectRoot, `.tmp-expoConfig-${Date.now()}.json`);
  writeJSON(expoConfigPath, expo);
  const expoConfigKey = `${prefix}/expoConfig.json`;
  const expoConfigCmd = `npx wrangler r2 object put ${bucket}/${expoConfigKey} --file ${JSON.stringify(expoConfigPath)}${remoteFlag}`;
  if (args.dryRun) console.log(`   [dry-run] ${expoConfigKey}`);
  else run(expoConfigCmd);
  try { fs.unlinkSync(expoConfigPath); } catch {}

  // Upload changelog (optional)
  const defaultNotesPath = path.join(projectRoot, '..', 'expo-updates-client', 'CHANGELOG.json');
  const notesPath = args.notesFile ? path.resolve(args.notesFile) : defaultNotesPath;
  
  if (fs.existsSync(notesPath)) {
    console.log('\n📤 Uploading changelog.json...');
    try {
      const changelogAll = readJSON(notesPath);
      const appVersion = expo.version || runtimeVersion;
      const entry = changelogAll?.[appVersion];
      
      if (entry) {
        const payload = {
          notes: entry.notes || entry,
          required: Boolean(entry.required),
          minAppVersion: entry.minAppVersion,
          link: entry.link,
        };
        const changelogPath = path.join(projectRoot, `.tmp-changelog-${Date.now()}.json`);
        writeJSON(changelogPath, payload);
        const changelogKey = `${prefix}/changelog.json`;
        const changelogCmd = `npx wrangler r2 object put ${bucket}/${changelogKey} --file ${JSON.stringify(changelogPath)}${remoteFlag}`;
        if (args.dryRun) console.log(`   [dry-run] ${changelogKey}`);
        else run(changelogCmd);
        try { fs.unlinkSync(changelogPath); } catch {}
        console.log(`   Version ${appVersion} changelog uploaded`);
      } else {
        console.log(`   No changelog entry for version ${appVersion}, skipping`);
      }
    } catch (e) {
      console.warn(`   Warning: Failed to process changelog: ${e.message}`);
    }
  }

  console.log('\n✅ Done!\n');
  console.log(`   Manifest URL: https://your-worker.workers.dev/api/manifest`);
  console.log(`   Headers: expo-runtime-version: ${runtimeVersion}, expo-platform: ios|android\n`);
})();
