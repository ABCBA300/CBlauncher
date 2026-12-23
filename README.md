# CBlauncher

Кастомный лаунчер Minecraft на Electron: инстансы, моды, скины, серверы и несколько аккаунтов в одном месте.
Тёмная фиолетово-чёрная тема, 50 языков интерфейса, установщик Windows и автообновления через GitHub Releases.

## Система версий

Формат: **`Главная.Глобальное изменение.Патч`** — например `1.0.1`
(совместим с SemVer, теги `vX.Y.Z`; именно по этим цифрам работают автообновления).

- **Главная** — крупные вехи и несовместимые изменения (1 → 2 → …).
- **Глобальное изменение** — большой блок новых возможностей (например, +150 языков или новый интерфейс).
- **Патч** — исправления багов и мелкие правки.

## Возможности

- **Инстансы** — отдельная папка для каждого инстанса (по умолчанию) или общая игровая папка (переключается в настройках). Миры (`saves`) и настройки игры (`options.txt`) общие для всех экземпляров: новый мир или изменённые настройки сразу видны везде.
- **Версии и загрузчики** — Vanilla, Fabric, Forge, NeoForge, Quilt. Снапшоты по желанию.
- **Аккаунты** — офлайн (никнейм), Ely.by (вход, регистрация на сайте), Microsoft (device code flow).
- **Моды** — каталог Modrinth (моды и модпаки `.mrpack`) + CurseForge (нужен бесплатный API-ключ), ручное добавление и удаление модов, автозагрузка зависимостей.
- **Скины** — 3D-предпросмотр (three.js), локальный PNG, загрузка скина для аккаунтов Microsoft, скины Ely.by через `skinsystem.ely.by`.
- **Серверы** — список серверов с пингом, онлайном и MOTD.
- **Логи** — просмотр `latest.log`, отчёты о крашах, копирование.
- **Java** — автопоиск установленных Java, ручной выбор `java.exe`, автоскачивание Temurin JRE от Adoptium.
- **Настройки** — язык, обои (5 пресетов + своё изображение), звуки кликов, RAM, разрешение, JVM-аргументы, изоляция инстансов.
- **Обновления** — автообновление установленной сборки с GitHub Releases (`electron-updater`).
- **Секрет** — на странице «О лаунчере» спрятано то, что не каждый найдёт. 😉

## Разработка

```bash
npm install          # зависимости (Electron 33, electron-builder, electron-updater, adm-zip, three)
npm start            # запуск в dev-режиме
npm run icon         # перегенерировать build/icon.png из SVG
npm run smoke -- --lang=ru --view=home --out=smoke.png   # smoke-тест со скриншотом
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
   GitHub Actions (`.github/workflows/release.yml`) соберёт `CBlauncher-Setup-1.0.0.exe`, `latest.yml` и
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

## CurseForge

Каталог CurseForge требует бесплатный API-ключ: [console.curseforge.com](https://console.curseforge.com/) → API Keys.
Вставьте ключ в Настройки → CurseForge. Без ключа работает Modrinth.

## Где лежат данные

`%APPDATA%\CBlauncher`

- `settings.json` — настройки
- `accounts.json` — аккаунты (токены шифруются через `safeStorage`)
- `instances\<id>\` — инстансы (в каждом `instance.json`, `mods\`, `saves\`, `versions\`, `libraries\`, `assets\`, `logs\`)
- `skins\`, `wallpapers\`, `java\`, `agents\`, `cache\`

## Структура проекта

```
src/main/       главный процесс: auth, mojang, launch, instances, mods, skins, servers, logs, java, updater, ipc
src/preload/    contextBridge API
src/renderer/   интерфейс: index.html, css/style.css, js/app.js, js/skinview.js, js/languages.js, locales/*.json (50 языков)
scripts/        gen-icon.js, gen-test-skin.js, e2e.js
.github/        workflow сборки и релиза
```
