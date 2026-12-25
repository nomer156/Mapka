import { show, close, notify, escape } from './ui.js';

function read(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
async function resize(file) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1440 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.78);
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function editNote(p, update) {
  const patch = { photo: p.photo || '', audio: p.audio || '' };
  const root = show(
    'Заметка к опоре',
    '<textarea rows="4" maxlength="20000" placeholder="Что важно при проектировании?">' +
      escape(p.note) +
      '</textarea><label>Фото<input type="file" accept="image/*"></label><img alt="Фото опоры"><button data-clear="photo">Убрать фото</button><label>Голосовая заметка<input type="file" accept="audio/*" capture></label><audio controls></audio><button data-clear="audio">Убрать запись</button><small>Фото уменьшается до 1440 пикселей. Запись до 5 МБ. Вложения сохраняются в новой копии, в TXT не входят.</small><button class="primary">Сохранить заметку</button>',
  );
  const q = (s) => root.querySelector(s);
  function render(key) {
    const media = q(key === 'photo' ? 'img' : 'audio');
    media.hidden = q('[data-clear=' + key + ']').hidden = !patch[key];
    if (patch[key]) media.src = patch[key];
    else media.removeAttribute('src');
  }
  let pending = 0;
  for (const [i, key] of ['photo', 'audio'].entries()) {
    render(key);
    q('[data-clear=' + key + ']').onclick = () => {
      patch[key] = '';
      render(key);
    };
    root.querySelectorAll('input')[i].onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const submit = q('.primary');
      submit.disabled = true;
      pending++;
      try {
        if (
          key === 'audio' &&
          (file.size > 5242880 || !/^audio\/(mp4|ogg|webm|wav|mpeg|aac|x-m4a)$/i.test(file.type))
        )
          throw Error('Выберите M4A, MP3, WAV, OGG, AAC или WebM до 5 МБ');
        const data = key === 'photo' ? await resize(file) : await read(file);
        if (submit.isConnected) {
          patch[key] = data;
          render(key);
        }
      } catch (error) {
        if (submit.isConnected) notify(error.message);
      } finally {
        submit.disabled = --pending > 0;
      }
    };
  }
  q('.primary').onclick = () => {
    patch.note = q('textarea').value.trim();
    close();
    update(patch);
  };
}
