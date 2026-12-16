import { it, expect, vi, afterEach } from 'vitest';
import { uploadSpin } from './supplier-media';
import { skuFromName } from '../shared/media-identity';

afterEach(() => vi.unstubAllGlobals());
it('keeps internal identifiers out of the manufacturer search field', () => {
  expect(skuFromName('Nike X3408389 US-000392 2000000000411')).toBe('');
  expect(skuFromName('Jordan FB2214-200 X3408389')).toBe('FB2214-200');
  expect(skuFromName('Cav Empt CES30CS18 CES30CS19')).toBe('');
});
it('refuses files with different paths but identical processed pixels and oversized finished series', async () => {
  for (const duplicate of [true, false]) {
    let count = 0;
    vi.stubGlobal('fetch', async () =>
      Response.json({
        url:
          '/uploads/00000000-0000-0000-0000-' +
          String(++count).padStart(12, '0') +
          '-f360.webp',
        bytes: duplicate ? 100 : 7 * 1024 * 1024,
        digest: duplicate ? 'same' : String(count),
      }),
    );
    const files = Array.from(
      { length: 12 },
      (_, i) => new File([String(i)], i + '.jpg'),
    );
    await expect(
      uploadSpin(files, new AbortController().signal, () => {}),
    ).rejects.toThrow(duplicate ? 'повторяется' : '12 МБ');
    expect(count).toBe(2);
  }
});
