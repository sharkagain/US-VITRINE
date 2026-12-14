import { useEffect, useState } from 'react';
import type { OrderSnapshot as Snapshot } from '../../shared/types';
import { api } from '../api';
import { money } from '../catalog';
import { ProductImage } from './ProductImage';
export function OrderSnapshot({ id }: { id: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setSnapshot(null);
    setError('');
    const refresh = () =>
      api<Snapshot>(`/api/orders/${encodeURIComponent(id)}`)
        .then((value) => {
          if (alive) {
            setSnapshot(value);
            setError('');
          }
        })
        .catch((e) => {
          if (alive) setError(e.message);
        });
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    window.addEventListener('focus', refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [id]);
  return (
    <section className="collection order-snapshot">
      <h2>Заявка на заказ</h2>
      <p className="muted">
        Только для просмотра. Наличие подтверждает менеджер. Товары не
        зарезервированы.
      </p>
      {error && <p role="alert">{error}</p>}
      {!snapshot && !error && <p role="status">Загружаем заявку…</p>}
      {snapshot && !error && (
        <>
          {snapshot.isDemo && (
            <p className="muted">
              Демонстрационная заявка · товары из демокаталога
            </p>
          )}
          <p className="muted">
            {new Date(snapshot.createdAt).toLocaleString('ru-RU')}
            <br />
            Ссылка действует до{' '}
            {new Date(snapshot.expiresAt).toLocaleDateString('ru-RU')}
          </p>
          {snapshot.items.map((item) => (
            <article className="snapshot-item" key={`${item.id}:${item.size}`}>
              <ProductImage src={item.images[0]} alt={item.name} />
              <div>
                {item.brand && item.brand.toLowerCase() !== 'не указан' && (
                  <span className="brand">{item.brand}</span>
                )}
                <h3>{item.name}</h3>
                <p>
                  Артикул: {item.sku}
                  <br />
                  Размер: {item.size}
                  <br />
                  {item.quantity} шт. × {money(item.unitPrice)}
                </p>
                <strong>{money(item.lineTotal)}</strong>
                <p className="muted">
                  {item.availability === 'available'
                    ? 'Сейчас в наличии'
                    : item.availability === 'insufficient'
                      ? 'Недостаточно в наличии'
                      : 'Сейчас недоступен'}
                </p>
              </div>
            </article>
          ))}
          <div className="snapshot-total">
            <span>Итого на дату заявки</span>
            <strong>{money(snapshot.total)}</strong>
          </div>
        </>
      )}
    </section>
  );
}
