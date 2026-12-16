import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { StoreSettings } from '../../shared/store';
import { haptic, telegram } from '../platform';
import { mapRoutes, mapProviders } from '../mapRoutes';

export function AddressSheet({
  open,
  store,
  onClose,
  onContact,
  onToast,
}: {
  open: boolean;
  store: StoreSettings;
  onClose: () => void;
  onContact?: () => void;
  onToast: (message: string) => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const fallback = useRef<HTMLInputElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const swipe = useRef<number | null>(null);
  const [maps, setMaps] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const routes = maps ? mapRoutes(store) : null;
  const address = [store.city, store.address].filter(Boolean).join(', ');
  useEffect(() => {
    const d = panel.current;
    if (open && d && !d.open) {
      origin.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      d.showModal();
    } else if (!open && d?.open) {
      setMaps(false);
      setCopyFallback(false);
      d.close();
      origin.current?.focus({ preventScroll: true });
    }
  }, [open]);
  useEffect(() => {
    if (copyFallback) {
      fallback.current?.focus();
      fallback.current?.select();
    }
  }, [copyFallback]);
  const close = () => {
    setMaps(false);
    setCopyFallback(false);
    onClose();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      haptic();
      onToast('Адрес скопирован');
    } catch {
      setCopyFallback(true);
    }
  };
  return (
    <dialog
      className="address-sheet"
      ref={panel}
      aria-labelledby="address-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="address-content">
        <div
          className="address-grip"
          aria-hidden="true"
          onPointerDown={(e) => {
            swipe.current = e.clientY;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerUp={(e) => {
            if (swipe.current !== null && e.clientY - swipe.current > 45)
              close();
            swipe.current = null;
          }}
          onPointerCancel={() => {
            swipe.current = null;
          }}
        >
          <span />
        </div>
        <button
          className="address-close"
          aria-label="Закрыть адрес"
          onClick={close}
        >
          <X size={20} />
        </button>
        <h2 id="address-title">US?</h2>
        <p>
          {store.city}
          <br />
          {store.address}
        </p>
        <button
          type="button"
          className="primary"
          aria-expanded={maps}
          aria-controls="address-map-providers"
          onClick={() => setMaps(!maps)}
        >
          Построить маршрут
        </button>
        {routes && (
          <div className="address-maps" id="address-map-providers">
            {Object.entries(mapProviders).map(([key, label]) => (
              <a
                key={key}
                href={routes[key as keyof typeof routes]}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  if (
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.altKey ||
                    event.shiftKey
                  )
                    return;
                  const app = telegram();
                  if (!app?.openLink || !app.initData) return;
                  try {
                    app.openLink(event.currentTarget.href);
                    event.preventDefault();
                  } catch {
                    // Unsupported Telegram versions retain the ordinary anchor.
                  }
                }}
              >
                {label}
              </a>
            ))}
          </div>
        )}
        <button className="reset" onClick={() => void copy()}>
          Скопировать адрес
        </button>
        {copyFallback && (
          <label>
            Выделите и скопируйте адрес
            <input
              aria-label="Адрес для копирования"
              ref={fallback}
              readOnly
              value={address}
            />
          </label>
        )}
        {onContact && (
          <button className="reset" onClick={onContact}>
            Связаться с менеджером
          </button>
        )}
      </section>
    </dialog>
  );
}
