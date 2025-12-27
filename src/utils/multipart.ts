import type { MultipartPart } from '../types';

/**
 * Build multipart/mixed response body
 */
export function buildMultipartMixed(parts: MultipartPart[]): { boundary: string; body: string } {
  const boundary = `expo-${crypto.randomUUID().slice(0, 8)}`;
  const lines: string[] = [];

  for (const part of parts) {
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: ${part.contentType}`);
    lines.push(`Content-Disposition: form-data; name="${part.name}"`);
    for (const [k, v] of Object.entries(part.headers)) {
      lines.push(`${k}: ${v}`);
    }
    lines.push('');
    lines.push(part.body);
  }

  lines.push(`--${boundary}--`);
  lines.push('');

  return { boundary, body: lines.join('\r\n') };
}

/**
 * Create multipart response with standard Expo headers
 */
export function createMultipartResponse(
  parts: MultipartPart[],
  protocolVersion: number
): Response {
  const multipart = buildMultipartMixed(parts);

  return new Response(multipart.body, {
    status: 200,
    headers: {
      'expo-protocol-version': String(protocolVersion),
      'expo-sfv-version': '0',
      'cache-control': 'private, max-age=0',
      'content-type': `multipart/mixed; boundary=${multipart.boundary}`,
    },
  });
}
