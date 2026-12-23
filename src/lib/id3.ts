export type ParsedAudioMetadata = {
  title: string;
  artist: string;
  album: string;
  year: number | null;
  coverBlob: Blob | null;
  coverPreviewUrl: string | null;
};

export type AudioTags = { title?: string; artist?: string; album?: string; year?: number; cover?: Blob };

/** Tags larger than this hold something other than a normal cover. */
const MAX_TAG = 24 * 1024 * 1024;

export async function extractAudioMetadata(file: File): Promise<ParsedAudioMetadata> {
  const fallback = file.name.replace(/\.[^/.]+$/, '').replace(/^(?:\d{1,3}\s*[-._)]+\s*|0\d\s+)/, '') || file.name;
  let tags: AudioTags = {};
  try {
    tags = await readTags(file);
  } catch (error) {
    console.warn('Could not read the tags in', file.name, error);
  }
  return {
    title: tags.title || fallback,
    artist: tags.artist || '',
    album: tags.album || '',
    year: tags.year ?? null,
    coverBlob: tags.cover ?? null,
    coverPreviewUrl: tags.cover ? URL.createObjectURL(tags.cover) : null,
  };
}

/** A file, or anything else that can be read in parts. */
export type Readable = { size: number; slice(from: number, to: number): { arrayBuffer(): Promise<ArrayBuffer> } };

const bytes = async (file: Readable, from: number, length: number) =>
  new Uint8Array(await file.slice(from, from + length).arrayBuffer());
const uint32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const uint24 = (b: Uint8Array, at: number) => (b[at] << 16) | (b[at + 1] << 8) | b[at + 2];
/** ID3 sizes keep the top bit of every byte clear. */
const synchsafe = (b: Uint8Array, at: number) => (b[at] << 21) | (b[at + 1] << 14) | (b[at + 2] << 7) | b[at + 3];
const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const clean = (text: string) => text.replace(/\0+$/, '').split('\0')[0].trim() || undefined;

function yearOf(text?: string) {
  const year = Number(/\d{4}/.exec(text ?? '')?.[0]);
  return year ? year : undefined;
}

function picture(data: Uint8Array, type = ''): Blob | undefined {
  // The bytes decide: many files name the wrong type.
  const actual = data[0] === 0x89 && data[1] === 0x50 ? 'image/png' : data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' :
    ascii(data, 0, 4) === 'RIFF' ? 'image/webp' : /^image\/[a-z+.-]+$/.test(type) ? type : '';
  return actual ? new Blob([new Uint8Array(data)], { type: actual }) : undefined;
}

export async function readTags(file: Readable): Promise<AudioTags> {
  const head = await bytes(file, 0, 12);
  if (ascii(head, 0, 3) === 'ID3') {
    const size = synchsafe(head, 6);
    const tags = readId3(await bytes(file, 0, 10 + Math.min(size, MAX_TAG)));
    // FLAC files sometimes carry an ID3 tag in front of their own.
    if (ascii(await bytes(file, 10 + size, 4), 0, 4) !== 'fLaC') return tags;
    return { ...tags, ...await readFlac(file, 10 + size) };
  }
  if (ascii(head, 0, 4) === 'fLaC') return readFlac(file, 0);
  if (ascii(head, 4, 4) === 'ftyp') return readMp4(file);
  return {};
}

function id3Text(data: Uint8Array): string | undefined {
  if (data.length < 2) return undefined;
  const encoding = ['iso-8859-1', 'utf-16', 'utf-16be', 'utf-8'][data[0]] ?? 'utf-8';
  return clean(new TextDecoder(encoding).decode(data.subarray(1)));
}

function readId3(tag: Uint8Array): AudioTags {
  const version = tag[3];
  if (version < 2 || version > 4) return {};
  const flags = tag[5];
  let body = tag.subarray(10, 10 + synchsafe(tag, 6));
  // Version 4 marks this per frame instead.
  if (flags & 0x80 && version < 4) body = resync(body);
  let at = 0;
  if (flags & 0x40 && version > 2) at = version === 4 ? synchsafe(body, 0) : uint32(body, 0) + 4;

  const short = version === 2;
  const header = short ? 6 : 10;
  const found: AudioTags = {};
  while (at + header < body.length) {
    const id = ascii(body, at, short ? 3 : 4);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let size = short ? uint24(body, at + 3) : version === 4 ? synchsafe(body, at + 4) : uint32(body, at + 4);
    if (version === 4 && size > 127) {
      // iTunes wrote plain sizes into version 4 tags. The right size is followed by another frame or padding.
      const next = (length: number) => at + 10 + length >= body.length || body[at + 10 + length] === 0 ||
        /^[A-Z][A-Z0-9]{3}$/.test(ascii(body, at + 10 + length, 4));
      const plain = uint32(body, at + 4);
      if (!next(size) && next(plain)) size = plain;
    }
    if (size <= 0 || at + header + size > body.length) break;
    let data = body.subarray(at + header, at + header + size);
    if (version === 4) {
      const format = body[at + 9];
      if (format & 0x01) data = data.subarray(4);
      if (format & 0x02) data = resync(data);
    }
    if (id === 'TIT2' || id === 'TT2') found.title ??= id3Text(data);
    else if (id === 'TPE1' || id === 'TP1') found.artist ??= id3Text(data);
    else if (id === 'TALB' || id === 'TAL') found.album ??= id3Text(data);
    else if (['TDRC', 'TYER', 'TYE'].includes(id)) found.year ??= yearOf(id3Text(data));
    else if (id === 'APIC' || id === 'PIC') found.cover ??= id3Picture(data, short);
    at += header + size;
  }
  return found;
}

