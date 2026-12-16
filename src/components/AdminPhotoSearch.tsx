import { useState } from 'react';
import { ApiError, api } from '../api';
import './admin-photo-search.css';

type Fields = { brand: string; name: string; sku: string; color: string };
type View = 'front' | 'back' | 'detail';
type Result = {
  title: string;
  previewUrl: string;
  sourceUrl: string;
  importUrl?: string;
};
type Props = Omit<Fields, 'sku'> & {
  disabled: boolean;
  slots: number;
  onImport: (urls: string[], alignPair: boolean) => Promise<number>;
};
type SearchResponse = {
  groups: { role: View; label: string; results: Result[] }[];
  partial: boolean;
};

function resultUrl(input: string | undefined, preview = false) {
  try {
    if (!input) return '';
    const url = new URL(input);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (!preview || url.origin === 'https://imgs.search.brave.com')
      ? url.href
      : '';
  } catch {
    return '';
  }
}

function searchSlots(
  brand: string,
): readonly { role: View; label: string; words: string }[] {
  const clean = brand.toLowerCase().replace(/[^a-z]/g, '');
  return [
    { role: 'front', label: 'Спереди', words: 'front view' },
    { role: 'back', label: 'Сзади', words: 'back view' },
    clean.includes('stoneisland')
      ? {
          role: 'detail',
          label: 'Патч снаружи',
          words: 'outer sleeve badge close up',
        }
      : clean.includes('cpcompany')
        ? { role: 'detail', label: 'Линза', words: 'goggle lens close up' }
        : { role: 'detail', label: 'Замок', words: 'zipper detail close up' },
  ] as const;
}

function googleImages(fields: Fields, words: string) {
  const url = new URL('https://www.google.com/search');
  url.searchParams.set('tbm', 'isch');
  url.searchParams.set(
    'q',
    [fields.brand, fields.name, fields.sku, fields.color, words]
      .filter(Boolean)
      .join(' '),
  );
  return url.href;
}

