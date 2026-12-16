import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import type {
  AnalyticsDays,
  AnalyticsKind,
  AnalyticsReport,
  AnalyticsSource,
} from '../../shared/analytics';

const labels: Record<AnalyticsKind, string> = {
  catalog_view: 'Уникальные посетители каталога',
  product_view: 'Уникальные просмотры товаров',
  favorite_add: 'Добавления в избранное',
  cart_add: 'Добавления в корзину',
  manager_click: 'Переходы к менеджеру',
  under_order_click: 'Переходы «Под заказ»',
  search_empty: 'Поиски без результатов',
  cart_snapshot: 'Созданные снимки корзины',
  lead_accepted: 'Принятые заявки',
  sale: 'Отметки о продажах',
};
const sources: Record<AnalyticsSource, string> = {
  telegram: 'Telegram',
  vk: 'ВК',
  maps: 'Карты',
  qr: 'QR',
  direct: 'Прямые ссылки',
};

export function AcceptedLeadForm() {
  const [reference, setReference] = useState('');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setResult('');
    try {
      const answer = await api<{ created: boolean }>(
        '/api/admin/accepted-leads',
        {
          method: 'POST',
          body: JSON.stringify({ reference: reference.trim() }),
        },
      );
      setResult(
        answer.created
          ? 'Заявка отмечена как принятая.'
          : 'Эта заявка уже отмечена.',
      );
      setReference('');
    } catch (error) {
      setResult(
        error instanceof Error ? error.message : 'Не удалось отметить заявку',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={accept} aria-label="Принятая заявка">
      <h3>Принятая заявка</h3>
      <p>Отмечайте только полученные сообщения. Остатки не меняются.</p>
      <label>
        Ссылка или ID заявки{' '}
        <input
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          maxLength={500}
          required
          autoComplete="off"
        />
      </label>
      <button type="submit" disabled={busy || !reference.trim()}>
        {busy ? 'Сохраняем…' : 'Отметить заявку'}
      </button>
      <p role="status">{result}</p>
    </form>
  );
}

export default function AnalyticsPanel() {
  const [days, setDays] = useState<AnalyticsDays>(30);
  const [report, setReport] = useState<AnalyticsReport>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setReport(undefined);
    setError('');
    void api<AnalyticsReport>(`/api/admin/analytics?days=${days}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setReport(data);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [days, retry]);
  return (
    <section aria-label="Аналитика магазина">
      <h2>Аналитика магазина</h2>
      <p>
        Один подтверждённый аккаунт Telegram считается один раз за период для
        каталога и один раз для каждого товара. Источник указываем по последнему
        просмотру. Гостевые просмотры не входят в эти числа.
      </p>

      <p>
        Переходы в Telegram не считаются заявками. Продажи отмечает сотрудник.
      </p>
      <label>
        Период{' '}
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value) as AnalyticsDays)}
        >
          <option value="7">7 дней</option>
          <option value="30">30 дней</option>
          <option value="90">90 дней</option>
        </select>
      </label>
      {error ? (
        <div role="alert">
          {error}{' '}
          <button type="button" onClick={() => setRetry(retry + 1)}>
            Повторить
          </button>
        </div>
      ) : !report ? (
        <p role="status">Загружаем статистику…</p>
      ) : (
        <>
          <dl>
            {(Object.entries(labels) as [AnalyticsKind, string][]).map(
              ([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{report.totals[key] ?? 0}</dd>
                </div>
              ),
            )}
          </dl>
          {report.sources.length === 0 &&
            report.products.length === 0 &&
            report.sizes.length === 0 &&
            report.brands.length === 0 && <p>Пока нет данных.</p>}
          {report.sources.length > 0 && (
            <>
              {report.legacyViews?.catalog_view ||
              report.legacyViews?.product_view ? (
                <p>
                  До обновления счётчика: каталог —{' '}
                  {report.legacyViews.catalog_view ?? 0}, товары —{' '}
                  {report.legacyViews.product_view ?? 0}. Это события, а не
                  уникальные аккаунты.
                </p>
              ) : null}
              <h3>Источники</h3>
              <ul>
                {report.sources.map(({ source, kind, count }) => (
                  <li key={`${source}:${kind}`}>
                    {sources[source]}: {labels[kind].toLowerCase()} · {count}
                  </li>
                ))}
              </ul>
            </>
          )}
          {(
            [
              ['Просмотры товаров по артикулу', report.products],
              ['Популярные размеры', report.sizes],
              ['Популярные бренды', report.brands],
            ] as const
          ).map(
            ([title, rows]) =>
              rows.length > 0 && (
                <section key={title}>
                  <h3>{title}</h3>
                  <ul>
                    {rows.map(({ value, count }) => (
                      <li key={value}>
                        {value} · {count}
                      </li>
                    ))}
                  </ul>
                </section>
              ),
          )}
        </>
      )}
    </section>
  );
}
