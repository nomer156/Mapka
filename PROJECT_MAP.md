# Карта проекта

Исходный срез main — b8cc045. Это статический сайт без этапа сборки. Ищи функции по именам, номера строк относятся к этому срезу.

| Зона | Где читать | Контракт |
|---|---|---|
| Панели и теги | index.html 702–718, 919–941, refresh, code, submitPole | [Интерфейс](docs/UX.md) |
| Резервирование | index.html 721–765, backup, validateBackup, restore | [Данные](ARCHITECTURE.md) |
| GPS и мост Android | index.html 768–805, startGPS, F, fix, fresh | [Проверки](docs/QA.md) |
| Подложки | index.html 807–881, pick, here, fly, syncPins | [Офлайн](docs/OFFLINE.md) |
| Папки и выбор | index.html 884–918, persist, draw, folders, detail, relocate | [Сценарии](docs/UX.md) |
| ИнГео | index.html 961–975, msk, xy, rows, output | [Контроль](docs/QA.md) |
| Установка и кэш | manifest.webmanifest, icon.svg, sw.js | [Офлайн](docs/OFFLINE.md) |
| Публикация | README.md, .gitignore, .github/pull_request_template.md | [GitHub](docs/GITHUB.md) |

[Текущий шаг](PROJECT_CONTEXT.md) · [Этапы](docs/ROADMAP.md) · [Карта экранов](docs/SITEMAP.md) · [Роль](AGENTS.md)
