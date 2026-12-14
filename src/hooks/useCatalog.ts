import { useEffect, useState } from 'react';
import { catalogRepository, type Product } from '../catalog';

export function useCatalog() {
  const [products, setProducts] = useState<Product[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setStatus('loading');
    catalogRepository
      .list()
      .then((data) => {
        if (current) {
          setProducts(data);
          setStatus('ready');
        }
      })
      .catch(() => {
        if (current) setStatus('error');
      });
    return () => {
      current = false;
    };
  }, [attempt]);
  return { products, status, retry: () => setAttempt((n) => n + 1) };
}
