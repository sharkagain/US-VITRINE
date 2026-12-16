import { afterEach, expect, test, vi } from 'vitest';
import { fetchShoe, skuInName } from './admin-shoe';
import { api } from '../api';
import { downloadApprovedPhoto } from '../admin-photo-import';
vi.mock('../api', () => ({ api: vi.fn() }));
vi.mock('../admin-photo-import', () => ({ downloadApprovedPhoto: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
});
test('extracts one manufacturer code, never store SKUs or competing codes', () => {
  expect(skuInName('Nike DD1391-100 US-000392')).toBe('DD1391-100');
  expect(skuInName('Nike US-000392')).toBe('');
  expect(skuInName('Nike DD1391-100 DD1391-101')).toBe('');
});
const query = {
  name: 'Nike shoe',
  brand: 'Nike',
  color: 'black',
  presentation: 'pair',
} as const;
const source = {
  state: 'ready',
  frames: Array.from({ length: 12 }, (_, i) => 'https://supplier.example/' + i),
  shoe: {
    identity: {
      brand: 'Nike',
      manufacturerStyle: 'DD1391-100',
      manufacturerColor: 'black',
      presentation: 'pair',
    },
    licensed: true,
    evidence: 'real-ordered',
    angles: Array.from({ length: 12 }, (_, i) => i * 30),
    label: 'Фото модели',
  },
};
test('name-only approved alias uses issuer style, retains model label and order', async () => {
  vi.mocked(api).mockResolvedValueOnce(source);
  const frames = source.frames.map(
    (_, i) =>
      '/uploads/00000000-0000-0000-0000-' +
      String(i).padStart(12, '0') +
      '-f360.webp',
  );
  frames.forEach((url, i) => {
    vi.mocked(downloadApprovedPhoto).mockResolvedValueOnce(
      new File([String(i)], i + '.webp'),
    );
    vi.mocked(api).mockResolvedValueOnce({ url });
  });
  expect(
    await fetchShoe(query, new AbortController().signal, () => {}),
  ).toEqual({ kind: 'frames', frames, modelPhoto: true });
  expect(JSON.parse(String(vi.mocked(api).mock.calls[0][1]?.body))).toEqual(
    query,
  );
});
test('manufacturer mismatch returns gallery before downloading', async () => {
  vi.mocked(api).mockResolvedValueOnce(source);
  expect(
    await fetchShoe(
      { ...query, sku: 'DD1391-101' },
      new AbortController().signal,
      () => {},
    ),
  ).toBeNull();
  expect(downloadApprovedPhoto).not.toHaveBeenCalled();
});
