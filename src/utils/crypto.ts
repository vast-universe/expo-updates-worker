/**
 * SHA-256 hash as hex string
 */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const arr = new Uint8Array(digest);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * SHA-256 hash as base64url string
 */
export async function sha256Base64Url(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return arrayBufferToBase64Url(digest);
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Convert SHA-256 hex to UUID format
 */
export function convertSHA256HashToUUID(valueHex: string): string {
  const v = valueHex.slice(0, 32);
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`;
}

/**
 * RSA-SHA256 signing for code signing
 * Supports both PKCS#1 (BEGIN RSA PRIVATE KEY) and PKCS#8 (BEGIN PRIVATE KEY) formats
 */
export async function signRSASHA256(data: string, privateKeyPem: string): Promise<string> {
  const isPkcs1 = privateKeyPem.includes('BEGIN RSA PRIVATE KEY');
  
  let pemContents: string;
  let keyFormat: 'pkcs8' | 'pkcs1';
  
  if (isPkcs1) {
    // PKCS#1 format - need to convert to PKCS#8
    pemContents = privateKeyPem
      .replace(/-----BEGIN RSA PRIVATE KEY-----/, '')
      .replace(/-----END RSA PRIVATE KEY-----/, '')
      .replace(/\s/g, '');
    keyFormat = 'pkcs1';
  } else {
    // PKCS#8 format
    pemContents = privateKeyPem
      .replace(/-----BEGIN PRIVATE KEY-----/, '')
      .replace(/-----END PRIVATE KEY-----/, '')
      .replace(/\s/g, '');
    keyFormat = 'pkcs8';
  }

  const binaryKey = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

  let key: CryptoKey;
  
  if (keyFormat === 'pkcs1') {
    // Convert PKCS#1 to PKCS#8 by adding the algorithm identifier wrapper
    const pkcs8Key = wrapPkcs1ToPkcs8(binaryKey);
    key = await crypto.subtle.importKey(
      'pkcs8',
      pkcs8Key,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
  } else {
    key = await crypto.subtle.importKey(
      'pkcs8',
      binaryKey.buffer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
  }

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(data)
  );

  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

/**
 * Wrap PKCS#1 RSA private key to PKCS#8 format
 * PKCS#8 = SEQUENCE { version, algorithm, privateKey }
 */
function wrapPkcs1ToPkcs8(pkcs1Key: Uint8Array): ArrayBuffer {
  // RSA algorithm identifier OID: 1.2.840.113549.1.1.1
  const rsaOid = new Uint8Array([
    0x30, 0x0d, // SEQUENCE, length 13
    0x06, 0x09, // OID, length 9
    0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, // 1.2.840.113549.1.1.1
    0x05, 0x00  // NULL
  ]);

  // Wrap the PKCS#1 key in an OCTET STRING
  const octetString = wrapInOctetString(pkcs1Key);
  
  // Build PKCS#8 structure
  const version = new Uint8Array([0x02, 0x01, 0x00]); // INTEGER 0
  
  const contentLength = version.length + rsaOid.length + octetString.length;
  const pkcs8 = new Uint8Array(2 + getLengthBytes(contentLength).length + contentLength);
  
  let offset = 0;
  pkcs8[offset++] = 0x30; // SEQUENCE
  const lengthBytes = getLengthBytes(contentLength);
  pkcs8.set(lengthBytes, offset);
  offset += lengthBytes.length;
  pkcs8.set(version, offset);
  offset += version.length;
  pkcs8.set(rsaOid, offset);
  offset += rsaOid.length;
  pkcs8.set(octetString, offset);
  
  return pkcs8.buffer;
}

function wrapInOctetString(data: Uint8Array): Uint8Array {
  const lengthBytes = getLengthBytes(data.length);
  const result = new Uint8Array(1 + lengthBytes.length + data.length);
  result[0] = 0x04; // OCTET STRING
  result.set(lengthBytes, 1);
  result.set(data, 1 + lengthBytes.length);
  return result;
}

function getLengthBytes(length: number): Uint8Array {
  if (length < 128) {
    return new Uint8Array([length]);
  } else if (length < 256) {
    return new Uint8Array([0x81, length]);
  } else if (length < 65536) {
    return new Uint8Array([0x82, (length >> 8) & 0xff, length & 0xff]);
  } else {
    return new Uint8Array([0x83, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff]);
  }
}

/**
 * Serialize dictionary for structured headers (expo-signature)
 */
export function serializeSignatureDictionary(sig: string, keyid: string): string {
  // Simple implementation of structured-headers dictionary serialization
  // Format: sig=:base64:, keyid="main"
  return `sig=:${sig}:, keyid="${keyid}"`;
}
