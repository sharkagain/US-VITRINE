import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolvePreviewMaskPair } from './chain-mask';

const a = '/uploads/01.webp';
const b = '/uploads/02.webp';
const a3 = '/uploads/03-a3.webp';
const b3 = '/uploads/04-a3.webp';
const a5 = '/uploads/05-a5.webp';
const b5 = '/uploads/06-a5.webp';
const metadata = (extra: object) =>
  Response.json({ enabled: true, warnings: [], ...extra });

afterEach(() => vi.unstubAllGlobals());

describe('local preview pair mask resolution', () => {
  it('passes through stored alpha masks with read-only requests', async () => {
    const fetch = vi.fn().mockImplementation(async (_url, options) => {
      expect(options.method).toBeUndefined();
      return metadata({ hasAlpha: true, hasMask: true });
    });
    vi.stubGlobal('fetch', fetch);
    await expect(resolvePreviewMaskPair([a5, b3])).resolves.toEqual([a5, b3]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('reuses parent mask of centered opaque variant when available', async () => {
    const fetch = vi.fn().mockImplementation(async (url: string) => {
      const image = new URL(url, 'http://local').searchParams.get('image');
      return metadata(
        image === a5
          ? { hasAlpha: false, maskSource: a3 }
          : { hasAlpha: true, hasMask: true },
      );
    });
    vi.stubGlobal('fetch', fetch);
    await expect(resolvePreviewMaskPair([a5, b3])).resolves.toEqual([a3, b3]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('does not make requests for external or duplicate input paths', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(
      resolvePreviewMaskPair(['https://external.test/a.webp', b]),
    ).resolves.toBeNull();
    await expect(resolvePreviewMaskPair([a, a])).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not process warned or opaque inputs automatically', async () => {
    const fetch = vi.fn().mockImplementation(async (url: string) =>
      metadata({
        hasAlpha: false,
        source: url.includes('01.webp') ? a : b,
      }),
    );
    vi.stubGlobal('fetch', fetch);
    await expect(resolvePreviewMaskPair([a, b])).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);

    fetch.mockResolvedValue(
      metadata({ hasAlpha: true, warnings: ['mask_review_required'] }),
    );
    await expect(
      resolvePreviewMaskPair([a3, b3], { allowProcess: true }),
    ).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('batches opaque pairs through existing first-party processing only on opt-in', async () => {
    const fetch = vi
      .fn()
      .mockImplementation(async (url: string, opts: RequestInit) => {
        if (url.startsWith('/api/admin/images/source?')) {
          const image = new URL(url, 'http://local').searchParams.get('image');
          return metadata({ hasAlpha: false, source: image });
        }
        const body = JSON.parse(String(opts.body));
        expect(opts.method).toBe('POST');
        if (url === '/api/admin/images/process') {
          return Response.json({
            url: body.image === a ? a3 : b3,
            warnings: [],
          });
        }
        expect(url).toBe('/api/admin/images/center-series');
        expect(body).toEqual({ images: [a3, b3], matchPair: true });
        return Response.json({
          results: [
            { image: a3, url: a5 },
            { image: b3, url: b5 },
          ],
        });
      });
    vi.stubGlobal('fetch', fetch);
    await expect(
      resolvePreviewMaskPair([a, b], { allowProcess: true }),
    ).resolves.toEqual([a5, b5]);
    expect(fetch).toHaveBeenCalledTimes(5);
  });
});
