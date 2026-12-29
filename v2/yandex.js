// The standard Yandex projection is ellipsoidal. All Mapka layers use EPSG:3857.
const endpoint = 'https://tiles.api-maps.yandex.ru/v1/tiles/';
// Public browser key for Yandex Tiles API. Restrict its use to the Pages domain.
const key = 'c9c622c2-b8c5-4909-aa63-30e4c7364be1';
export function createYandex({ map }) {
  function tileUrl({ x, y, z }) {
    const params = new URLSearchParams({
      lang: 'ru_RU',
      l: 'map',
      projection: 'web_mercator',
      x,
      y,
      z,
      apikey: key,
    });
    return endpoint + '?' + params;
  }
  const logo = document.createElement('a');
  logo.href = 'https://yandex.ru/maps/';
  logo.className = 'yandex-logo';
  logo.target = '_blank';
  logo.rel = 'noopener noreferrer';
  logo.setAttribute('aria-label', 'Яндекс Карты');

  // Load visible tiles first. Avoid a burst of simultaneous requests after rotation.
  const layer = L.gridLayer({ maxNativeZoom: 20, maxZoom: 22, updateWhenIdle: true, keepBuffer: 1 });
  const queue = new Map();
  let timer;
  function next() {
    timer = null;
    const job = queue.entries().next().value;
    if (!job) return;
    const [image, coords] = job;
    queue.delete(image);
    image.expiry = setTimeout(() => image.fail?.(), 8500);
    image.src = tileUrl(coords);
    timer = setTimeout(next, 50);
  }
  layer.createTile = function (coords, done) {
    const image = new Image();
    image.alt = '';
    image.referrerPolicy = 'strict-origin';
    function finish(error) {
      clearTimeout(image.expiry);
      image.onload = image.onerror = image.fail = null;
      done(error, image);
    }
    image.onload = () => finish(null);
    image.fail = () => finish(new Error('Ошибка загрузки Яндекс Карт'));
    image.onerror = image.fail;
    queue.set(image, coords);
    if (!timer) next();
    return image;
  };
  layer.on('tileunload', ({ tile }) => {
    queue.delete(tile);
    clearTimeout(tile.expiry);
    tile.onerror = tile.onload = tile.fail = null;
  });
  layer.on('add', () => map.getContainer().after(logo));
  layer.on('remove', () => {
    clearTimeout(timer);
    timer = null;
    queue.clear();
    logo.remove();
  });

  return { layer };
}
