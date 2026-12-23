/** Covers are shown at most this large, on the lock screen and in Now Playing. */
const COVER_SIZE = 900;

/**
 * A copy of a cover small enough to load quickly on a phone. Falls back to
 * the original when the browser can't read it or the copy isn't smaller.
 */
export async function shrinkCover(original: Blob): Promise<Blob> {
  try {
    const image = await createImageBitmap(original);
    const scale = Math.min(1, COVER_SIZE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return original;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const copy = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .86));
    return copy && copy.size < original.size ? copy : original;
  } catch {
    return original;
  }
}

export function coverExtension(type: string) {
  return type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : type === 'image/gif' ? 'gif' : 'jpg';
}
