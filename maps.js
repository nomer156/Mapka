import { initOffline } from './offline.js';
export async function setupMaps({ map, show, close, notify, prefs, store, canZoom }) {
  const $ = (id) => document.getElementById(id);
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 19,
    maxZoom: 22,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  });
  const esri = (path, maxNativeZoom, zIndex, attribution) =>
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/' + path + '/MapServer/tile/{z}/{y}/{x}',
      { maxNativeZoom, maxZoom: 22, zIndex, attribution },
    );
  const sat = esri('World_Imagery', 19, 2, 'Esri · Maxar · Earthstar Geographics · GIS Community');
  const labels = esri('Reference/World_Boundaries_and_Places', 16, 4, 'Esri');
  const roads = esri('Reference/World_Transportation', 18, 3, 'Esri · HERE');
  const names = ['Схема', 'Спутник', 'Гибрид', 'Район', 'Сравнение'];
  const layers = [[osm], [sat], [sat, roads, labels], [], [osm, sat]];
  let current = -1,
    errors = 0,
    success = false,
    offline,
    timer,
    auto = false;
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.value = 50;
  slider.setAttribute('aria-label', 'Разделитель схемы и снимка');
  slider.className = 'split';
  $('map').after(slider);
  function split() {
    if (current !== 4) return;
    const container = sat.getContainer();
    if (!container) return;
    const view = map.getContainer().getBoundingClientRect();
    const x = view.left + (view.width * slider.value) / 100 - container.getBoundingClientRect().left;
    container.style.clipPath = 'polygon(' + x + 'px -9999px,9999px -9999px,9999px 9999px,' + x + 'px 9999px)';
  }
  slider.oninput = split;
  map.on('move zoomend resize', split);
  function status() {
    $('net').textContent =
      current === 3
        ? offline.covers(map.getCenter())
          ? 'Район · ' + (offline.name() || 'Офлайн')
          : 'Вне района · выбрать'
        : !navigator.onLine
          ? 'Без сети · районы'
          : errors
            ? 'Нет тайлов · районы'
            : 'Офлайн-карты';
    $('layers').textContent = names[current];
  }
  function use(n, remember = true) {
    if (n === 3 && !offline?.available()) return offline?.open();
    if (n === current && n !== 3) {
      if (remember) close();
      return;
    }
    clearTimeout(timer);
    for (const l of [osm, sat, labels, roads]) if (map.hasLayer(l)) map.removeLayer(l);
    if (current === 3) offline?.disable();
    current = n;
    if (n === 3 && !offline.enable()) current = 0;
    slider.hidden = current !== 4;
    errors = 0;
    success = false;
    layers[current].forEach((l) => l.addTo(map));
    if (remember) {
      prefs().layer = current;
      auto = false;
      store();
    }
    if (remember) close();
    status();
    split();
  }
  function fallback() {
    if (success || !errors || current === 3) return;
    if (offline?.available()) {
      auto = true;
      use(3, false);
      notify('Подложка недоступна. Открыт сохранённый район');
    } else if (current !== 0) {
      use(0, false);
      notify('Снимок недоступен. Открыта схема');
    } else notify('Карта не загрузилась. Сбор опор доступен');
  }
  for (const tile of [osm, sat]) {
    tile.on('tileload', () => {
      if (map.hasLayer(tile)) {
        success = true;
        errors = 0;
        status();
      }
    });
    tile.on('tileerror', () => {
      if (!map.hasLayer(tile)) return;
      errors++;
      status();
      clearTimeout(timer);
      timer = setTimeout(fallback, 1300);
    });
  }
  function checkBounds() {
    if (current === 3) return;
    success = false;
    errors = 0;
  }
  map.on('movestart', checkBounds);
  try {
    offline = await initOffline(map, { notify, close, activate: () => use(offline?.available() ? 3 : 0) });
  } catch (e) {
    notify('Не удалось открыть хранилище районов: ' + e.message);
  }
  $('net').hidden = !offline;
  $('net').onclick = () => offline?.open();
  $('layers').onclick = () => {
    const root = show(
      'Подложка',
      names
        .map((label, i) =>
          i === 3 && !offline?.available()
            ? ''
            : '<button data-base="' + i + '" aria-pressed="' + (i === current) + '">' + label + '</button>',
        )
        .join('') +
        '<small>Схема — OpenStreetMap. Спутник и подписи — Esri. Дата съёмки зависит от участка. Сравнение разделяет схему и снимок.</small>',
    );
    root.querySelectorAll('[data-base]').forEach((b) => (b.onclick = () => use(+b.dataset.base)));
  };
  function network() {
    if (!navigator.onLine) {
      if (current !== 3 && offline?.available()) {
        auto = true;
        use(3, false);
      }
      if (current !== 3) notify('Без сети. Опоры сохраняются на устройстве');
    } else if (auto) {
      auto = false;
      use(prefs().layer || 0, false);
    } else if (current !== 3) layers[current].forEach((l) => l.redraw());
    status();
  }
  map.on('moveend', status);
  window.addEventListener('online', network);
  window.addEventListener('offline', network);
  const first = prefs().layer || 0;
  use(first === 3 && !offline?.available() ? 0 : first, false);
  if (!navigator.onLine) network();
  installLens(map, canZoom);
  return offline;
}

