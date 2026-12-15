import { useState } from 'react';
import { api } from '../api';
import { Snowfall } from './Snowfall';
export function WinterSettings({
  enabled,
  save,
}: {
  enabled: boolean;
  save: (action: () => Promise<unknown>, message: string) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="winter-settings" aria-labelledby="appearance-heading">
      <h3 id="appearance-heading">Оформление</h3>
      <div className="winter-setting-row">
        <label htmlFor="winter-switch">Новогодний снег</label>
        <button
          id="winter-switch"
          type="button"
          className="winter-switch"
          role="switch"
          aria-checked={enabled}
          aria-label="Новогодний снег"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await save(
                () =>
                  api('/api/admin/appearance', {
                    method: 'PUT',
                    body: JSON.stringify({ winterSnow: !enabled }),
                  }),
                'Оформление обновлено',
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <span />
        </button>
      </div>
      <div
        className="winter-preview-frame"
        aria-label="Предпросмотр новогоднего снега"
      >
        <strong>US WINTER</strong>
        <span>Предпросмотр</span>
        {enabled && <Snowfall preview />}
      </div>
      <p className="notice">
        Для всех покупателей. Открытые сессии обновятся в течение 15 секунд. При
        уменьшении движения снег скрыт.
      </p>
    </section>
  );
}
