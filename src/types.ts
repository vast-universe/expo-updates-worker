export interface Env {
  UPDATES_BUCKET: R2Bucket;
  PRIVATE_KEY?: string; // Worker Secret for code signing
}

export interface AssetMetadata {
  path: string;
  ext: string;
}

export interface PlatformMetadata {
  bundle: string;
  assets: AssetMetadata[];
}

export interface UpdateMetadata {
  version: number;
  bundler: string;
  fileMetadata: {
    ios?: PlatformMetadata;
    android?: PlatformMetadata;
  };
}

export interface ManifestCache {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  assets: {
    [platform: string]: CachedAsset[];
  };
  launchAsset: {
    [platform: string]: CachedAsset;
  };
}

export interface CachedAsset {
  hash: string;
  key: string;
  fileExtension: string;
  contentType: string;
  path: string; // relative path in R2
}

export interface Changelog {
  notes?: string;
  required?: boolean;
  minAppVersion?: string;
  link?: string;
}

export interface MultipartPart {
  name: string;
  contentType: string;
  body: string;
  headers: Record<string, string>;
}
