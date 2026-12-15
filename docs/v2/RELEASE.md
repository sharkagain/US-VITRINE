# ВИТРИНА US 2.0 — проверка и безопасный выпуск

Ветка для проверки: `review/vitrina-v2-premium`, основана на `work` / `03dc63a`. Автоматического merge или деплоя нет. Production usvitrina.ru, его `.env`, токен, IDs, DNS/HTTPS, SQLite и volumes не изменялись.

## Что изменено

Единые CSS-токены: цвета, системная типографика, интервалы, состояния, тени и длительности. Портретные фото 3:4, contain без деформации/обрезки и без прежних принудительных 12 px у оригиналов; обработанные фото имеют контролируемый padding. Бренд «Не указан» скрыт. Общая геометрия применена к каталогу, поиску, категориям, фильтрам, карточке/галерее/размерам, избранному, корзине, профилю, заявкам и административным формам/ценам/остаткам/настройкам. Системное подтверждение удаления сохранено как нативная защитная операция.

Плавающая навигация, подписи в одну строку на 320–430 px; активная поверхность. Статичное «ВИТРИНА», CSS-оборот US/звезда за 7 секунд, reduced motion и остановка анимаций при скрытии. Скелетоны, нажатия, избранное/счётчик, вход экранов и native dialog transitions. Без тяжёлых клиентских зависимостей.

Telegram по умолчанию использует expanded, без автоматического fullscreen. Device + content inset учитываются один раз, CSS env — альтернативный fallback. Обработаны viewport/stable height, safe/content area, fullscreen changed/failed, клавиатура, активация/деактивация. Верхняя шапка смещается под безопасную область, клавиатура скрывает навигацию; native BackButton сначала закрывает открытую панель.

Фотообработка доступна после загрузки: оригинал/белый/прозрачный, сравнение, подтверждение, отмена и возврат оригинала. Создаётся новый неизменяемый WebP, исходный pre-AI WebP не заменяется. Состояние товара меняется только при сохранении формы. HEIC/HEIF обрабатывается прежним защищённым upload pipeline перед сегментацией. Сырые файлы камеры прежний pipeline не архивировал; «оригинал» здесь означает сохранённую оптимизированную копию до ИИ.

## Проверки и ограничения

