import { maxAge } from './movement.js';
const MAX_AGE = 3000;
const lifetime = (p) => Math.min(MAX_AGE, maxAge(p.speed));
const MAX_ACCURACY = 10;
const MIN_SPEED = 1.5;
const MAX_SPEED = 65;
const RAD = Math.PI / 180;
const wrap = (degrees) => ((degrees + 540) % 360) - 180;

// Local east/north scale on WGS84. The offset is measured in metres on the
// ground and remains unchanged if the map is rotated or zoomed.
function metresPerDegree(lat) {
  const phi = lat * RAD;
  const e2 = 0.0066943799901413165;
  const q = 1 - e2 * Math.sin(phi) ** 2;
  const n = 6378137 / Math.sqrt(q);
  return [(RAD * n * (1 - e2)) / q, RAD * n * Math.cos(phi)];
}

function project(p, angle, metres) {
  const [north, east] = metresPerDegree(p.a);
  return [
    p.a + (metres * Math.cos(angle * RAD)) / north,
    wrap(p.b + (metres * Math.sin(angle * RAD)) / east),
  ];
}

function displacement(from, to) {
  const [north, east] = metresPerDegree(to.a);
  const x = wrap(to.b - from.b) * east;
  const y = (to.a - from.a) * north;
  return { distance: Math.hypot(x, y), course: Math.atan2(x, y) / RAD };
}

function estimate(samples, p) {
  const hasSpeed = Number.isFinite(p.speed);
  if (hasSpeed && p.speed < MIN_SPEED) return { reason: 'Нет движения' };
  if (hasSpeed && p.speed > MAX_SPEED) return { reason: 'Проверьте GPS' };

  const last = samples.at(-1);
  if (last) {
    const dt = (p.time - last.time) / 1000;
    if (displacement(last, p).distance > MAX_SPEED * dt + last.r + p.r)
      return { reason: 'Скачок GPS', reset: true };
  }

  // Use the shortest reliable baseline, to avoid lag on bends. A stationary
  // receiver may report a heading, so also require speed or actual movement.
  let track;
  for (let i = samples.length - 1; i >= 0; i--) {
    const prev = samples[i];
    const dt = (p.time - prev.time) / 1000;
    if (dt < 0.4) continue;
    const { distance, course } = displacement(prev, p);
    if (distance > Math.max(4, prev.r + p.r) && distance / dt >= MIN_SPEED) {
      track = course;
      break;
    }
  }
  if (hasSpeed && Number.isFinite(p.heading) && p.heading >= 0 && p.heading < 360) {
    if (track !== undefined && Math.abs(wrap(track - p.heading)) > 65)
      return { reason: 'Курс меняется', reset: true };
    return { course: p.heading };
  }
  return track === undefined ? { reason: 'Жду курс GPS' } : { course: track };
}

