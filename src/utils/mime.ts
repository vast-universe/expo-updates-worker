const MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  apng: 'image/png',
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
  txt: 'text/plain; charset=utf-8',
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/**
 * Get MIME type from file extension
 */
export function extToMime(ext: string | undefined): string {
  if (!ext) return 'application/octet-stream';
  return MIME_TYPES[ext.toLowerCase()] || 'application/octet-stream';
}

/**
 * Extract file extension from path/key
 */
export function getExtFromPath(path: string): string | undefined {
  const match = path.match(/\.([a-zA-Z0-9]+)$/);
  return match ? match[1] : undefined;
}

/**
 * Check if asset is a launch bundle
 */
export function isLaunchAsset(path: string): boolean {
  return path.includes('/bundles/') || path.endsWith('.hbc');
}