function id3Picture(data: Uint8Array, short: boolean) {
  const wide = data[0] === 1 || data[0] === 2;
  let at = 1;
  let type = '';
  if (short) at = 4;
  else {
    const end = data.indexOf(0, 1);
    if (end === -1) return undefined;
    type = ascii(data, 1, end - 1).toLowerCase();
    at = end + 1;
  }
  at += 1; // The kind of picture: front cover, artist and so on.
  if (wide) {
    while (at + 1 < data.length && (data[at] || data[at + 1])) at += 2;
    at += 2;
  } else {
    while (at < data.length && data[at]) at++;
    at += 1;
  }
  return at < data.length ? picture(data.subarray(at), type) : undefined;
}

/** Undoes the zero bytes ID3 adds so that a tag never looks like audio. */
function resync(data: Uint8Array) {
  const out = new Uint8Array(data.length);
  let length = 0;
  for (let i = 0; i < data.length; i++) {
    out[length++] = data[i];
    if (data[i] === 0xff && data[i + 1] === 0) i++;
  }
  return out.subarray(0, length);
}

async function readFlac(file: Readable, start: number): Promise<AudioTags> {
  const found: AudioTags = {};
  let at = start + 4;
  for (let block = 0; block < 128; block++) {
    const head = await bytes(file, at, 4);
    if (head.length < 4) break;
    const size = uint24(head, 1);
    const kind = head[0] & 0x7f;
    if (kind === 4) {
      const data = await bytes(file, at + 4, size);
      const view = new DataView(data.buffer);
      let offset = 4 + view.getUint32(0, true);
      const count = view.getUint32(offset, true);
      offset += 4;
      for (let i = 0; i < count && offset + 4 <= size; i++) {
        const length = view.getUint32(offset, true);
        const [name, ...rest] = utf8(data.subarray(offset + 4, offset + 4 + length)).split('=');
        const value = clean(rest.join('='));
        const key = name.toUpperCase();
        if (key === 'TITLE') found.title ??= value;
        else if (key === 'ARTIST') found.artist ??= value;
        else if (key === 'ALBUM') found.album ??= value;
        else if (key === 'DATE' || key === 'YEAR') found.year ??= yearOf(value);
        offset += 4 + length;
      }
    } else if (kind === 6 && !found.cover && size < MAX_TAG) {
      const data = await bytes(file, at + 4, size);
      const typeLength = uint32(data, 4);
      const type = ascii(data, 8, typeLength);
      const image = 8 + typeLength + 4 + uint32(data, 8 + typeLength) + 16;
      found.cover = picture(data.subarray(image + 4, image + 4 + uint32(data, image)), type);
    }
    at += 4 + size;
    if (head[0] & 0x80) break;
  }
  return found;
}

async function readMp4(file: Readable): Promise<AudioTags> {
  // The index can sit after the audio, so walk the top level without reading it all.
  let at = 0;
  while (at + 8 <= file.size) {
    const head = await bytes(file, at, 16);
    let size = uint32(head, 0);
    let header = 8;
    if (size === 1) { size = uint32(head, 8) * 2 ** 32 + uint32(head, 12); header = 16; }
    if (size === 0) size = file.size - at;
    if (size < header) break;
    if (ascii(head, 4, 4) === 'moov') {
      if (size > MAX_TAG) break;
      return mp4Tags(await bytes(file, at + header, size - header));
    }
    at += size;
  }
  return {};
}

function* atoms(data: Uint8Array): Generator<[string, Uint8Array]> {
  let at = 0;
  while (at + 8 <= data.length) {
    const size = uint32(data, at);
    if (size < 8 || at + size > data.length) return;
    yield [ascii(data, at + 4, 4), data.subarray(at + 8, at + size)];
    at += size;
  }
}

function mp4Tags(moov: Uint8Array): AudioTags {
  const child = (data: Uint8Array | undefined, name: string) => {
    if (data) for (const [key, body] of atoms(data)) if (key === name) return body;
    return undefined;
  };
  const list = child(child(child(moov, 'udta'), 'meta')?.subarray(4), 'ilst');
  const found: AudioTags = {};
  if (!list) return found;
  for (const [key, body] of atoms(list)) {
    const value = child(body, 'data')?.subarray(8);
    if (!value) continue;
    if (key === '\xa9nam') found.title = clean(utf8(value));
    else if (key === '\xa9ART') found.artist = clean(utf8(value));
    else if (key === '\xa9alb') found.album = clean(utf8(value));
    else if (key === '\xa9day') found.year = yearOf(utf8(value));
    else if (key === 'covr') found.cover ??= picture(value);
  }
  return found;
}