export function createHighway({ map, show, close, notify, onChange, onStatus }) {
  const L = window.L;
  const group = L.layerGroup().addTo(map);
  let enabled = false;
  let side = 1;
  let metres = 7;
  let samples = [];
  let latest = null;
  let timer;

  function reason() {
    if (!latest) return 'Жду GPS';
    if (Date.now() - latest.time >= lifetime(latest) || latest.time > Date.now() + 500) return 'GPS устарел';
    return latest.reason || '';
  }
  function position() {
    if (!enabled || reason()) return null;
    const [a, b] = project(latest, latest.course + 90 * side, metres);
    if (Math.abs(a) > 85) return null;
    const direction = side < 0 ? 'слева' : 'справа';
    return {
      a,
      b,
      src: 'Магистраль · ' + direction + ' ' + metres + ' м · GPS ±' + Math.ceil(latest.r) + ' м',
    };
  }
  function status() {
    if (!enabled) return '';
    const prefix = (side < 0 ? '← ' : '→ ') + metres + ' м · ';
    return prefix + (reason() || '±' + Math.ceil(latest.r) + ' м');
  }
  function draw() {
    clearTimeout(timer);
    group.clearLayers();
    if (!enabled) return;
    if (latest && !reason()) {
      timer = setTimeout(
        () => {
          group.clearLayers();
          onStatus?.();
        },
        latest.time + lifetime(latest) - Date.now() + 5,
      );
    }
    const target = position();
    if (!target) return;
    const base = [latest.a, latest.b];
    const pin = [target.a, target.b];
    const style = { interactive: false, color: '#b04d08', opacity: 1 };
    L.polyline([base, pin], { ...style, weight: 3, dashArray: '4 3' }).addTo(group);
    L.circleMarker(pin, {
      ...style,
      radius: 8,
      weight: 3,
      fillColor: '#ffdd72',
      fillOpacity: 0.85,
    }).addTo(group);
  }

  function lost() {
    samples = [];
    latest = null;
    draw();
  }
  function fix(a, b, r, time, heading, speed) {
    if (
      ![a, b, time, r].every(Number.isFinite) ||
      Math.abs(a) > 84.9999 ||
      Math.abs(b) > 180 ||
      r < 0 ||
      time > Date.now() + 500 ||
      Date.now() - time >= MAX_AGE
    )
      return lost();
    if (latest && time === latest.time) return;
    if (latest && time < latest.time) return lost();
    if (r > MAX_ACCURACY) {
      samples = [];
      latest = { time, reason: 'GPS ±' + Math.ceil(r) + ' м' };
      return draw();
    }
    if (!latest || time - latest.time > MAX_AGE) samples = [];
    samples = samples.filter((s) => time - s.time <= 5500);
    const p = { a, b, r, time, heading, speed };
    const result = estimate(samples, p);
    latest = { ...p, ...result };
    // A bad fix cannot become the baseline for the next measurement.
    if (result.reset || (Number.isFinite(speed) && speed > MAX_SPEED)) samples = [];
    else {
      if (Number.isFinite(speed) && speed < MIN_SPEED) samples = [];
      samples.push(p);
      if (samples.length > 32) samples.shift();
    }
    draw();
  }

  function change(active) {
    enabled = active;
    document.getElementById('highway')?.setAttribute('aria-pressed', String(enabled));
    draw();
    onChange(enabled);
  }
  function disable() {
    if (enabled) change(false);
  }
  function open() {
    let choice = side;
    const root = show(
      'Магистраль',
      `
      <small>Для пассажира. Сторона считается по ходу движения. Жёлтая точка показывает, куда попадёт опора.</small>
      <div class="row highway-side">
        <button data-side="-1">← Слева</button>
        <button data-side="1">Справа →</button>
      </div>
      <label class="highway-distance">Смещение
        <select aria-label="Смещение в метрах">
          ${[5, 6, 7, 8, 9, 10].map((n) => '<option value="' + n + '">' + n + ' м</option>').join('')}
        </select>
      </label>
      <small>При остановке, потере курса или слабом GPS добавление недоступно. Точность зависит от GPS и задержки измерения.</small>
      <button class="primary">${enabled ? 'Применить' : 'Включить'}</button>
      ${enabled ? '<button data-disable>Выключить магистраль</button>' : ''}`,
    );
    const buttons = root.querySelectorAll('[data-side]');
    const distance = root.querySelector('select');
    distance.value = String(metres);
    function choose(value) {
      choice = value;
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.side) === value)));
    }
    choose(choice);
    buttons.forEach((b) => (b.onclick = () => choose(Number(b.dataset.side))));
    root.querySelector('.primary').onclick = () => {
      side = choice;
      metres = Number(distance.value);
      close();
      change(true);
      notify(status());
    };
    if (enabled)
      root.querySelector('[data-disable]').onclick = () => {
        close();
        disable();
      };
  }
  return { open, active: () => enabled, disable, fix, lost, position, status };
}
