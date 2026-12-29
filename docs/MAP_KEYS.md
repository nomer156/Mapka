# Подложки и ключи

## Яндекс

Нажмите название подложки слева вверху и выберите «Яндекс». С версии 2.4.1 браузер и Android получают изображения напрямую с tiles.api-maps.yandex.ru. Если загрузить схему не удалось, Mapka пытается открыть подготовленный район или OpenStreetMap.

Браузерный ключ Tiles API опубликован по решению владельца. Он виден в yandex.js и сетевых запросах. Для ограничения использования настройте [разрешённые домены](https://yandex.ru/maps-api/docs/tiles-api/limit.html) в кабинете Яндекса и следите за расходом. Домен для Mapka — nomer156.github.io. При смене ключа обновите yandex.js и номер кэша sw.js в обоих каталогах публикации.

Mapka запрашивает [схему в проекции web_mercator](https://yandex.ru/maps-api/docs/tiles-api/request.html), общей с Leaflet. Встроенный в CSS логотип получен из [официального комплекта](https://yandex.ru/maps-api/docs/tiles-api/index.html#using-logo). Спутник и гибрид остаются у Esri. Пакеты районов работают отдельно. Mapka не скачивает Яндекс для офлайна. У [бесплатного доступа](https://yandex.ru/maps-api/docs/tiles-api/index.html#ogranicheniya) лимит 30 запросов в секунду. Очередь в одной вкладке ограничивает скорость примерно до 20 тайлов в секунду. При общем ключе несколько устройств вместе могут превысить лимит.

JavaScript API, MapKit SDK, Static API и геокодер для этой схемы не нужны. Android-оболочка открывает тот же сайт.

## Другие поставщики

- [2ГИС Raster Tiles API](https://docs.2gis.com/maps/others/rastertiles/overview) поддерживает сторонние карты через публичный адрес тайлов. Потребуется действующий демо-ключ либо подписка.
- [Google Map Tiles API](https://developers.google.com/maps/documentation/tile/session_tokens) для 2D Tiles требует ключ и отдельную сессию. До подключения проверьте [тарифы, квоты и биллинг](https://developers.google.com/maps/documentation/tile/usage-and-billing).

Эти две подложки пока не подключены. Покупки не нужны для уже доступных карт.
