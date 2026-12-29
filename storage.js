/** The revision is private to this tab, never trusted from an imported file. */
const storeName = 'workspace';
const maxBytes = 128 * 1024 * 1024;
const encoder = new TextEncoder();
const header = 'MAPKA2-AES1';
const magic = encoder.encode(header);
const tags = /^(1|(?:1\/)?(?:10kV\/|der\/|met\/|osv\/|new\/|ter\/|rzd\/|nosh\/|plh\/|uks\/)+)$/;
let db, revision;
let savedNames = [];
let pending = Promise.resolve();

function check(condition, message = 'Неверная структура копии') {
  if (!condition) throw new Error(message);
}

function text(value, limit, required = false) {
  check(typeof value === 'string' && value.length <= limit && (!required || value.trim()));
  return value;
}

// The label forms the first column of an InGeo record, before any standard tags.
export function validCustom(name) {
  return (
    typeof name === 'string' &&
    name.trim() === name &&
    name.length <= 48 &&
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._()№,+–—-]*$/u.test(name)
  );
}

function readMedia(value, type) {
  const pattern =
    type === 'photo'
      ? /^data:image\/(?:png|webp|jpeg|jpg);base64,/i
      : /^data:audio\/(?:mp4|ogg|webm|wav|mpeg|aac|x-m4a)(?:;codecs=[a-z0-9.,-]+)?;base64,/i;
  check(
    typeof value === 'string' &&
      pattern.test(value) &&
      /^[a-z0-9+/]+=*$/i.test(value.slice(value.indexOf(',') + 1)),
    'Недопустимый формат вложения',
  );
  return value;
}