// Magnify already rendered layers only. No extra network requests or pixel readback.
function installLens(map, canZoom) {
  const root = map.getContainer(),
    lens = document.getElementById('lens');
  let timer,
    start,
    frame,
    visible = false;
  const pointers = new Set();
  const scale = 2.6;
  function draw() {
    frame = 0;
    if (!visible) return;
    const rect = root.getBoundingClientRect(),
      size = Math.min(142, rect.height * 0.66);
    lens.style.width = lens.style.height = size + 'px';
    lens.style.top = Math.max(size / 2 + 5, rect.height / 2 - 115) + 'px';
    lens.style.left = (rect.height < 350 ? rect.width - size / 2 - 12 : rect.width / 2) + 'px';
    const pane = map.getPane('mapPane');
    const clip = document.createElement('div');
    clip.style.cssText = 'position:absolute;inset:0;background:#e4ebe9;transform:scale(' + scale + ')';
    const centerX = rect.left + rect.width / 2,
      centerY = rect.top + rect.height / 2;
    for (const el of pane.querySelectorAll('img.leaflet-tile-loaded, canvas, svg.leaflet-zoom-animated')) {
      const b = el.getBoundingClientRect();
      if (
        Math.abs(b.left + b.width / 2 - centerX) > b.width / 2 + 32 ||
        Math.abs(b.top + b.height / 2 - centerY) > b.height / 2 + 32
      )
        continue;
      const clone = el.cloneNode(true);
      if (el.tagName === 'CANVAS') clone.getContext('2d').drawImage(el, 0, 0);
      clone.style.cssText =
        'position:absolute;max-width:none;left:' +
        (b.left - centerX + size / 2 - 4) +
        'px;top:' +
        (b.top - centerY + size / 2 - 4) +
        'px;width:' +
        b.width +
        'px;height:' +
        b.height +
        'px';
      clip.append(clone);
    }
    lens.replaceChildren(clip);
  }
  function hide() {
    clearTimeout(timer);
    visible = false;
    start = null;
    lens.style.display = 'none';
    lens.replaceChildren();
  }
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  root.addEventListener('pointerdown', (e) => {
    pointers.add(e.pointerId);
    if (pointers.size > 1 || !canZoom() || e.target.closest('a,button,.leaflet-interactive')) return hide();
    start = [e.clientX, e.clientY];
    timer = setTimeout(() => {
      if (!canZoom()) return;
      visible = true;
      lens.style.display = 'block';
      draw();
    }, 360);
  });
  window.addEventListener('pointermove', (e) => {
    if (start && !visible && Math.hypot(start[0] - e.clientX, start[1] - e.clientY) > 7) hide();
  });
  for (const event of ['pointerup', 'pointercancel'])
    window.addEventListener(event, (e) => {
      pointers.delete(e.pointerId);
      hide();
    });
  window.addEventListener('blur', () => {
    pointers.clear();
    hide();
  });
  map.on('move', () => {
    if (visible && !frame) frame = requestAnimationFrame(draw);
  });
}
