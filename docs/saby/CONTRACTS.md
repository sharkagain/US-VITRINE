# Подтверждённые контракты и калибровка

Основание — переданные владельцем извлечения официальных таблиц Saby. Сетевой доступ Cloud к Saby не предоставлялся; реальные ответы аккаунта не получены. Все fixtures в `server/saby/*.test.ts` и `tests/saby.spec.ts` помечены SYNTHETIC. `syntheticRows`, attribute `label/value` и JSON-массивы в них — **тестовый контракт адаптера**, не утверждение о live API.

| Метод | Путь / параметры                                                                                                                      | Официальный источник                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| POST  | `https://online.sbis.ru/oauth/service/`, JSON app_client_id/app_secret/secret_key; ответ token                                        | https://saby.ru/help/integration/api/auth/service                                  |
| GET   | `/retail/point/list`, product=retail, pointId, withPrices, page/pageSize; salesPoints, outcome.hasMore                                | https://saby.ru/help/integration/api/app_sale/sale_delyvery/salie_point            |
| GET   | `/retail/nomenclature/price-list`, pointId + actualDate YYYY-MM-DD обязательны; searchString/page/pageSize; id/name, outcome.hasMore  | https://saby.ru/help/integration/api/app_sale/sale_delyvery/price                  |
| GET   | `/retail/v2/nomenclature/list`, pointId при priceListId, withBalance/withBarcode=true, pageSize=25, page, position/order, folder      | https://saby.ru/help/integration/api/app_sale/sale_delyvery/catalog                |
| GET   | `/retail/nomenclature/{externalId}`; images — относительный путь к `https://api.sbis.ru/retail/{images}`                              | https://saby.ru/help/integration/api/app_sale/sale_delyvery/additional_information |
| GET   | `/retail/company/list`, `/retail/company/warehouses?companyId=ID`                                                                     | https://saby.ru/help/integration/api/app_sale/sale_delyvery/leftover_goods         |
| GET   | `/retail/nomenclature/balances`, nomenclatures[] **либо** priceListIds[], companies[], warehouses[]; nomenclature:int, balance:number | https://saby.ru/help/integration/api/app_sale/sale_delyvery/leftover_goods         |

API origin — только `https://api.sbis.ru`. Заголовок — `X-SBISAccessToken`. TTL токена не выдумывается: кэш в памяти, обновление после 401 один раз, 403 не вызывает refresh-loop. HTTP redirects API запрещены. При 429 учитывается Retry-After. Ключи и raw error body не логируются.

Каталог хранит подтверждённые id/externalId/name/article/nomNumber/cost/balance/images/attributes/barcodes/hierarchicalId/hierarchicalParent/isParent/published/isKit/modifiers. externalId обязателен для товара; отсутствие цены, категории, размера или остатков не заполняется вымышленными значениями. Модификаторы/комплекты не превращаются в размеры одежды. Дополнительная карточка доступна через диагностический API с externalId; неполные записи до уточнения карантинируются.

## Первый доступ

1. Установить файл учётных данных на VPS по [INSTALL.md](INSTALL.md). «Проверить подключение» проверяет обмен токена, **не импортирует** каталог.
2. В «Источник ассортимента» специалист указывает подтверждённый первый номер страницы. Получить точки продаж (известный массив `salesPoints`), выбрать точку.
3. Получить организации, выбрать организацию, затем склады и прайсы. Для неизвестной обёртки открыть «Адаптер», запросить диагностическую структуру нужного метода, скопировать selector **верхнего массива записей** и нажать «Использовать массив». Вложенный массив внутри первой записи (`0` в пути) как корневой выбрать нельзя. Не выгружать raw ответы в чат/логи. Для страниц выбора доступно поле номера страницы; полученные варианты накапливаются.
4. После проверки запроса реального аккаунта задать arrayEncoding (`json`, `repeat`, `comma`), costUnit (`rubles` или `kopecks`), imageAuth (`none` либо `sbis-token`). Документация с параметрами не подтверждает эти значения. Без явного выбора соответствующие запросы блокируются.
5. Обёртка каталога выбирается тем же selector. `outcomePath` по умолчанию `["outcome"]` требует boolean; если расположение другое, его явно меняет специалист. По умолчанию обход использует документированный page. В правилах путь `$last` означает последний элемент массива, только когда специалист явно подтвердил такой формат ответа. Для position выбрать `pagination: "cursor"` и правило `cursorRule` по проверенному ответу; повторный/пустой cursor не допускается.
6. Запустить анализ, изучить количество записей/групп/фото. Для размеров/бренда/цвета/группы правило выбирает только реально проверенные характеристики. Категории без размеров задаются по их hierarchicalId; корневые/неизвестные категории остаются на проверке.

Формат правила (только синтетический пример, **не готовое правило Saby**):

```json
{
  "sizeRule": {
    "path": ["attributes"],
    "match": { "field": "label", "equals": "Размер" },
    "valuePath": ["value"]
  },
  "groupRule": {
    "path": ["attributes"],
    "match": { "field": "label", "equals": "Модель" },
    "valuePath": ["value"]
  },
  "brandRule": null,
  "colorRule": null,
  "outcomePath": ["outcome"],
  "pagination": "page",
  "cursorRule": null
}
```

Нет groupRule — записи не сливаются автоматически. Ручное объединение в админке требует полных исходных групп, пустой активной очереди и проверки одинаковой модели/цен/разных размеров. Первая карточка сохраняет ID/SKU; остальные скрываются с историей. Неоднозначность не разрешается по названию. Для заметного изменения правил после уже импортированных карточек используйте явное сопоставление; существующие связи специально не перегруппировываются автоматически.

Фото загружаются только после явного выбора авторизации. При токене допускается исключительно точный API origin и `/retail/`, все redirect отклоняются. Неавторизованные redirects также остаются внутри разрешённого API-хоста, с повторной DNS-проверкой. Неизменившиеся изображения используют локальный кэш; полная суточная сверка делает условный GET. Исходные байты хранятся как SHA-256 `uploads/*-source.bin`, оптимизированные — WebP. Неподдерживаемый/повреждённый файл не публикуется. Исходники не удаляются.
