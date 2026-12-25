# Карта кода Mapka 2.0 RC

| Зона | Файлы | Точки входа |
|---|---|---|
| Каркас, темы, обратная связь | index.html, app.css, ui.js | show, close, notify, confirmAction |
| Сеанс, история, GPS и опоры | app.js | boot, commit, replay, select, preview, submit, fix, installBack |
| Теги, геодезия и формат | field.js | code, decode, xy, txt, download |
| Подложки, сравнение и лупа | maps.js | setupMaps, installLens |
| Схемы без сети | offline.js, offline.css | readArea, parseOSM, parseGeo, drawTile, initOffline |
| Проходимость | routes.js, routes.css | createRoutes, draw, preview, tap, vertices, join |
| Снимки, импорт и шифрование | storage.js | normalize, load, save, backup, restore |
| Передача пакетов | outbox.js | keep, outbox |
| Папки, отбор, статистика, TXT и копии | records.js | createRecords, folders, list, stats, preview, files |
| Ручка и перестановка тегов | panel.js | createPanel, update, swap |
| Стикеры | stickers.js, storage.js | createStickers, finish, normalize |
| PWA и доставка | sw.js, manifest.webmanifest, icon.svg, icon-*.png | версия кэша и перечень зависимостей |
| Встроенные зависимости | vendor/ | Leaflet 1.9.4 и Proj4js из исходного сайта, лицензии в LICENSE.md |

Исходный монолит — main на b8cc045. Карта прежнего кода доступна в c92d62b. [Архитектура](ARCHITECTURE.md) · [Контрольная точка](PROJECT_CONTEXT.md) · [Приёмка](docs/QA.md)
