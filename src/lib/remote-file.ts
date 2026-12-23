import type { Readable } from './id3';

/** A stored file. Only the parts that are read get downloaded. */
export function remoteFile(url: string, signal?: AbortSignal, get: typeof fetch = fetch): Readable {
  return {
    size: Infinity,
    slice: (from, to) => ({
      async arrayBuffer() {
        const response = await get(url, { headers: { Range: `bytes=${from}-${to - 1}` }, cache: 'no-store', signal });
        // Past the end of the file.
        if (response.status === 416) return new ArrayBuffer(0);
        if (!response.ok) throw new Error('The song file answered ' + response.status);
        const data = await response.arrayBuffer();
        return response.status === 206 ? data : data.slice(from, to);
      },
    }),
  };
}
