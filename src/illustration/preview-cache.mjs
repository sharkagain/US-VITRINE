export const previewCount = 24;
export const maxPreviewInputBytes = 8 * 1024 * 1024;
export const maxPreviewOutputBytes = 12 * 1024 * 1024;
const encoder = new TextEncoder();
const hex = /^[a-f0-9]{64}$/;
const version = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const validCode = /^[a-z0-9][a-z0-9 ._/-]{1,63}$/i;
const sellerCode = /^(?:US[-_/ ]?\d+)$/i;
const scalar = (value) => {
  if (typeof value !== 'string' || value.length > 256) return '';
  const compact = value.normalize('NFC').trim().replace(/ +/g, ' ');
  return compact && compact.length <= 96 && !/[\x00-\x1f\x7f]/.test(compact)
    ? compact
    : '';
};
const open = (signal) => signal?.throwIfAborted();

async function sha256(bytes, signal) {
  open(signal);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  open(signal);
  return [...digest].map((n) => n.toString(16).padStart(2, '0')).join('');
}

async function hashInput(input, signal) {
  if (input instanceof Blob) {
    if (!input.size || input.size > maxPreviewInputBytes) return null;
    return sha256(await input.arrayBuffer(), signal);
  }
  if (
    !(input instanceof Uint8Array) ||
    !input.byteLength ||
    input.byteLength > maxPreviewInputBytes
  )
    return null;
  return sha256(new Uint8Array(input), signal);
}

/**
 * Input ordering is meaningful. Bytes must be the exact ordered front/back
 * PNGs handed to the renderer, i.e. after any editing/alpha prep. Version
 * covers preprocessing and rendering settings. Use only a verified factory
 * article and exact color; an internal card number is not a manufacturer code.
 */
export async function makePreviewCacheKey(
  identity,
  pair,
  { signal, originals } = {},
) {
  open(signal);
  const brand = scalar(identity?.brand).toUpperCase();
  const code = scalar(identity?.manufacturerCode).toUpperCase();
  const color = scalar(identity?.color).toUpperCase();
  const category = identity?.category;
  const algorithm = identity?.algorithmVersion;
  if (
    identity?.manufacturerVerified !== true ||
    !brand ||
    !color ||
    !validCode.test(code) ||
    sellerCode.test(code) ||
    typeof category !== 'string' ||
    !version.test(category) ||
    typeof algorithm !== 'string' ||
    !version.test(algorithm) ||
    !Array.isArray(pair) ||
    pair.length !== 2 ||
    !globalThis.crypto?.subtle
  )
    return null;
  // Sequential reads cap peak buffer footprint on lower-memory devices.
  const front = await hashInput(pair[0], signal);
  const back = await hashInput(pair[1], signal);
  if (!front || !back || front === back) return null;
  // Some normalization pipelines quantize/crop distinct originals to the
  // same mask. Include both original hashes when those bytes are available.
  let sources = null;
  if (originals !== undefined) {
    if (!Array.isArray(originals) || originals.length !== 2) return null;
    const sourceFront = await hashInput(originals[0], signal);
    const sourceBack = await hashInput(originals[1], signal);
    if (!sourceFront || !sourceBack || sourceFront === sourceBack) return null;
    sources = [sourceFront, sourceBack];
  }
  return sha256(
    encoder.encode(
      JSON.stringify([
        'vitrina:private-illustration:v1',
        brand,
        code,
        color,
        category,
        algorithm,
        front,
        back,
        sources,
      ]),
    ),
    signal,
  );
}

// Lightweight WebP container checks at cache entry. The renderer/production
// asset preparation must additionally decode and verify dimensions/alpha.
function validWebp(bytes) {
  const view = new DataView(bytes);
  if (
    view.byteLength < 20 ||
    view.getUint32(0, false) !== 0x52494646 || // RIFF
    view.getUint32(4, true) + 8 !== view.byteLength ||
    view.getUint32(8, false) !== 0x57454250 // WEBP
  )
    return false;
  let still = 0;
  let cursor = 12;
  for (; cursor + 8 <= view.byteLength;) {
    const tag = view.getUint32(cursor, false);
    const length = view.getUint32(cursor + 4, true);
    const next = cursor + 8 + Math.ceil(length / 2) * 2;
    if (next > view.byteLength) return false;
    switch (tag) {
      case 0x414e494d: // ANIM
      case 0x414e4d46: // ANMF
        return false;
      case 0x56503858: // VP8X
        if (cursor !== 12 || length !== 10 || view.getUint8(cursor + 8) & 2)
          return false;
        break;
      case 0x56503820: // VP8
        if (
          length < 10 ||
          view.getUint8(cursor + 11) !== 0x9d ||
          view.getUint8(cursor + 12) !== 1 ||
          view.getUint8(cursor + 13) !== 0x2a
        )
          return false;
        still++;
        break;
      case 0x5650384c: // VP8L
        if (length < 5 || view.getUint8(cursor + 8) !== 0x2f) return false;
        still++;
        break;
      default:
        if (cursor === 12) return false;
    }
    cursor = next;
  }
  return still === 1 && cursor === view.byteLength;
}

