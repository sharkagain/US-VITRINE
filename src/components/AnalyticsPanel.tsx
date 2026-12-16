import { useEffect, useState } from 'react';
import { api } from '../api';
import type {
  AnalyticsDays,
  AnalyticsKind,
  AnalyticsReport,
  AnalyticsSource,
} from '../../shared/analytics';
import './analytics-panel.css';

type VisibleKind = Exclude<AnalyticsKind, 'lead_accepted'>;
const labels: Record<VisibleKind, string> = {
  catalog_view: 'Уникальные посетители каталога',
  product_view: 'Уникальные просмотры товаров',
  cart_add: 'Добавления в корзину',
  favorite_add: 'Добавления в избранное',
  manager_click: 'Переходы к менеджеру',
  under_order_click: 'Переходы «Под заказ»',
  search_empty: 'Поиски без результатов',
  cart_snapshot: 'Созданные снимки корзины',
  sale: 'Отметки о продажах',
};
const sources: Record<AnalyticsSource, string> = {
  telegram: 'Telegram',
  vk: 'ВК',
  maps: 'Карты',
  qr: 'QR',
  direct: 'Прямые ссылки',
};
const format = new Intl.NumberFormat('ru-RU');

function CountTable({
  title,
  name,
  measure,
  rows,
  empty = 'Пока нет данных за этот период.',
}: {
  title: string;
  name: string;
  measure: string;
  rows: { value: string; count: number }[];
  empty?: string;
}) {
  return (
    <div className="analytics-table-card">
      <table className="analytics-table">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{name}</th>
            <th scope="col">{measure}</th>
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map(({ value, count }) => (
              <tr key={value}>
                <th scope="row">{value}</th>
                <td>{format.format(count)}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={2} className="analytics-empty">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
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
    <section className="analytics-panel" aria-label="Аналитика магазина">
      <div className="analytics-heading">
        <h2>Аналитика магазина</h2>
        <label>
          <span className="sr-only">Период</span>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value) as AnalyticsDays)}
          >
            <option value="7">7 дней</option>
            <option value="30">30 дней</option>
            <option value="90">90 дней</option>
          </select>
        </label>
      </div>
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
          <CountTable
            title="Сводка"
            name="Показатель"
            measure="Всего"
            rows={(Object.entries(labels) as [VisibleKind, string][]).map(
              ([key, value]) => ({ value, count: report.totals[key] ?? 0 }),
            )}
          />
          <p className="analytics-note">
            Просмотры: 1 подтверждённый аккаунт за период на каталог или
            отдельный товар. Остальные строки считают действия, а не людей.
          </p>
          <div className="analytics-ranks">
            <CountTable
              title="Популярные размеры"
              name="Размер"
              measure="Действия"
              rows={report.sizes}
            />
            <CountTable
              title="Популярные бренды"
              name="Бренд"
              measure="Действия"
              rows={report.brands}
            />
          </div>
          <p className="analytics-note">
            Рейтинг по сумме добавлений в корзину и отметок о продажах.
          </p>
          <details className="analytics-more">
            <summary>Товары и источники</summary>
            <CountTable
              title="Просмотры товаров по артикулу"
              name="Артикул"
              measure="Аккаунты"
              rows={report.products}
            />
            <CountTable
              title="Источники"
              name="Канал и показатель"
              measure="Всего"
              rows={report.sources
                .filter(
                  (row): row is typeof row & { kind: VisibleKind } =>
                    row.kind !== 'lead_accepted',
                )
                .map(({ source, kind, count }) => ({
                  value: `${sources[source]} · ${labels[kind]}`,
                  count,
                }))}
            />
            <p className="analytics-note">
              Для уникальных просмотров указываем последний источник.
            </p>
            {report.legacyViews?.catalog_view ||
            report.legacyViews?.product_view ? (
              <p className="analytics-note">
                Старый счётчик (неуникальные события): каталог{' '}
                {format.format(report.legacyViews.catalog_view ?? 0)}, товары{' '}
                {format.format(report.legacyViews.product_view ?? 0)}. В сводку
                не входят.
              </p>
            ) : null}
          </details>
        </>
      )}
    </section>
  );
}
