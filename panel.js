import { $, notify, icon } from './ui.js';
import { tags } from './field.js';

export function createPanel(map, prefs, store, render, toggleTagLock) {
  const panel = $('panel'),
    handle = $('handle'),
    grid = $('tags'),
    apply = $('apply');
  let order = prefs.tagOrder;
  if (!Array.isArray(order) || order.length !== tags.length || !tags.every((_, i) => order.includes(i)))
    order = tags.map((_, i) => i);
  function arrange() {
    for (const i of order) grid.insertBefore($('tag' + i), $('reset'));
  }
  arrange();
  let folded = false,
    enabled = true,
    automatic = false,
    manualOverride = false;
  const compact = () => folded && enabled;
  const unlock = $('unlockTags');
  unlock.onclick = toggleTagLock;
  bindSwipe(apply, toggleTagLock);
  function update(allow, selected, canLock, locked) {
    enabled = allow;
    handle.hidden = !enabled;
    const small = compact();
    panel.classList.toggle('compact', small);
    handle.setAttribute('aria-expanded', !small);
    handle.setAttribute('aria-label', small ? 'Развернуть панель' : 'Свернуть панель');
    if (small && apply.parentElement !== grid) grid.append(apply);
    if (!small && apply.parentElement !== $('actions')) $('actions').append(apply);
    if (small && unlock.parentElement === $('actions')) $('stored').after(unlock);
    if (!small && unlock.parentElement !== $('actions')) apply.before(unlock);
    unlock.hidden = !locked;
    panel.classList.toggle('tag-locked', locked);
    apply.dataset.swipe = canLock ? 'on' : 'off';
    apply.title = !canLock
      ? ''
      : locked
        ? 'Добавить с закреплёнными тегами'
        : 'Удерживайте и потяните вверх для фиксации';
    const hidden = selected.filter((n) => !order.slice(0, 3).includes(n)).length;
    handle.dataset.extra = small && hidden ? 'Ещё ' + hidden : '';
  }
  function change(small, byZoom = false) {
    if (!byZoom) manualOverride = !small && span() >= 300;
    if (folded === small) return;
    const y = panel.getBoundingClientRect().top;
    folded = small;
    automatic = byZoom;
    panel.scrollTop = 0;
    render();
    const dy = y - panel.getBoundingClientRect().top;
    if (dy && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      panel.animate(
        [{ transform: 'translateY(' + Math.max(-80, Math.min(140, dy)) + 'px)' }, { transform: 'none' }],
        { duration: 165, easing: 'ease-out' },
      );
  }
  // Same width as the scale control. Its displayed value is rounded by Leaflet.
  const span = () =>
    map.distance(
      map.containerPointToLatLng([0, map.getSize().y / 2]),
      map.containerPointToLatLng([80, map.getSize().y / 2]),
    );
  let last = map.getZoom();
  map.on('zoomend', () => {
    const zoom = map.getZoom(),
      meters = span();
    const outward = zoom < last;
    last = zoom;
    if (meters < 300) {
      manualOverride = false;
      if (automatic) change(false);
    } else if (outward && !manualOverride) change(true, true);
  });
  let drag;
  handle.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    handle.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, y: e.clientY };
  };
  handle.onpointermove = (e) => {
    if (e.pointerId !== drag?.id) return;
    const delta = e.clientY - drag.y;
    const dy = compact() ? Math.max(-42, Math.min(0, delta * 0.55)) : Math.min(90, Math.max(0, delta * 0.65));
    panel.style.transform = 'translateY(' + dy + 'px)';
  };
  handle.onlostpointercapture = () => {
    drag = null;
    panel.style.transform = '';
  };
  handle.onpointerup = (e) => {
    if (e.pointerId !== drag?.id) return;
    const delta = e.clientY - drag.y;
    panel.style.transform = '';
    drag = null;
    if (Math.abs(delta) < 7) change(!compact());
    else if (Math.abs(delta) > 18) change(delta > 0);
  };
  handle.onclick = (e) => {
    if (!e.detail) change(!compact());
  };

  // Hold and drag, or hold, release, then tap another tag. Only display order changes.
  let press,
    source,
    target,
    until = 0,
    clearTimer;
  function reset() {
    clearTimeout(press?.timer);
    clearTimeout(clearTimer);
    source?.classList.remove('pickup');
    target?.classList.remove('drop');
    press = source = target = null;
  }
  function swap(dest) {
    if (!source || !dest || dest === source) return reset();
    const a = order.indexOf(+source.dataset.tag),
      b = order.indexOf(+dest.dataset.tag);
    [order[a], order[b]] = [order[b], order[a]];
    prefs.tagOrder = order;
    reset();
    arrange();
    render();
    store();
  }
  const at = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-tag]');
  grid.oncontextmenu = (e) => {
    if (e.target.closest('[data-tag]')) e.preventDefault();
  };
  grid.addEventListener(
    'click',
    (e) => {
      const button = e.target.closest('[data-tag]');
      if (!button) return;
      if (source || Date.now() < until) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (source && button !== source) swap(button);
      }
    },
    true,
  );
  for (const i of order) {
    const button = $('tag' + i);
    button.dataset.tag = i;
    button.onpointerdown = (e) => {
      if (!enabled || e.button !== 0 || !e.isPrimary) return;
      until = 0;
      if (source) return;
      button.setPointerCapture(e.pointerId);
      press = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        timer: setTimeout(() => {
          source = button;
          button.classList.add('pickup');
          notify('Перетащите на другую кнопку или нажмите её');
        }, 420),
      };
    };
    button.onpointermove = (e) => {
      if (e.pointerId !== press?.id) return;
      if (!source) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 9) reset();
        return;
      }
      target?.classList.remove('drop');
      target = at(e);
      if (target !== source) target?.classList.add('drop');
    };
    button.onpointercancel = reset;
    button.onpointerup = (e) => {
      if (e.pointerId !== press?.id) return;
      clearTimeout(press.timer);
      press = null;
      if (!source) return;
      until = Date.now() + 320;
      const dest = at(e);
      if (dest !== source) return swap(dest);
      clearTimer = setTimeout(reset, 5500);
    };
  }
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (source && !e.target.closest('[data-tag]')) reset();
    },
    true,
  );
  return { compact, update };
}