- 35 unit/API-проверок успешно выполнены: исходный набор, safe inset, защищённая обработка фото, alpha, недоступность ИИ, backup/restore и совместимость существующей v3.
- Полный Playwright с настоящим локальным CPU-сервисом: **22 passed, 3 skipped** (desktop-дубли мобильных проверок). Дополнительно пройдена целевая проверка восстановления маркировки оригинала при ошибке ИИ.
- TypeScript и Vite production build пройдены. Bundle после интеграции около 283 KB JS / 86.6 KB gzip против исходных 277 KB / 85.1 KB gzip. Новых frontend npm-зависимостей нет.
- Реальная модель проверена на обуви/одежде, белом/прозрачном выходе, alpha 0–255. 14 PNG: 13 × 393×852 и 1 × 320×852; просмотрены каталог, сравнение и основные формы. Список ниже.
- AI Docker image собран, исправлен non-root доступ к service.py/весам. Основной Docker build в Cloud прерван **ENOSPC** в VFS на диске около 8 GB; это не успешная проверка. На GitHub Actions для кода `91aa551` **оба Docker build успешно пройдены**, как и полный основной job (типизация, unit/API, сборка, E2E): [run 49428113363](https://github.com/sharkagain/US-VITRINE/actions/runs/49428113363). Локальный ENOSPC остаётся инфраструктурным ограничением Cloud, а не результатом успешной локальной сборки. Последующее изменение этого отчёта не меняет проверенный код.
- Ранний Playwright-прогон также прерывался ENOSPC; после освобождения только build cache и собственных устаревших AI-образов полный прогон выше завершился успешно. Существующие volumes не удалялись.

## Локальный ИИ — измеренный прототип

ONNX Runtime CPU 1.23.2, U²-Net Small, 4.57 MB, один поток, без PyTorch. Версии закреплены в `ai/requirements.txt`, SHA-256 проверяется при скачивании и каждом старте. Веса не включены в Git/образ и не скачиваются на запросах.

[Источники и лицензии](../../ai/MODEL_NOTICE.md): Apache-2.0 кода U-2-Net и MIT rembg проверены. **Отдельная явная лицензия конкретного ONNX-asset не установлена. До коммерческого включения нужна ясность от правообладателя весов.** Нельзя автоматически считать лицензию кода разрешением на все веса/обучающие данные.

[Host benchmark](benchmark-host.json): 2400×3200, 12 обработок, максимальный RSS процесса около **472 MiB** после отключения ONNX CPU arena/memory pattern, разнесения инференса/полноразмерного RGBA и освобождения буферов. [Ранний замер](benchmark-host-default.json) включает генерацию тестовых изображений и настройки по умолчанию; он диагностический, не точная оценка только модели.

[Контейнерный замер](benchmark-container.json): процесс ИИ VmHWM **430032 kB ≈ 420 MiB**; четыре обработки **1.65–1.98 s** на Cloud. Каталог: baseline median **1.83 ms**, p95 **5.57 ms**; при ИИ median **2.05 ms**, p95 **8.92 ms**, ошибок нет. Это изолированный API с демоданными, а не нагрузочная сертификация production.

**Ограничение измерения:** Docker запрошены 512 MiB, no swap и 0.5 CPU, но `/sys/fs/cgroup` показал родительские **8 GiB / 2 CPU**. Жёсткое ограничение именно контейнера в этом rootless Cloud не подтверждено (`strict_limits_verified=false`). Родительский memory.peak не приписывается ИИ. На VPS необходимо повторить benchmark с реальной cgroup-изоляцией и нагрузкой магазина. Не включайте профиль коммерчески только на основании этих чисел.

Нет внешнего порта, сервис в internal network, root filesystem read-only, non-root, cap_drop ALL, 32 PID, очередь **0 ожидающих / 1 выполняемый запрос**. Превышение — 429; Node timeout 45 s, watchdog сервиса 40 s с выходом/авторестартом. Основной каталог не зависит от старта/health ИИ. Дополнительная память самого API при пересылке ограничена 16 MB входа/выхода. Fine details и белые края требуют ручной приёмки каждого результата; алгоритм не делает генеративную дорисовку.

## Команды проверки прототипа

```bash
python3 -m venv .venv-ai
.venv-ai/bin/pip install -r ai/requirements.txt
python3 ai/download-model.py
MODEL_PATH=ai/models/u2netp.onnx .venv-ai/bin/python ai/benchmark.py
```

Для Cloud cgroup-замера использовался `ai/benchmark-container.py`: подготовьте `/tmp/vitrina-ai-bench` (права 755, только публичные тестовые файлы), соберите `ai/Dockerfile`, запустите контейнер именем `vitrina-v2-ai-bench` с `--network none --memory 512m --memory-swap 512m --cpus 0.5 --pids-limit 32 --read-only`, bind модели в `/models/u2netp.onnx:ro` и fixtures в `/fixtures:ro`. Полный пример на тестовой машине (не запуск production):

```bash
mkdir -p /tmp/vitrina-ai-bench
chmod 755 /tmp/vitrina-ai-bench
docker build -f ai/Dockerfile -t vitrina-ai:v2 .
docker run -d --name vitrina-v2-ai-bench --network none --memory 512m --memory-swap 512m --cpus 0.5 --pids-limit 32 --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:size=32m --mount "type=bind,src=$PWD/ai/models/u2netp.onnx,dst=/models/u2netp.onnx,readonly" --mount type=bind,src=/tmp/vitrina-ai-bench,dst=/fixtures,readonly vitrina-ai:v2
.venv-ai/bin/python ai/benchmark-container.py http://127.0.0.1:3335
```

API-аргумент должен указывать на отдельно запущенный тестовый API; стандартный Playwright стенд создаётся через `PORT=3333 node --import tsx tests/start-api.ts` и слушает только 127.0.0.1 — тогда передайте `http://127.0.0.1:3333`. Не ставьте демо-переменные в production `.env`. Для отдельного согласованного read-only замера реального каталога можно задать `BENCH_CATALOG_PATH=/api/catalog`, без включения демо.

Скрипт не запускает контейнер и не трогает production. Передайте ему URL **тестового** API с демоданными. Сравните наблюдаемые cgroup limits с запрошенными, а не только docker inspect.

## Обновление VPS — только после проверки и разрешённого merge в work

Команды выполняет владелец в **существующем каталоге проекта** на VPS. Сохраняйте прежний Compose project name (`COMPOSE_PROJECT_NAME`/`-p`, если он используется). Не создавайте новый каталог/новые volumes, не копируйте `.env.example` поверх production `.env`.

```bash
git status --short
git rev-parse HEAD > ../vitrina-before-v2.commit
docker compose exec -T app npm run backup
git fetch origin
git switch work
git pull --ff-only origin work
docker compose up -d --build app
docker compose ps
curl --fail https://usvitrina.ru/api/health
```

Основная команда после одобренного merge: `git pull --ff-only origin work && docker compose up -d --build app`. Caddy/HTTPS, bot token и admin IDs менять не требуется. Зафиксируйте путь созданного backup и скопируйте его вне VPS до обновления.

## Отдельное включение ИИ

Сначала решите вопросы лицензии и целевого benchmark выше. По умолчанию `.env` имеет пустой **единственный новый** `AI_SERVICE_URL`, ИИ выключен. Базовый `compose.yaml` не изменён. Дополнительный `compose.ai.yaml` добавляет сервис с профилем ai, 512m RAM/no swap/0.5 CPU, internal network и read-only bind весов. Он сам задаёт внутренний URL API, без изменения существующих секретов.

```bash
python3 ai/download-model.py
docker compose -f compose.yaml -f compose.ai.yaml --profile ai up -d --build app background
```

Отключение с сохранением данных:

```bash
docker compose -f compose.yaml -f compose.ai.yaml --profile ai stop background
docker compose up -d --force-recreate app
```

Не использовать `down -v` и не удалять volumes. Не добавлять публичный port mapping ИИ.

## Диагностика и откат

```bash
docker compose logs --tail=100 app
docker compose -f compose.yaml -f compose.ai.yaml --profile ai logs --tail=100 background
docker compose -f compose.yaml -f compose.ai.yaml --profile ai stats --no-stream app background
docker compose -f compose.yaml -f compose.ai.yaml --profile ai exec background python -c "import pathlib; print(pathlib.Path('/sys/fs/cgroup/memory.max').read_text()); print(pathlib.Path('/sys/fs/cgroup/cpu.max').read_text())"
```

Код добавляет только таблицу `image_variants(path,source,background)` через CREATE IF NOT EXISTS. **SQLite user_version остаётся 3**; существующие продукты/настройки не переписываются. Новый тест открывает существующую v3 и проверяет полное равенство товара, SKU, цены, остатков и менеджера. API/формат product.images не изменён; новые UUID-a1/a2.webp совместимы с прежним валидатором путей. Все новые файлы и оригиналы попадают в существующий backup (копируются все uploads), связь — в SQLite.

Откат на сохранённую **совместимую v3** (например, исходную 03dc63a), с текущими данными:

```bash
docker compose -f compose.yaml -f compose.ai.yaml --profile ai stop background
git switch --detach "$(cat ../vitrina-before-v2.commit)"
docker compose up -d --build --force-recreate app
```

Старый v3 код игнорирует дополнительную таблицу, продолжает читать исходные товары и новые WebP; UI обработки исчезает. Не откатывайте старый v1/v2 код на эту БД. Если требуется восстановить backup, остановите записывающие сервисы и используйте проверку хешей/восстановление в **новый пустой каталог** по [DEPLOYMENT.md](../DEPLOYMENT.md); не стирайте текущие volumes. Восстановление старого backup теряет изменения после его даты — сначала сохраните актуальную копию.

## Приёмка, которую ещё нельзя подтвердить здесь

Реальный iPhone/Android/Telegram Web: закрывающая кнопка Telegram, Dynamic Island/Home Indicator, клавиатура, safe area, BackButton, камера/HEIC, motion и черновик менеджеру. Production VPS: запуск собранного образа в целевом окружении, реальное ограничение AI RAM/CPU, долгий повторный benchmark/отзывчивость под реальной нагрузкой, запас памяти 1.9 GiB и swap, качество сложных тканей. Отдельно: коммерческая лицензия ONNX-asset, аудит актуальных Python CVE перед коммерческим включением. AI профиль остаётся опциональным прототипом.

Скриншоты: [каталог](../screenshots/v2/catalog.png), [320 px](../screenshots/v2/catalog-320.png), [товар](../screenshots/v2/product.png), [фильтры](../screenshots/v2/filters.png), [избранное](../screenshots/v2/favorites.png), [корзина](../screenshots/v2/cart.png), [профиль](../screenshots/v2/profile.png), [админка](../screenshots/v2/admin.png), [добавление](../screenshots/v2/add-product.png), [остатки](../screenshots/v2/inventory.png), [обработка](../screenshots/v2/photo-processing.png), [сравнение](../screenshots/v2/photo-comparison.png), [заявка](../screenshots/v2/order.png), [пустой поиск](../screenshots/v2/search-empty.png).
