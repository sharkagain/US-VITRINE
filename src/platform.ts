import { useEffect, useState } from 'react';

export type Insets = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};
export type Telegram = {
  ready: () => void;
  expand: () => void;
  openTelegramLink: (url: string) => void;
  openLink?: (url: string) => void;
  HapticFeedback?: { impactOccurred: (style: 'light') => void };
  initData?: string;
  platform?: string;
  isVerticalSwipesEnabled?: boolean;
  disableVerticalSwipes?: () => void;
  requestFullscreen?: () => void;
  exitFullscreen?: () => void;
  isFullscreen?: boolean;
  viewportHeight?: number;
  viewportStableHeight?: number;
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

// Content insets are additional to the device inset. CSS env is a fallback,
// never another term added to the Telegram total.
export function safeInsets(safe?: Partial<Insets>, content?: Partial<Insets>) {
  const finite = (n: unknown) =>
    typeof n === 'number' && Number.isFinite(n)
      ? Math.max(0, Math.min(n, 500))
      : 0;
  return Object.fromEntries(
    (['top', 'bottom', 'left', 'right'] as const).map((edge) => [
      edge,
      finite(safe?.[edge]) + finite(content?.[edge]),
    ]),
  ) as Insets;
}
// Telegram 7.7+ can protect gestures in the web content. A swipe on
// Telegram's own header still behaves as the Telegram client decides.
function protectIosContentSwipes(app?: Telegram) {
  if (
    app?.platform !== 'ios' ||
    !app.disableVerticalSwipes ||
    app.isVerticalSwipesEnabled === false
  )
    return;
  try {
    if (app.isVersionAtLeast?.('7.7') !== false) app.disableVerticalSwipes();
  } catch {
    // Older/unsupported hosts use their native defaults. Do not intercept touch.
  }
}
export function useTelegram() {
  const [app, setApp] = useState<Telegram>();
  useEffect(() => {
    const script = document.getElementById('telegram-sdk');
    const root = document.documentElement;
    let instance: Telegram | undefined;
    const visibility = () => {
      root.dataset.appHidden = String(document.hidden);
    };
    const deactivate = () => {
      root.dataset.appHidden = 'true';
    };
    const sync = () => {
      const insets = safeInsets(
        instance?.safeAreaInset,
        instance?.contentSafeAreaInset,
      );
      for (const edge of ['top', 'bottom', 'left', 'right'] as const)
        root.style.setProperty(`--telegram-safe-${edge}`, `${insets[edge]}px`);
      const viewport = Math.min(
        instance?.viewportHeight || window.innerHeight,
        window.visualViewport?.height || window.innerHeight,
      );
      const stable = instance?.viewportStableHeight || window.innerHeight;
      if (viewport > 0)
        root.style.setProperty('--telegram-viewport', `${viewport}px`);
      if (stable > 0)
        root.style.setProperty('--telegram-viewport-stable', `${stable}px`);
      root.dataset.keyboardOpen = String(stable - viewport > 160);
      if (
        instance?.isFullscreen &&
        !(
          instance.contentSafeAreaInset && instance.contentSafeAreaInset.top > 0
        )
      ) {
        try {
          instance.exitFullscreen?.();
          instance.expand();
        } catch {
          /* Older host keeps its own expanded viewport. */
        }
      }
    };
    const failed = () => {
      try {
        instance?.expand();
      } catch {}
      sync();
    };
    const events = {
      safeAreaChanged: sync,
      contentSafeAreaChanged: sync,
      viewportChanged: sync,
      fullscreenChanged: sync,
      fullscreenFailed: failed,
      activated: () => {
        protectIosContentSwipes(instance);
        visibility();
        sync();
      },
      deactivated: deactivate,
    };
    const initialize = () => {
      const next = telegram();
      if (!next?.initData || instance === next) return;
      instance = next;
      protectIosContentSwipes(next);
      try {
        next.ready();
        next.expand();
        next.setHeaderColor?.('#090909');
        next.setBackgroundColor?.('#090909');
        if (next.isVersionAtLeast?.('7.10'))
          next.setBottomBarColor?.('#090909');
        // Expanded mode is deliberate: do not auto-request fullscreen on a live shop.
        for (const [event, handler] of Object.entries(events))
          next.onEvent?.(event, handler);
        sync();
      } catch {
        sync();
      }
      setApp(next);
    };
    initialize();
    sync();
    visibility();
    script?.addEventListener('load', initialize);
    document.addEventListener('visibilitychange', visibility);
    window.visualViewport?.addEventListener('resize', sync);
    window.addEventListener('resize', sync);
    return () => {
      script?.removeEventListener('load', initialize);
      document.removeEventListener('visibilitychange', visibility);
      window.visualViewport?.removeEventListener('resize', sync);
      window.removeEventListener('resize', sync);
      for (const [event, handler] of Object.entries(events))
        instance?.offEvent?.(event, handler);
    };
  }, []);
  return app;
}
