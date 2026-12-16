import { readSaved, save } from './storage';

export type PendingSale = {
  id: string;
  sku: string;
  submittedAt: number;
  request: { key: string; version: number; size: string; quantity: number };
};

export function saleStorageKey(actor: number) {
  return `vitrina_pending_sale_v1:${actor}`;
}

function validPending(value: unknown): value is PendingSale {
  if (!value || typeof value !== 'object') return false;
  const { id, sku, submittedAt, request } = value as PendingSale;
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 80 &&
    typeof sku === 'string' &&
    sku.length <= 80 &&
    Number.isFinite(submittedAt) &&
    !!request &&
    typeof request.key === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request.key) &&
    Number.isInteger(request.version) &&
    request.version > 0 &&
    typeof request.size === 'string' &&
    request.size.length > 0 &&
    request.size.length <= 24 &&
    Number.isInteger(request.quantity) &&
    request.quantity > 0 &&
    request.quantity <= 99999
  );
}
export function readPendingSale(actor: number) {
  return readSaved<PendingSale | null>(
    saleStorageKey(actor),
    null,
    validPending,
  );
}
export function savePendingSale(actor: number, operation: PendingSale) {
  if (readPendingSale(actor)) return false;
  return (
    save(saleStorageKey(actor), operation) &&
    readPendingSale(actor)?.request.key === operation.request.key
  );
}
export function clearPendingSale(actor: number, operation: PendingSale) {
  try {
    if (readPendingSale(actor)?.request.key === operation.request.key)
      localStorage.removeItem(saleStorageKey(actor));
  } catch {
    // Keep recovery safe if writes are temporarily blocked.
  }
}