async function verifyResult(value, signal) {
  open(signal);
  const method = value?.method;
  if (
    !['separated-sleeves', 'estimated-volume'].includes(method) ||
    !Array.isArray(value.frames) ||
    value.frames.length !== previewCount
  )
    throw Error('Expected 24 illustrative WebP frames');
  const frames = [...value.frames];
  let bytes = 0;
  for (const blob of frames) {
    if (!(blob instanceof Blob) || blob.type !== 'image/webp' || blob.size < 20)
      throw Error('Expected WebP frames');
    bytes += blob.size;
  }
  if (bytes > maxPreviewOutputBytes) throw Error('Preview exceeds byte cap');
  const seen = new Set();
  for (const blob of frames) {
    open(signal);
    const encoded = await blob.arrayBuffer();
    if (!validWebp(encoded)) throw Error('Invalid WebP container');
    const hash = await sha256(encoded, signal);
    if (seen.has(hash)) throw Error('Repeated preview frames');
    seen.add(hash);
  }
  return {
    result: Object.freeze({ method, frames: Object.freeze(frames) }),
    bytes,
  };
}

export class PreviewFrameCache {
  #entries = new Map();
  #pending = new Map();
  #active = 0;
  #bytes = 0;
  #maxBytes;
  #maxEntries;
  #maxInFlight;
  #ttl;
  #clock;

  constructor({
    byteBudget = 24 * 1024 * 1024,
    maxEntries = 8,
    maxInFlight = 2,
    ttlMs = 10 * 60 * 1000,
    clock = Date.now,
  } = {}) {
    if (
      [byteBudget, maxEntries, maxInFlight, ttlMs].some(
        (n) => !Number.isSafeInteger(n) || n < 1,
      ) ||
      typeof clock !== 'function'
    )
      throw new TypeError('Invalid cache limits');
    this.#maxBytes = byteBudget;
    this.#maxEntries = maxEntries;
    this.#maxInFlight = maxInFlight;
    this.#ttl = ttlMs;
    this.#clock = clock;
  }

  #remove(key) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#bytes -= entry.bytes;
  }

  #prune() {
    const now = this.#clock();
    for (const [key, entry] of this.#entries)
      if (entry.expiresAt <= now) this.#remove(key);
  }

  get(key) {
    if (typeof key !== 'string' || !hex.test(key)) return undefined;
    this.#prune();
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry); // bump LRU, not TTL
    return entry.result;
  }

  #save(key, record) {
    if (!key || record.bytes > this.#maxBytes) return;
    this.#prune();
    this.#remove(key);
    while (
      this.#bytes + record.bytes > this.#maxBytes ||
      this.#entries.size >= this.#maxEntries
    )
      this.#remove(this.#entries.keys().next().value);
    this.#entries.set(key, { ...record, expiresAt: this.#clock() + this.#ttl });
    this.#bytes += record.bytes;
  }

  /**
   * Null key bypasses all shared lookup/store. Same keyed jobs coalesce.
   * Each caller may cancel; only the last subscriber can abort shared work.
   * Even an obsolete producer holds its active slot until it really exits.
   */
  async getOrCreate(key, producer, { signal } = {}) {
    open(signal);
    if (key !== null && (typeof key !== 'string' || !hex.test(key)))
      throw new TypeError('Invalid preview cache key');
    const hit = this.get(key);
    if (hit) return hit;
    let pending = key ? this.#pending.get(key) : undefined;
    if (!pending) {
      if (this.#active >= this.#maxInFlight)
        throw Error('Too many local previews in progress');
      const ctrl = new AbortController();
      pending = { ctrl, subscribers: 0, promise: null };
      this.#active++;
      if (key) this.#pending.set(key, pending);
      const job = pending;
      pending.promise = Promise.resolve()
        .then(async () => {
          open(ctrl.signal);
          const result = await producer(ctrl.signal);
          const record = await verifyResult(result, ctrl.signal);
          open(ctrl.signal);
          this.#save(key, record);
          return record.result;
        })
        .finally(() => {
          this.#active--;
          if (key && this.#pending.get(key) === job) this.#pending.delete(key);
        });
    }
    const job = pending;
    job.subscribers++;
    return new Promise((resolve, reject) => {
      const finish = (fn, value) => {
        signal?.removeEventListener('abort', onAbort);
        if (done) return;
        done = true;
        job.subscribers--;
        fn(value);
      };
      let done = false;
      const onAbort = () => {
        finish(reject, signal.reason);
        if (job.subscribers === 0) {
          if (key && this.#pending.get(key) === job) this.#pending.delete(key);
          job.ctrl.abort(signal.reason);
        }
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      job.promise.then(
        (value) => finish(resolve, value),
        (error) => finish(reject, error),
      );
      if (signal?.aborted) onAbort();
    });
  }
}
