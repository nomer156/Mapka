import { $, show, close, escape, notify, confirmAction } from './ui.js';

const tree = { name: 'Дерево', symbol: '🌳' };
function symbol(type) {
  return type.image
    ? '<img alt="" src="' + escape(type.image) + '">'
    : '<span>' + escape(type.symbol) + '</span>';
}
async function thumbnail(file) {
  if (!file || file.size > 12 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/i.test(file.type))
    throw Error('Выберите PNG, JPEG или WebP до 12 МБ');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 80;
    const factor = 80 / Math.max(img.naturalWidth, img.naturalHeight);
    const w = img.naturalWidth * factor,
      h = img.naturalHeight * factor;
    canvas.getContext('2d').drawImage(img, (80 - w) / 2, (80 - h) / 2, w, h);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function createStickers({ map, trip, prefs, store, commit, refresh, blocked, stopFollow }) {
  const pane = map.createPane('stickers');
  pane.style.zIndex = '395';
  pane.style.pointerEvents = 'none';
  const group = L.layerGroup().addTo(map);
  const custom = (prefs.stickerTypes ??= []);
  const entries = () => trip().stickers || [];
  let pending = null;
  const active = () => !!pending;
  function draw() {
    group.clearLayers();
    for (const s of entries()) {
      if (pending?.id === s.id) continue;
      const icon = L.divIcon({ className: 'sticker-pin', html: symbol(s), iconSize: [32, 32] });
      L.marker([s.a, s.b], { pane: 'stickers', icon, interactive: false, keyboard: false }).addTo(group);
    }
    $('stickerPreview').hidden = !pending;
    if (pending) $('stickerPreview').innerHTML = symbol(pending);
  }
  function begin(type) {
    close();
    stopFollow();
    pending = type;
    if (type.id) map.setView([type.a, type.b], Math.max(map.getZoom(), 17), { animate: false });
    refresh();
  }
  function cancel() {
    pending = null;
    refresh();
  }
  function finish() {
    const { lat: a, lng: b } = map.getCenter().wrap();
    const next = { ...pending, id: pending.id || crypto.randomUUID(), a, b };
    commit(pending.id ? 'Перенос стикера' : 'Добавление стикера', () => {
      trip().stickers = [...entries().filter((s) => s.id !== next.id), next];
      pending = null;
    });
  }
  function detail(s) {
    const root = show(
      s.name,
      '<div class="sticker-sample">' +
        symbol(s) +
        '</div><small>' +
        s.a.toFixed(6) +
        ', ' +
        s.b.toFixed(6) +
        '</small><button class="primary">Переместить</button><button data-copy>Поставить ещё один</button><button class="danger">Удалить стикер</button>',
    );
    root.querySelector('.primary').onclick = () => begin(s);
    root.querySelector('[data-copy]').onclick = () =>
      begin({ name: s.name, symbol: s.symbol, image: s.image });
    root.querySelector('.danger').onclick = () =>
      confirmAction('Удалить стикер?', s.name + ' · Опоры и пути сохранятся.', 'Удалить', () =>
        commit('Удаление стикера', () => {
          trip().stickers = entries().filter((v) => v.id !== s.id);
        }),
      );
  }
  // Route and pole canvases intercept DOM events. Pole clicks never bubble to this handler.
  map.on('click', (event) => {
    if (active() || blocked()) return;
    const hits = entries().filter(
      (s) => map.latLngToLayerPoint([s.a, s.b]).distanceTo(event.layerPoint) <= 17,
    );
    if (hits.length === 1) detail(hits[0]);
    else if (hits.length) list(hits);
  });
  function list(items) {
    const root = show(
      'Стикеры выезда',
      items
        .map(
          (s) =>
            '<button class="sticker-option">' +
            symbol(s) +
            escape(s.name) +
            '<small>' +
            s.a.toFixed(5) +
            ', ' +
            s.b.toFixed(5) +
            '</small></button>',
        )
        .join(''),
    );
    root.querySelectorAll('button').forEach(
      (el, i) =>
        (el.onclick = () => {
          stopFollow();
          map.setView([items[i].a, items[i].b], Math.max(map.getZoom(), 17), { animate: false });
          detail(items[i]);
        }),
    );
  }
  function create() {
    const root = show(
      'Свой стикер',
      '<input maxlength="40" aria-label="Название стикера" placeholder="Название"><input aria-label="Значок" maxlength="16" placeholder="Эмодзи или короткая метка"><small>Или загрузите картинку. Она заменит значок.</small><input type="file" accept="image/png,image/jpeg,image/webp"><button class="primary">Сохранить и поставить</button>',
    );
    const [title, emoji, file] = root.querySelectorAll('input'),
      submit = root.querySelector('button');
    submit.onclick = async () => {
      const name = title.value.trim(),
        mark = emoji.value.trim();
      if (!name) return notify('Введите название стикера');
      if (
        !file.files.length &&
        (!mark ||
          (Array.from(mark).length > 3 &&
            (!Intl.Segmenter || [...new Intl.Segmenter().segment(mark)].length > 1)))
      )
        return notify('Выберите картинку, один эмодзи или до трёх букв');
      const type = { name, symbol: mark };
      submit.disabled = true;
      try {
        if (file.files.length) type.image = await thumbnail(file.files[0]);
        if (!submit.isConnected) return;
        custom.push(type);
        store();
        begin(type);
      } catch (e) {
        if (submit.isConnected) notify(e.message);
      } finally {
        submit.disabled = false;
      }
    };
  }
  function open() {
    const types = [tree, ...custom];
    const root = show(
      'Стикеры',
      '<small>Выберите стикер и подведите карту под него. Стикеры не входят в TXT.</small>' +
        types
          .map(
            (s, i) =>
              '<div class="item"><button class="sticker-option">' +
              symbol(s) +
              escape(s.name) +
              '</button>' +
              (i ? '<button class="danger" aria-label="Убрать из палитры">×</button>' : '') +
              '</div>',
          )
          .join('') +
        '<button class="primary">＋ Свой стикер</button>' +
        (entries().length ? '<button data-placed>Стикеры выезда · ' + entries().length + '</button>' : ''),
    );
    root.querySelectorAll('.item').forEach((row, i) => {
      row.firstElementChild.onclick = () => begin(types[i]);
      if (i)
        row.lastElementChild.onclick = () =>
          confirmAction(
            'Убрать из палитры?',
            types[i].name + ' · Метки на карте останутся.',
            'Убрать',
            () => {
              custom.splice(i - 1, 1);
              store();
              open();
            },
          );
    });
    root.querySelector('.primary').onclick = create;
    if (entries().length) root.querySelector('[data-placed]').onclick = () => list(entries());
  }
  return { draw, active, open, cancel, finish, name: () => pending?.name };
}