// Pointer capture keeps the swipe attached to the confirmation button above the panel.
function bindSwipe(button, toggle) {
  const hint = $('lockHint');
  const threshold = 48;
  let press = null,
    suppress = false;
  function showHint() {
    const rect = button.getBoundingClientRect();
    hint.innerHTML = icon('unlockTags') + '<span></span>';
    hint.style.left = Math.max(8, Math.min(rect.right - 140, window.innerWidth - 148)) + 'px';
    hint.style.top = Math.max(8, rect.top - 85) + 'px';
    hint.hidden = false;
    paint();
  }
  function paint() {
    const ready = press.dy >= threshold && Math.abs(press.dx) < press.dy;
    hint.classList.toggle('ready', ready);
    const locked = !$('unlockTags').hidden;
    hint.querySelector('span').textContent = ready ? 'Отпустите' : locked ? '↑ Снять' : '↑ Закрепить';
    hint.style.setProperty('--progress', Math.min(1, Math.max(0, press.dy / threshold)));
    return ready;
  }
  function clear() {
    if (!press) return;
    clearTimeout(press.timer);
    press = null;
    hint.hidden = true;
  }
  function cancel() {
    if (press) suppress = true;
    clear();
  }
  button.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    suppress = false;
    if (button.disabled || button.dataset.swipe !== 'on') return;
    button.setPointerCapture(e.pointerId);
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, dy: 0, dx: 0, timer: setTimeout(showHint, 250) };
  });
  function track(e) {
    press.dx = e.clientX - press.x;
    press.dy = press.y - e.clientY;
    if (Math.hypot(press.dx, press.dy) > 10) suppress = true;
    if (hint.hidden && press.dy > 10) {
      clearTimeout(press.timer);
      showHint();
    }
    return !hint.hidden && paint();
  }
  // Prevent a fast upward stroke from starting a fling that consumes the next tap.
  button.addEventListener(
    'touchmove',
    (e) => {
      if (press && e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
  button.addEventListener('pointermove', (e) => {
    if (press?.id === e.pointerId) track(e);
  });
  button.addEventListener('pointerup', (e) => {
    if (press?.id !== e.pointerId) return;
    const ready = track(e);
    suppress ||= !hint.hidden;
    clear();
    if (ready) toggle();
  });
  button.addEventListener('pointercancel', cancel);
  button.addEventListener('lostpointercapture', cancel);
  window.addEventListener('blur', cancel);
  button.addEventListener('contextmenu', (e) => e.preventDefault());
  // A swipe must never also submit a point. Preserve keyboard activation.
  button.addEventListener(
    'click',
    (e) => {
      if (suppress && e.detail !== 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      suppress = false;
    },
    true,
  );
}
