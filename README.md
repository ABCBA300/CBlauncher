# CBlauncher

Кастомный лаунчер Minecraft на Electron: экземпляры, моды, скины, серверы и несколько аккаунтов в одном месте.
Тёмная тема с выбираемым цветом акцента, **200 языков** интерфейса (включая шуточные — 0/1, шифр, Leet, реверс, пиратский, эмодзи, токипона, латынь, клингонский), установщик Windows и автообновления через GitHub Releases.

## Система версий

Формат: **`Главная.Глобальное изменение.Патч`** — например `1.1.0`
(совместим с SemVer, теги `vX.Y.Z`; именно по этим цифрам работают автообновления).

- **Главная** — крупные вехи и несовместимые изменения (1 → 2 → …).
- **Глобальное изменение** — большой блок новых возможностей (например, +150 языков или новый интерфейс).
- **Патч** — исправления багов и мелкие правки.

## Возможности

- **Экземпляры** — отдельная папка для каждого (или общая игровая папка — переключается в настройках), поиск, сортировка, иконка-эмодзи, создание/переименование/удаление, экспорт и импорт `.zip`. Миры (`saves`) и настройки игры (`options.txt`) общие для всех экземпляров.
- **Версии и загрузчики** — Vanilla, Fabric, Forge, NeoForge, Quilt, снапшоты по желанию. Метаданные, профили, инсталляторы и библиотеки качаются через зеркала BMCLAPI/CERNET, если официальные хосты недоступны.
- **Аккаунты** — несколько аккаунтов с переключением: офлайн, Ely.by (вход + 2FA, `authlib-injector`), Microsoft (device code flow); аватарка — голова из скина.
- **Моды** — каталоги Modrinth (через зеркало MCIM, если `api.modrinth.com` недоступен) и CurseForge (бесплатный API-ключ; обход заблокированного CDN и файлов с `downloadUrl: null`), моды, модпаки `.mrpack`, **ресурспаки и шейдеры**, автозависимости, метка «Скачано», «Обновить все», метаданные из jar (название/версия/автор).
- **Скины** — 3D-предпросмотр (three.js), локальный PNG, загрузка скина для Microsoft-аккаунтов, скины Ely.by.
- **Серверы** — список с пингом, онлайном и MOTD, кнопка «Играть тут» (запуск с подключением к серверу).
- **FPS-оверлей** — компактный счётчик FPS поверх игры, пока она запущена; плашку можно перетаскивать мышью, позиция запоминается.
- **Discord Rich Presence** — статус «играет в …» (нужен Application ID вашего Discord-приложения).
- **Бэкапы миров** — автобэкап перед запуском, последние 10 копий, откат в один клик.
- **Режим стримера** — скрывает никнеймы, адреса серверов, IP и MOTD по всему лаунчеру.
- **Логи** — просмотр `latest.log`, отчёты о крашах, копирование.
- **Java** — автопоиск установленных Java, ручной выбор `java.exe`, автоскачивание Temurin (GitHub Releases / Adoptium), откат на более новую установленную Java.
- **Настройки** — 200 языков, обои (5 пресетов + своё изображение), цвет акцента (фиолетовый/синий/изумрудный/красный), звуки кликов, RAM, разрешение, JVM-аргументы, изоляция, сворачивание в трей, уведомления.
- **Обновления** — автообновление установленной сборки с GitHub Releases (`electron-updater`).
- **CB Enhancements (свой мод)** — собственный Fabric-мод (исходники в , написан с нуля): плавный зум на клавише (колесо меняет силу) и «дальний горизонт» (дальность прорисовки до 32 чанков + без тумана). Включается в настройках и применяется к экземплярам Fabric/Quilt.
- **Секрет** — на странице «О лаунчере» спрятано то, что не каждый найдёт. 😉

## Разработка

```bash
npm install          # зависимости (Electron 33, electron-builder, electron-updater, adm-zip, three)
npm start            # запуск в dev-режиме
npm run icon         # перегенерировать build/icon.png из SVG
npm run smoke -- --lang=ru --view=home --out=smoke.png   # smoke-тест со скриншотом
node scripts/gen-joke-locales.js                         # пересобрать шуточные локали из en.json
node mod/build-mod.js                                    # собрать мод CB Enhancements (mod/ -> src/main/mod-assets/cbfeatures.jar)
npm run dist         # собрать NSIS-установщик в dist/
```

