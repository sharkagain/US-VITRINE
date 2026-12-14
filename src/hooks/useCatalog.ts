import { useEffect, useState } from 'react';
import type { Catalog } from '../../shared/types';
import { api } from '../api';
const empty: Catalog = {
  products: [],
  brands: [],
  categories: [],
  settings: { manager: '', allowDemo: false },
};
export function useCatalog(mode: 'demo' | 'commercial') {
  const [loadedMode, setLoadedMode] = useState<string | null>(null);
  const [data, setData] = useState<Catalog>(empty),
    [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading'),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true,
      busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const next = await api<Catalog>(`/api/catalog?mode=${mode}`);
        if (current) {
          setData(next);
          setLoadedMode(mode);
          setStatus('ready');
        }
      } catch {
        if (current) setStatus('error');
      } finally {
        busy = false;
      }
    };
    setStatus('loading');
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    const refresh = () => {
      if (!document.hidden) void load();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('catalog-updated', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      current = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('catalog-updated', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [mode, attempt]);
  return { ...data, status, loadedMode, retry: () => setAttempt((n) => n + 1) };
}
