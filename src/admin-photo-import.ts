const maxBytes = 8 * 1024 * 1024;
const extensions = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/avif', 'avif'],
]);

function imageMatches(bytes: Uint8Array, mime: string) {
  const text = (start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, end));
  if (mime === 'image/jpeg')
    return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === 'image/png')
    return [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
  if (mime === 'image/webp')
    return text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP';
  if (mime === 'image/avif' && text(4, 8) === 'ftyp') {
    const end =
      bytes.length >= 16
        ? Math.min(new DataView(bytes.buffer).getUint32(0), bytes.length)
        : 0;
    for (let i = 8; i + 4 <= end; i += 4) {
      if (i !== 12 && ['avif', 'avis'].includes(text(i, i + 4))) return true;
    }
  }
  return false;
}

/** URL is the optional allowlisted importUrl from the admin search response. */
export async function downloadApprovedPhoto(
  importUrl: string,
  signal?: AbortSignal,
) {
  const url = new URL(importUrl);
  const error =
    'Не удалось импортировать фото. Откройте источник и загрузите файл из галереи.';
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error(error);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal?.aborted)
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(onAbort, 12000);
  try {
    const response = await fetch(url.href, {
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    const length = response.headers.get('content-length');
    const mime =
      response.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase() ?? '';
    const extension = extensions.get(mime);
    if (
      !response.ok ||
      !response.body ||
      !extension ||
      (length && Number(length) > maxBytes)
    )
      throw new Error(error);
    const reader = response.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) throw new Error(error);
        const chunk = new Uint8Array(value.length);
        chunk.set(value);
        parts.push(chunk);
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    const header = new Uint8Array(
      await new Blob(parts).slice(0, 64).arrayBuffer(),
    );
    if (!imageMatches(header, mime)) throw new Error(error);
    return new File(parts, `supplier.${extension}`, { type: mime });
  } catch {
    if (signal?.aborted)
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    throw new Error(error);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