## Публикация на GitHub и автообновления

1. Создайте **публичный** репозиторий `CBlauncher` на GitHub и залейте проект:
   ```bash
   git init && git add . && git commit -m "Initial commit"
   git branch -M main
   git remote add origin https://github.com/<ваш-логин>/CBlauncher.git
   git push -u origin main
   ```
2. Репозиторий уже прописан в `package.json` (`ABCBA300/CBlauncher`); в CI workflow владелец и имя репозитория подставляются автоматически из `GITHUB_REPOSITORY` — при форке на другой аккаунт ничего менять не нужно.
3. Выпустите релиз тегом:
   ```bash
   git tag v1.0.0 && git push origin v1.0.0
   ```
   GitHub Actions (`.github/workflows/release.yml`) соберёт `CBlauncher-Setup-<версия>.exe`, `latest.yml` и
   прикрепит их к Release. Установленная копия лаунчера сама увидит обновление (Настройки → Обновления).
4. Для следующей версии поднимите `version` в `package.json` по схеме `Главная.Глобальное изменение.Патч` и пушьте новый тег.

Локальная сборка установщика: `npm run dist` (результат в `dist/`).
Опции установщика: выбор папки установки, ярлыки на рабочем столе и в меню Пуск, деинсталлятор.

> Если сборка падает с `EBUSY ... default_app.asar` — файл держит антивирус или индексатор папок
> (например, IDE). Укажите выходную папку вне индексируемого каталога:
> `npx electron-builder --win nsis -c.directories.output=C:\temp\cb-build`

## Настройка аккаунтов

- **Офлайн** — просто никнейм (3–16 символов `A-Z a-z 0-9 _`).
- **Ely.by** — вход по email/паролю аккаунта Ely.by (поддерживается 2FA-код). Регистрация — на [ely.by](https://ely.by/registration).
  Для запуска игры с аккаунтом Ely.by лаунчер сам скачивает `authlib-injector` и передаёт его как `-javaagent`.
- **Microsoft** — нужен собственный Azure Application (Client) ID:
  1. [portal.azure.com](https://portal.azure.com) → Microsoft Entra ID → App registrations → New registration;
  2. Supported account types: **Personal Microsoft accounts only**;
  3. Authentication → Allow public client flows → **Yes**;
  4. скопируйте **Application (client) ID** в Настройки → Microsoft или в поле `msClientId` в `settings.json`.
  Вход выполняется через device code flow (код показывается в лаунчере).

## CurseForge и Discord

- **CurseForge**: бесплатный API-ключ с [console.curseforge.com](https://console.curseforge.com/) → API Keys → Настройки → CurseForge.
- **Discord Rich Presence**: создайте приложение на [discord.com/developers](https://discord.com/developers/applications) и вставьте его Application ID в Настройки → Discord.

## Где лежат данные

`%APPDATA%\CBlauncher`

- `settings.json` — настройки
- `accounts.json` — аккаунты (токены шифруются через `safeStorage`)
- `instances\<id>\` — инстансы (в каждом `instance.json`, `mods\`, `saves\`, `versions\`, `libraries\`, `assets\`, `logs\`, `.cblauncher\installed.json`)
- `shared-game\saves\` — общие миры, `shared-game\options.txt` — общие настройки игры
- `backups\` — бэкапы миров (zip)
- `skins\`, `wallpapers\`, `java\`, `agents\`, `cache\`

## Структура проекта

```
src/main/       главный процесс: auth, mojang, launch, instances, mods, skins, servers, logs, java, updater, shared, overlay, discord, tray, integration, cbmod, ipc
src/preload/    contextBridge API
src/renderer/   интерфейс: index.html, overlay.html, css/style.css, js/app.js, js/skinview.js, js/languages.js, locales/*.json (200 языков)
mod/            исходники мода CB Enhancements (Fabric 1.21.1, Java): build-mod.js, src/, resources/
scripts/        gen-icon.js, gen-test-skin.js, gen-joke-locales.js, e2e.js, test-loaders.js, test-shared.js, test-features11.js, test-overlay.js, test-mod-ingame.js
.github/        workflow сборки и релиза
```
