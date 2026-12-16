import './SabyPanel.css';
import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  RefreshCw,
  Pause,
  Play,
  AlertCircle,
} from 'lucide-react';
import { api } from '../api';
import type { SabyService } from '../../server/saby/service';
import type { SabyConfig, Endpoint } from '../../server/saby/contracts';
type Status = ReturnType<SabyService['status']>;
type Choice = { id: number; name: string; address?: string };
type Probe = { shape: unknown; choices: Choice[]; contractReady: boolean };
const labels: Record<string, string> = {
  preview: 'Анализ',
  test: 'Тест: 5 карточек',
  full: 'Полный импорт',
  stock: 'Остатки',
  prices: 'Цены и каталог',
  media: 'Фотографии',
  running: 'Выполняется',
  paused: 'Пауза',
  completed: 'Завершено',
  cancelled: 'Отменено',
  pending: 'Ожидает',
  done: 'Готово',
  failed: 'Ошибки',
};
const failureText = (message: string) => {
  const code = message.replace(/^СБИС:\s*/, '');
  const messages: Record<string, string> = {
    local_stock_mode:
      'В режиме «Только каталог» наличие изменяется в разделе «Наличие».',
    ml_original_fallback:
      'ИИ не обработал фото. Импорт оригиналов продолжается; повторная попытка модели — позднее.',
    ml_unavailable:
      'Локальный ИИ недоступен. Проверьте сервис или выберите оригиналы.',
    ml_license_review:
      'Для AI-фотографии не подтверждены коммерческие права. Верните оригинал.',
    ml_mask_review:
      'ИИ не уверен в силуэте. Оставлено исходное фото; проверьте его в редакторе.',
    photos_pending: 'Фотографии ожидают загрузки или проверки.',
    photos_missing: 'Нет проверенных фотографий для карточки.',
    price_review:
      'Цена требует проверки. Сохранена последняя подтверждённая стоимость.',
    size_contract_unconfirmed: 'Правила размеров ещё не подтверждены.',
    variant_mapping_review: 'Проверьте связь размеров и товарных вариантов.',
    category_unresolved:
      'Категория не определена. Сначала выполните анализ разделов.',
    group_or_kit_review: 'Проверьте состав группы или комплекта.',
    stock_unknown: 'Остатки не подтверждены. Последние данные сохранены.',
    product_validation: 'Карточка не прошла проверку данных.',
    merged_variant: 'Вариант объединён с другой карточкой.',
    products_require_review:
      'Некоторые карточки требуют проверки. Остатки не отмечены как актуальные.',
    mass_archive_requires_review:
      'Из прайса исчезло больше половины карточек. Архивирование остановлено для проверки.',
    empty_catalogue_requires_review:
      'Получен пустой каталог. Существующие товары не архивированы.',
    configuration_company: 'Выберите организацию.',
    configuration_warehouse: 'Выберите склад.',
    credentials_missing: 'Учётные данные СБИС ещё не установлены на сервере.',
    credentials_invalid:
      'Попросите владельца проверить серверный файл учётных данных и права доступа.',
    unauthorized:
      'СБИС отклонил авторизацию. Проверьте данные приложения на VPS.',
    permission: 'У приложения нет нужных прав в СБИС.',
    network:
      'Нет соединения со СБИС. Последние подтверждённые данные сохранены.',
    rate_limit:
      'Достигнут лимит запросов СБИС. Повтор выполняется с задержкой.',
    storage:
      'Недостаточно свободного места для безопасной загрузки фотографий.',
    configuration_new_run_required:
      'Изменился источник или правила товаров. Отмените старое задание и запустите новый импорт.',
    successful_import_required:
      'Сначала завершите тестовый импорт и проверьте готовые карточки.',
    bulk_confirmation_required: 'Подтвердите массовый импорт.',
    no_imported_items: 'Ещё нет связанных товаров для обновления остатков.',
    diagnostic_selector:
      'Выберите идентификатор верхнего массива записей из диагностики.',
    mapping_requires_idle_queue:
      'Сначала завершите или отмените активные задания.',
    mapping_complete_groups_required: 'Выберите все варианты исходных групп.',
    mapping_item_missing:
      'Одна из записей не найдена. Обновите список вариантов.',
    mapping_limit: 'Выберите от 1 до 30 уникальных вариантов.',
    mapping_group_exists: 'Группа уже существует.',
    cancelled: 'Задание отменено.',
    internal:
      'Не удалось обработать задание. Повторите после проверки настроек.',
  };
  if (messages[code]) return messages[code];
  if (code.startsWith('contract_') || code === 'auth_contract')
    return 'Формат ответа СБИС не подтверждён. Проверьте диагностическую структуру и настройки адаптера.';
  if (code.startsWith('configuration_'))
    return 'Заполните и подтвердите настройки источника и адаптера СБИС.';
  if (code.startsWith('http_'))
    return 'СБИС временно не выполнил запрос. Проверьте доступ и повторите задание.';
  if (
    code.includes('image') ||
    code === 'invalid_json' ||
    code === 'response_limit'
  )
    return 'Ответ или фотография не прошли проверку. Проверьте источник данных.';
  return message;
};
const date = (v: number | null) =>
  v ? new Date(v).toLocaleString('ru-RU') : 'Ещё не выполнялась';