// Validate before importing a single trip. ID remapping also preserves shared vertices.
function normalize(data, names = []) {
  const old = data?.format === 'opory-1';
  check(old || data?.format === 'opory-2', 'Неизвестный формат копии');
  check(Array.isArray(data.trips) && data.trips.length && data.trips.length <= 10000);
  const taken = new Set(names);
  return data.trips.map((trip) => {
    check(trip && Array.isArray(trip.p));
    const base = text(trip.name, 160, true);
    let name = base,
      n = 1;
    while (taken.has(name)) name = base.slice(0, 130) + ' (копия ' + n++ + ')';
    taken.add(name);
    const ids = new Map();
    const p = trip.p.map((point) => {
      check(
        point &&
          Number.isFinite(point.a) &&
          Math.abs(point.a) <= 85 &&
          Number.isFinite(point.b) &&
          Math.abs(point.b) <= 180,
        'Некорректные координаты',
      );
      const custom = old ? '' : (point.custom ?? '');
      check(custom === '' || validCustom(custom), 'Недопустимое название опоры');
      const t = text(point.t, 90);
      check(tags.test(t) || (custom && !t), 'Неизвестный тег');
      const id = crypto.randomUUID();
      if (!old) {
        const previous = text(point.id, 128, true);
        check(!ids.has(previous), 'Повторяющийся ID опоры');
        ids.set(previous, id);
      }
      const result = {
        id,
        a: point.a,
        b: point.b,
        t,
        ...(custom ? { custom } : {}),
        at: Number.isFinite(point.at) ? point.at : 0,
        src: text(point.src ?? 'Из копии', 128),
      };
      if (!old) {
        for (const key of ['note', 'author']) {
          if (point[key]) result[key] = text(point[key], key === 'note' ? 20000 : 256);
        }
        for (const key of ['photo', 'audio']) {
          if (point[key]) result[key] = readMedia(point[key], key);
        }
      }
      return result;
    });
    const routes = old ? [] : trip.routes;
    check(Array.isArray(routes));
    const result = {
      id: crypto.randomUUID(),
      name,
      p,
      routes: routes.map((route) => {
        check(
          route &&
            Array.isArray(route.ids) &&
            route.ids.length >= 2 &&
            route.ids.every((id, i, a) => ids.has(id) && id !== a[i - 1]),
          'Нарушены связи маршрута',
        );
        check(/^#[0-9a-f]{6}$/i.test(text(route.color, 7)), 'Неверный цвет маршрута');
        return {
          id: crypto.randomUUID(),
          name: text(route.name, 160),
          color: route.color,
          ids: route.ids.map((id) => ids.get(id)),
          hidden: route.hidden === true,
        };
      }),
    };
    if (!old && trip.stickers !== undefined) {
      check(Array.isArray(trip.stickers), 'Неверный список стикеров');
      result.stickers = trip.stickers.map((s) => {
        check(
          s &&
            Number.isFinite(s.a) &&
            Math.abs(s.a) <= 85.05113 &&
            Number.isFinite(s.b) &&
            Math.abs(s.b) <= 180,
          'Проверьте координаты стикера',
        );
        const item = {
          id: crypto.randomUUID(),
          a: s.a,
          b: s.b,
          name: text(s.name, 40, true),
          symbol: text(s.symbol ?? '', 16),
        };
        if (s.image) {
          check(
            s.image.length <= 65536 && s.image.startsWith('data:image/png;base64,'),
            'Неверная картинка стикера',
          );
          item.image = readMedia(s.image, 'photo');
        } else check(item.symbol.trim(), 'Нет значка стикера');
        return item;
      });
    }
    if (!old && typeof trip.createdAt === 'string' && Number.isFinite(Date.parse(trip.createdAt)))
      result.createdAt = new Date(trip.createdAt).toISOString();
    if (Number.isFinite(trip.deleted) && trip.deleted > 0) result.deleted = trip.deleted;
    return result;
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('Mapka.Field', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Закройте другие вкладки Mapka и повторите'));
  });
}

function read() {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).get('current');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Read version and write both records in the same exclusive transaction.
function commit(snapshot) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const current = store.get('revision');
    const next = revision + 1;
    let failure;
    current.onsuccess = () => {
      if ((current.result ?? 0) !== revision) {
        failure = new Error('В другой вкладке есть изменения. Скачайте копию и перезагрузите страницу');
        tx.abort();
        return;
      }
      try {
        store.put(snapshot, 'current');
        store.put(next, 'revision');
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.onabort = () => reject(failure || tx.error || new Error('Запись прервана'));
    tx.oncomplete = () => {
      revision = next;
      savedNames = snapshot.trips.map((t) => t.name);
      resolve();
    };
  });
}

export async function save(d) {
  check(db && Number.isInteger(revision), 'База не открыта');
  const snapshot = structuredClone(d);
  const writing = pending.then(() => commit(snapshot));
  pending = writing.catch(() => {});
  return writing;
}

export async function load() {
  await pending;
  db ??= await connect();
  // Both reads must see exactly the same database revision.
  const tx = db.transaction(storeName);
  const store = tx.objectStore(storeName);
  const state = store.get('current');
  const version = store.get('revision');
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  revision = version.result ?? 0;
  if (state.result) {
    check(revision > 0, 'Не удалось прочитать версию базы');
    savedNames = state.result.trips.map((t) => t.name);
    return state.result;
  }
  check(revision === 0, 'Повреждена локальная база');
  const raw = globalThis.Field?.read?.() || localStorage.getItem('Mapka.trips1');
  const legacy = raw ? JSON.parse(raw) : { trips: [{ name: 'Мой выезд', p: [] }] };
  const trips = normalize({ format: 'opory-1', trips: legacy.trips });
  const i = Number.isInteger(legacy.i) && trips[legacy.i] ? legacy.i : 0;
  const data = { i, trips, prefs: {}, draft: null };
  await save(data);
  const stored = await read();
  check(stored && JSON.stringify(stored.trips) === JSON.stringify(trips), 'Проверьте перенос папок');
  return stored;
}

async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    key,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function jsonBlob(format, trips) {
  const file = new Blob([JSON.stringify({ format, trips })], { type: 'application/json' });
  check(file.size <= maxBytes, 'Копия больше 128 МБ. Экспортируйте папки по отдельности');
  return file;
}

export function backupLegacy(d) {
  check(
    !d.trips.some((t) => !t.deleted && t.p.some((p) => p.custom)),
    'Старый формат не поддерживает свои названия. Выберите полную копию JSON.',
  );
  return jsonBlob(
    'opory-1',
    d.trips
      .filter((t) => !t.deleted)
      .map((trip) => ({
        name: trip.name,
        p: trip.p.map(({ a, b, t, at, src }) => ({ a, b, t, at, src })),
      })),
  );
}

export async function backup(d, password = '') {
  const file = jsonBlob('opory-2', d.trips);
  if (!password) return file;
  check(password.trim().length >= 12, 'Введите пароль длиной от 12 символов');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: magic },
    await derive(password, salt),
    await file.arrayBuffer(),
  );
  return new Blob([magic, salt, iv, encrypted], { type: 'application/octet-stream' });
}

export async function restore(file, password = '') {
  check(file && file.size <= maxBytes + magic.length + 44, 'Слишком большой файл');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = bytes;
  if (magic.every((b, i) => bytes[i] === b)) {
    check(password, 'Введите пароль защищённой копии');
    const offset = magic.length;
    const salt = bytes.slice(offset, offset + 16);
    const iv = bytes.slice(offset + 16, offset + 28);
    try {
      raw = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: magic },
        await derive(password, salt),
        bytes.subarray(offset + 28),
      );
    } catch {
      throw new Error('Неверный пароль или файл повреждён');
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(decoder.decode(raw));
  } catch {
    throw new Error('Не удалось прочитать JSON');
  }
  await pending;
  return normalize(parsed, savedNames);
}
