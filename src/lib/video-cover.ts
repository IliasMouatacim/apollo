const thumbnail = /^https:\/\/i\.ytimg\.com\/vi\/([\w-]{11})\/mqdefault\.jpg$/;

/**
 * Songs saved from YouTube keep the address of a small 320 by 180 picture, which is
 * also how Apollo recognises them. This is where the sharp, square version is.
 */
export function sharpCover(url: string) {
  const id = thumbnail.exec(url)?.[1];
  return id ? '/api/cover/' + id : url;
}
