import { useEffect, useState } from 'react';

type Insets = { top: number; bottom: number; left: number; right: number };
type Telegram = {
  ready: () => void;
  expand: () => void;
  openTelegramLink: (url: string) => void;
  HapticFeedback?: { impactOccurred: (style: 'light') => void };
  initData?: string;
  requestFullscreen?: () => void;
  isVersionAtLeast?: (version: string) => boolean;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  BackButton?: {
    show: () => void;
    hide: () => void;
    onClick: (fn: () => void) => void;
    offClick: (fn: () => void) => void;
  };
  safeAreaInset?: Insets;
  contentSafeAreaInset?: Insets;
  onEvent?: (event: string, handler: () => void) => void;
  offEvent?: (event: string, handler: () => void) => void;
};
declare global {
  interface Window {
    Telegram?: { WebApp?: Telegram };
  }
  interface ImportMeta {
    env: Record<string, string | undefined>;
  }
}
export const telegram = () => window.Telegram?.WebApp;
export const haptic = () => {
  try {
    const app = telegram();
    if (app?.initData) app.HapticFeedback?.impactOccurred('light');
  } catch {
    /* Unsupported clients stay usable. */
  }
};
export function normalizeManager(value: string) {
  return value.trim().replace(/^@/, '');
}
export function isManagerConfigured(value: string) {
  return /^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(value);
}
export const manager = normalizeManager(
  import.meta.env.VITE_TELEGRAM_MANAGER ?? '',
);
export const managerConfigured = isManagerConfigured(manager);

// The official script loads asynchronously; subscribe before it is available too.
export function useTelegram() {
  const [app, setApp] = useState<Telegram>();
  useEffect(() => {
    const script = document.getElementById('telegram-sdk');
    let instance: Telegram | undefined;
    const syncInsets = () => {
      const safe = instance?.safeAreaInset,
        content = instance?.contentSafeAreaInset;
      for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
        const inset =
          Math.max(0, safe?.[edge] ?? 0) + Math.max(0, content?.[edge] ?? 0);
        document.documentElement.style.setProperty(
          `--telegram-safe-${edge}`,
          `${inset}px`,
        );
      }
    };
    const initialize = () => {
      const next = telegram();
      if (!next?.initData || instance === next) return;
      instance = next;
      try {
        next.ready();
        next.expand();
        next.setHeaderColor?.('#090909');
        next.setBackgroundColor?.('#090909');
        if (next.isVersionAtLeast?.('7.10'))
          next.setBottomBarColor?.('#090909');
        if (next.isVersionAtLeast?.('8.0')) next.requestFullscreen?.();
        next.onEvent?.('safeAreaChanged', syncInsets);
        next.onEvent?.('contentSafeAreaChanged', syncInsets);
        syncInsets();
      } catch {
        /* Browser and older clients remain usable. */
      }
      setApp(next);
    };
    initialize();
    script?.addEventListener('load', initialize);
    return () => {
      script?.removeEventListener('load', initialize);
      instance?.offEvent?.('safeAreaChanged', syncInsets);
      instance?.offEvent?.('contentSafeAreaChanged', syncInsets);
    };
  }, []);
  return app;
}
