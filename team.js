// Team snapshots are a separate Leaflet layer. Never import network data into local trips.
const utf8 = new TextEncoder();
const marker = 'mapka-v1.key';
const maxBytes = 12 * 1024 * 1024;
const date = (ms) => (ms ? new Date(ms).toLocaleString('ru-RU') : 'неизвестна');
class TeamError extends Error {}
function check(ok, message = 'Повреждён файл команды') {
  if (!ok) throw new TeamError(message);
}
function errorText(e) {
  return e instanceof TeamError ? e.message : 'Нет связи с GitHub. Локальная работа доступна';
}
async function makeKey(password, repo) {
  const base = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: utf8.encode('Mapka team v1/' + repo) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
async function seal(key, path, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = utf8.encode(plain);
  check(body.length + 28 <= maxBytes, 'Больше 12 МБ. Уменьшите число общих папок');
  const bytes = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(path) }, key, body),
  );
  let binary = String.fromCharCode(...iv);
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(binary);
}
async function readFile(s, file) {
  check(file.size <= maxBytes);
  const bytes = new Uint8Array(await request(s, '/git/blobs/' + file.sha, null, true));
  try {
    const buffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: utf8.encode(file.name) },
      s.key,
      bytes.slice(12),
    );
    return new TextDecoder().decode(buffer);
  } catch {
    throw new TeamError('Проверьте пароль команды и целостность файла');
  }
}
async function request(s, path, body, raw = false) {
  const deadline = new AbortController();
  const abort = () => deadline.abort();
  if (s.controller.signal.aborted) abort();
  s.controller.signal.addEventListener('abort', abort);
  const timer = setTimeout(abort, 30000);
  try {
    const res = await fetch(
      'https://api.github.com' + (path === '/user' ? path : '/repos/' + s.repo + path),
      {
        method: body ? 'PUT' : 'GET',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: deadline.signal,
        headers: {
          Authorization: 'Bearer ' + s.token,
          Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    check(
      res.ok,
      res.status === 409 || res.status === 422
        ? 'Конфликт версий. Сверьте файл на GitHub'
        : res.status === 403
          ? 'Проверьте права Contents и лимиты GitHub'
          : res.status === 404 || res.status === 401
            ? 'Проверьте имя владельца, токен и доступ к Mapka-Data'
            : 'Ошибка GitHub ' + res.status,
    );
    return await (raw ? res.arrayBuffer() : res.json());
  } finally {
    clearTimeout(timer);
    s.controller.signal.removeEventListener('abort', abort);
  }
}
async function put(s, name, plain, sha) {
  const content = await seal(s.key, name, plain);
  const result = await request(s, '/contents/' + name, {
    message: 'Update encrypted snapshot',
    content,
    sha,
  });
  return result.content.sha;
}
function snapshot(s, d) {
  const trips = [];
  for (const t of d.trips) {
    const sharedAt = s.profile.shares[t.id];
    if (!sharedAt || t.deleted) continue;
    trips.push({
      id: t.id,
      name: t.name,
      createdAt: t.createdAt,
      sharedAt,
      p: t.p.map(({ id, a, b, t, custom, author, at }) => ({ id, a, b, t, custom, author, at })),
      stickers: (t.stickers || []).map(({ a, b, name, symbol, image }) => ({ a, b, name, symbol, image })),
      routes: t.routes.filter((r) => !r.hidden).map(({ ids, name }) => ({ ids, name })),
    });
  }
  return JSON.stringify({ login: s.login, author: s.profile.author, trips });
}
function unpack(plain) {
  let packet;
  try {
    packet = JSON.parse(plain);
  } catch {
    check(false);
  }
  check(
    Array.isArray(packet?.trips) && typeof packet.author === 'string' && typeof packet.login === 'string',
  );
  for (const t of packet.trips) {
    check(
      typeof t?.name === 'string' &&
        typeof t.id === 'string' &&
        Array.isArray(t.p) &&
        Array.isArray(t.stickers) &&
        Array.isArray(t.routes),
    );
    for (const p of [...t.p, ...t.stickers])
      check(
        Number.isFinite(p?.a) && Math.abs(p.a) <= 85.05113 && Number.isFinite(p.b) && Math.abs(p.b) <= 180,
      );
    for (const r of t.routes) check(Array.isArray(r?.ids));
  }
  return packet;
}

function createOverlay(map, show, close, escape, blocked) {
  const pane = 'teamView';
  Object.assign(map.createPane(pane).style, { zIndex: '382', pointerEvents: 'none' });
  const group = L.layerGroup().addTo(map);
  let active = null,
    folders = [];
  // The local canvas covers the whole viewport. Resolve hits below it only
  // after local pole, sticker and route handlers have had the first choice.
  map.on('click', ({ layerPoint }) => {
    if (!folders.length || blocked() || document.getElementById('sheet').open) return;
    let hit,
      distance = 16;
    group.eachLayer((layer) => {
      if (layer.getLatLng) {
        const d = map.latLngToLayerPoint(layer.getLatLng()).distanceTo(layerPoint);
        if (d <= distance) {
          hit = layer;
          distance = d;
        }
      }
    });
    if (!hit)
      group.eachLayer((layer) => {
        const point = layer.closestLayerPoint?.(layerPoint);
        if (point && point.distance <= distance) {
          hit = layer;
          distance = point.distance;
        }
      });
    hit?.fire('click');
  });
  function select(t, fit) {
    active = active === t.key ? null : t.key;
    draw();
    const points = [...t.p, ...t.stickers].map((p) => [p.a, p.b]);
    if (active && fit && points.length) map.fitBounds(points, { maxZoom: 19, padding: [32, 32] });
    close();
  }
  function details(t, name, point) {
    const box = show(
      name || 'Объект команды',
      `<section class="team stack">
 <small>Только просмотр · ${escape(t.login)}</small>
 <b>${escape(t.name)}</b>
 <span>Проектировщик · ${escape(t.author)}</span>
 <span>Папка создана · ${escape(date(t.createdAt))}</span>
 <span>Открыт доступ · ${escape(date(t.sharedAt))}</span>
 ${point ? '<span>Опора · ' + escape(point.author || t.author) + ' · ' + escape(date(point.at)) + '</span>' : ''}
 <small>Опор ${t.p.length} · Стикеров ${t.stickers.length} · Путей ${t.routes.length}</small>
 <button class="primary">${active === t.key ? 'Снять подсветку' : 'Подсветить всю папку'}</button>
 </section>`,
    );
    box.querySelector('button').onclick = () => select(t, true);
  }
  function draw() {
    group.clearLayers();
    for (const t of folders) {
      const highlight = t.key === active;
      const color = highlight ? '#6323d2' : '#515d68';
      const base = {
        pane,
        interactive: false,
        bubblingMouseEvents: false,
        color,
        opacity: highlight ? 1 : 0.75,
      };
      const coords = new Map(t.p.map((p) => [p.id, [p.a, p.b]]));
      for (const route of t.routes) {
        if (route.hidden) continue;
        const path = route.ids.map((id) => coords.get(id));
        if (path.length < 2 || !path.every(Boolean)) continue;
        L.polyline(path, { ...base, weight: highlight ? 6 : 4, dashArray: '8 5' })
          .on('click', () => details(t, String(route.name || 'Путь')))
          .addTo(group);
      }
      for (const p of t.stickers) {
        const symbol =
          typeof p.image === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(p.image)
            ? '<img alt="" src="' + p.image + '">'
            : escape(p.symbol || '◆');
        const icon = L.divIcon({
          className: highlight ? 'team-pin lit' : 'team-pin',
          iconSize: [24, 24],
          html: symbol,
        });
        L.marker([p.a, p.b], { pane, icon, interactive: false, keyboard: false, bubblingMouseEvents: false })
          .on('click', () => details(t, String(p.name)))
          .addTo(group);
      }
      for (const p of t.p) {
        L.circleMarker([p.a, p.b], {
          ...base,
          radius: highlight ? 9 : 7,
          weight: 2,
          fillColor: highlight ? '#e4d4ff' : '#c3cdd5',
          fillOpacity: 0.9,
        })
          .on('click', () => details(t, [p.custom, p.t].filter(Boolean).join(' · '), p))
          .addTo(group);
      }
    }
  }
  return {
    update(files) {
      folders = [];
      for (const [name, { packet }] of files)
        for (const t of packet.trips)
          folders.push({ ...t, key: name + t.id, author: packet.author, login: packet.login });
      if (!folders.some((t) => t.key === active)) active = null;
      draw();
    },
    list(box) {
      for (const t of folders) {
        const b = document.createElement('button');
        b.textContent = t.name + ' · ' + t.author + ' · ' + t.p.length;
        b.onclick = () => details(t, 'Выезд команды');
        box.append(b);
      }
    },
  };
}

export function createTeam({ map, show, close, notify, escape, data, store, blocked = () => false }) {
  const overlay = createOverlay(map, show, close, escape, blocked);
  let session,
    timer,
    connecting,
    message = '';
  function status(text) {
    message = text;
    const label = document.getElementById('teamState');
    if (label) label.textContent = text;
  }
  function disconnect() {
    clearTimeout(timer);
    connecting?.controller.abort();
    session?.controller.abort();
    connecting = session = null;
    overlay.update(new Map());
    status('');
  }
  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => sync(session), delay);
  }
  function changed() {
    if (!session) return;
    const next = snapshot(session, data());
    if (next === session.pending) return;
    session.pending = next;
    if (session.pending === session.plain) return;
    status('Ожидает отправки');
    if (!session.busy && !session.queued) {
      session.queued = true;
      schedule(1600);
    }
  }
  async function sync(s, initial = false) {
    if (!s || s.busy) return;
    s.busy = true;
    s.queued = false;
    const live = () => (initial ? connecting === s : session === s);
    try {
      if (!initial && (!navigator.onLine || document.hidden)) return;
      const info = await request(s, '');
      check(info.private === true, 'Нужен закрытый репозиторий Mapka-Data');
      const listing = await request(s, '/contents');
      check(Array.isArray(listing) && listing.length < 1000, 'Проверьте размер каталога на GitHub');
      const files = listing.filter((f) => /^field-\d+-[a-f0-9-]{36}\.bin$/.test(f.name) && f.type === 'file');
      const anchor = listing.find((f) => f.name === marker);
      if (!anchor) {
        check(
          initial && !files.length && !s.profile.sha,
          'Нет файла проверки пароля. Обратитесь к владельцу',
        );
        s.anchor = await put(s, marker, marker);
      } else if (anchor.sha !== s.anchor) {
        check((await readFile(s, anchor)) === marker);
        s.anchor = anchor.sha;
      }
      let dirty = false;
      for (const f of files) {
        if (f.name === s.name) {
          if (initial || f.sha !== s.profile.sha) {
            const remote = await readFile(s, f);
            if (!initial && remote !== s.pending) continue;
            s.plain = remote;
            if (s.plain === s.pending && f.sha !== s.profile.sha) {
              s.profile.sha = f.sha;
              if (!initial && live()) store();
            }
          }
          continue;
        }
        if (s.files.get(f.name)?.sha === f.sha) continue;
        const packet = unpack(await readFile(s, f));
        s.files.set(f.name, { sha: f.sha, packet });
        dirty = true;
      }
      for (const name of s.files.keys())
        if (!files.some((f) => f.name === name)) {
          s.files.delete(name);
          dirty = true;
        }
      if (!live()) return;
      if (dirty) {
        overlay.update(s.files);
        const list = document.querySelector('[data-peers]');
        if (!initial && list) {
          list.replaceChildren();
          overlay.list(list);
        }
      }
      const sha = files.find((f) => f.name === s.name)?.sha;
      check(sha === s.profile.sha, 'Версия на GitHub изменилась. Отправка остановлена для защиты данных');
      if (!initial && s.pending !== s.plain && (sha || JSON.parse(s.pending).trips.length)) {
        const next = s.pending;
        const uploaded = await put(s, s.name, next, sha);
        if (!live()) return;
        s.plain = next;
        s.profile.sha = uploaded;
        store();
      }
      if (!initial) {
        status(
          'Проверено ' +
            new Date().toLocaleTimeString('ru-RU') +
            ' · папок в доступе ' +
            JSON.parse(s.plain || '{"trips":[]}').trips.length,
        );
        s.failure = '';
      }
    } catch (e) {
      if (initial) throw e;
      if (!live()) return;
      const msg = errorText(e);
      if (msg !== s.failure) notify(msg);
      status(msg);
      s.failure = msg;
    } finally {
      s.busy = false;
      if (!initial && live())
        schedule(
          s.failure
            ? 30000
            : s.pending !== s.plain &&
                s.pending !== undefined &&
                (s.profile.sha || JSON.parse(s.pending).trips.length)
              ? 3000
              : 10000,
        );
    }
  }

  function created(t) {
    if (session?.profile.auto) session.profile.shares[t.id] = Date.now();
  }
  function label(t) {
    return session?.profile.shares[t.id] ? 'Закрыть доступ' : 'Поделиться';
  }
  function share(t) {
    if (!session) return open(t);
    const shares = session.profile.shares;
    const stop = !!shares[t.id];
    const box = show(
      label(t),
      `<section class="team stack"><b>${escape(t.name)}</b><p>${stop ? 'Папка исчезнет с карты команды после синхронизации. История GitHub сохранится.' : 'Команда увидит название, автора, опоры, видимые пути и стикеры. Фото, аудио и заметки останутся на устройстве.'}</p><button class="primary">${label(t)}</button></section>`,
    );
    box.querySelector('button').onclick = () => {
      if (!session || !data().trips.includes(t)) return close();
      if (stop) delete shares[t.id];
      else shares[t.id] = Date.now();
      close();
      store();
      notify('Проверьте отправку в разделе «Команда»');
    };
  }
  function open(target) {
    if (session) {
      const s = session;
      const root = show(
        'Команда',
        `<section class="team stack">
 <b>${escape(s.profile.author)} · ${escape(s.login)}</b><small>${escape(s.repo)}</small>
 <span id="teamState" role="status">${escape(message)}</span>
 <label><input type="checkbox" ${s.profile.auto ? 'checked' : ''}> Делиться новыми выездами</label>
 <div class="row"><button class="primary">Обновить</button><button>Отключиться</button></div>
 <small>Настройки доступа к отдельным выездам — в «Папки выездов → Изменить». Отключение остановит обмен. Уже отправленные папки останутся на GitHub.</small>
 <b>Выезды коллег</b><div class="stack" data-peers></div></section>`,
      );
      root.querySelector('input').onchange = (e) => {
        s.profile.auto = e.target.checked;
        store();
      };
      root.querySelector('.primary').onclick = () => {
        status('Проверяем…');
        sync(s);
      };
      root.querySelector('button:last-child').onclick = () => {
        disconnect();
        close();
      };
      overlay.list(root.querySelector('[data-peers]'));
      return;
    }
    const root = show(
      'Команда',
      `<section class="team stack">
 <small>Закрытый репозиторий Mapka-Data. Токен и пароль действуют в этой вкладке до отключения или перезагрузки.</small>
 <label>Имя проектировщика<input maxlength="80" data-author></label>
 <label>Владелец Mapka-Data<input autocomplete="off" data-owner></label>
 <label>Личный токен GitHub<input type="password" autocomplete="off" data-token></label>
 <label>Общий пароль команды<input type="password" autocomplete="off" data-password placeholder="Не менее 16 символов"></label>
 <label><input type="checkbox" checked data-auto> Делиться новыми выездами</label>
 <small>Старые папки открываются вручную. Для пустого хранилища первый вход задаёт общий пароль.</small>
 <span id="teamState" role="status"></span>
 <button class="primary">Подключиться</button></section>`,
    );
    const q = (attr) => root.querySelector('[data-' + attr + ']');
    const prefs = data().prefs;
    q('author').value = prefs.teamAuthor || prefs.author || '';
    q('owner').value = prefs.teamOwner || 'nomer156';
    const button = root.querySelector('button');
    button.onclick = async () => {
      const author = q('author').value.trim(),
        owner = q('owner').value.trim().toLowerCase(),
        token = q('token').value.trim(),
        password = q('password').value;
      if (!author || !/^[-a-z0-9]{1,39}$/.test(owner) || !token || password.trim().length < 16)
        return status('Укажите имя, владельца, токен и пароль от 16 символов');
      button.disabled = true;
      status('Проверяем доступ…');
      connecting?.controller.abort();
      const s = (connecting = {
        controller: new AbortController(),
        repo: owner + '/Mapka-Data',
        token,
        files: new Map(),
      });
      try {
        const user = await request(s, '/user');
        check(Number.isSafeInteger(user.id));
        s.login = user.login;
        s.key = await makeKey(password, s.repo);
        const id = owner + '/' + user.id;
        const saved = prefs.teamProfiles?.[id];
        s.profile = { device: crypto.randomUUID(), shares: {}, ...saved, author, auto: q('auto').checked };
        s.name = 'field-' + user.id + '-' + s.profile.device + '.bin';
        s.pending = snapshot(s, data());
        await sync(s, true);
        if (!button.isConnected || s !== connecting) return;
        prefs.teamOwner = owner;
        prefs.teamAuthor = author;
        prefs.teamProfiles ??= {};
        prefs.teamProfiles[id] = s.profile;
        s.pending = s.plain || JSON.stringify({ login: s.login, author: s.profile.author, trips: [] });
        session = s;
        connecting = null;
        store();
        status('Подключено');
        schedule(1000);
        if (target) share(target);
        else open();
      } catch (e) {
        if (s === connecting) status(errorText(e));
      } finally {
        if (s === connecting) {
          connecting = null;
          overlay.update(new Map());
        }
        button.disabled = false;
      }
    };
  }
  document.getElementById('sheet')?.addEventListener('close', () => {
    connecting?.controller.abort();
    connecting = null;
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && session) schedule(300);
  });
  window.addEventListener('online', () => {
    if (session) schedule(300);
  });
  window.addEventListener('offline', () => {
    if (session) status('Без сети · обмен продолжится при подключении');
  });
  return { open: () => open(), changed, created, label, share, disconnect };
}
