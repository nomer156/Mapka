export const $ = (id) => document.getElementById(id);
export function escape(text) {
  const el = document.createElement('span');
  el.textContent = String(text ?? '');
  return el.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
const paths = {
  folder: 'm6 9 6 6 6-6',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
  txt: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  locate:
    'M12 2v3m0 14v3M2 12h3m14 0h3M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  plus: 'M12 4v16M4 12h16',
  minus: 'M4 12h16',
  fit: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  manual: 'M12 2v6m4 4h6M2 12h6m4 4v6M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  gps: 'm3 11 18-8-8 18-2-8z',
  route:
    'M7 6h10a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h10M7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0m14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  undo: 'M9 5 3 11l6 6M4 11h10q7 0 7 8',
  redo: 'm15 5 6 6-6 6m5-6H10q-7 0-7 8',
  close: 'm6 6 12 12M6 18 18 6',
  remove: 'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7',
  stickers:
    'M20 13V6a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h7l7-7Zm0 0h-4a3 3 0 0 0-3 3v4M8 9h.1M14 9h.1M8 13q1 1 2 1',
  unlockTags:
    'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm2 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  check: 'm4 12 5 5 11-11',
};
export const icon = (name) =>
  '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="' + paths[name] + '"/></svg>';
for (const name of Object.keys(paths)) {
  const el = $(name);
  if (el) el.insertAdjacentHTML(name === 'folder' ? 'beforeend' : 'afterbegin', icon(name));
}
$('cancel').innerHTML = icon('close');
for (const id of ['remove', 'close', 'cancel']) $(id).classList.add('iconOnly');
export function show(title, html) {
  $('title').textContent = title;
  const box = $('box');
  box.innerHTML = html;
  if (!$('sheet').open) $('sheet').showModal();
  $('sheet').scrollTop = 0;
  return box;
}
export function close() {
  if (!$('sheet').open) return false;
  $('sheet').close();
  $('box').replaceChildren();
  return true;
}
$('close').onclick = close;
$('sheet').addEventListener('cancel', (e) => {
  e.preventDefault();
  close();
});
let toastTimer;
export function notify(text) {
  if ($('sheet').open) {
    let msg = $('box').querySelector('.message');
    if (!msg) {
      msg = document.createElement('div');
      msg.className = 'message';
      msg.role = 'alert';
      $('box').append(msg);
    }
    msg.textContent = text;
    return;
  }
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3200);
}
export function confirmAction(title, text, label, action) {
  const root = show(
    title,
    '<p>' +
      escape(text) +
      '</p><div class="row"><button>Вернуться</button><button class="danger">' +
      escape(label) +
      '</button></div>',
  );
  root.querySelector('button').onclick = close;
  root.querySelector('.danger').onclick = () => {
    close();
    action();
  };
}
