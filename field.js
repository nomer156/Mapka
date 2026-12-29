const msk = proj4(
  'EPSG:4326',
  '+proj=tmerc +lat_0=0 +lon_0=38.48333333333333 +k=1 +x_0=2250000 +y_0=-5712900.566 +ellps=krass +towgs84=23.57,-140.95,-79.8,0,0.35,0.79,-0.22 +units=m +no_defs',
);
function xy(p) {
  const [y, x] = msk.forward([p.b, p.a]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error();
  return [x.toFixed(4), y.toFixed(4)];
}
export const tags = ['1', '10kV/', 'der/', 'met/', 'osv/', 'new/', 'ter/', 'rzd/', 'nosh/', 'plh/', 'uks/'];
export const names = [
  'ЖБ 0,4 кВ',
  '6–10 кВ',
  'Дерево',
  'Металл',
  'Свет',
  'Новая',
  'Частная',
  'Разъед.',
  'Без шкафа',
  'Плохая',
  'УКС',
];
export const colors = [
  '#8754c5',
  '#009592',
  '#a65322',
  '#325ace',
  '#e7ac06',
  '#67a615',
  '#d63a52',
  '#d63a52',
  '#d63a52',
  '#d63a52',
  '#328865',
];
export function decode(t) {
  const parts = t.split('/');
  return tags.flatMap((tag, i) => (parts.includes(tag.replace('/', '')) ? [i] : []));
}
export function code(chosen) {
  const a = [5, 1, 2, 3, 4, 10, 6, 7, 8, 9]
    .filter((i) => chosen.includes(i))
    .map((i) => tags[i])
    .join('');
  return chosen.includes(0) ? (a ? '1/' + a : '1') : a;
}
export function color(t) {
  const ids = decode(t);
  return colors[[5, 6, 7, 8, 9, 1, 3, 4, 2, 10, 0].find((k) => ids.includes(k))] ?? '#176679';
}
export function txt(points) {
  return points
    .map((p) => {
      const label = [p.custom, p.t].filter(Boolean).join('/');
      return [label, ...xy(p)].join(';') + '\r\n';
    })
    .join('');
}
export function download(filename, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
