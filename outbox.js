// Only encrypted files enter this queue. Never persist passphrases or account credentials.
import { show, notify } from './ui.js';
import { download } from './field.js';

async function access(mode, callback) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('Mapka.outbox', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', mode);
      const req = callback(tx.objectStore('files'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function keep(blob) {
  if ((await blob.slice(0, 11).text()) !== 'MAPKA2-AES1') throw Error('Требуется защищённый файл');
  const record = { id: crypto.randomUUID(), date: Date.now(), blob };
  await access('readwrite', (s) => s.add(record));
}
export async function outbox() {
  const box = show(
    'Защищённые пакеты',
    '<p>Пакеты остаются на устройстве до удаления. Скачайте файл и перенесите в разрешённое закрытое хранилище. Проверьте восстановление на другом устройстве.</p><small>Папка на этом устройстве не защитит от его потери.</small>',
  );
  const root = document.createElement('div');
  root.className = 'stack';
  box.append(root);
  try {
    const files = await access('readonly', (s) => s.getAll());
    if (!root.isConnected) return;
    if (!files.length) {
      root.textContent = 'Сохранённых пакетов пока нет';
      return;
    }
    for (const { blob, id, date } of files.sort((a, b) => b.date - a.date)) {
      const file = new File([blob], id + '.mapka', { type: 'application/octet-stream' });
      const title = document.createElement('b');
      title.textContent = new Date(date).toLocaleString('ru') + ' · ' + Math.ceil(file.size / 1024) + ' КБ';
      const row = document.createElement('div');
      row.className = 'row';
      function button(text, action) {
        const btn = document.createElement('button');
        btn.textContent = text;
        btn.onclick = async () => {
          try {
            await action();
          } catch (e) {
            if (e.name !== 'AbortError') notify(e.message);
          }
        };
        row.append(btn);
        return btn;
      }
      button('Скачать', () => download(file.name, file));
      if (navigator.canShare?.({ files: [file] }))
        button('Передать', () => navigator.share({ files: [file] }));
      button('Удалить', async () => {
        if (!confirm('Убрать этот пакет с устройства? Выезды не удалятся.')) return;
        await access('readwrite', (s) => s.delete(id));
        if (root.isConnected) await outbox();
      }).className = 'danger';
      root.append(title, row);
    }
  } catch {
    notify('Не удалось прочитать пакеты. Проверьте доступ к хранилищу.');
  }
}
