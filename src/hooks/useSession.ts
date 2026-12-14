import { useEffect, useState } from 'react';
import type { Session } from '../../shared/types';
import { api, applySession } from '../api';
export function useSession(initData?: string) {
  const [session, setSession] = useState<Session>({
      user: null,
      isAdmin: false,
    }),
    [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const value = initData
          ? await api<Session>('/api/auth/telegram', {
              method: 'POST',
              body: JSON.stringify({ initData }),
            })
          : await api<Session>('/api/session');
        if (current) {
          setSession(applySession(value));
          setError('');
        }
      } catch (e) {
        if (current)
          setError(e instanceof Error ? e.message : 'Авторизация недоступна');
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [initData]);
  return {
    session,
    error,
    logout: async () => {
      await api('/api/logout', { method: 'POST' });
      setSession(applySession({ user: null, isAdmin: false }));
    },
  };
}
