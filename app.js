import { load, save, validCustom } from './storage.js';
import { tags, names, colors, code, decode, color } from './field.js';
import { createRoutes } from './routes.js';
import { createRecords } from './records.js';
import { setupMaps } from './maps.js';
import { $, escape, show, close, notify, icon, confirmAction } from './ui.js';
import { createPanel } from './panel.js';
import { createStickers } from './stickers.js';
import { createMotion, createReceiver, maxAge } from './movement.js';
import { installRotation } from './rotation.js';
let drawer, stickers;

const L = window.L;
const map = L.map('map', {
  zoomControl: false,
  preferCanvas: true,
  maxZoom: 22,
  minZoom: 2,
  attributionControl: false,
  zoomSnap: 1,
});
installRotation(map);
L.control.attribution({ prefix: false }).addTo(map);
L.control.scale({ imperial: false, maxWidth: 80 }).addTo(map);
let movingPin;
const markers = new Map(),
  motion = createMotion(map),
  ghost = L.layerGroup().addTo(map);
let d,
  records,
  routes,
  offline,
  selected = null,
  moving = false,
  along = false,
  chosen = [],
  tagLock = null,
  gps = null,
  auto = false,
  follow = false;
const receiver = createReceiver({
  accept: fix,
  failed: lost,
  current: () => gps,
  active: () => auto || follow,
});
let pending = 0,
  failed = '',
  track = null,
  lastMove = 0;
const trip = () => d.trips[d.i];
const point = () => trip().p.find((p) => p.id === selected);
// Numeric IDs retain their established order. A single string is the optional custom label.
const customName = () => chosen.find((id) => typeof id === 'string') ?? '';
function tagsChanged() {
  const p = point();
  return code(chosen) !== p.t || customName() !== (p.custom || '');
}
const busy = () => selected !== null || routes.active() || stickers.active();
const center = () => map.getCenter().wrap();
const where = (p) => [p.a, p.b];
const fresh = () => gps && !gps.suspect && Date.now() - gps.time < maxAge(gps.speed);
const past = [],
  future = [];
