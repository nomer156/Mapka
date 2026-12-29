// The standard Yandex projection is ellipsoidal. All Mapka layers use EPSG:3857.
const endpoint = 'https://tiles.api-maps.yandex.ru/v1/tiles/?lang=ru_RU&l=map&projection=web_mercator';
const storageKey = 'Mapka.Yandex.Tiles';
const valid = (value) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const url = (key, { x, y, z }) =>
  endpoint + '&x=' + x + '&y=' + y + '&z=' + z + '&apikey=' + encodeURIComponent(key);

export function createYandex({ map, show, notify, activate, remove }) {
  let key = '';
  try {
    const saved = localStorage.getItem(storageKey);
    if (valid(saved)) key = saved;
  } catch {
    // Browsers can disable localStorage while still allowing map use.
  }
  // Keys delivered to paired devices remain browser-visible. Never include them in exports.
  window.addEventListener('mapka-tiles', ({ detail }) => {
    if (!valid(detail) || detail === key) return;
    try {
      if (valid(localStorage.getItem(storageKey))) return;
    } catch {}
    key = detail;
    if (map.hasLayer(layer)) layer.redraw();
  });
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
    image.src = url(key, coords);
    timer = setTimeout(next, 50);
  }
  layer.createTile = function (coords, done) {
    const image = new Image();
    image.alt = '';
    image.referrerPolicy = 'strict-origin';
    image.onload = () => done(null, image);
    image.onerror = () => done(new Error('Ошибка загрузки Яндекс Карт'), image);
    queue.set(image, coords);
    if (!timer) next();
    return image;
  };
  layer.on('tileunload', ({ tile }) => {
    queue.delete(tile);
    tile.onerror = tile.onload = null;
  });
  layer.on('add', () => map.getContainer().after(logo));
  layer.on('remove', () => {
    clearTimeout(timer);
    timer = null;
    queue.clear();
    logo.remove();
  });

  function configure() {
    const root = show(
      'Яндекс Карты',
      '<small>Нужен ключ Tiles API с доступом для nomer156.github.io. Он хранится в этом браузере и передаётся Яндексу при загрузке схемы. В копии выездов ключ не входит.</small>' +
        '<input id="yaKey" type="password" maxlength="64" autocomplete="off" placeholder="Ключ Tiles API" aria-label="Ключ Tiles API">' +
        '<button id="yaSave">Проверить и открыть</button>' +
        (key ? '<button id="yaForget">Удалить ключ с устройства</button>' : '') +
        '<small role="status" id="yaStatus"></small>',
    );
    const input = root.querySelector('#yaKey');
    const save = root.querySelector('#yaSave');
    const status = root.querySelector('#yaStatus');
    if (key)
      root.querySelector('#yaForget').onclick = () => {
        try {
          localStorage.removeItem(storageKey);
        } catch {
          return notify('Не удалось удалить ключ. Проверьте доступ к хранилищу');
        }
        key = '';
        remove();
      };
    save.onclick = () => {
      const value = input.value.trim();
      if (!valid(value)) {
        status.textContent = 'Проверьте формат ключа Tiles API.';
        return;
      }
      save.disabled = true;
      status.textContent = 'Проверяем загрузку схемы…';
      const test = new Image();
      const timeout = setTimeout(() => finish(false), 12000);
      function finish(ok) {
        clearTimeout(timeout);
        test.onload = test.onerror = null;
        if (!save.isConnected) return;
        save.disabled = false;
        if (!ok) {
          status.textContent =
            'Тайл не загрузился. Проверьте сеть, ключ Tiles API и ограничение по домену. Активация занимает до 15 минут.';
          return;
        }
        try {
          localStorage.setItem(storageKey, value);
        } catch {
          notify('Ключ доступен только до закрытия страницы');
        }
        key = value;
        if (map.hasLayer(layer)) layer.redraw();
        activate();
      }
      test.referrerPolicy = 'strict-origin';
      test.onload = () => finish(true);
      test.onerror = () => finish(false);
      test.src = url(value, { x: 9902, y: 5137, z: 14 });
    };
  }
  return { layer, configure, ready: () => Boolean(key) };
}
