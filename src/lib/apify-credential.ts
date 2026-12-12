import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const apifyCredentialField = 'apollo_apify_v1';
export const apifyTokenPattern = /^apify_api_[A-Za-z0-9_-]{10,150}$/;

function encryptionKey() {
  const key = process.env.APOLLO_APIFY_ENCRYPTION_KEY ?? '';
  if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error('Apify credential storage is unavailable.');
  return Buffer.from(key, 'hex');
}

export function sealApifyToken(token: string, userId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(userId, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function readApifyToken(value: unknown, userId: string): string | null {
  if (typeof value !== 'string' || !value || value.length > 300) return null;
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.length <= 28) return null;
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(userId, 'utf8'));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const token = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    return apifyTokenPattern.test(token) ? token : null;
  } catch {
    return null;
  }
}
