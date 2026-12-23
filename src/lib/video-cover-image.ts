import sharp from 'sharp';

/** YouTube's pictures of a video, best first. Older videos don't have the large ones. */
const sizes = ['maxresdefault', 'hq720', 'sddefault', 'hqdefault', 'mqdefault'];

/**
 * The largest picture YouTube has, cut to the square in its middle.
 * `best` is false when a larger one may exist but couldn't be fetched this time.
 */
export async function videoCover(id: string, get: typeof fetch = fetch) {
  let best = true;
  for (const size of sizes) {
    try {
      const response = await get(`https://i.ytimg.com/vi/${id}/${size}.jpg`, { signal: AbortSignal.timeout(6000) });
      if (response.status === 404) continue;
      if (!response.ok) throw new Error('YouTube answered ' + response.status);
      const picture = sharp(Buffer.from(await response.arrayBuffer()));
      const { width, height } = await picture.metadata();
      // The 4:3 sizes have black bars above and below the real picture.
      const side = Math.min(width, height, Math.round(width * 9 / 16));
      const image = await picture
        .extract({ left: Math.floor((width - side) / 2), top: Math.floor((height - side) / 2), width: side, height: side })
        .jpeg({ quality: 88, mozjpeg: true }).toBuffer();
      return { image, size, side, best };
    } catch (error) {
      console.error('Video cover could not be read', size, error);
      best = false;
    }
  }
  return null;
}
