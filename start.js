// This path isn't in 2.1's cache. Update the shell without clearing IndexedDB,
// closing other tabs, or leaving a second launch screen in browser history.
async function update() {
  if (!navigator.onLine || !navigator.serviceWorker) return;
  const sw = navigator.serviceWorker;
  const registration = await sw.register('./sw.js', { updateViaCache: 'none' });
  if (!registration.installing && !registration.waiting && registration.active) await registration.update();
  const next = registration.installing || registration.waiting || registration.active;
  if (!next || next.state === 'activated' || next.state === 'redundant') return;
  await new Promise((resolve) =>
    next.addEventListener('statechange', () => {
      if (next.state === 'activated' || next.state === 'redundant') resolve();
    }),
  );
}
Promise.race([update().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 9000))]).then(() =>
  location.replace('./'),
);
