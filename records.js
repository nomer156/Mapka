import { keep, outbox } from './outbox.js';
import { txt, names, tags, download } from './field.js';
import { backup, restore, backupLegacy } from './storage.js';

const lower = (s) => s.trim().toLocaleLowerCase('ru');
const hasTag = (p, i) => (i ? p.t.includes(tags[i]) : p.t === '1' || p.t.startsWith('1/'));
const description = (p) => [p.custom, ...names.filter((_, i) => hasTag(p, i))].filter(Boolean).join(' · ');
const summary = (t) => 'Опор: ' + t.p.length + ' · Путей: ' + t.routes.length;
const fileName = (name) => name.replace(/[^а-яА-ЯёЁa-zA-Z0-9 _-]/g, '_').slice(0, 100);
const formatDate = (ms) =>
  ms ? new Date(ms).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '';

export function createRecords({
  get,
  trip,
  commit,
  show,
  close,
  notify,
  escape: esc,
  select,
  fit,
  reset,
  routeLength,
  team,
}) {
  const active = () => get().trips.filter((t) => !t.deleted);
  const taken = (name, except) => get().trips.some((t) => t !== except && lower(t.name) === lower(name));
  const panel = (title, html) => {
    const box = show(title, '<section class="stack" data-records>' + html + '</section>');
    const root = box.querySelector('[data-records]');
    return (selector) => root.querySelector(selector);
  };
  function open(t) {
    get().i = get().trips.indexOf(t);
    reset();
  }
  function newTrip(name) {
    const t = { id: crypto.randomUUID(), name, p: [], routes: [], createdAt: new Date().toISOString() };
    team.created(t);
    get().trips.push(t);
    open(t);
  }
  function editFolder(t) {
    const q = panel(
      t ? 'Название выезда' : 'Новый выезд',
      `
      <input placeholder="Населённый пункт или дата" aria-label="Название" maxlength="120">
      <button class="primary">${t ? 'Сохранить' : 'Создать'}</button>
      ${t ? '<button data-share>' + esc(team.label(t)) + '</button><button class="danger">В корзину</button>' : ''}
      <button data-back>К папкам</button>`,
    );
    const input = q('input');
    input.value = t?.name || '';
    if (t) q('[data-share]').onclick = () => team.share(t);
    q('[data-back]').onclick = folders;
    q('.primary').onclick = () => {
      const name = input.value.trim();
      if (!name || taken(name, t)) return notify('Введите уникальное название, проверьте корзину');
      commit(t ? 'Переименование' : 'Новый выезд', () => {
        if (t) t.name = name;
        else newTrip(name);
      });
      if (t) folders();
      else close();
    };
    if (t)
      q('.danger').onclick = () => {
        const confirm = panel(
          'В корзину?',
          `
        <b>${esc(t.name)}</b><span>${summary(t)}</span>
        <small>Папку можно восстановить. ${active().length === 1 ? 'Для работы создадим пустую папку.' : ''}</small>
        <div class="row"><button>Отмена</button><button class="danger">В корзину</button></div>`,
        );
        confirm('button').onclick = folders;
        confirm('.danger').onclick = () => {
          const current = t === trip();
          commit('Папка в корзине', () => {
            t.deleted = Date.now();
            if (!current) return;
            const next = active()[0];
            if (next) open(next);
            else {
              let name = 'Мой выезд',
                i = 2;
              while (taken(name)) name = 'Мой выезд ' + i++;
              newTrip(name);
            }
          });
          close();
          if (current) fit();
        };
      };
  }

  function folders() {
    const all = get().trips;
    const q = panel(
      'Папки выездов',
      `
      <div class="row"><button class="primary">＋ Создать</button><button data-files>Копии</button></div>
      <input type="search" placeholder="Поиск по названию" aria-label="Поиск папки">
      <div class="stack" data-active></div>
      <details><summary>Корзина · ${all.length - active().length}</summary><div class="stack" data-trash></div></details>`,
    );
    q('.primary').onclick = () => editFolder();
    q('[data-files]').onclick = files;
    function draw() {
      const filter = lower(q('input').value);
      for (const deleted of [false, true]) {
        const root = q(deleted ? '[data-trash]' : '[data-active]');
        const items = all.filter((t) => !!t.deleted === deleted && lower(t.name).includes(filter));
        root.innerHTML =
          items
            .map(
              (t) => `<div class="item">
          <button aria-pressed="${t === trip()}" ${deleted ? 'disabled' : ''}>
            <span>${esc(t.name)}<small>${summary(t)}</small></span></button>
          <button>${deleted ? 'Вернуть' : 'Изменить'}</button></div>`,
            )
            .join('') || '<small>Нет папок</small>';
        items.forEach((t, i) => {
          const [choose, edit] = root.children[i].children;
          choose.onclick = () => {
            if (t !== trip()) commit('Смена выезда', () => open(t));
            close();
            fit();
          };
          edit.onclick = () => {
            if (!deleted) return editFolder(t);
            commit('Папка восстановлена', () => {
              delete t.deleted;
            });
            folders();
          };
        });
      }
    }
    q('input').oninput = draw;
    draw();
  }

  function list() {
    const t = trip();
    const linked = new Set(t.routes.flatMap((r) => r.ids));
    const q = panel(
      'Опоры · ' + t.p.length,
      `
      <div class="row"><button data-fit>Все на карте</button><button data-stats>Статистика</button></div>
      <input type="search" placeholder="Поиск по тегам, автору, заметкам" aria-label="Поиск опор">
      <details><summary>Отбор</summary><div class="stack">
        <select aria-label="Тег"><option value="">Любой тег</option><option value="custom">Своё название</option>${names.map((n, i) => '<option value="' + i + '">' + esc(n) + '</option>').join('')}</select>
        <label>Дата<input type="date"></label><label>Автор<input data-author></label>
        <label><input type="checkbox" data-free>Без проходимости</label>
        <button data-reset>Сбросить условия</button></div></details>
      <div class="row"><label><input type="checkbox" data-all><span data-count></span></label>
        <button class="primary" data-save disabled>TXT</button></div>
      <div class="stack" data-items></div><button data-more>Показать ещё</button>`,
    );
    const chosen = new Set();
    const all = q('[data-all]'),
      save = q('[data-save]'),
      root = q('[data-items]');
    let matches, cursor;
    function update() {
      all.checked = !!matches.length && chosen.size === matches.length;
      all.indeterminate = !!chosen.size && !all.checked;
      all.disabled = !matches.length;
      q('[data-count]').textContent = 'Все · ' + matches.length;
      save.textContent = 'TXT · ' + chosen.size;
      save.disabled = !chosen.size;
    }
    function more() {
      const chunk = matches.slice(cursor, cursor + 60);
      for (const p of chunk) {
        const row = document.createElement('div');
        row.className = 'item';
        row.innerHTML = `<input type="checkbox" aria-label="Включить в TXT">
          <button style="flex:1;text-align:left;justify-content:start"><span>${esc(description(p))}
          <small>${esc([p.author, formatDate(p.at), p.src].filter(Boolean).join(' · '))}</small>
          ${p.note ? '<small>' + esc(p.note.slice(0, 100)) + '</small>' : ''}</span></button>`;
        const [box, button] = row.children;
        box.checked = chosen.has(p);
        box.onchange = () => {
          if (box.checked) chosen.add(p);
          else chosen.delete(p);
          update();
        };
        button.onclick = () => {
          close();
          select(p.id);
        };
        root.append(row);
      }
      cursor += chunk.length;
      q('[data-more]').hidden = cursor >= matches.length;
    }
    function filter() {
      const search = lower(q('[type=search]').value),
        author = lower(q('[data-author]').value);
      const tag = q('select').value,
        date = q('[type=date]').value;
      const start = new Date(date + 'T00:00:00'),
        end = new Date(start);
      end.setDate(start.getDate() + 1);
      const free = q('[data-free]').checked;
      matches = t.p.filter(
        (p) =>
          (!free || !linked.has(p.id)) &&
          (tag === '' || (tag === 'custom' ? p.custom : hasTag(p, +tag))) &&
          (!date || (p.at && p.at >= start && p.at < end)) &&
          (!author || lower(p.author || '').includes(author)) &&
          (!search || lower([description(p), p.t, p.note, p.author].join(' ')).includes(search)),
      );
      chosen.clear();
      cursor = 0;
      root.replaceChildren();
      more();
      update();
    }
    for (const selector of ['[type=search]', 'select', '[type=date]', '[data-author]', '[data-free]']) {
      q(selector).oninput = filter;
    }
    q('[data-fit]').onclick = () => {
      close();
      fit();
    };
    q('[data-stats]').onclick = stats;
    q('[data-reset]').onclick = list;
    q('[data-more]').onclick = more;
    all.onchange = () => {
      chosen.clear();
      if (all.checked) for (const p of matches) chosen.add(p);
      root.querySelectorAll('input').forEach((box) => {
        box.checked = all.checked;
      });
      update();
    };
    save.onclick = () =>
      preview(
        matches.filter((p) => chosen.has(p)),
        t.name + '_выбор',
        list,
      );
    filter();
  }

  function stats() {
    const t = trip(),
      linked = new Set(t.routes.flatMap((r) => r.ids));
    const total = t.routes.reduce((sum, r) => sum + routeLength(r), 0);
    const q = panel(
      'Статистика',
      `<b>${esc(t.name)}</b><span>${summary(t)}</span>
      <span>Без проходимости · ${t.p.filter((p) => !linked.has(p.id)).length}</span>
      <span>Длина всех путей · ${total.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} м</span>
      <small>Общие пролёты учитываются для каждого пути. У опоры может быть несколько тегов.</small>
      ${names.map((name, i) => '<div>' + esc(name) + ' · <b>' + t.p.filter((p) => hasTag(p, i)).length + '</b></div>').join('')}
      <div>Своё название · <b>${t.p.filter((p) => p.custom).length}</b></div>
      <button>К списку опор</button>`,
    );
    q('button').onclick = list;
  }

  function preview(points, name, back) {
    if (!points.length) return notify('Для выгрузки нужны опоры');
    let body;
    try {
      body = txt(points);
    } catch {
      return notify('Ошибка пересчёта координат. Файл не создан');
    }
    const rows = body.trimEnd().split('\r\n');
    const repeats = rows.length - new Set(rows.map((line) => line.slice(line.indexOf(';')))).size;
    const q = panel(
      'TXT для ИнГео',
      `
      <b>${esc(name)} · ${points.length} шт.</b>
      <small>МСК-50 · зона 2 (6335002). Тег, X (север), Y (восток). Без нумерации и линий.</small>
      ${repeats ? '<b>Повторов координат: ' + repeats + '. Все строки сохранены.</b>' : ''}
      <pre></pre>${rows.length > 100 ? '<small>Показаны первые 100 строк. В файл войдут все.</small>' : ''}
      <button class="primary">Сохранить TXT</button>
      ${back ? '<button data-back>К выбору</button>' : ''}
      <button data-folders>Выбрать папки</button><button data-list>Выбрать отдельные опоры</button>`,
    );
    q('pre').textContent = rows.slice(0, 100).join('\n');
    q('.primary').onclick = () =>
      download(fileName(name) + '_MSK50_2.txt', new Blob([body], { type: 'text/plain;charset=utf-8' }));
    if (back) q('[data-back]').onclick = back;
    q('[data-folders]').onclick = chooseFolders;
    q('[data-list]').onclick = list;
  }

  function chooseFolders() {
    const trips = active().filter((t) => t.p.length);
    if (!trips.length) return notify('Нет опор для выгрузки');
    const q = panel(
      'Папки для одного TXT',
      `
      ${trips
        .map(
          (t) =>
            '<label><input type="checkbox" ' +
            (t === trip() ? 'checked' : '') +
            '>' +
            esc(t.name) +
            ' · ' +
            t.p.length +
            '</label>',
        )
        .join('')}
      <button class="primary">Предпросмотр</button>`,
    );
    q('button').onclick = () => {
      const boxes = q('button').parentElement.querySelectorAll('input');
      const selected = trips.filter((_, i) => boxes[i].checked);
      if (!selected.length) return notify('Выберите хотя бы одну папку');
      preview(
        selected.flatMap((t) => t.p),
        selected.length === 1 ? selected[0].name : 'Выезды_' + selected.length,
      );
    };
  }
  function output() {
    if (!trip().p.length) return chooseFolders();
    preview(trip().p, trip().name);
  }

  function files() {
    const q = panel(
      'Копии выездов',
      `
      <small>В копии опоры, пути, стикеры и вложения. Вся база включает корзину. Черновики не входят.</small>
      <select aria-label="Состав копии"><option value="all">Все папки</option><option value="current">Текущий выезд</option></select>
      <details data-protect><summary>Защищённая копия · .mapka</summary><div class="stack">
      <small>Придумайте пароль для этого файла. Он понадобится только при восстановлении.</small>
      <input type="password" autocomplete="new-password" placeholder="Пароль · от 12 символов" aria-label="Пароль для новой копии">
      <input type="password" autocomplete="new-password" placeholder="Повторите пароль" aria-label="Повтор пароля" data-repeat>
      <button class="primary">Защитить копию · .mapka</button>
      <small>Сохраните пароль отдельно от файла. Сайт ничего не отправляет.</small></div></details>
      <button data-queue>Пакеты для передачи</button><details><summary>JSON без защиты</summary><div class="stack">
        <small>Файл содержит открытые рабочие данные. Не публикуйте его.</small>
        <button data-json>Скачать JSON</button>
        <button data-legacy>Старый JSON · только опоры</button>
        <small>В старом формате нет маршрутов, стикеров, вложений, комментариев и корзины. Для опор со своим названием нужна полная копия.</small>
      </div></details>
      <b>Добавить папки из копии</b>
      <input type="file" aria-label="Файл копии" accept=".json,.mapka,application/json,application/octet-stream">
      <input type="password" autocomplete="off" placeholder="Пароль для .mapka" aria-label="Пароль для восстановления" data-key hidden>
      <button data-restore>Проверить копию</button>`,
    );
    q('[data-queue]').onclick = outbox;
    q('[type=file]').onchange = (e) => {
      const field = q('[data-key]');
      field.value = '';
      field.hidden = !/\.mapka$/i.test(e.target.files[0]?.name || '');
    };
    const scope = () => (q('select').value === 'current' ? { trips: [trip()] } : get());
    const prefix = 'Mapka_' + new Date().toISOString().slice(0, 16).replace(':', '-');
    function task(selector, fn) {
      const button = q(selector);
      button.onclick = async () => {
        button.disabled = true;
        try {
          await fn();
        } catch (error) {
          notify(error.message || 'Ошибка работы с копией');
        } finally {
          button.disabled = false;
        }
      };
    }
    task('.primary', async () => {
      const password = q('[type=password]').value;
      if (!password) return notify('Задайте пароль для защищённой копии');
      if (password !== q('[data-repeat]').value) return notify('Пароли не совпадают');
      const blob = await backup(scope(), password);
      if (!q('.primary').isConnected) return;
      const ready = panel(
        'Защищённая копия готова',
        `
        <small>Храните пароль отдельно. Проверьте копию на другом устройстве до очистки базы.</small>
        <button class="primary">Скачать .mapka</button><button data-keep>Отложить для передачи</button><button data-back>К копиям</button>`,
      );
      const name = crypto.randomUUID() + '.mapka';
      ready('.primary').onclick = () => download(name, blob);
      ready('[data-keep]').onclick = async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        try {
          await keep(blob);
          if (button.isConnected) await outbox();
        } catch {
          button.disabled = false;
          notify('Не удалось сохранить пакет. Скачайте файл напрямую.');
        }
      };
      ready('[data-back]').onclick = files;
    });
    task('[data-json]', async () => download(prefix + '.json', await backup(scope())));
    task('[data-legacy]', () => download(prefix + '_legacy.json', backupLegacy(scope())));
    task('[data-restore]', async () => {
      const file = q('[type=file]').files[0];
      if (!file) return notify('Укажите файл .json или .mapka');
      const key = q('[data-key]');
      if (key.hidden && (await file.slice(0, 11).text()) === 'MAPKA2-AES1') {
        key.hidden = false;
        key.focus();
        return notify('Для восстановления нужен пароль этого файла.');
      }
      const trips = await restore(file, key.value);
      if (!q('[data-restore]').isConnected) return;
      const confirm = panel(
        'Добавить папки?',
        `
        <b>Папок: ${trips.length} · Из корзины: ${trips.filter((t) => t.deleted).length}</b>
        <span>Опор: ${trips.reduce((n, t) => n + t.p.length, 0)} · Путей: ${trips.reduce((n, t) => n + t.routes.length, 0)}</span>
        <small>Имеющиеся папки сохранятся. Папки из корзины останутся в корзине.</small>
        <div class="row"><button>Отмена</button><button class="primary">Добавить</button></div>`,
      );
      confirm('button').onclick = files;
      confirm('.primary').onclick = () => {
        commit('Импорт папок', () => {
          get().trips.push(...trips);
          const first = trips.find((t) => !t.deleted);
          if (first) open(first);
        });
        close();
        fit();
      };
    });
  }
  return { folders, list, stats, output, files };
}
