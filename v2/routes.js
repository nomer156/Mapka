// Маршрут хранит порядок опор. Координаты всегда принадлежат опорам.
const palette = ['#007970', '#af3182', '#3454d1', '#c35800', '#7145b4'];
const colorOf = (route) => (/^#[0-9a-f]{6}$/i.test(route.color) ? route.color : palette[0]);
const meters = (value) => value.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' м';
const valid = (ids) => ids.length >= 2 && ids.every((id, i) => !i || id !== ids[i - 1]);
const prefsKey = 'Mapka.routeDisplay.v2';

export function createRoutes({
  map,
  trip,
  commit,
  show,
  close,
  notify,
  escape,
  refresh,
  draft,
  saveDraft,
  blocked = () => false,
  dialogOpen = () => false,
}) {
  const L = window.L;
  const pane = 'fieldRoutes';
  map.createPane(pane).style.zIndex = '390';
  const renderer = L.canvas({ pane, padding: 0.3 }).addTo(map);
  const group = L.layerGroup().addTo(map);
  const display = { off: false, folders: {}, labels: false };
  try {
    Object.assign(display, JSON.parse(localStorage.getItem(prefsKey)));
  } catch {}
  let quick = false;
  let work = null;
  let points = new Map();
  const lines = new Map();
  const attached = new Map();
  const routes = () => trip().routes;
  const coords = (ids) => ids.map((id) => points.get(id));
  const length = (route) => {
    const ll = coords(route.ids);
    return ll.reduce((m, p, i) => (i && p && ll[i - 1] ? m + p.distanceTo(ll[i - 1]) : m), 0);
  };
  const summary = (r) =>
    `Опор: ${r.ids.length} · Пролётов: ${Math.max(0, r.ids.length - 1)} · ${meters(length(r))}`;
  const hidden = () => display.off || display.folders[trip().id];
  function remember() {
    try {
      localStorage.setItem(prefsKey, JSON.stringify(display));
    } catch {
      notify('Настройки видимости действуют до перезагрузки');
    }
  }
  function reveal() {
    display.off = false;
    delete display.folders[trip().id];
    remember();
  }

  function addLabel(entry, index) {
    const a = entry.ll[index - 1],
      b = entry.ll[index];
    const center = map.unproject(map.project(a).add(map.project(b)).divideBy(2));
    const text = meters(a.distanceTo(b));
    const old = entry.labels[index];
    if (old) {
      old.setLatLng(center);
      if (old.getElement()) old.getElement().textContent = text;
    } else {
      entry.labels[index] = L.marker(center, {
        pane,
        interactive: false,
        keyboard: false,
        icon: L.divIcon({ className: 'rt-distance', html: text, iconSize: null }),
      }).addTo(group);
    }
  }

  function paint(route, pending = false) {
    const ll = coords(route.ids);
    if (!ll.length || ll.some((p) => !p)) return;
    const base = { pane, renderer, interactive: false, bubblingMouseEvents: false, smoothFactor: 0 };
    const stroke = (weight, color, extra) =>
      L.polyline(ll, { ...base, weight, color, ...extra }).addTo(group);
    const paths = [
      stroke(8, '#fff', { opacity: 0.92 }),
      stroke(4, colorOf(route), { dashArray: pending ? '9 6' : null }),
    ];
    if (pending) {
      const cursor = work.at === 0 && work.base.length ? 0 : work.at + work.added.length - 1;
      L.circleMarker(ll[cursor], {
        ...base,
        color: '#062b27',
        weight: 3,
        radius: 13,
        fillColor: '#73ffcd',
        fillOpacity: 0.35,
      }).addTo(group);
    } else if (!work) {
      const hit = stroke(26, '#000', { interactive: true, opacity: 0 });
      hit.on('click', (e) => pick(route, e.layerPoint));
      paths.push(hit);
    }
    const entry = { route, ll, paths, labels: [] };
    lines.set(route.id, entry);
    route.ids.forEach((id, i) => {
      if (!attached.has(id)) attached.set(id, new Map());
      const refs = attached.get(id);
      if (!refs.has(entry)) refs.set(entry, []);
      refs.get(entry).push(i);
      if (i && display.labels) addLabel(entry, i);
    });
  }

  function draw() {
    group.clearLayers();
    lines.clear();
    attached.clear();
    points = new Map(trip().p.map((p) => [p.id, L.latLng(p.a, p.b)]));
    if (work && work.tripId !== trip().id) work = null;
    if (!hidden()) {
      for (const r of routes()) if (!r.hidden && r.id !== work?.id) paint(r);
    }
    if (work) paint(current(), true);
  }

  // Движение прицела меняет только нарисованные смежные линии.
  function preview(id, latlng) {
    for (const [entry, indices] of attached.get(id) || []) {
      for (const i of indices) entry.ll[i] = latlng ? L.latLng(latlng) : points.get(id);
      for (const path of entry.paths) path.setLatLngs(entry.ll);
      if (display.labels) {
        for (const i of indices) {
          if (i) addLabel(entry, i);
          if (i + 1 < entry.ll.length) addLabel(entry, i + 1);
        }
      }
    }
  }

  // Верхний Canvas опор может перехватить касание, тогда проверяем событие карты.
  map.on('click', (event) => {
    if (!work && lines.size && !blocked()) pick(null, event.layerPoint);
  });

  function pick(route, at) {
    // A sticker may already have handled this map tap. Menu commands still need start() and list().
    if (work || blocked() || dialogOpen()) return;
    const choices = [];
    for (const item of lines.values()) {
      const nearest = item.paths[0].closestLayerPoint(at);
      if (route === item.route || (nearest && nearest.distance <= 13)) choices.push(item.route);
    }
    if (!choices.length) return;
    const choose = (r) => (quick ? toggle(r) : detail(r));
    if (choices.length === 1) return choose(choices[0]);
    const root = show(quick ? 'Что скрыть?' : 'Выберите путь', choices.map(card).join(''));
    root.querySelectorAll('.rt-card').forEach((el, i) => (el.onclick = () => choose(choices[i])));
  }

  function current() {
    const { base, added, at } = work;
    const middle = at === 0 && base.length ? [...added].reverse() : added;
    return { ...work, ids: [...base.slice(0, at), ...middle, ...base.slice(at)] };
  }
  function update() {
    saveDraft(work && { ...work, base: [...work.base], added: [...work.added] });
    refresh();
  }
  function start(route = null, at = route?.ids?.length || 0) {
    if (work || blocked()) return false;
    const r = route?.ids ? route : null;
    close();
    quick = false;
    work = {
      tripId: trip().id,
      id: r?.id || crypto.randomUUID(),
      base: r ? [...r.ids] : [],
      added: [],
      at,
      name:
        r?.name ||
        'Путь ' +
          new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      color: r ? colorOf(r) : palette[routes().length % palette.length],
    };
    update();
    return true;
  }
  function resume() {
    const saved = draft();
    if (!saved || saved.tripId !== trip().id || !Array.isArray(saved.base) || !Array.isArray(saved.added))
      return false;
    const original = routes().find((r) => r.id === saved.id);
    const known = new Set(trip().p.map((p) => p.id));
    if (
      JSON.stringify(original?.ids || []) !== JSON.stringify(saved.base) ||
      ![...saved.base, ...saved.added].every((id) => known.has(id)) ||
      !Number.isInteger(saved.at) ||
      saved.at < 0 ||
      saved.at > saved.base.length
    ) {
      notify('Маршрут изменился. Черновик нельзя применить');
      return false;
    }
    work = { ...saved, added: [...saved.added] };
    quick = false;
    refresh();
    return true;
  }
  function tap(id) {
    if (!work) return false;
    work.added.push(id);
    const { ids } = current();
    if (ids.length > 1 && !valid(ids)) {
      work.added.pop();
      notify('Выберите другую опору');
      return false;
    }
    update();
    return true;
  }
  function undo() {
    if (!work?.added.length) return false;
    work.added.pop();
    update();
    return true;
  }
  function cancel() {
    if (!work) return false;
    work = null;
    update();
    return true;
  }
  function status() {
    if (!work) return quick ? 'Касание скрывает путь' : '';
    return work.added.length
      ? summary(current())
      : work.base.length
        ? 'Выберите следующую опору'
        : 'Выберите первую опору';
  }
  function finish() {
    if (!work) return false;
    const { id, name, color, ids } = current();
    if (!valid(ids) || !work.added.length || !ids.every((key) => points.has(key))) {
      notify(work.base.length ? 'Добавьте опору к пути' : 'Выберите хотя бы две опоры');
      return false;
    }
    const original = routes().find((r) => r.id === id);
    if (JSON.stringify(original?.ids || []) !== JSON.stringify(work.base)) {
      notify('Исходный путь изменился');
      return false;
    }
    reveal();
    work = null;
    commit(original ? 'Изменить путь' : 'Создать путь', () => {
      saveDraft(null, false);
      if (original) Object.assign(original, { ids, hidden: false });
      else routes().push({ id, name, color, ids });
    });
    return true;
  }

  function card(r) {
    return `<button class="rt-card" style="--rt-accent:${colorOf(r)}"><strong>${escape(r.name)}</strong>
      <small>${r.hidden || hidden() ? 'Скрыт · ' : ''}${summary(r)}</small></button>`;
  }

  function toggle(r) {
    close();
    if (r.hidden) reveal();
    const hide = !r.hidden;
    commit(hide ? 'Скрыть путь' : 'Вернуть путь', () => {
      r.hidden = hide;
    });
    if (hide) notify('Путь скрыт · вернуть в списке путей');
  }

  function list() {
    if (work || blocked()) return notify('Сначала завершите правку');
    const all = routes();
    const root = show(
      'Проходимость',
      `
      <div class="stack">
        <button class="primary" data-act="start">＋ Новый путь</button>
        <div class="row">
          <button data-act="all">${display.off ? 'Включить слой' : 'Скрыть слой'}</button>
          <button data-act="folder">${display.folders[trip().id] ? 'Показать папку' : 'Скрыть папку'}</button>
        </div>
        <div class="row">
          <button data-act="labels" aria-pressed="${display.labels}">Длины: ${display.labels ? 'вкл' : 'выкл'}</button>
          <button data-act="quick" aria-pressed="${quick}">${quick ? 'Отключить скрытие' : 'Скрывать касанием'}</button>
        </div>
        ${all.some((r) => r.hidden) || hidden() ? '<button data-act="reset">Показать все пути выезда</button>' : ''}
        ${
          all.length
            ? '<small>Выберите путь для правки или изменения видимости</small>'
            : '<p>Начните путь и отмечайте опоры по порядку. Линии хранятся в JSON и не попадут в TXT.</p>'
        }
        ${all.map(card).join('')}
      </div>`,
    );
    root.querySelectorAll('.rt-card').forEach((el, i) => (el.onclick = () => detail(all[i])));
    const actions = {
      all: () => {
        display.off = !display.off;
      },
      folder: () => {
        display.folders[trip().id] = !display.folders[trip().id];
      },
      labels: () => {
        display.labels = !display.labels;
      },
      quick: () => {
        quick = !quick;
        if (quick) reveal();
        notify(quick ? 'Касание линии скроет весь путь' : 'Быстрое скрытие выключено');
      },
      reset: () => {
        reveal();
        quick = false;
        if (all.some((r) => r.hidden))
          commit('Показать все пути', () =>
            all.forEach((r) => {
              r.hidden = false;
            }),
          );
      },
    };
    root.querySelectorAll('[data-act]').forEach(
      (el) =>
        (el.onclick = () => {
          if (el.dataset.act === 'start') return start();
          actions[el.dataset.act]();
          remember();
          close();
          refresh();
        }),
    );
  }

  function saveChange(label, fn) {
    close();
    commit(label, fn);
  }
  function detail(r) {
    const root = show(
      'Путь',
      `
      <div class="stack">
        <strong>${escape(r.name)}</strong>
        <small>${summary(r)}</small>
        <div class="row">
          <button data-op="fit">На карте</button>
          <button data-op="hide">${r.hidden ? 'Показать' : 'Скрыть'}</button>
        </div>
        <button data-op="style">Название и цвет</button>
        <div class="row">
          <button data-op="before">Продлить начало</button>
          <button data-op="after">Продлить конец</button>
        </div>
        <button data-op="vertices">Вставить, исключить или разделить</button>
        <button data-op="join">Объединить по общей опоре</button>
        <button class="danger" data-op="delete">Удалить путь</button>
        <button data-op="list">Все пути</button>
      </div>`,
    );
    const handlers = {
      fit() {
        if (r.hidden) toggle(r);
        else {
          close();
          reveal();
          refresh();
        }
        map.fitBounds(coords(r.ids), { padding: [32, 32], maxZoom: 19 });
      },
      hide: () => toggle(r),
      style() {
        const panel = show(
          'Название и цвет',
          `<div class="stack">
          <input type="text" maxlength="160" aria-label="Название пути">
          <input type="color" value="${colorOf(r)}" aria-label="Цвет линии" class="rt-color">
          <button class="primary">Сохранить</button></div>`,
        );
        const [name, color] = panel.querySelectorAll('.stack input');
        name.value = r.name;
        panel.querySelector('.stack button').onclick = () => {
          if (!name.value.trim()) return name.focus();
          saveChange('Оформление пути', () =>
            Object.assign(r, { name: name.value.trim(), color: color.value }),
          );
        };
      },
      before: () => start(r, 0),
      after: () => start(r, r.ids.length),
      vertices: () => vertices(r),
      join: () => join(r),
      delete() {
        const panel = show(
          'Удалить путь?',
          `<p>${escape(r.name)} · ${summary(r)}</p>
          <p>Все опоры останутся на карте.</p><button class="danger rt-delete">Удалить только линию</button>`,
        );
        panel.querySelector('.rt-delete').onclick = () =>
          saveChange('Удалить путь', () => {
            trip().routes = routes().filter((item) => item.id !== r.id);
          });
      },
      list,
    };
    root.querySelectorAll('[data-op]').forEach((el) => (el.onclick = handlers[el.dataset.op]));
  }

  function vertices(r) {
    const ll = coords(r.ids);
    const panel = show(
      'Опоры пути',
      `<p>Выберите место по координатам и расстоянию от начала.</p>
      <div class="stack"></div>`,
    );
    const stack = panel.querySelector('.stack');
    let distance = 0;
    ll.forEach((p, i) => {
      if (i) distance += ll[i - 1].distanceTo(p);
      const item = document.createElement('details');
      item.className = 'rt-station';
      const remaining = r.ids.filter((_, n) => n !== i);
      item.innerHTML = `<summary>${meters(distance)} · ${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}</summary>
        <div class="stack">
          <button data-v="view">Показать опору</button>
          ${i < ll.length - 1 ? '<button data-v="add">Вставить после этой опоры</button>' : ''}
          ${i && i < ll.length - 1 ? '<button data-v="split">Разделить здесь</button>' : ''}
          ${valid(remaining) ? '<button data-v="remove" class="danger">Исключить из пути</button>' : ''}
        </div>`;
      const handlers = {
        view: () => {
          close();
          map.setView(p, Math.max(18, map.getZoom()));
        },
        add: () => start(r, i + 1),
        remove: () =>
          saveChange('Исключить опору из пути', () => {
            r.ids = remaining;
          }),
        split: () =>
          saveChange('Разделить путь', () => {
            routes().push({
              ...r,
              id: crypto.randomUUID(),
              name: r.name.slice(0, 143) + ' · продолжение',
              ids: r.ids.slice(i),
            });
            r.ids = r.ids.slice(0, i + 1);
          }),
      };
      item.querySelectorAll('[data-v]').forEach((el) => (el.onclick = handlers[el.dataset.v]));
      stack.append(item);
    });
  }

  function join(r) {
    const matches = [];
    for (const other of routes()) {
      if (r.id === other.id) continue;
      for (const end of [true, false]) {
        const id = end ? r.ids[r.ids.length - 1] : r.ids[0];
        const matchFirst = other.ids[0] === id;
        if (!matchFirst && other.ids[other.ids.length - 1] !== id) continue;
        const part = matchFirst === end ? other.ids : [...other.ids].reverse();
        const ids = end ? r.ids.concat(part.slice(1)) : part.slice(0, -1).concat(r.ids);
        matches.push({ other, end, ids });
      }
    }
    const root = show(
      'Объединить пути',
      matches.length
        ? `<p>Выберите второй путь. Останутся название и цвет первого.</p>
        ${matches.map((m) => `<small>${m.end ? 'К концу' : 'К началу'} · итог ${meters(length(m))}</small>${card(m.other)}`).join('')}`
        : '<p>Для объединения два пути должны начинаться или заканчиваться на одной и той же опоре.</p>',
    );
    root.querySelectorAll('.rt-card').forEach(
      (el, i) =>
        (el.onclick = () => {
          const match = matches[i];
          saveChange('Объединить пути', () => {
            r.ids = match.ids;
            trip().routes = routes().filter((item) => item.id !== match.other.id);
          });
        }),
    );
  }

  return {
    draw,
    start,
    list,
    tap,
    active: () => Boolean(work),
    cancel,
    undo,
    status,
    length,
    preview,
    finish,
    resume,
  };
}
