export function setupMaps({ map, show, close, notify, prefs, store, canZoom }) {
  const $ = (id) => document.getElementById(id);
  const names = { 0: 'Схема', 1: 'Спутник', 2: 'Гибрид', 4: 'Сравнение' };
  const root = $('map'),
    view = root.parentElement,
    slider = document.createElement('input');
  slider.type = 'range';
  slider.value = 50;
  slider.className = 'split';
  slider.setAttribute('aria-label', 'Разделитель схемы и снимка');
  root.after(slider);
  let current = Object.hasOwn(names, prefs().layer) ? Number(prefs().layer) : 0;
  let frame,
    ready = false,
    timeout,
    lens = null;
  function sync() {
    if (!ready) return;
    root.style.clipPath =
      'inset(0 0 ' + (Math.max(0, (root.clientHeight - view.clientHeight) / 2) + 32) + 'px 0)';
    const center = map.getCenter();
    frame.contentWindow.postMessage(
      {
        mode: current,
        center: [center.lat, center.lng],
        zoom: map.getZoom(),
        angle: parseFloat(root.style.getPropertyValue('--map-bearing')) || 0,
        split: slider.value / 100,
        lens,
      },
      '*',
    );
  }
  function stop() {
    clearTimeout(timeout);
    ready = false;
    root.style.clipPath = '';
    frame?.remove();
    frame = null;
    view.classList.remove('online-map');
    $('net').hidden = false;
    $('net').textContent = navigator.onLine ? 'Повторить' : 'Без сети · сетка';
    slider.hidden = true;
  }
  function start() {
    stop();
    if (!navigator.onLine) return;
    $('net').hidden = true;
    frame = document.createElement('iframe');
    frame.className = 'basemap';
    frame.title = 'Яндекс Карты';
    frame.sandbox = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
    frame.src = './yandex.html';
    root.before(frame);
    timeout = setTimeout(stop, 15000);
  }
  window.addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow) return;
    if (e.data === 'failed') return stop();
    if (e.data === 'ready') {
      ready = true;
      sync();
    }
    if (e.data === 'drawn') {
      clearTimeout(timeout);
      view.classList.add('online-map');
      slider.hidden = current !== 4;
    }
  });
  slider.oninput = sync;
  let pending = false;
  map.on('move zoom resize rotate', () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      sync();
    });
  });
  $('net').onclick = start;
  $('layers').textContent = names[current];
  $('layers').onclick = () => {
    const menu = show(
      'Яндекс Карты',
      Object.entries(names)
        .map(
          ([id, name]) =>
            '<button data-base="' + id + '" aria-pressed="' + (+id === current) + '">' + name + '</button>',
        )
        .join('') +
        '<small>Сравнение — схема слева, спутник справа. Передвигайте разделитель внизу карты. Без сети доступна работа на сетке.</small>',
    );
    menu.querySelectorAll('[data-base]').forEach(
      (button) =>
        (button.onclick = () => {
          current = +button.dataset.base;
          prefs().layer = current;
          store();
          close();
          $('layers').textContent = names[current];
          slider.hidden = !ready || current !== 4;
          if (frame) sync();
          else start();
        }),
    );
  };
  window.addEventListener('online', start);
  window.addEventListener('offline', () => {
    stop();
    notify('Без сети. Опоры сохраняются на устройстве');
  });
  start();
  installLens(map, canZoom, (value) => {
    lens = value;
    sync();
  });
}

function installLens(map, canZoom, magnify) {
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
    const rect = root.parentElement.getBoundingClientRect(),
      size = Math.min(142, rect.height * 0.66);
    lens.style.width = lens.style.height = size + 'px';
    lens.style.top = Math.max(size / 2 + 5, rect.height / 2 - 115) + 'px';
    lens.style.left = (rect.height < 350 ? rect.width - size / 2 - 12 : rect.width / 2) + 'px';
    const pane = map.getPane('mapPane');
    const bearing = root.style.getPropertyValue('--map-bearing') || '0deg';
    magnify({ size, x: parseFloat(lens.style.left), y: parseFloat(lens.style.top), scale });
    const clip = document.createElement('div');
    clip.style.cssText = 'position:absolute;inset:0;transform:scale(' + scale + ')';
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
      // A rotated DOMRect is the bounding box, not the original texture size.
      const left = b.left + b.width / 2 - centerX + size / 2 - 4;
      const top = b.top + b.height / 2 - centerY + size / 2 - 4;
      Object.assign(clone.style, {
        position: 'absolute',
        maxWidth: 'none',
        left: left + 'px',
        top: top + 'px',
        width: el.clientWidth + 'px',
        height: el.clientHeight + 'px',
        transform: 'translate(-50%, -50%) rotate(' + bearing + ')',
      });
      clip.append(clone);
    }
    lens.replaceChildren(clip);
  }
  function hide() {
    clearTimeout(timer);
    if (visible) magnify(null);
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