const api = { trip, commit, show, close, notify, escape };
function statusStore() {
  $('stored').textContent = failed ? '⚠ Не записано' : pending ? 'Запись…' : '✓ На устройстве';
  $('stored').classList.toggle('fail', !!failed);
  $('panel').classList.toggle('write-error', !!failed);
}
function store() {
  if (!d) return;
  pending++;
  statusStore();
  save(d)
    .then(
      () => {
        failed = '';
      },
      (e) => {
        failed = e.message || 'Нет места';
        notify('Не записано. Откройте «Не записано» для копии');
      },
    )
    .finally(() => {
      pending--;
      statusStore();
    });
}
// Точки меняются заменой объекта. История разделяет неизменяемые точки и вложения.
function snapshot(label) {
  return {
    label,
    i: d.i,
    trips: d.trips.map((t) => ({ ...t, p: t.p.slice(), routes: structuredClone(t.routes) })),
  };
}
function commit(label, mutator) {
  const before = snapshot(label);
  mutator();
  past.push(before);
  if (past.length > 50) past.shift();
  future.length = 0;
  if (d.prefs.vibration) navigator.vibrate?.(16);
  refresh();
  store();
}
function replay(from, to) {
  if (routes.active()) return routes.undo();
  if (selected || !from.length) return;
  const prev = from.pop();
  to.push(snapshot(prev.label));
  d.i = prev.i;
  d.trips = prev.trips;
  reset();
  refresh();
  store();
  fit();
  notify((from === past ? 'Отменено: ' : 'Повторено: ') + prev.label);
}
function reset() {
  selected = null;
  moving = false;
  along = false;
  if (tagLock?.tripId !== trip().id) tagLock = null;
  chosen = tagLock?.tags ?? [];
  d.edit = null;
  track = null;
  movingPin = null;
  ghost.clearLayers();
}
function finishEdit() {
  reset();
  refresh();
  store();
}
function requestCancel() {
  if (stickers.active()) return stickers.cancel();
  if (along) {
    along = false;
    chosen = tagLock?.tags ?? [];
    refresh();
    return;
  }
  if (routes.active())
    return confirmAction(
      'Отменить построение?',
      'Новые опоры сохранятся, черновик пути будет убран.',
      'Отменить путь',
      () => routes.cancel(),
    );
  if (!selected) return;
  if (moving || tagsChanged()) {
    confirmAction(
      'Отменить правку?',
      'Сохранённая опора останется без изменений.',
      'Отменить правку',
      finishEdit,
    );
  } else finishEdit();
}
function draftEdit() {
  d.edit = selected ? { id: selected, chosen: [...chosen], moving, ll: whereFromMap() } : null;
}
function whereFromMap() {
  const c = center();
  return [c.lat, c.lng];
}
function fit() {
  follow = false;
  const pts = [...trip().p, ...(trip().stickers || [])];
  if (pts.length) map.fitBounds(pts.map(where), { maxZoom: 19, padding: [32, 32], animate: false });
}
function select(id) {
  if (stickers.active()) return;
  if (routes.active()) return routes.tap(id);
  if (selected && (moving || tagsChanged())) return requestCancel();
  selected = id;
  auto = follow = false;
  const p = point();
  chosen = decode(p.t);
  if (p.custom) chosen.push(p.custom);
  map.setView(where(p), Math.max(map.getZoom(), 18), { animate: false });
  draftEdit();
  refresh();
  store();
}
function renderPoints() {
  const keep = new Set();
  const bounds = map.getBounds().pad(0.3);
  for (const p of trip().p) {
    const active = p.id === selected;
    if (!active && !bounds.contains(where(p))) continue;
    keep.add(p.id);
    let pin = markers.get(p.id);
    const style = {
      weight: active ? 4 : 2,
      color: active ? '#12333b' : 'white',
      fillColor: color(p.t),
      fillOpacity: active && moving ? 0.27 : 1,
    };
    if (!pin) {
      pin = L.circleMarker(where(p), { bubblingMouseEvents: false, radius: 9, ...style })
        .on('click', () => select(p.id))
        .addTo(map);
      markers.set(p.id, pin);
    }
    const key = p.t + active + moving;
    if (pin.key !== key) {
      pin.setRadius(active ? 13 : 9);
      pin.setStyle(style);
      pin.key = key;
    }
    if (!pin.getLatLng().equals(where(p))) pin.setLatLng(where(p));
  }
  for (const [id, pin] of markers)
    if (!keep.has(id)) {
      pin.remove();
      markers.delete(id);
    }
}
function preview() {
  if (!moving) return;
  const p = point(),
    c = center();
  if (!track)
    track = L.polyline([where(p), c], {
      interactive: false,
      color: '#123f47',
      dashArray: '5 6',
      weight: 2,
    }).addTo(ghost);
  if (!movingPin)
    movingPin = L.circleMarker(c, {
      interactive: false,
      radius: 12,
      color: '#fff',
      weight: 3,
      fillColor: color(p.t),
      fillOpacity: 1,
    }).addTo(ghost);
  movingPin.setLatLng(c);
  track.setLatLngs([where(p), c]);
  routes.preview(p.id, c);
  $('summary').textContent = 'Смещение · ' + map.distance(where(p), c).toFixed(1) + ' м';
}
function status() {
  const c = center();
  $('position').textContent = auto
    ? fresh()
      ? 'GPS ±' + Math.ceil(gps.r) + ' м'
      : !receiver.running()
        ? 'Нет GPS · повторить'
        : 'Ожидание GPS…'
    : c.lat.toFixed(6) + ', ' + c.lng.toFixed(6);
  if (auto && gps?.suspect) $('position').textContent = 'Скачок GPS · жду';
  else if (auto && gps) {
    const age = Math.max(0, Date.now() - gps.time);
    const info = [
      gps.speed != null && age < 1000 ? Math.round(gps.speed * 3.6) + ' км/ч' : '',
      age >= 1000 ? (age / 1000).toFixed(1) + ' с назад' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (info) $('position').textContent += '\n' + info;
  }
  $('position').classList.toggle('stale', !!(auto && gps && !fresh()));
  if (stickers?.active()) $('summary').textContent = stickers.name() + ' · Подведите карту';
  else if (routes?.active()) $('summary').textContent = routes.status();
  else if (selected && !moving)
    $('summary').textContent =
      (customName() ? customName() + ' · ' : '') +
      point().src +
      ' · ' +
      (point().at
        ? new Date(point().at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
        : 'Опора');
  if (moving) preview();
}
function panel() {
  const sticker = stickers.active();
  const route = routes.active(),
    edit = !!selected;
  $('folder').firstElementChild.textContent = trip().name;
  $('list').querySelector('span').textContent = trip().p.length;
  $('stickers').hidden = sticker || edit || route;
  $('modes').hidden = sticker || edit || (route && !along);
  $('context').hidden = !sticker && !edit && !route;
  $('route').hidden = along;
  $('tags').hidden = $('actions').hidden = sticker || moving || (route && !along);
  $('routeActions').hidden = !route || along;
  $('move').hidden = $('remove').hidden = !edit || moving;
  const adding = !sticker && !edit && (!route || along);
  drawer.update(adding && !route, chosen, adding, adding && !!tagLock);
  $('manual').setAttribute('aria-pressed', !auto);
  $('gps').setAttribute('aria-pressed', auto);
  $('undo').disabled = sticker || edit || (!route && !past.length);
  $('redo').disabled = sticker || edit || route || !future.length;
  $('cross').hidden = sticker || auto || (edit && !moving) || (route && !along);
  $('cross').classList.toggle('moving', moving);
  $('move').disabled = $('apply').disabled = !chosen.length;
  $('apply').innerHTML = edit || drawer.compact() ? icon('check') : icon('plus') + 'Добавить';
  $('apply').setAttribute('aria-label', edit ? 'Сохранить опору' : 'Добавить опору');
  $('acceptMove').hidden = !moving && !sticker;
  $('acceptMove').setAttribute('aria-label', sticker ? 'Поставить стикер' : 'Подтвердить перенос');
  $('tagStatus').textContent = routes.status() && !route ? routes.status() : '';
  $('tagStatus').hidden = !$('tagStatus').textContent;
  const custom = customName();
  $('customPole').textContent = custom || 'Своя';
  $('customPole').title = custom || 'Своё название опоры';
  $('customPole').setAttribute('aria-pressed', !!custom);
  tags.forEach((_, i) => $('tag' + i).setAttribute('aria-pressed', chosen.includes(i)));
  status();
}
function refresh() {
  if (routes.active()) follow = false;
  routes.draw();
  stickers.draw();
  renderPoints();
  panel();
}
function toggleTagLock() {
  if (selected || !chosen.length || stickers.active() || (routes.active() && !along)) return;
  if (tagLock) {
    tagLock = null;
    chosen = [];
    notify('Фиксация снята');
  } else {
    tagLock = { tripId: trip().id, tags: [...chosen] };
    notify('Закреплено: ' + chosen.map((i) => (typeof i === 'string' ? i : names[i])).join(' · '));
  }
  if (d.prefs.vibration) navigator.vibrate?.(20);
  panel();
}
function changeTags(value) {
  chosen = value;
  if (selected) {
    draftEdit();
    store();
  }
  panel();
}
function editCustom() {
  if (!selected && tagLock) return notify('Сначала снимите фиксацию нажатием на замок');
  const box = show(
    'Своя опора',
    `<form class="stack">
    <input required maxlength="48" aria-label="Название опоры" placeholder="Например, Анкерная">
    <small>Начните с буквы или цифры. Название попадёт в TXT перед выбранными тегами.</small>
    <button class="primary">Выбрать</button>
    <button type="button" data-clear>Убрать название</button>
    <div class="stack" data-recent></div>
  </form>`,
  );
  const input = box.querySelector('input');
  input.value = customName();
  const apply = (name) => {
    close();
    const ids = chosen.filter(Number.isInteger);
    changeTags(name ? [...ids, name] : ids);
  };
  const clear = box.querySelector('[data-clear]');
  clear.hidden = !input.value;
  clear.onclick = () => apply('');
  box.querySelector('form').onsubmit = (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!validCustom(name)) return notify('Проверьте название. Пример — Анкерная 10 кВ');
    apply(name);
  };
  const recent = new Set();
  const points = trip().p;
  for (let i = points.length - 1; i >= 0 && recent.size < 5; i--) {
    const name = points[i].custom;
    if (!name || recent.has(name)) continue;
    recent.add(name);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.onclick = () => apply(name);
    box.querySelector('[data-recent]').append(button);
  }
  input.focus();
}
function initControls() {
  $('customPole').onclick = editCustom;
  $('context').insertAdjacentHTML(
    'beforeend',
    '<button id="acceptMove" class="primary iconOnly" aria-label="Подтвердить перенос">' +
      icon('check') +
      '</button>',
  );
  $('modes').insertAdjacentHTML('afterend', '<small id="tagStatus" hidden></small>');
  tags.forEach((tag, i) => {
    const btn = document.createElement('button');
    btn.id = 'tag' + i;
    btn.textContent = names[i];
    btn.title = tag;
    btn.style.setProperty('--tag', colors[i]);
    btn.onclick = () => {
      if (!selected && tagLock) return notify('Сначала снимите фиксацию нажатием на замок');
      changeTags(chosen.includes(i) ? chosen.filter((k) => k !== i) : [...chosen, i]);
    };
    $('tags').append(btn);
  });
  $('tags').append($('reset'));
  $('reset').onclick = () => (!selected && tagLock ? toggleTagLock() : changeTags([]));
  $('cancel').onclick = requestCancel;
  $('apply').onclick = submit;
  $('stickers').onclick = stickers.open;
  $('acceptMove').onclick = () => (stickers.active() ? stickers.finish() : submit());
  $('move').onclick = () => {
    if (!chosen.length) return notify('Выберите теги перед переносом');
    moving = true;
    auto = follow = false;
    map.setView(where(point()), map.getZoom(), { animate: false });
    draftEdit();
    refresh();
    store();
    notify('Двигайте карту под прицелом');
  };
  $('remove').onclick = removePoint;
  $('undo').onclick = () => replay(past, future);
  $('redo').onclick = () => replay(future, past);
  $('route').onclick = () => {
    follow = false;
    routes.list();
  };
  $('stepBack').onclick = () => routes.undo();
  $('finish').onclick = () => routes.finish();
  $('addAlong').onclick = () => {
    along = true;
    panel();
  };
  $('manual').onclick = () => {
    auto = follow = false;
    panel();
  };
  $('gps').onclick = () => {
    auto = follow = true;
    locate();
    panel();
  };
  $('locate').onclick = () => {
    follow = true;
    locate();
  };
  $('position').onclick = () => (auto && !fresh() ? locate() : coordinates());
  $('plus').onclick = () => map.zoomIn();
  $('minus').onclick = () => map.zoomOut();
  $('fit').onclick = fit;
  $('stored').onclick = () => {
    if (!failed) {
      return notify(
        pending ? 'Сохраняем изменения…' : 'Выезд сохранён в этом браузере. Копии — в меню папок.',
      );
    }
    const box = show(
      'Ошибка записи',
      '<p>' + escape(failed) + '</p><button>Повторить</button><button class="primary">Скачать копию</button>',
    );
    box.querySelector('button').onclick = () => {
      close();
      store();
    };
    box.querySelector('.primary').onclick = records.files;
  };
  for (const [id, fn] of Object.entries({
    folder: records.folders,
    list: records.list,
    settings,
    txt: records.output,
  })) {
    $(id).onclick = () => (busy() ? notify('Сначала завершите правку или путь') : fn());
  }
}
function replacePoint(patch) {
  const i = trip().p.findIndex((p) => p.id === selected);
  trip().p[i] = { ...trip().p[i], ...patch };
}
function removePoint() {
  const refs = trip().routes.filter((r) => r.ids.includes(selected));
  const next = trip()
    .routes.map((r) => {
      const ids = r.ids.filter((id) => id !== selected).filter((id, i, arr) => !i || id !== arr[i - 1]);
      return { ...r, ids };
    })
    .filter((r) => r.ids.length >= 2);
  const msg = refs.length
    ? 'Затронуто путей: ' +
      refs.length +
      '. Соседние опоры соединятся напрямую. Удалится путей: ' +
      (trip().routes.length - next.length) +
      '.'
    : 'Действие можно отменить стрелкой назад.';
  confirmAction('Удалить опору?', msg, 'Удалить', () =>
    commit('Удаление опоры', () => {
      trip().p = trip().p.filter((p) => p.id !== selected);
      trip().routes = next;
      reset();
    }),
  );
}
function submit() {
  const t = code(chosen);
  const custom = customName();
  if (!t && !custom) return;
  const c = center();
  if (selected && moving && trip().p.some((q) => q.id !== selected && map.distance(where(q), c) < 2)) {
    return confirmAction(
      'Рядом другая опора',
      'Расстояние меньше двух метров. Перенести в эту точку?',
      'Перенести',
      () =>
        commit('Перенос', () => {
          replacePoint({ a: c.lat, b: c.lng, src: 'Карта', t, custom });
          reset();
        }),
    );
  }
  if (selected)
    return commit(moving ? 'Перенос' : 'Правка опоры', () => {
      replacePoint(moving ? { a: c.lat, b: c.lng, src: 'Карта', t, custom } : { t, custom });
      reset();
    });
  if (auto && !fresh()) {
    locate();
    return notify('Дождитесь свежего сигнала GPS');
  }
  const [a, b] = auto ? gps.ll : [c.lat, c.lng];
  const p = {
    id: crypto.randomUUID(),
    a,
    b,
    t,
    ...(custom ? { custom } : {}),
    at: Date.now(),
    src: auto ? 'GPS ±' + Math.ceil(gps.r) + ' м' : 'Карта',
    author: d.prefs.author || '',
  };
  const validFor = auto ? maxAge(gps.speed) : 0;
  function add() {
    close();
    if (auto && Date.now() - p.atGps >= validFor) return notify('Координаты устарели. Повторите добавление');
    delete p.atGps;
    commit('Добавление опоры', () => {
      trip().p.push(p);
      chosen = tagLock?.tags ?? [];
    });
    if (along) {
      along = false;
      routes.tap(p.id);
      panel();
    }
    notify('Опора добавлена');
  }
  if (auto) p.atGps = gps.time;
  const near = trip().p.find((q) => map.distance([a, b], where(q)) < 2);
  if (!near && (!auto || gps.r <= 10)) return add();
  const box = show(
    'Проверить точку',
    (near
      ? '<p>Ближе 2 м уже есть опора.</p><button id="existing">' +
        (along ? 'Включить её в путь' : 'Открыть опору') +
        '</button>'
      : '') +
      (auto && gps.r > 10 ? '<p>Погрешность GPS ±' + Math.ceil(gps.r) + ' м</p>' : '') +
      '<button class="primary">Добавить отдельно</button>',
  );
  if (near)
    $('existing').onclick = () => {
      close();
      along = false;
      select(near.id);
      panel();
    };
  box.querySelector('.primary').onclick = add;
}

function coordinates() {
  const root = show(
    'Координаты WGS84',
    '<small>Широта, долгота. Для GPS разрешите точное местоположение в настройках сайта.</small><input aria-label="Координаты"><button class="primary">Перейти к точке</button><button id="retry">Повторить GPS</button>',
  );
  const input = root.querySelector('input');
  if (gps) {
    const info = document.createElement('small');
    info.textContent =
      'GPS ±' +
      Math.ceil(gps.r) +
      ' м · возраст ' +
      (Math.max(0, Date.now() - gps.time) / 1000).toFixed(1) +
      ' с' +
      (gps.interval ? ' · интервал ' + (gps.interval / 1000).toFixed(2) + ' с' : '');
    input.before(info);
  }
  input.value = whereFromMap()
    .map((x) => x.toFixed(7))
    .join(', ');
  root.querySelector('.primary').onclick = () => {
    const text = input.value.trim(),
      v = text.split(/[;,\s]+/).map(Number);
    if (
      v.length !== 2 ||
      !v.every(Number.isFinite) ||
      Math.abs(v[0]) > 85 ||
      Math.abs(v[1]) > 180 ||
      /^[,;]|[,;]$/.test(text)
    )
      return notify('Нужны широта и долгота через запятую');
    close();
    auto = follow = false;
    map.setView(v, 19, { animate: false });
    panel();
  };
  $('retry').onclick = () => {
    close();
    locate();
  };
}
function fix(a, b, r, time = Date.now(), heading = null, speed = null) {
  if (
    ![a, b, r, time].every(Number.isFinite) ||
    Math.abs(a) > 85 ||
    Math.abs(b) > 180 ||
    r < 0 ||
    time > Date.now() + 500 ||
    Date.now() - time >= 10000 ||
    (gps && time <= (gps.suspect?.time ?? gps.time))
  )
    return;
  const interval = gps ? time - gps.time : 0;
  if (!Number.isFinite(speed) || speed < 0) speed = null;
  // A single impossible displacement must not move the camera or become a pole.
  // Wait for a second reading near the new position before accepting a relocation.
  if (gps && interval < 3500) {
    const distance = map.distance(gps.ll, [a, b]);
    const v = speed !== null && gps.speed !== null ? Math.max(gps.speed, speed) + 3 : 65;
    if (
      distance > (v * interval) / 1000 + gps.r + r + 2 &&
      (!gps.suspect ||
        map.distance(gps.suspect.ll, [a, b]) > (v * (time - gps.suspect.time)) / 1000 + gps.suspect.r + r + 2)
    ) {
      gps.suspect = { ll: [a, b], time, r };
      status();
      return;
    }
  }
  gps = { ll: [a, b], r, time, heading, speed, interval };
  motion.display(gps, follow && !moving, interval);
  if (follow && !moving) follow = auto;
  status();
}
function lost(temporary = false) {
  gps = null;
  motion.reset();
  if (temporary !== true) {
    receiver.stop();
    follow = false;
  }
  status();
  notify(
    temporary === true
      ? 'Сигнал пропал. GPS продолжает поиск'
      : 'Нет GPS. Повторите поиск или выберите «По центру»',
  );
}
function locate() {
  if (moving || stickers.active()) return notify('Перемещайте карту вручную');
  if (fresh() && follow) {
    motion.display(gps, true, 0);
    follow = auto;
  }
  if (window.Field?.gps) return window.Field.gps();
  if (receiver.running()) receiver.probe(true);
  else receiver.start();
}
function settings() {
  const root = show(
    'Mapka · 2.4.1',
    '<button id="files">Копии и восстановление</button><button id="stats">Статистика выезда</button><button id="regions">Офлайн-карты</button><label>Тема<select id="theme"><option value="light">Светлая</option><option value="dark">Тёмная</option><option value="contrast">Контрастная</option></select></label><label>Исполнитель<input maxlength="60" id="author" placeholder="Для новых опор"></label>' +
      (navigator.vibrate ? '<label><input type="checkbox" id="vibrate">Вибрация при изменении</label>' : '') +
      '<small>Удерживайте карту в режиме «По центру» для увеличения. Перед очисткой браузера скачайте копию выезда. TXT содержит только опоры.</small><small id="quota"></small><small id="shellStatus"></small><button id="fullscreen">На весь экран</button><button id="updateShell">Проверить обновления</button>',
  );
  $('fullscreen').hidden = !document.fullscreenEnabled || matchMedia('(display-mode: fullscreen)').matches;
  $('fullscreen').textContent = document.fullscreenElement ? 'Выйти из полного экрана' : 'На весь экран';
  $('fullscreen').onclick = async () => {
    close();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      notify('Браузер не разрешил полный экран');
    }
  };
  $('updateShell').onclick = () => {
    if (failed || pending) return notify('Сначала завершите сохранение выезда');
    if (!navigator.onLine) return notify('Проверка обновлений доступна при подключении к сети');
    location.replace('./start.html');
  };
  $('files').onclick = records.files;
  $('stats').onclick = records.stats;
  $('regions').hidden = !offline;
  $('regions').onclick = () => offline.open();
  $('theme').value = d.prefs.theme || 'light';
  $('theme').onchange = (e) => {
    document.documentElement.dataset.theme = d.prefs.theme = e.target.value;
    store();
  };
  $('author').value = d.prefs.author || '';
  $('author').oninput = (e) => {
    d.prefs.author = e.target.value.trim();
    store();
  };
  if ($('vibrate')) {
    $('vibrate').checked = !!d.prefs.vibration;
    $('vibrate').onchange = (e) => {
      d.prefs.vibration = e.target.checked;
      store();
    };
  }
  $('shellStatus').textContent = navigator.serviceWorker?.controller
    ? 'Оболочка под управлением офлайн-кэша'
    : 'Офлайн-запуск ещё не подтверждён';
  const quota = root.querySelector('#quota');
  navigator.storage
    ?.estimate?.()
    .then(({ usage, quota: total }) => {
      quota.textContent =
        'Данные сайта: ' +
        Math.ceil(usage / 1048576) +
        ' МБ. Доступно по квоте: ' +
        Math.floor((total - usage) / 1048576) +
        ' МБ';
    })
    .catch(() => {});
}
function installBack() {
  function back() {
    if (offline?.close() || close()) return true;
    if (busy()) {
      requestCancel();
      return true;
    }
    return false;
  }
  Object.assign(window, { fix, lost, back });
  const guard = () => {
    if ((busy() || ($('sheet').open && !$('leave'))) && !history.state?.mapka)
      history.pushState({ mapka: true }, '');
  };
  // Reserve one same-document entry only after a real interaction.
  document.addEventListener(
    'pointerdown',
    () => {
      if (!history.state?.mapka) history.pushState({ mapka: true }, '');
    },
    { once: true },
  );
  new MutationObserver(guard).observe($('sheet'), { attributes: true, attributeFilter: ['open'] });
  new MutationObserver(guard).observe($('context'), { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('popstate', () => {
    if (back()) return guard();
    if (history.state?.mapka || !document.hasFocus()) return;
    const prompt = show(
      'Выйти из Mapka?',
      failed || pending
        ? '<p>Есть неподтверждённая запись. Вернитесь и сохраните копию.</p><button class="primary">Вернуться</button>'
        : '<p>Выезд останется на устройстве. Повторный жест «Назад» вернёт на предыдущую страницу.</p><button class="primary">Остаться</button><button id="leave">Выйти</button>',
    );
    prompt.querySelector('.primary').onclick = close;
    if ($('leave'))
      $('leave').onclick = () => {
        close();
        if (history.length > 2) history.back();
        else notify('Выезд сохранён. Можно закрыть приложение.');
      };
  });
  window.addEventListener('beforeunload', (event) => {
    if (pending || failed || moving || routes.active() || (selected && tagsChanged())) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
}
async function boot() {
  d = await load();
  document.documentElement.dataset.theme = d.prefs.theme || 'light';
  let pos = d.prefs.camera;
  try {
    const cam = JSON.parse(sessionStorage.getItem('Mapka.camera'));
    if (cam?.id === trip().id) pos = cam.pos;
  } catch {
    /* Use the saved view. */
  }
  map.setView(pos?.slice(0, 2) || [55.68, 37.27], pos?.[2] || 12);
  stickers = createStickers({
    ...api,
    map,
    prefs: d.prefs,
    store,
    refresh,
    blocked: () => !!selected || routes.active(),
    stopFollow: () => {
      follow = auto = false;
    },
  });
  routes = createRoutes({
    ...api,
    map,
    refresh,
    blocked: () => !!selected || stickers.active(),
    dialogOpen: () => $('sheet').open,
    draft: () => d.draft,
    saveDraft: (value, persist = true) => {
      d.draft = value;
      if (persist) store();
    },
  });
  records = createRecords({ ...api, get: () => d, select, fit, reset, routeLength: routes.length });
  initControls();
  delete d.prefs.lock;
  delete d.prefs.sets;
  drawer = createPanel(map, d.prefs, store, panel, toggleTagLock);
  statusStore();
  if (!pos) fit();
  installBack();
  refresh();
  map.on('dragstart', () => {
    follow = false;
  });
  map.on('click', () => {
    if (selected && !moving && !$('sheet').open) requestCancel();
  });
  map.on('move', () => {
    if (!lastMove)
      lastMove = requestAnimationFrame(() => {
        lastMove = 0;
        status();
      });
  });
  map.on('moveend', () => {
    renderPoints();
    d.prefs.camera = [...whereFromMap(), map.getZoom()];
    if (moving) {
      draftEdit();
      store();
    }
    // Camera movement alone should not rewrite all trips or claim the database revision.
    try {
      sessionStorage.setItem('Mapka.camera', JSON.stringify({ id: trip().id, pos: d.prefs.camera }));
    } catch {
      /* Keep the last saved view. */
    }
  });
  if (window.ResizeObserver)
    new ResizeObserver(() => map.invalidateSize({ pan: true, animate: false })).observe($('map'));
  offline = await setupMaps({
    map,
    show,
    close,
    notify,
    prefs: () => d.prefs,
    store,
    canZoom: () => !stickers.active() && (moving || (!auto && (!routes.active() || along))),
  });
  setInterval(() => {
    if (!auto || document.hidden) return;
    receiver.probe();
    if (gps && Date.now() - gps.time >= 950) status();
  }, 300);
  if (d.draft || d.edit) {
    const box = show(
      'Продолжить работу?',
      '<p>Остался черновик ' +
        (d.draft ? 'пути' : 'правки опоры') +
        '.</p><button class="primary">Продолжить</button><button class="danger">Убрать черновик</button>',
    );
    const resume = () => {
      close();
      if (d.draft) {
        if (!routes.resume()) {
          d.draft = null;
          store();
        }
      } else if (d.edit && trip().p.some((p) => p.id === d.edit.id)) {
        selected = d.edit.id;
        chosen = d.edit.chosen;
        moving = d.edit.moving;
        map.setView(d.edit.ll, map.getZoom(), { animate: false });
        refresh();
      }
    };
    box.querySelector('.primary').onclick = resume;
    $('sheet').addEventListener(
      'close',
      () => {
        if ((d.draft || d.edit) && !busy()) resume();
      },
      { once: true },
    );
    box.querySelector('.danger').onclick = () => {
      d.draft = null;
      d.edit = null;
      close();
      store();
    };
  }
}
boot().catch((error) => {
  console.error(error);
  $('stored').textContent = 'Ошибка запуска';
  show(
    'Не удалось открыть выезд',
    '<p>' +
      escape(error.message) +
      '</p><p>Не очищайте данные сайта. Проверьте свободное место и доступ к хранилищу.</p><button id="reload">Повторить</button>',
  );
  $('reload').onclick = () => location.reload();
});
if ('serviceWorker' in navigator)
  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .then((registration) => {
      if (navigator.serviceWorker.controller)
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (navigator.serviceWorker.controller) notify('Версия карты обновлена. Откройте Mapka заново');
        });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && navigator.onLine) registration.update().catch(() => {});
      });
    })
    .catch(() => notify('Офлайн-запуск недоступен'));
