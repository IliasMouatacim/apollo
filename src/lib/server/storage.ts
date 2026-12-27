import { createHash, createHmac } from 'node:crypto';

// Music and covers live in a private Cloudflare R2 bucket. Browsers get links
// that work for one file and a limited time; the keys never leave the server.

export type StorageConfig = { endpoint: string; bucket: string; keyId: string; secret: string };

export function storageConfig(env: Record<string, string | undefined> = process.env): StorageConfig | null {
  // Values pasted into a settings page easily bring a space or line break along.
  const [R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ENDPOINT] =
    ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT'].map(name => env[name]?.trim());
  const endpoint = R2_ENDPOINT || (R2_ACCOUNT_ID ? `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '');
  if (!endpoint || !R2_BUCKET || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) return null;
  return { endpoint, bucket: R2_BUCKET, keyId: R2_ACCESS_KEY_ID, secret: R2_SECRET_ACCESS_KEY };
}

const encode = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest();

/** A link for one request to one file (AWS Signature Version 4, which R2 speaks). */
export function signedLink(
  config: StorageConfig, method: 'GET' | 'PUT' | 'DELETE', path: string, seconds: number,
  extra: Record<string, string> = {}, now = new Date(), region = 'auto',
) {
  const { host, origin } = new URL(config.endpoint);
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = time.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const target = '/' + [config.bucket, ...path.split('/')].map(encode).join('/');
  const query = Object.entries({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${config.keyId}/${scope}`,
    'X-Amz-Date': time, 'X-Amz-Expires': String(seconds), 'X-Amz-SignedHeaders': 'host', ...extra,
  }).map(([name, value]) => [encode(name), encode(value)]).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(pair => pair.join('=')).join('&');
  const request = [method, target, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const text = ['AWS4-HMAC-SHA256', time, scope, createHash('sha256').update(request).digest('hex')].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + config.secret, day), region), 's3'), 'aws4_request');
  return `${origin}${target}?${query}&X-Amz-Signature=${hmac(key, text).toString('hex')}`;
}

export const playLink = (config: StorageConfig, path: string, seconds: number) =>
  signedLink(config, 'GET', path, seconds, { 'response-cache-control': 'private, max-age=31536000, immutable' });

export async function storeFile(config: StorageConfig, path: string, file: Blob) {
  const response = await fetch(signedLink(config, 'PUT', path, 900), {
    method: 'PUT', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, signal: AbortSignal.timeout(120_000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Storage answered ' + response.status);
}

export async function removeFiles(config: StorageConfig, paths: string[]) {
  const results = await Promise.all(paths.map(async path => {
    const response = await fetch(signedLink(config, 'DELETE', path, 300), { method: 'DELETE', signal: AbortSignal.timeout(20_000) });
    await response.body?.cancel();
    return response.ok || response.status === 404;
  }));
  if (results.includes(false)) throw new Error('Some files could not be removed');
}

const plain = (text: string) => text.replace(/&(?:(lt|gt|quot|apos|amp)|#(\d+)|#x([\da-f]+));/gi, (_, name, decimal, hex) =>
  name ? ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[name.toLowerCase()]
    : String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16)));
const field = (xml: string, name: string) => plain(xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? '');

export function readListing(xml: string) {
  return {
    paths: [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, item]) => field(item, 'Key')),
    next: field(xml, 'NextContinuationToken') || null,
  };
}

/** The path of every stored file. */
export async function listFiles(config: StorageConfig) {
  const all = new Set<string>();
  let next: string | null = null;
  do {
    const response: Response = await fetch(signedLink(config, 'GET', '', 300, { 'list-type': '2', ...(next ? { 'continuation-token': next } : {}) }),
      { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    const xml = await response.text();
    if (!response.ok) throw new Error(`Storage answered ${response.status} ${field(xml, 'Code')}`);
    const page = readListing(xml);
    page.paths.forEach(path => all.add(path));
    next = page.next;
  } while (next);
  return all;
}
