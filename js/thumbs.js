// 一覧に並べる銃の画像。端末で描くと重いので、あらかじめ作ってある(tools/bake-thumbs.cjs)。
export const thumbUrl = (id, skin = 'standard') => new URL(`../assets/guns/${id}-${skin}.webp`, import.meta.url).href;
export function setThumbnail(img, id, skin) {
  const url = thumbUrl(id, skin);
  if (img.src === url) return;
  img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.src = url;
}
