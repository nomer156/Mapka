// The sandbox receives viewport parameters only. It has no access to the field database.
const api = document.createElement('script');
api.src = 'https://api-maps.yandex.ru/2.1/?lang=ru_RU&apikey=132c8d93-db07-4ce7-9161-1eb8d1b76798';
const send = (value) => parent.postMessage(value, '*');
api.onerror = () => send('failed');
api.onload = () => window.ymaps?.ready(() => send('ready'));
document.head.append(api);
let state, primary, second, mirror;
function create(type, center, zoom) {
  const surface = document.createElement('div'),
    base = document.createElement('div');
  surface.className = 'surface';
  base.className = 'base';
  base.style.width = innerWidth + 'px';
  base.style.height = innerHeight + 'px';
  surface.append(base);
  document.body.append(surface);
  const map = new window.ymaps.Map(
    base,
    { type, center, zoom, controls: [], behaviors: [] },
    { autoFitToViewport: 'none', yandexMapDisablePoiInteractivity: true },
  );
  return { surface, base, map };
}
function update(layer, type) {
  const { center, angle, zoom } = state;
  const z = Math.min(19, Math.floor(zoom)),
    k = 2 ** (zoom - z);
  layer ??= create(type, center, z);
  const { map, base } = layer;
  const rad = (angle * Math.PI) / 180,
    c = Math.abs(Math.cos(rad)),
    s = Math.abs(Math.sin(rad));
  const w = Math.max(innerWidth, Math.ceil((innerWidth * c + innerHeight * s) / k)),
    h = Math.max(innerHeight, Math.ceil((innerHeight * c + innerWidth * s) / k));
  if (base.offsetWidth !== w || base.offsetHeight !== h) {
    base.style.width = w + 'px';
    base.style.height = h + 'px';
    map.container.fitToViewport();
  }
  if (map.getType() !== type) map.setType(type);
  const previous = layer.position;
  if (!previous || previous[0] !== center[0] || previous[1] !== center[1] || previous[2] !== z) {
    map.setCenter(center, z, { duration: 0, checkZoomRange: false });
    layer.position = [...center, z];
  }
  base.style.transform = 'translate(-50%,-50%) rotate(' + angle + 'deg) scale(' + k + ')';
  // Keep provider credits upright and clickable at all bearings.
  const credits = map.panes.get('copyrights')?.getElement();
  if (credits) {
    credits.style.width = innerWidth + 'px';
    credits.style.transformOrigin = '0 0';
    credits.style.transform =
      'translate(' +
      w / 2 +
      'px,' +
      -h / 2 +
      'px) scale(' +
      1 / k +
      ') rotate(' +
      -angle +
      'deg) translate(' +
      -innerWidth / 2 +
      'px,' +
      innerHeight / 2 +
      'px)';
  }
  return layer;
}
function magnify() {
  mirror?.remove();
  if (!state.lens) return;
  const { x, y, size, scale } = state.lens;
  mirror = document.createElement('div');
  mirror.style.cssText =
    'position:absolute;inset:0;pointer-events:none;clip-path:circle(' +
    (size / 2 - 3) +
    'px at ' +
    x +
    'px ' +
    y +
    'px)';
  for (const { surface } of [primary, second].filter(Boolean)) {
    const copy = surface.cloneNode(true);
    const original = surface.querySelectorAll('canvas');
    copy.querySelectorAll('canvas').forEach((el, i) => {
      if (original[i].width && original[i].height) el.getContext('2d')?.drawImage(original[i], 0, 0);
    });
    copy.style.transform =
      'translate(' + (x - innerWidth / 2) + 'px,' + (y - innerHeight / 2) + 'px) scale(' + scale + ')';
    mirror.append(copy);
  }
  document.body.append(mirror);
}
function draw() {
  if (!state) return;
  try {
    primary = update(
      primary,
      state.mode === 1 ? 'yandex#satellite' : state.mode === 2 ? 'yandex#hybrid' : 'yandex#map',
    );
    primary.surface.style.clipPath = state.mode === 4 ? 'inset(0 0 32px)' : '';
    if (state.mode === 4) {
      second = update(second, 'yandex#satellite');
      const edge = state.split * 100 + '%';
      second.surface.style.clipPath =
        'polygon(' + edge + ' 0,100% 0,100% 100%,0 100%,0 calc(100% - 32px),' + edge + ' calc(100% - 32px))';
    } else if (second) {
      second.map.destroy();
      second.surface.remove();
      second = null;
    }
    magnify();
    send('drawn');
  } catch (error) {
    console.error(error);
    send('failed');
  }
}
window.addEventListener('message', (e) => {
  if (e.source !== parent || !Array.isArray(e.data?.center)) return;
  state = e.data;
  draw();
});
window.addEventListener('resize', draw);
