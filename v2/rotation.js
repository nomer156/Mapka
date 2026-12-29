// Rotate only the Leaflet scene. The crosshair, toolbars and scale stay in screen space.
const radians = Math.PI / 180;
const wrap = (degrees) => ((degrees + 540) % 360) - 180;
const angle = ([a, b]) => Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) / radians;
const transform = (p, bearing) => {
  const x = Math.cos(bearing * radians),
    y = Math.sin(bearing * radians);
  return L.point(p.x * x - p.y * y, p.x * y + p.y * x);
};
function rotatedSize(size, bearing) {
  const c = Math.abs(Math.cos(bearing * radians)),
    s = Math.abs(Math.sin(bearing * radians));
  return L.point(size.x * c + size.y * s, size.x * s + size.y * c);
}

export function installRotation(map) {
  const root = map.getContainer(),
    view = root.parentElement;
  const scene = document.createElement('div'),
    pane = map.getPane('mapPane');
  scene.className = 'map-rotation';
  pane.before(scene);
  scene.append(pane);
  const compass = document.createElement('button');
  compass.type = 'button';
  compass.className = 'north';
  compass.title = 'Вернуть север наверх';
  compass.innerHTML =
    '<svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true"><path fill="#dc4145" d="M12 0 6 13l6-3 6 3z"/><path fill="currentColor" d="m12 24 6-10-6-3-6 3z"/></svg>';
  view.querySelector('.tools.left').append(compass);
  let bearing = 0,
    gesture = null;
  const visible = () => L.point(view.clientWidth, view.clientHeight);

  // The actual Leaflet viewport includes enough margin to render all four visible corners.
  // Change it after the gesture, not per finger movement (avoids repeated tile downloads).
  const controls = root.querySelector('.leaflet-control-container');
  function resize() {
    const size = visible(),
      ext = rotatedSize(size, bearing);
    const x = Math.max(0, Math.ceil((ext.x - size.x) / 2));
    const y = Math.max(0, Math.ceil((ext.y - size.y) / 2));
    root.style.inset = `${-y}px ${-x}px`;
    controls.style.inset = `${y}px ${x}px`;
    if (map._loaded) map.invalidateSize({ animate: false, pan: true });
  }
  function turn(value) {
    bearing = wrap(value);
    scene.style.transform = bearing ? 'rotate(' + bearing + 'deg)' : '';
    root.style.setProperty('--map-bearing', bearing + 'deg');
    compass.hidden = !bearing;
    compass.firstElementChild.style.transform = 'rotate(' + bearing + 'deg)';
    compass.setAttribute('aria-label', 'Север ' + Math.round(bearing) + '°. Вернуть север наверх');
    map.fire('rotate', { bearing });
  }
  const input = map.mouseEventToContainerPoint.bind(map);
  map.mouseEventToContainerPoint = (event) => {
    const point = input(event);
    if (!bearing) return point;
    const center = map.getSize().divideBy(2);
    return center.add(transform(point.subtract(center), -bearing));
  };
  // Leaflet 1.9.4's drag handler uses raw client deltas, independently of click hit testing.
  // Apply the inverse rotation before it samples positions for drag inertia.
  const drag = map.dragging._draggable;
  drag.on('predrag', ({ originalEvent }) => {
    if (!bearing) return;
    const e = originalEvent.touches?.[0] ?? originalEvent;
    const delta = L.point(e.clientX, e.clientY).subtract(drag._startPoint);
    drag._newPos = drag._startPos.add(transform(delta, -bearing));
  });

  // Preserve the real viewport when centering all poles, routes or local extracts.
  const fit = map.fitBounds.bind(map);
  map.fitBounds = (bounds, options = {}) => {
    if (!bearing) return fit(bounds, options);
    const box = L.latLngBounds(bounds),
      pad = L.point(options.padding || [0, 0]);
    const size = visible().subtract(pad.multiplyBy(2));
    const px = L.bounds(map.project(box.getNorthWest()), map.project(box.getSouthEast())).getSize();
    const extent = rotatedSize(px, bearing);
    const scale = Math.min(Math.max(1, size.x) / extent.x, Math.max(1, size.y) / extent.y);
    const limit = Math.floor(map.getScaleZoom(scale) + 1e-8);
    return fit(bounds, {
      ...options,
      maxZoom: Math.max(map.getMinZoom(), Math.min(options.maxZoom ?? map.getMaxZoom(), limit)),
    });
  };
  const bounds = map.getBounds.bind(map);
  map.getBounds = () => {
    if (!bearing) return bounds();
    const center = map.getSize().divideBy(2),
      extent = rotatedSize(visible(), bearing).divideBy(2);
    return L.latLngBounds(
      map.containerPointToLatLng(center.subtract(extent)),
      map.containerPointToLatLng(center.add(extent)),
    );
  };
  function finish() {
    if (!gesture) return;
    const changed = gesture.rotating;
    gesture = null;
    if (!changed) return;
    if (Math.abs(bearing) < 3) turn(0);
    // Let Leaflet finish a simultaneous pinch before invalidating its center and zoom.
    requestAnimationFrame(resize);
  }
  function begin(e) {
    if (e.touches.length !== 2) return finish();
    gesture = { start: angle(e.touches), initial: bearing, rotating: false };
  }
  function twist(e) {
    if (!gesture || e.touches.length !== 2) return;
    const delta = wrap(angle(e.touches) - gesture.start);
    if (!gesture.rotating && Math.abs(delta) < 5) return;
    gesture.rotating = true;
    turn(gesture.initial + delta);
  }
  // Leaflet's native TouchZoom consumes both contacts later on document. Give it
  // unrotated input so the geographic point under the pinch midpoint stays fixed.
  const opts = { capture: true, passive: true };
  root.addEventListener('touchstart', begin, opts);
  root.addEventListener('touchmove', twist, opts);
  root.addEventListener('touchend', finish, opts);
  root.addEventListener('touchcancel', finish, opts);
  window.addEventListener('blur', finish);
  compass.onclick = () => {
    gesture = null;
    turn(0);
    resize();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(view);
  map.once('unload', () => {
    observer.disconnect();
    window.removeEventListener('blur', finish);
  });
  turn(0);
}