function SearchContent({
  brand,
  name,
  color,
  disabled,
  slots,
  onImport,
}: Props) {
  const [values, setValues] = useState<Fields>({
    brand:
      brand.trim().toLowerCase() === 'не указан'
        ? ''
        : brand.trim().slice(0, 48),
    name: name.trim().slice(0, 120),
    color: color.trim().slice(0, 36),
    sku: '',
  });
  const [submitted, setSubmitted] = useState<Fields | null>(null);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [picked, setPicked] = useState<Partial<Record<View, string>>>({});
  const [rights, setRights] = useState(false);
  const [importing, setImporting] = useState(false);
  const selected = [
    ...new Set(
      (['front', 'back', 'detail'] as const)
        .map((role) => picked[role])
        .filter((value): value is string => !!value),
    ),
  ];
  async function attach() {
    if (
      !rights ||
      disabled ||
      importing ||
      !selected.length ||
      selected.length > slots
    )
      return;
    setImporting(true);
    setNotice('');
    try {
      const completed = await onImport(
        selected,
        Boolean(picked.front && picked.back && picked.front !== picked.back),
      );
      if (completed)
        setNotice(
          `В черновик добавлено: ${completed}. Проверьте фото перед сохранением.`,
        );
      setPicked({});
      setRights(false);
    } finally {
      setImporting(false);
    }
  }
  async function search() {
    if (pending || importing) return;
    const entries = Object.entries(values).map(([k, v]) => [k, v.trim()]);
    const next = Object.fromEntries(entries) as Fields;
    if (next.name.length < 2) {
      setNotice('Введите название модели.');
      return;
    }
    setPending(true);
    setResult(null);
    setPicked({});
    setRights(false);
    setSubmitted(next);
    setNotice('');
    try {
      const response = await api<SearchResponse>('/api/admin/image-search', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(entries.filter(([, v]) => v))),
      });
      setResult(response);
      if (response.partial)
        setNotice(
          'Получены не все ракурсы. Остальные можно поискать отдельно.',
        );
    } catch (error) {
      setNotice(
        error instanceof ApiError && error.status === 503
          ? 'Встроенный поиск недоступен. Откройте Google Картинки по нужному ракурсу.'
          : error instanceof Error
            ? error.message
            : 'Не удалось найти фото.',
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div
      className="admin-photo-search-body"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          void search();
        }
      }}
    >
      <div className="admin-photo-search-fields">
        {(
          [
            ['brand', 'Бренд', 48],
            ['name', 'Модель', 120],
            ['sku', 'Артикул производителя', 48],
            ['color', 'Цвет', 36],
          ] as const
        ).map(([key, label, maxLength]) => (
          <label key={key}>
            {label}
            <input
              maxLength={maxLength}
              value={values[key]}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  [key]: event.target.value,
                }))
              }
            />
          </label>
        ))}
      </div>
      <button
        type="button"
        disabled={pending || importing}
        onClick={() => void search()}
      >
        {pending ? 'Ищем…' : 'Найти изображения'}
      </button>
      {notice && <p role="status">{notice}</p>}
      {submitted && (
        <>
          <div className="admin-photo-search-groups">
            {searchSlots(submitted.brand).map(({ role, label, words }) => {
              const images =
                result?.groups
                  .find((group) => group.role === role)
                  ?.results.flatMap((image) => {
                    const preview = resultUrl(image.previewUrl, true);
                    const source = resultUrl(image.sourceUrl);
                    return preview && source
                      ? [
                          {
                            title: image.title,
                            preview,
                            source,
                            importUrl: resultUrl(image.importUrl),
                          },
                        ]
                      : [];
                  }) ?? [];
              return (
                <section key={role} aria-label={label}>
                  <h3>{label}</h3>
                  {result && images.length === 0 && <p>Фото не найдено</p>}
                  {images.length > 0 && (
                    <ul>
                      {images.map(
                        ({ title, preview, source, importUrl }, index) => (
                          <li key={preview + source}>
                            <a
                              href={source}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={
                                title
                                  ? `Открыть источник: ${title}`
                                  : `Открыть источник фото ${index + 1}`
                              }
                            >
                              <img
                                src={preview}
                                alt={title || label}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                              />
                              <span>Источник</span>
                            </a>
                            {importUrl && (
                              <button
                                type="button"
                                aria-pressed={picked[role] === importUrl}
                                disabled={disabled || importing || !slots}
                                onClick={() => {
                                  setRights(false);
                                  setPicked((current) => ({
                                    ...current,
                                    [role]:
                                      current[role] === importUrl
                                        ? undefined
                                        : importUrl,
                                  }));
                                }}
                              >
                                {picked[role] === importUrl
                                  ? 'Выбрано'
                                  : 'Выбрать'}
                              </button>
                            )}
                          </li>
                        ),
                      )}
                    </ul>
                  )}
                  <a
                    href={googleImages(submitted, words)}
                    aria-label={`Google Картинки: ${label}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Google Картинки
                  </a>
                </section>
              );
            })}
          </div>
          {selected.length > 0 ? (
            <div className="admin-photo-search-confirm">
              <label>
                <input
                  type="checkbox"
                  checked={rights}
                  disabled={importing}
                  onChange={(event) => setRights(event.target.checked)}
                />
                Фото соответствуют товару, и у меня есть право их использовать
              </label>
              <button
                type="button"
                disabled={
                  !rights || importing || disabled || selected.length > slots
                }
                onClick={() => void attach()}
              >
                {importing ? 'Добавляем…' : 'Добавить и обработать'}
              </button>
              {selected.length > slots && (
                <p>Свободных мест для фото: {slots}.</p>
              )}
            </div>
          ) : (
            <p>
              Сверьте модель и цвет. Если импорт недоступен, откройте источник и
              загрузите разрешённые фото из галереи.
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function AdminPhotoSearch(prefill: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="admin-photo-search"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Найти фото</summary>
      {open && <SearchContent {...prefill} />}
    </details>
  );
}
