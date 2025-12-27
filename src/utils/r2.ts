/**
 * R2 bucket utilities
 */

export async function readJsonFromBucket<T = unknown>(bucket: R2Bucket, key: string): Promise<T> {
  const obj = await bucket.get(key);
  if (!obj) throw new Error(`Missing object: ${key}`);
  const text = await obj.text();
  return JSON.parse(text) as T;
}

export async function readJsonFromBucketOptional<T = unknown>(
  bucket: R2Bucket,
  key: string
): Promise<T | null> {
  const obj = await bucket.get(key);
  if (!obj) return null;
  const text = await obj.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function readArrayBuffer(bucket: R2Bucket, key: string): Promise<ArrayBuffer> {
  const obj = await bucket.get(key);
  if (!obj) throw new Error(`Missing object: ${key}`);
  return obj.arrayBuffer();
}

export async function objectExists(bucket: R2Bucket, key: string): Promise<boolean> {
  const head = await bucket.head(key);
  return head !== null;
}

export async function getObjectMeta(
  bucket: R2Bucket,
  key: string
): Promise<R2Object | null> {
  return bucket.head(key);
}

/**
 * Get latest update directory for a runtime version
 * Returns the prefix like "updates/1.0.0/1234567890"
 */
export async function getLatestUpdatePrefix(
  bucket: R2Bucket,
  runtimeVersion: string
): Promise<string> {
  const prefix = `updates/${runtimeVersion}/`;
  const listed = await bucket.list({ prefix, delimiter: '/' });
  const dirs = listed.delimitedPrefixes;

  if (!dirs || dirs.length === 0) {
    throw new Error(`No updates found for runtime version: ${runtimeVersion}`);
  }

  // Sort by timestamp (directory name) descending
  const latest = dirs
    .map((p) => p.replace(prefix, '').replace(/\/?$/, ''))
    .filter((n) => /^\d+$/.test(n))
    .sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0];

  if (!latest) {
    throw new Error(`No valid update directory found for runtime version: ${runtimeVersion}`);
  }

  return `${prefix}${latest}`;
}

/**
 * Check if update is a rollback
 */
export async function isRollbackUpdate(bucket: R2Bucket, updatePrefix: string): Promise<boolean> {
  return objectExists(bucket, `${updatePrefix}/rollback`);
}
