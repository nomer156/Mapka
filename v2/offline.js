/* Local OSM extracts. No requests to the public tile server or to a map API. */
const MB = 1024 * 1024;
const MAX_SIZE = 16 * MB;
const credit =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · ODbL';
const size = (n) => (n / MB).toFixed(1) + ' МБ';
const fail = (message) => {
  throw new Error(message);
};
const valid = ([x, y]) =>
  Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 85.05113;
const overlaps = (a, b) => a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];
const asBounds = ([w, s, e, n]) => [
  [s, w],
  [n, e],
];
const source = (box) => {
  const bounds = L.latLngBounds(asBounds(box));
  const c = bounds.getCenter();
  const span = Math.max(box[2] - box[0], (box[3] - box[1]) / Math.cos((c.lat * Math.PI) / 180));
  const zoom = Math.max(1, Math.min(19, Math.floor(Math.log2(600 / Math.max(span, 0.0001)))));
  return (
    'https://www.openstreetmap.org/export?bbox=' +
    box.map((v) => v.toFixed(7)).join(',') +
    '#map=' +
    zoom +
    '/' +
    c.lat.toFixed(6) +
    '/' +
    c.lng.toFixed(6)
  );
};

function database() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('Mapka.offline', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('meta', { keyPath: 'id' });
      req.result.createObjectStore('features');
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

// Commit the new geometry and its metadata together, keeping the old version on error.
function transaction(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['meta', 'features'], mode);
    tx.onabort = () => reject(tx.error || new Error('Запись карты отменена'));
    try {
      const result = action(tx.objectStore('meta'), tx.objectStore('features'));
      tx.oncomplete = () => resolve(result?.result);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

function style(tags, area) {
  if (tags.building) return 'building';
  if (tags.waterway || tags.natural === 'water' || tags.water) return 'water';
  if (tags.highway) {
    if (/^(path|footway|cycleway|track|steps|bridleway)$/.test(tags.highway)) return 'trail';
    return /^(motorway|trunk|primary|secondary|tertiary)/.test(tags.highway) ? 'major' : 'road';
  }
  if (tags.railway) return 'rail';
  if (tags.power === 'line' || tags.power === 'minor_line') return 'power';
  if (tags.leisure || tags.natural || tags.landuse) return 'land';
  return area ? 'area' : 'line';
}

function parseOSM(text, add) {
  if (/<!DOCTYPE/i.test(text)) fail('XML с DTD не поддерживается');
  const root = new DOMParser().parseFromString(text, 'application/xml').documentElement;
  if (root.nodeName !== 'osm') fail('Ожидается XML OpenStreetMap (.osm)');
  const nodes = new Map();
  const number = (el, name) => (el.hasAttribute(name) ? Number(el.getAttribute(name)) : NaN);
  const tags = (el) => {
    const t = Object.create(null);
    for (const tag of el.getElementsByTagName('tag')) t[tag.getAttribute('k')] = tag.getAttribute('v');
    return t;
  };
  for (const el of root.getElementsByTagName('node')) {
    const ll = [number(el, 'lon'), number(el, 'lat')];
    nodes.set(el.getAttribute('id'), ll);
    if (el.childElementCount) {
      const t = tags(el);
      if (t.place && t.name) add([ll], t, false);
    }
  }
  for (const el of root.getElementsByTagName('way')) {
    const t = tags(el);
    if (
      !t.highway &&
      !t.building &&
      !t.waterway &&
      !t.power &&
      !t.leisure &&
      !t.landuse &&
      !t.natural &&
      !t.railway &&
      !t.water
    )
      continue;
    const points = Array.from(el.getElementsByTagName('nd'), (nd) => nodes.get(nd.getAttribute('ref')));
    if (points.length < 2 || points.some((p) => !p)) continue;
    add(points, t, points[0] === points.at(-1) && !t.highway && !t.railway);
  }
  const b = root.querySelector('bounds');
  return b && ['minlon', 'minlat', 'maxlon', 'maxlat'].map((name) => number(b, name));
}

function parseGeo(text, add) {
  const geo = JSON.parse(text);
  for (const feature of geo.type === 'FeatureCollection' ? geo.features : [geo]) {
    const t = feature.properties || {};
    const g = feature.geometry || feature;
    const c = g.coordinates;
    // Use outer rings only. This is a field sketch, not a cadastral renderer.
    switch (g.type) {
      case 'Point':
        if (t.name) add([c], t, false);
        break;
      case 'LineString':
        add(c, t, false);
        break;
      case 'MultiLineString':
        for (const path of c) add(path, t, false);
        break;
      case 'Polygon':
        add(c[0], t, true);
        break;
      case 'MultiPolygon':
        for (const polygon of c) add(polygon[0], t, true);
        break;
    }
  }
}

const paint = {
  land: ['#d3e6cf', '#c4dbbd'],
  area: ['#e1e4d7', '#c7cebd'],
  water: ['#acd9f1', '#83bddb'],
  building: ['#d4c6b8', '#b9aa9d'],
  trail: [null, '#ac9686', [4, 3]],
  rail: [null, '#746d69', [7, 2]],
  power: [null, '#9373a1', [3, 5]],
  line: [null, '#8a9e97'],
  road: [null, '#fff'],
  major: [null, '#ffdc88'],
};

async function readArea(file, name, id) {
  if (!file.size || file.size > MAX_SIZE) fail('Нужен непустой файл до 16 МБ. Уменьшите район.');
  const raw = await file.text();
  const features = [];
  const extent = [180, 90, -180, -90];
  function add(points, tags, area) {
    if (!points.length) return;
    const box = [180, 90, -180, -90];
    const xy = new Float64Array(points.length * 2);
    points.forEach((point, i) => {
      if (!Array.isArray(point) || !valid(point)) fail('Некорректные координаты WGS84');
      const [x, y] = point;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
      const p = L.CRS.EPSG3857.latLngToPoint(L.latLng(y, x), 0);
      xy[2 * i] = p.x;
      xy[2 * i + 1] = p.y;
    });
    extent[0] = Math.min(box[0], extent[0]);
    extent[1] = Math.min(box[1], extent[1]);
    extent[2] = Math.max(box[2], extent[2]);
    extent[3] = Math.max(box[3], extent[3]);
    const kind = style(tags, area);
    const label = tags['addr:housenumber'] || tags.name || '';
    features.push({ box, xy, kind, area, label: String(label).slice(0, 60) });
  }
  const osm = raw.trimStart().startsWith('<');
  const declared = osm ? parseOSM(raw, add) : parseGeo(raw, add);
  if (!features.length) fail('Нет объектов схемы. Выберите другой район или файл.');
  if (extent[0] === extent[2]) {
    extent[0] -= 0.0001;
    extent[2] += 0.0001;
  }
  if (extent[1] === extent[3]) {
    extent[1] -= 0.0001;
    extent[3] += 0.0001;
  }
  const box =
    declared &&
    valid(declared) &&
    valid(declared.slice(2)) &&
    declared[0] < declared[2] &&
    declared[1] < declared[3] &&
    overlaps(declared, extent)
      ? declared
      : extent;
  const order = Object.keys(paint);
  features.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const checksum = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  const base = raw.slice(0, 4096).match(/<meta\b[^>]*\bosm_base=["']([^"']+)["']/i)?.[1];
  const date = osm && Number.isFinite(Date.parse(base)) ? Date.parse(base) : null;
  const meta = {
    id,
    name,
    box,
    osm,
    checksum,
    date,
    bytes: file.size,
    count: features.length,
    imported: Date.now(),
  };
  return { meta, features };
}

function drawTile(coords, features, box) {
  const tile = document.createElement('canvas');
  const ratio = Math.min(devicePixelRatio || 1, 2);
  tile.width = tile.height = 256 * ratio;
  const ctx = tile.getContext('2d');
  ctx.scale(ratio, ratio);
  const { x, y, z } = coords;
  const scale = 2 ** z;
  const unproject = (dx, dy) => L.CRS.EPSG3857.pointToLatLng(L.point(x * 256 + dx, y * 256 + dy), z);
  const sw = unproject(-6, 262),
    ne = unproject(262, -6);
  const bounds = [sw.lng, sw.lat, ne.lng, ne.lat];
  if (!overlaps(bounds, box)) return tile;
  const nw = L.CRS.EPSG3857.latLngToPoint(L.latLng(box[3], box[0]), z);
  const se = L.CRS.EPSG3857.latLngToPoint(L.latLng(box[1], box[2]), z);
  ctx.beginPath();
  ctx.rect(nw.x - x * 256, nw.y - y * 256, Math.max(1, se.x - nw.x), Math.max(1, se.y - nw.y));
  ctx.clip();
  ctx.fillStyle = '#edece5';
  ctx.fillRect(0, 0, 256, 256);
  const labels = [];
  ctx.lineJoin = 'round';
  for (const { box: b, xy, kind, area, label } of features) {
    if (!overlaps(bounds, b) || (kind === 'building' && z < 14)) continue;
    const [fill, stroke, dash] = paint[kind];
    const width = kind === 'major' ? 8 : kind === 'road' ? 5 : 1;
    ctx.beginPath();
    for (let i = 0; i < xy.length; i += 2) ctx.lineTo(xy[i] * scale - x * 256, xy[i + 1] * scale - y * 256);
    if (area && fill) {
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.setLineDash(dash || []);
    ctx.lineWidth = width === 1 ? 1.3 : Math.max(1.5, width * Math.min(3, 2 ** (z - 16)));
    if (width > 1) {
      ctx.strokeStyle = '#cbc4b4';
      ctx.lineWidth += 2;
      ctx.stroke();
      ctx.lineWidth -= 2;
    }
    ctx.strokeStyle = stroke;
    ctx.stroke();
    if (label && (xy.length === 2 || z >= (kind === 'building' ? 17 : 15))) {
      const index = Math.floor(xy.length / 4) * 2;
      const center = area && boxCenter(b, z);
      const px = area ? center.x - x * 256 : xy[index] * scale - x * 256;
      const py = area ? center.y - y * 256 : xy[index + 1] * scale - y * 256;
      labels.push([label, px, py]);
    }
  }
  ctx.setLineDash([]);
  ctx.font = '12px system-ui';
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffffed';
  ctx.fillStyle = '#36473e';
  const occupied = [];
  for (const [label, px, py] of labels.reverse()) {
    if (py < 12 || py > 251) continue;
    const w = ctx.measureText(label).width / 2;
    if (px < w || px > 256 - w) continue;
    const rect = [px - w - 3, py - 13, px + w + 3, py + 4];
    if (occupied.some((last) => overlaps(last, rect))) continue;
    occupied.push(rect);
    ctx.strokeText(label, px, py);
    ctx.fillText(label, px, py);
  }
  return tile;
}

function boxCenter(b, z) {
  return L.CRS.EPSG3857.latLngToPoint(L.latLng((b[1] + b[3]) / 2, (b[0] + b[2]) / 2), z);
}

export async function initOffline(map, { notify, activate, close }) {
  const panel = document.createElement('dialog');
  panel.className = 'local-map';
  panel.innerHTML = `
    <div><h2>Карты без сети</h2><button aria-label="Закрыть">×</button></div>
    <p>1. Откройте участок в OpenStreetMap. Проверьте рамку и нажмите «Экспорт». Сохраните файл .osm. Если район велик, приблизьте карту.</p>
    <a target="_blank" rel="noopener noreferrer">Открыть участок в OSM ↗</a>
    <p>2. Вернитесь сюда и выберите скачанный файл. Можно также открыть GeoJSON в WGS84. До 16 МБ.</p>
    <input type="text" maxlength="64" placeholder="Название района" aria-label="Название района">
    <input type="file" hidden>
    <button class="local-load">Выбрать файл</button>
    <button class="local-reset" hidden>Отменить замену</button>
    <p role="status"></p><small></small><section></section>`;
  document.body.append(panel);
  const el = (s) => panel.querySelector(s);
  const message = el('[role=status]');
  const pick = el('[type=file]');
  const name = el('[type=text]');
  const reset = el('.local-reset');
  let db,
    areas = [],
    current,
    layer,
    replacing,
    busy = false;
  const key = 'Mapka.area';
  const selected = () => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  function disable() {
    if (layer) map.removeLayer(layer);
    layer = null;
  }
  function enable() {
    if (!current) return false;
    if (layer) return true;
    const { meta, features } = current;
    layer = L.gridLayer({ noWrap: true, zIndex: 205, attribution: meta.osm ? credit : 'Локальная схема' });
    layer.createTile = (coords) => drawTile(coords, features, meta.box);
    layer.addTo(map);
    return true;
  }
  function setArea(area) {
    const active = !!layer;
    disable();
    current = area;
    try {
      if (area) localStorage.setItem(key, area.meta.id);
      else localStorage.removeItem(key);
    } catch {
      /* IndexedDB is authoritative. */
    }
    if (active) enable();
  }
  async function getArea(meta) {
    const features = await transaction(db, 'readonly', (_, store) => store.get(meta.id));
    if (!features?.length) fail('Данные района не найдены, импортируйте карту снова');
    return { meta, features };
  }
  function show(area) {
    setArea(area);
    panel.close();
    activate();
    map.fitBounds(asBounds(area.meta.box), { maxZoom: 18, animate: false });
  }
  function edit(meta) {
    replacing = meta;
    const b = map.getBounds();
    el('a').href = source(meta?.box || [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    name.value = meta?.name || '';
    el('.local-load').textContent = meta ? 'Заменить район из файла' : 'Выбрать файл';
    reset.hidden = !meta;
    message.textContent = meta
      ? 'Новая версия заменит «' + meta.name + '». До завершения записи старая карта сохранится.'
      : '';
    panel.scrollTop = 0;
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    panel.setAttribute('aria-busy', 'true');
    try {
      await action();
    } catch (e) {
      const text =
        e.name === 'QuotaExceededError'
          ? 'Недостаточно места для карты'
          : e instanceof SyntaxError || e instanceof TypeError
            ? 'Проверьте формат файла и координаты'
            : e.message;
      message.textContent = text;
      if (!panel.open) notify(text);
    } finally {
      busy = false;
      panel.removeAttribute('aria-busy');
    }
  }
  function list() {
    const section = el('section');
    section.replaceChildren();
    for (const meta of areas) {
      const row = document.createElement('article');
      const heading = document.createElement('strong');
      heading.textContent = (current?.meta.id === meta.id ? '✓ ' : '') + meta.name;
      const info = document.createElement('small');
      info.textContent =
        (meta.osm ? 'OSM' : 'GeoJSON') +
        ' · ' +
        size(meta.bytes) +
        ' · импорт ' +
        new Date(meta.imported).toLocaleDateString('ru');
      info.textContent += meta.date
        ? ' · данные OSM ' + new Date(meta.date).toLocaleDateString('ru')
        : ' · дата данных неизвестна';
      row.append(heading, info);
      function button(title, fn) {
        const b = document.createElement('button');
        b.textContent = title;
        b.onclick = () => run(fn);
        row.append(b);
      }
      button('Открыть', async () => show(await getArea(meta)));
      button('Обновить', () => edit(meta));
      button('Удалить', async () => {
        if (!confirm('Удалить карту «' + meta.name + '» с устройства? Опоры и пути сохранятся.')) return;
        const remaining = areas.filter((a) => a.id !== meta.id);
        const active = current?.meta.id === meta.id;
        const next = active && remaining.length ? await getArea(remaining[0]) : null;
        await transaction(db, 'readwrite', (m, f) => {
          m.delete(meta.id);
          f.delete(meta.id);
        });
        areas = remaining;
        if (active) {
          const visible = !!layer;
          setArea(next);
          if (visible) activate();
        }
        edit();
        list();
      });
      section.append(row);
    }
    el('small').textContent = 'Районы на устройстве · ' + areas.length;
    navigator.storage
      ?.estimate?.()
      .then(({ quota, usage }) => {
        if (quota > usage) el('small').textContent += ' · доступно ≈ ' + size(quota - usage);
      })
      .catch(() => {});
  }
  el('button').onclick = () => panel.close();
  reset.onclick = () => !busy && edit();
  el('.local-load').onclick = () => !busy && pick.click();
  pick.onchange = () =>
    run(async () => {
      const file = pick.files[0];
      if (!file) return;
      pick.value = '';
      message.textContent = 'Чтение схемы…';
      const id = replacing?.id || crypto.randomUUID();
      const area = await readArea(file, name.value.trim() || file.name.slice(0, 64), id);
      if (replacing && !overlaps(replacing.box, area.meta.box))
        fail('Другой участок. Отмените замену и добавьте его отдельно.');
      if (replacing && !confirm('Заменить «' + replacing.name + '» новой схемой?')) {
        edit(replacing);
        return;
      }
      if (replacing?.checksum === area.meta.checksum)
        return fail('Этот файл уже установлен. Карта не изменилась.');
      if (replacing && !overlaps(replacing.box, area.meta.box))
        return fail('Границы районов не пересекаются. Импортируйте как новую карту.');
      if (
        replacing?.date &&
        area.meta.date &&
        area.meta.date < replacing.date &&
        !confirm('Данные старше текущих. Всё равно заменить?')
      )
        return;
      await transaction(db, 'readwrite', (m, f) => {
        f.put(area.features, id);
        m.put(area.meta);
      });
      navigator.storage?.persist?.().catch(() => {});
      areas = [area.meta, ...areas.filter((a) => a.id !== id)];
      if (panel.open) show(area);
      else if (!current || current.meta.id === id) setArea(area);
      notify('Карта сохранена на устройстве');
    });
  async function init() {
    db = await database();
    areas = await transaction(db, 'readonly', (m) => m.getAll());
    if (areas.length) setArea(await getArea(areas.find((a) => a.id === selected()) || areas[0]));
  }
  try {
    await init();
  } catch {
    notify('Не удалось прочитать локальные карты');
  }
  return {
    open() {
      if (!db) return notify('Хранилище карт недоступно');
      if (busy) return notify('Дождитесь сохранения карты');
      close();
      edit();
      list();
      panel.showModal();
    },
    close() {
      if (!panel.open) return false;
      panel.close();
      return true;
    },
    covers: (ll) => !!current && L.latLngBounds(asBounds(current.meta.box)).contains(ll),
    enable,
    disable,
    available: () => !!current,
    name: () => current?.meta.name || '',
  };
}