export function SabyPanel() {
  const [status, setStatus] = useState<Status | null>(null),
    [draft, setDraft] = useState<SabyConfig | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [choices, setChoices] = useState<Partial<Record<Endpoint, Choice[]>>>({}),
    [probeEndpoint, setProbeEndpoint] = useState<Endpoint>('points'),
    [mapping, setMapping] = useState(''),
    [probePage, setProbePage] = useState<number | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [items, setItems] = useState<
      { externalId: string; group: string; name: string; article: string }[]
    >([]);
  useEffect(() => {
    const abort = new AbortController();
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const value = await api<Status>('/api/admin/saby', {
          signal: abort.signal,
        });
        if (alive) {
          setStatus(value);
          setDraft((old) => old ?? value.config);
        }
      } catch (e) {
        if (alive && !abort.signal.aborted)
          setError(failureText((e as Error).message));
      }
    };
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => {
      alive = false;
      abort.abort();
      clearInterval(timer);
    };
  }, []);
  const run = async (action: () => Promise<unknown>, message = 'Готово') => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      const value = await api<Status>('/api/admin/saby');
      setStatus(value);
      setDraft(value.config);
      setNotice(message);
    } catch (e) {
      setError(failureText((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!draft) throw Error('Настройки ещё загружаются');
    await api('/api/admin/saby/config', {
      method: 'PUT',
      body: JSON.stringify(draft),
    });
  };
  const post = (path: string, body: unknown = {}) =>
    api(`/api/admin/saby/${path}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  const change = <K extends keyof SabyConfig>(key: K, value: SabyConfig[K]) =>
    setDraft((old) => (old ? { ...old, [key]: value } : old));
  const probe = async (endpoint: Endpoint, selector?: string) => {
    await save();
    const value = (await post('probe', {
      endpoint,
      ...(selector ? { selector } : {}),
      ...(probePage !== null ? { page: probePage } : {}),
    })) as Probe;
    setChoices((old) => ({
      ...old,
      [endpoint]: [
        ...new Map(
          [...(old[endpoint] ?? []), ...value.choices].map((item) => [
            item.id,
            item,
          ]),
        ).values(),
      ],
    }));
    if (!value.contractReady)
      setNotice('Выберите массив записей в диагностике структуры ответа.');
  };
  if (!status || !draft)
    return (
      <div className="admin-card" aria-live="polite">
        {error || 'Загружаем настройки интеграции…'}
      </div>
    );
  const toggle = (
    key:
      | 'enabled'
      | 'autoImport'
      | 'updatePrices'
      | 'updateStock'
      | 'importPhotos'
      | 'importZeroStockDrafts'
      | 'autoAI'
      | 'autoPublish'
      | 'paused',
    label: string,
  ) => (
    <label className="saby-switch" key={key}>
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={draft[key]}
        onChange={(e) => change(key, e.target.checked)}
      />
    </label>
  );
  const selection = (
    key: 'pointId' | 'companyId' | 'warehouseId' | 'priceListId',
    endpoint: Endpoint,
    label: string,
  ) => (
    <div className="saby-selection" key={key}>
      <label>
        {label}
        <select
          value={draft[key] ?? ''}
          onChange={(e) => {
            const value = e.target.value === '' ? null : Number(e.target.value);
            change(key, value);
            if (key === 'companyId') {
              change('warehouseId', null);
              setChoices((old) => ({ ...old, warehouses: [] }));
              void run(async () => {
                await api('/api/admin/saby/config', {
                  method: 'PUT',
                  body: JSON.stringify({
                    ...draft,
                    companyId: value,
                    warehouseId: null,
                  }),
                });
                const result = (await post('probe', {
                  endpoint: 'warehouses',
                })) as Probe;
                setChoices((old) => ({ ...old, warehouses: result.choices }));
              });
            }
          }}
        >
          <option value="">Не выбрано</option>
          {draft[key] !== null &&
            !choices[endpoint]?.some((c) => c.id === draft[key]) && (
              <option value={draft[key]!}>ID {draft[key]}</option>
            )}
          {choices[endpoint]?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.address ? ` · ${c.address}` : ''}
            </option>
          ))}
        </select>
      </label>
      <button
        disabled={busy || !status.configured}
        onClick={() => void run(() => probe(endpoint), 'Список получен')}
        aria-label={`Загрузить: ${label}`}
      >
        <RefreshCw size={18} />
      </button>
    </div>
  );
  return (
    <section className="saby-panel" aria-label="Интеграция СБИС">
      <div className="admin-card">
        <div className="row">
          <div className="saby-title">
            <span className="eyebrow">ИНТЕГРАЦИИ</span>
            <h2>СБИС / Saby</h2>
          </div>
          <span className="saby-badge">
            {status.configured ? 'Сервер настроен' : 'Не подключено'}
          </span>
        </div>
        <p>Единый ассортимент. Цены и наличие — из СБИС.</p>
        {!status.configured && (
          <p className="notice">
            Сначала владелец устанавливает учётные данные на VPS. Секреты
            вводятся только на сервере.
          </p>
        )}
        <button
          disabled={busy || !status.configured}
          onClick={() =>
            void run(async () => {
              const result = (await post('connect')) as { companies: Choice[] };
              setChoices({ companies: result.companies });
            }, 'Сервисная авторизация выполнена. Данные не импортировались.')
          }
        >
          Проверить подключение <ArrowUpRight size={16} />
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          <AlertCircle size={16} />
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      <div className="saby-metrics">
        {[
          [
            'Найдено',
            status.runs.find((r) => r.intent === 'preview')?.found ??
              status.found,
          ],
          ['Карточек', status.imported],
          ['В каталоге', status.published],
          ['Фотографий', status.photos],
          ['Обработано ИИ', status.processed],
          [
            'В очереди',
            status.runs.reduce(
              (n, r) =>
                n +
                r.progress
                  .filter(
                    (p) => p.status === 'pending' || p.status === 'running',
                  )
                  .reduce((s, p) => s + p.count, 0),
              0,
            ),
          ],
        ].map(([label, n]) => (
          <div key={label} className="admin-card">
            <strong>{n}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className="admin-card">
        <h3>Состояние синхронизации</h3>
        <p>
          Остатки: {date(status.lastStock)}
          <br />
          Каталог: {date(status.lastCatalogue)}
        </p>
        {status.stale && (
          <p role="alert" className="error">
            Остатки устарели. В каталоге сохранены последние подтверждённые
            данные.
          </p>
        )}
        {status.issues.map((v, i) => (
          <p key={i} className="notice">
            {failureText(String(v.issue))}
            {v.product_id ? ` · ${String(v.product_id)}` : ''}
          </p>
        ))}
      </div>
      <div className="admin-card">
        <h3>Источник ассортимента</h3>
        <label>
          Учёт наличия
          <select
            value={draft.inventoryMode}
            onChange={(e) =>
              change(
                'inventoryMode',
                e.target.value as SabyConfig['inventoryMode'],
              )
            }
          >
            <option value="catalogue">
              Только каталог — локальное наличие
            </option>
            <option value="warehouse">Каталог + складской учёт</option>
          </select>
        </label>
        <p>
          При смене режима карточки сохраняются и скрываются до проверки
          наличия. Локальные остатки сохраняются для возврата в режим каталога.
        </p>
        {draft.inventoryMode === 'warehouse' && (
          <>
            {selection('companyId', 'companies', 'Организация')}
            {selection('warehouseId', 'warehouses', 'Склад')}
          </>
        )}
        <details>
          <summary>Расширенные настройки специалиста</summary>{' '}
          <label>
            Первая страница API
            <select
              value={draft.firstPage ?? ''}
              onChange={(e) =>
                change(
                  'firstPage',
                  e.target.value === ''
                    ? null
                    : (Number(e.target.value) as 0 | 1),
                )
              }
            >
              <option value="">Требует проверки подключения</option>
              <option value="0">0</option>
              <option value="1">1</option>
            </select>
          </label>
          <label>
            Режим каталога
            <select
              value={draft.catalogueMode}
              onChange={(e) =>
                change(
                  'catalogueMode',
                  e.target.value as SabyConfig['catalogueMode'],
                )
              }
            >
              <option value="general">Общий каталог</option>
              <option value="price-list">
                Альтернативный: точка и прайс-лист
              </option>
            </select>
          </label>
          {selection('pointId', 'points', 'Точка продаж')}
          {selection('priceListId', 'prices', 'Прайс-лист')}
          <p>
            Форматы ниже подтверждает специалист при первом подключении.
            Известные параметры настраиваются при проверке подключения.
          </p>
          <label>
            Сериализация массивов
            <select
              value={draft.arrayEncoding ?? ''}
              onChange={(e) =>
                change(
                  'arrayEncoding',
                  (e.target.value || null) as SabyConfig['arrayEncoding'],
                )
              }
            >
              <option value="">Не подтверждена</option>
              <option value="json">JSON [1,2]</option>
              <option value="repeat">Повтор параметра</option>
              <option value="comma">Через запятую</option>
            </select>
          </label>
          <label>
            Единицы цены cost
            <select
              value={draft.costUnit ?? ''}
              onChange={(e) =>
                change(
                  'costUnit',
                  (e.target.value || null) as SabyConfig['costUnit'],
                )
              }
            >
              <option value="">Не подтверждены</option>
              <option value="rubles">Рубли</option>
              <option value="kopecks">Копейки</option>
            </select>
          </label>
          <label>
            Авторизация фотографий
            <select
              value={draft.imageAuth ?? ''}
              onChange={(e) =>
                change(
                  'imageAuth',
                  (e.target.value || null) as SabyConfig['imageAuth'],
                )
              }
            >
              <option value="">Не подтверждена</option>
              <option value="none">Без токена</option>
              <option value="sbis-token">
                X-SBISAccessToken · только api.sbis.ru/retail/
              </option>
            </select>
          </label>
          <label>
            ID раздела каталога
            <input
              inputMode="numeric"
              value={draft.folder ?? ''}
              onChange={(e) =>
                change(
                  'folder',
                  e.target.value === '' ? null : Number(e.target.value),
                )
              }
            />
          </label>
          <label>
            ID категорий без размеров
            <input
              placeholder="Например: 12, 34 — после проверки каталога"
              value={draft.noSizeCategories.join(', ')}
              onChange={(e) =>
                change(
                  'noSizeCategories',
                  e.target.value
                    .split(',')
                    .map((v) => v.trim())
                    .filter(Boolean)
                    .map(Number),
                )
              }
            />
          </label>
          <label>
            Страница для получения списков
            <input
              type="number"
              min={0}
              value={probePage ?? ''}
              onChange={(e) =>
                setProbePage(
                  e.target.value === '' ? null : Number(e.target.value),
                )
              }
            />
          </label>
          <label>
            Проверить структуру
            <select
              value={probeEndpoint}
              onChange={(e) => setProbeEndpoint(e.target.value as Endpoint)}
            >
              {[
                'points',
                'prices',
                'catalogue',
                'companies',
                'warehouses',
                'balances',
              ].map((e) => (
                <option key={e}>{e}</option>
              ))}
            </select>
          </label>
          <button
            disabled={busy || !status.configured}
            onClick={() =>
              void run(
                () => probe(probeEndpoint),
                'Структура получена без значений полей',
              )
            }
          >
            Получить диагностическую структуру
          </button>
          {status.diagnostics[probeEndpoint] && (
            <>
              <pre className="saby-diagnostic">
                {JSON.stringify(
                  status.diagnostics[probeEndpoint]?.shape,
                  null,
                  2,
                )}
              </pre>
              <label>
                Идентификатор массива из диагностики
                <input
                  value={mapping}
                  onChange={(e) => setMapping(e.target.value)}
                />
              </label>
              <button
                disabled={busy || !mapping}
                onClick={() =>
                  void run(
                    () => probe(probeEndpoint, mapping),
                    'Массив записей выбран',
                  )
                }
              >
                Использовать массив
              </button>
            </>
          )}
          <label>
            Правила характеристик и курсора · JSON
            <textarea
              rows={8}
              key={JSON.stringify([
                draft.sizeRule,
                draft.groupRule,
                draft.brandRule,
                draft.outcomePath,
              ])}
              defaultValue={JSON.stringify(
                {
                  sizeRule: draft.sizeRule,
                  groupRule: draft.groupRule,
                  brandRule: draft.brandRule,
                  colorRule: draft.colorRule,
                  pagination: draft.pagination,
                  cursorRule: draft.cursorRule,
                  outcomePath: draft.outcomePath,
                },
                null,
                2,
              )}
              onBlur={(e) => {
                try {
                  const v = JSON.parse(e.target.value);
                  const allowed = [
                    'sizeRule',
                    'groupRule',
                    'brandRule',
                    'colorRule',
                    'outcomePath',
                    'pagination',
                    'cursorRule',
                  ];
                  if (Object.keys(v).some((k) => !allowed.includes(k)))
                    throw Error();
                  setDraft((old) => (old ? { ...old, ...v } : old));
                  setError('');
                } catch {
                  setError('Проверьте JSON правил. Настройки не изменены.');
                }
              }}
            />
          </label>
          <p>
            Поля attributes настраиваются после проверки. modifiers не
            используются как размеры.
          </p>
        </details>
      </div>
      <div className="admin-card">
        <h3>Автоматическое обновление</h3>
        {toggle('enabled', 'Интеграция включена')}
        {toggle('autoImport', 'Добавлять новые товары')}
        {toggle('updatePrices', 'Обновлять цены')}
        {draft.inventoryMode === 'warehouse' &&
          toggle('updateStock', 'Обновлять остатки')}
        {toggle(
          'importZeroStockDrafts',
          'Импортировать подтверждённые нулевые остатки как черновики',
        )}
        {toggle('importPhotos', 'Загружать фотографии')}
        {toggle('autoAI', 'Удалять фон локальным ИИ')}
        {toggle('autoPublish', 'Публиковать готовые карточки')}
        {toggle('paused', 'Пауза синхронизации')}
        <p className="notice">
          {draft.confirmed
            ? 'Первый импорт подтверждён.'
            : 'До первого успешного импорта автоматические циклы выключены.'}{' '}
          ИИ:{' '}
          {status.ml.commercial
            ? 'Обработанные фото разрешены к публикации'
            : 'Только внутренний тест — AI-версии не публикуются'}
          .
        </p>
        <label>
          При ошибке ИИ
          <select
            value={draft.mlFallback}
            onChange={(e) =>
              change('mlFallback', e.target.value as 'original' | 'review')
            }
          >
            <option value="original">Публиковать проверенный оригинал</option>
            <option value="review">Ожидать проверки, не публиковать</option>
          </select>
        </label>
        <div className="saby-intervals">
          {(['stockSeconds', 'catalogueSeconds', 'fullSeconds'] as const).map(
            (key, i) => (
              <label key={key}>
                {['Остатки, сек.', 'Каталог, сек.', 'Полная сверка, сек.'][i]}
                <input
                  type="number"
                  min={[60, 300, 86400][i]}
                  value={draft[key]}
                  onChange={(e) => change(key, Number(e.target.value))}
                />
              </label>
            ),
          )}
        </div>
        <button
          className="primary"
          disabled={busy}
          onClick={() => void run(save, 'Настройки сохранены')}
        >
          Сохранить настройки
        </button>
      </div>
      <div className="admin-card">
        <h3>Импорт каталога</h3>
        {!draft.confirmed && status.imported > 0 && (
          <button
            disabled={busy}
            onClick={() =>
              void run(
                () => post('confirm'),
                'Результаты первого импорта подтверждены. Автоматические циклы доступны.',
              )
            }
          >
            Подтвердить результаты первого импорта
          </button>
        )}
        <p>
          Предварительный анализ ничего не публикует. Сначала проверьте пять
          карточек, цены, размеры и фотографии.
        </p>
        <div className="saby-actions">
          {(['preview', 'test', 'full', 'stock', 'prices'] as const)
            .filter(
              (intent) =>
                intent !== 'stock' || draft.inventoryMode === 'warehouse',
            )
            .map((intent) => (
              <button
                key={intent}
                disabled={busy || !status.configured}
                onClick={() => {
                  if (
                    intent === 'full' &&
                    !window.confirm(
                      'Импортировать весь выбранный каталог СБИС с текущими настройками публикации?',
                    )
                  )
                    return;
                  void run(async () => {
                    await save();
                    await post('runs', { intent, confirm: intent === 'full' });
                  }, 'Задание добавлено в постоянную очередь');
                }}
              >
                {labels[intent]}
              </button>
            ))}
        </div>
      </div>
      <details className="admin-card">
        <summary>Сопоставление вариантов</summary>
        <button
          disabled={busy}
          onClick={() =>
            void run(
              async () => setItems(await api('/api/admin/saby/items')),
              'Связанные записи получены',
            )
          }
        >
          Загрузить записи СБИС
        </button>
        {items.map((item) => (
          <label className="saby-switch" key={item.externalId}>
            <span>
              {item.name}
              <small>{item.article}</small>
            </span>
            <input
              type="checkbox"
              checked={selected.includes(item.externalId)}
              onChange={(e) =>
                setSelected((old) =>
                  e.target.checked
                    ? [...old, item.externalId]
                    : old.filter((id) => id !== item.externalId),
                )
              }
            />
          </label>
        ))}
        <button
          disabled={busy || !selected.length || selected.length > 30}
          onClick={() => {
            if (
              window.confirm(
                'Объединить выбранные записи в одну карточку? Убедитесь, что это размеры одной модели.',
              )
            )
              void run(
                () => post('variants', { externalIds: selected, group: null }),
                'Связь сохранена. Запустите обновление остатков для применения.',
              );
          }}
        >
          Объединить размеры ({selected.length})
        </button>
      </details>
      <div className="admin-card">
        <h3>История синхронизации</h3>
        {status.runs.length === 0 && <p>Запусков пока нет</p>}
        {status.runs.map((r) => (
          <article className="saby-run" key={r.id}>
            <div className="row">
              <strong>{labels[r.intent] ?? r.intent}</strong>
              <span className="saby-badge">{labels[r.status] ?? r.status}</span>
            </div>
            <p>
              {date(r.created)} · Найдено: {r.found}
            </p>
            <p>
              {r.progress
                .map((p) => `${labels[p.status] ?? p.status}: ${p.count}`)
                .join(' · ')}
            </p>
            <p>
              Карточек: {r.analysis.cards} · Записей: {r.analysis.records} ·
              Фото: {r.analysis.photos}
            </p>
            {r.failure && (
              <p>
                API: {String(r.failure.endpoint)} · folder:{' '}
                {String(r.failure.folder ?? 'root')} · page:{' '}
                {String(r.failure.page ?? '—')} · тип:{' '}
                {String(r.failure.responseType)} · hasMore:{' '}
                {JSON.stringify(r.failure.hasMore)}
              </p>
            )}
            {r.inventoryMode === 'catalogue' && (
              <p>
                Только каталог: наличие управляется локально в разделе
                «Наличие».
              </p>
            )}
            {r.inventoryMode !== 'catalogue' && r.analysis.stock && (
              <p>
                Остатки: положительные — {r.analysis.stock.positive}, нулевые —{' '}
                {r.analysis.stock.zero}, неподтверждённые —{' '}
                {r.analysis.stock.unknown}.
              </p>
            )}
            {r.intent === 'full' &&
              r.status === 'completed' &&
              r.analysis.stock?.checked === r.analysis.records &&
              r.analysis.stock?.positive === 0 && (
                <p>
                  После полного обхода положительные остатки не подтверждены.
                  Это не означает, что склад пуст: проверьте неподтверждённые
                  остатки. Подтверждённые нулевые остатки можно импортировать
                  как неопубликованные черновики для ручной проверки.
                </p>
              )}
            {r.error && (
              <p className="error" role="alert">
                {failureText(r.error)}
              </p>
            )}
            {['running', 'paused'].includes(r.status) && (
              <div className="saby-actions">
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      post(`runs/${r.id}`, {
                        action: r.status === 'paused' ? 'resume' : 'pause',
                      }),
                    )
                  }
                >
                  {r.status === 'paused' ? (
                    <Play size={16} />
                  ) : (
                    <Pause size={16} />
                  )}{' '}
                  {r.status === 'paused' ? 'Продолжить' : 'Пауза'}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(() => post(`runs/${r.id}`, { action: 'retry' }))
                  }
                >
                  Повторить ошибки
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(() => post(`runs/${r.id}`, { action: 'cancel' }))
                  }
                >
                  Отменить
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
