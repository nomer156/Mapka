// The browser chooses the GNSS cadence. Ask for one fresh reading when a
// moving receiver lags. Never treat a repeated timestamp as a new measurement.
const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };
export function createReceiver({ accept, failed, active, current }) {
  let watch = null,
    pending = false,
    generation = 0,
    lastProbe = 0;
  function receive({ coords: c, timestamp }) {
    accept(c.latitude, c.longitude, c.accuracy, timestamp, c.heading, c.speed);
  }
  function stop() {
    ++generation;
    if (watch !== null) navigator.geolocation?.clearWatch(watch);
    watch = null;
    pending = false;
  }
  function start() {
    if (watch !== null) return;
    if (!navigator.geolocation || !isSecureContext) return failed();
    const id = ++generation;
    watch = navigator.geolocation.watchPosition(
      (p) => {
        if (id === generation) receive(p);
      },
      (e) => {
        if (id !== generation) return;
        // Timeouts and temporary loss do not cancel the underlying subscription.
        if (e.code === 1) failed();
        else if (!current() || Date.now() - current().time > 10000) failed(true);
      },
      options,
    );
  }
  function probe(force = false) {
    if (
      watch === null ||
      pending ||
      document.hidden ||
      !active() ||
      !navigator.geolocation?.getCurrentPosition
    )
      return;
    const now = Date.now(),
      fix = current();
    const fast = fix?.speed >= 3;
    const delay = fast ? 650 : fix?.speed >= 1.5 ? 1200 : 4000;
    if (!force && (!fix || (!fix.suspect && now - fix.time < delay) || now - lastProbe < delay)) return;
    if (now - lastProbe < 500) return;
    lastProbe = now;
    pending = true;
    const id = generation;
    function done(p) {
      if (id !== generation) return;
      pending = false;
      if (p && active()) receive(p);
    }
    navigator.geolocation.getCurrentPosition(done, () => done(), { ...options, timeout: fast ? 1600 : 4000 });
  }
  document.addEventListener('visibilitychange', () => probe(true));
  return { start, stop, probe, running: () => watch !== null };
}

export function maxAge(speed) {
  // At road speed avoid accepting a point many vehicle lengths behind.
  return speed >= 3 ? Math.max(1000, Math.min(2000, 10000 / speed)) : 10000;
}

export function createMotion(map) {
  const group = L.layerGroup().addTo(map);
  let dot, ring, frame;
  function reset() {
    cancelAnimationFrame(frame);
    group.clearLayers();
    dot = ring = null;
  }
  function display(fix, center, interval) {
    cancelAnimationFrame(frame);
    const target = L.latLng(fix.ll);
    const from = dot?.getLatLng();
    if (!dot) {
      ring = L.circle(target, { radius: fix.r, interactive: false, weight: 1, color: '#176cd4' }).addTo(
        group,
      );
      dot = L.circleMarker(target, {
        radius: 6,
        color: 'white',
        fillColor: '#147dea',
        fillOpacity: 1,
        interactive: false,
      }).addTo(group);
    }
    ring.setRadius(fix.r);
    const distance = from?.distanceTo(target);
    const smooth =
      interval > 0 &&
      interval < 3500 &&
      distance > 0.5 &&
      distance < 45 &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches &&
      !document.hidden;
    const duration = smooth ? Math.min(350, interval * 0.55) : 0;
    if (center) {
      if (!smooth || map.getZoom() < 18 || !map.getBounds().contains(target))
        map.setView(target, Math.max(map.getZoom(), 18), { animate: false });
      else map.panTo(target, { animate: true, duration: duration / 1000, easeLinearity: 1 });
    }
    const start = performance.now();
    function draw() {
      const t = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      const ll =
        t === 1 ? target : [from.lat + (target.lat - from.lat) * t, from.lng + (target.lng - from.lng) * t];
      ring.setLatLng(ll);
      dot.setLatLng(ll);
      if (t < 1) frame = requestAnimationFrame(draw);
    }
    draw();
  }
  return { display, reset };
}
