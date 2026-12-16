import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { StoreSettings } from '../../shared/store';
import { haptic } from '../platform';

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
        {(store.yandexUrl || store.gisUrl) && (
          <button
            className="primary"
            aria-expanded={maps}
            onClick={() => setMaps(!maps)}
          >
            Построить маршрут
          </button>
        )}
        {maps && (
          <div className="address-maps">
            {store.yandexUrl && (
              <a
                href={store.yandexUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Яндекс Карты
              </a>
            )}
            {store.gisUrl && (
              <a href={store.gisUrl} target="_blank" rel="noopener noreferrer">
                2ГИС
              </a>
            )}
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
