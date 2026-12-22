// Hash the exact data URL (including MIME type). Native TLS already provides
// in-flight integrity. This also verifies local references before staging.
type Asset = { id: string; file: string; sha256?: string };
const limit = 20 * 1024 * 1024;
export function validateAsset(file: string) {
  const comma = file.indexOf(',');
  const type = file.slice(5, comma - 7);
  if (
    !['text/plain', 'application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(type) ||
    file.slice(0, comma) !== 'data:' + type + ';base64'
  )
    throw Error('Unsupported attachment format.');
  const data = file.slice(comma + 1);
  if (!data.length || data.length > 4 * Math.ceil(limit / 3))
    throw Error('Missing file or attachment over 20 MiB.');
  const binary = atob(data);
  if (binary.length > limit || btoa(binary) !== data) throw Error('Invalid attachment bytes.');
  if (
    (type === 'application/pdf' && (!binary.startsWith('%PDF-') || !binary.slice(-1024).includes('%%EOF'))) ||
    (type === 'image/png' && !binary.startsWith('\x89PNG\r\n\x1a\n')) ||
    (type === 'image/jpeg' && !binary.startsWith('\xff\xd8\xff')) ||
    (type === 'image/webp' && (!binary.startsWith('RIFF') || binary.slice(8, 12) !== 'WEBP'))
  )
    throw Error('Attachment is incomplete or has the wrong type.');
}
async function hash(file: string) {
  validateAsset(file);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(file));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
function files(data: { notes: { assets: Asset[] }[] }) {
  const all: Asset[] = [];
  for (const note of data.notes) {
    const seen = new Set<string>();
    for (const asset of note.assets) {
      if (!asset.id || seen.has(asset.id) || typeof asset.file !== 'string')
        throw Error('Invalid attachment identity.');
      seen.add(asset.id);
      all.push(asset);
    }
  }
  return all;
}
async function manifest(raw: string) {
  const map = new Map<string, string>();
  for (const { file } of files(JSON.parse(raw))) map.set(await hash(file), file);
  return map;
}
export async function assetIds(raw: string) {
  return [...(await manifest(raw)).keys()];
}
export async function compactAssets(raw: string, known: string[]) {
  const data = JSON.parse(raw);
  const have = new Set(known);
  for (const asset of files(data)) {
    asset.sha256 = await hash(asset.file);
    if (have.has(asset.sha256)) asset.file = 'sha256:' + asset.sha256;
  }
  return JSON.stringify(data);
}
export async function expandAssets(raw: string, local: string) {
  const data = JSON.parse(raw);
  let available: Map<string, string> | undefined;
  for (const asset of files(data)) {
    if (!asset.sha256) throw Error('Missing attachment checksum.');
    if (asset.file.startsWith('sha256:')) {
      available ??= await manifest(local);
      const file = available.get(asset.sha256);
      if (!file || asset.file !== 'sha256:' + asset.sha256)
        throw Error('Missing staged attachment. Restart transfer.');
      asset.file = file;
    }
    if ((await hash(asset.file)) !== asset.sha256) throw Error('Attachment checksum mismatch.');
    delete asset.sha256;
  }
  return JSON.stringify(data);
}
