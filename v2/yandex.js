// The standard Yandex projection is ellipsoidal. All Mapka layers use EPSG:3857.
const endpoint = 'https://mapka-tiles.ablehorse65536.chatgpt.site/map/';
export function createYandex({ map }) {
  // Remove only the obsolete client key, never data from the field database.
  try {
    localStorage.removeItem('Mapka.Yandex.Tiles');
  } catch {}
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
    image.src = endpoint + coords.z + '/' + coords.x + '/' + coords.y + '.png';
    timer = setTimeout(next, 50);
  }
  layer.createTile = function (coords, done) {
    const image = new Image();
    image.alt = '';
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'strict-origin';
    function finish(error) {
      clearTimeout(image.expiry);
      image.onload = image.onerror = image.fail = null;
      done(error, image);
    }
    image.onload = () => finish(null);
    image.fail = () => finish(new Error('Ошибка загрузки Яндекс Карт'));
    image.onerror = () => {
      // A stale intermediary may return a valid image without CORS headers.
      if (image.crossOrigin === 'anonymous') {
        image.removeAttribute('crossorigin');
        image.src = endpoint + coords.z + '/' + coords.x + '/' + coords.y + '.png';
        return;
      }
      image.fail();
    };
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
