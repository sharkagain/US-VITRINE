import {
  categories as knownTypes,
  findBrand,
  detectCategory,
  reviewName,
  titleCaseUS,
  unknownCategory,
} from '../../shared/merchandise';
import { readyIssue } from '../../shared/review';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ImagePlus, X } from 'lucide-react';
import './AdminActions.css';
import { galleryPhotoLimit } from '../../shared/photo';
import { publicationIssue } from '../../shared/publication';
import { NO_SIZE, type Product, type Session } from '../../shared/types';
import { api } from '../api';
import { matchesCategory, money, normalizeSearch } from '../catalog';
import { MoneyInput } from './MoneyInput';
import {
  clearPendingSale,
  readPendingSale,
  saleStorageKey,
  savePendingSale,
  type PendingSale,
} from '../sale-recovery';
import { ProductImage } from './ProductImage';
import { StoreAdmin } from './StoreAdmin';
import AnalyticsPanel from './AnalyticsPanel';
import { SabyPanel } from './SabyPanel';
import { SabyPhotoRuns } from './SabyPhotoRuns';
import { WinterSettings } from './WinterSettings';
import { skuFromName, validManufacturerSku } from '../../shared/media-identity';

type AdminData = {
  autoPhotos?: boolean;
  photoReview?: string[];
  categoryHints?: Record<string, string>;
  manufacturerSkus?: Record<string, string>;
  products: Product[];
  sources?: Record<
    string,
    {
      source: 'saby';
      localStock?: boolean;
      hidden: number;
      archived: number;
      issue: string | null;
    }
  >;
  brands: string[];
  categories: string[];
  manager: string;
  winterSnow?: boolean;
  localAutoPublish?: boolean;
};
type BulkAction = 'publish' | 'delete' | 'brand' | 'category';
type BulkTarget = {
  readyOnly?: boolean;
  action: BulkAction;
  scope: 'selected' | 'catalogue';
  label: string;
  value?: string;
  items: { id: string; version: number }[];
};
function productCount(n: number) {
  const form =
    n % 100 >= 11 && n % 100 <= 14
      ? 'товаров'
      : n % 10 === 1
        ? 'товар'
        : n % 10 >= 2 && n % 10 <= 4
          ? 'товара'
          : 'товаров';
  return `${n} ${form}`;
}
type Draft = {
  name: string;
  color: string;
  brand: string;
  category: string;
  hasSizes: boolean;
  quantity: string;
  price: string;
  oldPrice: string;
  images: string[];
  sizes: { size: string; quantity: string }[];
  isDemo: boolean;
};
const initial: Draft = {
  name: '',
  color: '',
  brand: 'Не указан',
  category: '',
  hasSizes: true,
  quantity: '1',
  price: '',
  oldPrice: '',
  images: [],
  sizes: [{ size: '', quantity: '1' }],
  isDemo: false,
};
export function AdminPanel({
  session,
  onClose,
}: {
  session: Session;
  onClose: () => void;
}) {
  const owner = session.role === 'owner' || (session.isAdmin && !session.role);
  const actor = session.user?.id;
  const [unresolvedSale, setUnresolvedSale] = useState<PendingSale | null>(
    () => (actor ? readPendingSale(actor) : null),
  );
  const [saleStatus, setSaleStatus] = useState('');
  useEffect(() => {
    const update = () =>
      setUnresolvedSale(actor ? readPendingSale(actor) : null);
    update();
    const onStorage = (event: StorageEvent) => {
      if (actor && (event.key === saleStorageKey(actor) || event.key === null))
        update();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [actor]);
  const busy = useRef(false);
  const galleryInput = useRef<HTMLInputElement>(null);
  const editorGeneration = useRef(0);
  const [queue, setQueue] = useState<string[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [reviewActive, setReviewActive] = useState(false);
  const [reviewSummary, setReviewSummary] = useState(false);
  const [visibleCount, setVisibleCount] = useState(60);
  const [stockProductId, setStockProductId] = useState<string>();
  const [serverVersion, setServerVersion] = useState<Product | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{
    image: string;
    index: number;
  } | null>(null);
  const [manufacturerSku, setManufacturerSku] = useState<string>();
  const modelPhotos = useRef(new Set<string>());
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const processingRequest = useRef<AbortController | null>(null);
  const pinned = useRef({ brand: false, category: false });
  const [needsReview, setNeedsReview] = useState(false);
  const categoryInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => processingRequest.current?.abort(), []);
  const [data, setData] = useState<AdminData>({
      products: [],
      brands: [],
      categories: [],
      manager: '',
    }),
    [tab, setTab] = useState('Товары'),
    [search, setSearch] = useState(''),
    [category, setCategory] = useState(''),
    [publication, setPublication] = useState(''),
    [archive, setArchive] = useState(false),
    [photoFilter, setPhotoFilter] = useState('all'),
    [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [bulkTarget, setBulkTarget] = useState<BulkTarget | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(false),
    [editing, setEditing] = useState<Product | null | undefined>(undefined),
    [draft, setDraft] = useState<Draft>(initial),
    [stockTouched, setStockTouched] = useState(false),
    [publicationFeedback, setPublicationFeedback] = useState(false),
    [uploading, setUploading] = useState(false),
    [manager, setManager] = useState(''),
    [kind, setKind] = useState('brands'),
    [tag, setTag] = useState(''),
    [newTag, setNewTag] = useState('');
  const load = async () => {
    try {
      setLoading(true);
      const value = await api<AdminData>('/api/admin/products');
      setData(value);
      setManager(value.manager);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (session.isAdmin) void load();
  }, [session.isAdmin]);
  const run = async (action: () => Promise<unknown>, message = 'Сохранено') => {
    if (busy.current) return false;
    busy.current = true;
    setError('');
    setNotice('');
    setLoading(true);
    try {
      await action();
      await load();
      window.dispatchEvent(new Event('catalog-updated'));
      setNotice(message);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };
  const sendSale = (operation: PendingSale) =>
    api('/api/admin/products/' + encodeURIComponent(operation.id) + '/sale', {
      method: 'POST',
      body: JSON.stringify(operation.request),
    });
  const finishSale = (operation: PendingSale) => {
    if (!actor) return;
    clearPendingSale(actor, operation);
    setUnresolvedSale(readPendingSale(actor));
  };
  const submitSale = async (item: Product, size: string, quantity: number) => {
    if (!actor || busy.current) return;
    const previous = readPendingSale(actor);
    if (previous) {
      setUnresolvedSale(previous);
      return;
    }
    const operation: PendingSale = {
      id: item.id,
      sku: item.sku,
      submittedAt: Date.now(),
      request: {
        size,
        quantity,
        version: item.version,
        key: crypto.randomUUID(),
      },
    };
    if (!savePendingSale(actor, operation)) {
      setError(
        'Не удалось сохранить попытку на устройстве. Продажа не отправлена.',
      );
      return;
    }
    setUnresolvedSale(operation);
    setSaleStatus('');
    if (await run(() => sendSale(operation), 'Продажа отмечена'))
      finishSale(operation);
  };
  const resolveSale = async (action: 'check' | 'retry' | 'cancel') => {
    if (!actor || busy.current) return;
    const operation = readPendingSale(actor);
    if (!operation) {
      setUnresolvedSale(null);
      return;
    }
    const recent = Date.now() - operation.submittedAt < 89 * 86400000;
    if (action === 'retry' && !recent) {
      setSaleStatus(
        'Попытка слишком старая. Не повторяйте продажу без сверки учёта.',
      );
      return;
    }
    if (
      action === 'cancel' &&
      !window.confirm(
        'Закрыть попытку? Если продажа уже записана, остаток не вернётся.',
      )
    )
      return;
    if (action === 'retry') {
      if (await run(() => sendSale(operation), 'Продажа отмечена')) {
        finishSale(operation);
        setSaleStatus('Продажа подтверждена сервером.');
      }
      return;
    }
    const result: { status: 'unknown' | 'recorded' | 'cancelled' } = {
      status: 'unknown',
    };
    const ok = await run(async () => {
      const reply = await api<typeof result>(
        '/api/admin/products/' +
          encodeURIComponent(operation.id) +
          '/sale/reconcile',
        {
          method: 'POST',
          body: JSON.stringify({ ...operation.request, action }),
        },
      );
      result.status = reply.status;
    }, '');
    if (!ok) return;
    const { status } = result;
    if (status !== 'unknown') finishSale(operation);
    setSaleStatus(
      status === 'recorded'
        ? 'Продажа уже учтена. Остаток повторно не списан.'
        : status === 'cancelled'
          ? recent
            ? 'Попытка закрыта. Остаток этой попыткой не списан.'
            : 'Повтор заблокирован. Старую продажу проверьте вручную.'
          : 'Сервер пока не подтвердил продажу. Не создавайте новую отметку: повторите ту же попытку или закройте её.',
    );
  };
  if (!session.isAdmin)
    return (
      <section className="admin">
        <h2>Доступ ограничен</h2>
        <p className="notice">Войдите через Telegram с аккаунта сотрудника.</p>
        <button onClick={onClose}>В каталог</button>
      </section>
    );
  const open = (p?: Product) => {
    editorGeneration.current++;
    processingRequest.current?.abort();
    processingRequest.current = null;
    setPhotoProcessing(false);
    modelPhotos.current = new Set(p?.modelImages);
    setManufacturerSku(p ? data.manufacturerSkus?.[p.id] : undefined);
    const locallyManaged = p && data.sources?.[p.id]?.localStock;
    setServerVersion(null);
    const oldName = p ? titleCaseUS(p.name) : '';
    pinned.current = {
      brand:
        !!p &&
        p.brand.toLowerCase() !== 'не указан' &&
        p.brand !== findBrand(oldName),
      category:
        !!p &&
        p.category !== unknownCategory &&
        p.category !== detectCategory(oldName),
    };
    setEditing(p ?? null);
    window.scrollTo(0, 0);
    setStockTouched(false);
    setPublicationFeedback(false);
    setError('');
    setNotice('');
    setDraft(
      p
        ? {
            name: p.name,
            color: p.color ?? '',
            brand: p.brand,
            category:
              p.category === unknownCategory
                ? data.categoryHints?.[oldName] ||
                  detectCategory(oldName) ||
                  p.category
                : p.category,
            hasSizes: p.hasSizes,
            quantity: String(p.stock[NO_SIZE] ?? (locallyManaged ? 0 : 1)),
            price: String(p.price),
            oldPrice: p.oldPrice ? String(p.oldPrice) : '',
            images: p.images,
            sizes: (p.hasSizes
              ? Object.entries(p.stock)
              : [['', locallyManaged ? 0 : 1] as [string, number]]
            ).map(([size, n]) => ({
              size,
              quantity: String(n),
            })),
            isDemo: p.isDemo,
          }
        : { ...initial, images: [], sizes: [{ size: '', quantity: '1' }] },
    );
  };
  const localSource = editing ? data.sources?.[editing.id] : undefined;
  const localStock = Boolean(localSource?.localStock);
  const stockLocked = Boolean(localSource && !localStock);
  const draftStock = draft.hasSizes
    ? Object.fromEntries(
        draft.sizes.map((s) => [s.size.trim(), Number(s.quantity)]),
      )
    : { [NO_SIZE]: Number(draft.quantity) };
  const pendingSaleForCard = unresolvedSale?.id === editing?.id && !!editing;
  const categoryMissing =
    !draft.category.trim() || draft.category.trim() === 'Без категории';
  const newPublicationIssue = pendingSaleForCard
    ? 'сначала проверьте незавершённую продажу'
    : localSource?.archived
      ? 'товар исключён из СБИС'
      : categoryMissing
        ? 'выберите категорию товара'
        : publicationIssue({
            images: draft.images,
            category: draft.category,
            price: Number(draft.price),
            stock: draftStock,
            stockConfirmed: stockLocked ? editing?.stockConfirmed : true,
          });
  const queueKey = 'vitrina-review-v3:' + String(session.user?.id ?? 'staff');
  const saveQueue = (ids: string[], index: number) => {
    try {
      localStorage.setItem(queueKey, JSON.stringify({ ids, index }));
    } catch {}
  };
  const advance = (ids: string[], index: number) => {
    let cursor = index;
    while (
      cursor < ids.length &&
      !data.products.some((p) => p.id === ids[cursor] && !p.archivedAt)
    )
      cursor++;
    saveQueue(ids, cursor);
    setQueue(ids);
    setQueueIndex(cursor);
    const p = data.products.find((p) => p.id === ids[cursor]);
    if (p) {
      open(p);
      setReviewActive(true);
    } else {
      setEditing(undefined);
      setReviewActive(false);
      setNotice('Очередь проверки завершена.');
    }
  };
  const startReview = (products: Product[], firstId: string) => {
    const ids = products.map(({ id }) => id);
    const index = ids.indexOf(firstId);
    if (index >= 0) advance(ids, index);
  };
  const savedReviewId = (products: Product[]) => {
    try {
      const saved = JSON.parse(localStorage.getItem(queueKey) ?? 'null') as {
        ids?: unknown;
        index?: unknown;
      } | null;
      if (
        !Array.isArray(saved?.ids) ||
        typeof saved.index !== 'number' ||
        !Number.isInteger(saved.index) ||
        saved.index < 0
      )
        return undefined;
      const id: unknown = saved.ids[saved.index];
      if (typeof id === 'string' && products.some((p) => p.id === id))
        return id;
    } catch {
      /* An optional local queue must not block opening items. */
    }
  };
  const exactSku = manufacturerSku ?? skuFromName(draft.name);
  const modelImages = draft.images.filter((image) =>
    modelPhotos.current.has(image),
  );
  const stockChangedOnServer =
    !!serverVersion &&
    !!editing &&
    (serverVersion.hasSizes !== editing.hasSizes ||
      serverVersion.stockConfirmed !== editing.stockConfirmed ||
      JSON.stringify(serverVersion.stock) !== JSON.stringify(editing.stock));
  const save = async (e: FormEvent, desired?: boolean) => {
    e.preventDefault();
    if (uploading || photoProcessing || loading) return;
    if (manufacturerSku?.trim() && !validManufacturerSku(manufacturerSku)) {
      setError('Исправьте или очистите поле «Артикул производителя».');
      return;
    }
    if (desired === true && !editing?.published && newPublicationIssue) {
      setError('');
      setPublicationFeedback(true);
      if (categoryMissing && !pendingSaleForCard && !localSource?.archived) {
        categoryInput.current?.focus({ preventScroll: true });
        categoryInput.current?.scrollIntoView({ block: 'center' });
      }
      return;
    }
    if (
      desired === true &&
      !(e.currentTarget as HTMLFormElement).reportValidity()
    )
      return;
    setPublicationFeedback(false);
    if (
      draft.hasSizes &&
      new Set(draft.sizes.map((s) => s.size.trim())).size !== draft.sizes.length
    ) {
      setError('Размеры не должны повторяться');
      return;
    }
    const { price, oldPrice, sizes, quantity, color, ...rest } = draft;
    const publishing = desired ?? editing?.published ?? false;
    const input = {
      ...rest,
      name: titleCaseUS(rest.name),
      ...(pinned.current.category ? { manualCategory: true } : {}),
      category: rest.category.trim() || 'Без категории',
      price: Number(price),
      ...(color.trim()
        ? { color: color.trim() }
        : editing?.color
          ? { color: null }
          : {}),
      ...(manufacturerSku !== undefined
        ? { manufacturerSku: manufacturerSku.trim() || null }
        : {}),
      ...(modelImages.length ? { modelImages } : {}),
      ...(oldPrice ? { oldPrice: Number(oldPrice) } : {}),
      stock: draftStock,
      published: publishing,
      ...(!stockLocked && (stockTouched || (publishing && !editing?.published))
        ? { stockConfirmed: true }
        : {}),
      ...(editing ? { version: editing.version } : {}),
    };
    if (
      await run(
        async () => {
          await api<Product>(
            `/api/admin/products${editing ? `/${editing.id}` : ''}`,
            {
              method: editing ? 'PUT' : 'POST',
              body: JSON.stringify(input),
            },
          );
        },
        desired === true ? 'Товар опубликован' : 'Товар сохранён',
      )
    ) {
      if (reviewActive) advance(queue, queueIndex + 1);
      else setEditing(undefined);
    } else if (editing) {
      try {
        const latest = (
          await api<AdminData>('/api/admin/products')
        ).products.find((p) => p.id === editing.id);
        if (latest && latest.version !== editing.version)
          setServerVersion(latest);
      } catch {}
    }
  };
  const upload = async (files: FileList | null) => {
    if (
      !files?.length ||
      uploading ||
      photoProcessing ||
      loading ||
      processingRequest.current
    )
      return [];
    const generation = editorGeneration.current;
    setUploading(true);
    setError('');
    const selected = Array.from(files);
    const added: string[] = [];
    try {
      if (draft.images.length + selected.length > galleryPhotoLimit)
        throw new Error(
          `В карточку можно добавить до ${galleryPhotoLimit} фотографий.`,
        );
      for (const file of selected) {
        const form = new FormData();
        form.append('image', file);
        const result = await api<{ url: string }>('/api/admin/images', {
          method: 'POST',
          body: form,
        });
        added.push(result.url);
      }
    } catch (e) {
      if (generation === editorGeneration.current)
        setError((e as Error).message);
    } finally {
      if (generation === editorGeneration.current)
        setDraft((d) => ({ ...d, images: [...d.images, ...added] }));
      setUploading(false);
    }
    if (
      data.autoPhotos &&
      generation === editorGeneration.current &&
      added.length
    )
      await processGallery(added);
    return generation === editorGeneration.current ? added : [];
  };
  const processGallery = async (input = draft.images) => {
    if (uploading || loading || processingRequest.current || !input.length)
      return;
    const generation = editorGeneration.current;
    const controller = new AbortController();
    processingRequest.current = controller;
    setPhotoProcessing(true);
    setError('');
    setNotice('');
    let processed = 0;
    try {
      // Legacy galleries may be longer than the new upload limit. Preserve all
      // their photos and process the legacy overflow in another request.
      const originals = [...new Set(input)];
      const replacements = new Map<string, string>();
      for (
        let offset = 0;
        offset < originals.length;
        offset += galleryPhotoLimit
      ) {
        const batch = originals.slice(offset, offset + galleryPhotoLimit);
        const { results } = await api<{
          results: { image: string; url?: string }[];
        }>('/api/admin/images/editor-batch', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({ images: batch }),
        });
        if (
          controller.signal.aborted ||
          generation !== editorGeneration.current
        )
          return;
        for (const { image, url } of results)
          if (url && batch.includes(image)) replacements.set(image, url);
      }
      if (controller.signal.aborted || generation !== editorGeneration.current)
        return;
      processed = replacements.size;
      for (const [image, url] of replacements)
        if (modelPhotos.current.delete(image)) modelPhotos.current.add(url);
      setDraft((current) => ({
        ...current,
        images: current.images.map((image) => replacements.get(image) ?? image),
      }));
      if (processed < originals.length)
        setNotice(
          processed
            ? `Обработано: ${processed} из ${originals.length}. Остальные фото оставлены без изменений.`
            : 'Фото оставлены без изменений: не удалось обработать.',
        );
    } catch {
      if (!controller.signal.aborted && generation === editorGeneration.current)
        setNotice('Не удалось обработать фото. Исходники не изменились.');
    } finally {
      if (processingRequest.current === controller) {
        processingRequest.current = null;
        setPhotoProcessing(false);
      }
    }
  };
  const changePhotoIdentity = (
    field: 'name' | 'color' | 'brand' | 'manufacturerSku' | 'category',
    value: string,
  ) => {
    const before = field === 'manufacturerSku' ? exactSku : draft[field];
    const differs =
      value.trim().toLocaleLowerCase('ru') !==
      before.trim().toLocaleLowerCase('ru');
    const changingVariant =
      differs &&
      (field !== 'name' ||
        !exactSku ||
        (manufacturerSku === undefined && skuFromName(value) !== exactSku));
    if (changingVariant && modelImages.length) {
      if (
        !window.confirm(
          'При смене модели или цвета нужно убрать прежние фото поставщика. Убрать их из черновика?',
        )
      )
        return;
      modelPhotos.current.clear();
    }
    if (field === 'manufacturerSku') setManufacturerSku(value);
    if (field === 'brand' || field === 'category')
      pinned.current[field] = Boolean(value.trim());
    const name = field === 'name' ? titleCaseUS(value) : '';
    const automatic =
      field === 'name'
        ? {
            ...(!pinned.current.category
              ? {
                  category:
                    data.categoryHints?.[name] || detectCategory(name) || '',
                }
              : {}),
            ...(!pinned.current.brand
              ? { brand: findBrand(name, data.brands) || 'Не указан' }
              : {}),
          }
        : {};
    setDraft((current) => ({
      ...current,
      ...(field === 'manufacturerSku' ? {} : { [field]: value }),
      ...automatic,
      images: changingVariant
        ? current.images.filter((url) => !modelImages.includes(url))
        : current.images,
    }));
  };
  const priceControl = (p: Product) =>
    data.sources?.[p.id] ? null : (
      <QuickPrice
        key={p.version}
        product={p}
        disabled={loading}
        onSave={(price, oldPrice) =>
          run(
            () =>
              api(`/api/admin/products/${p.id}/price`, {
                method: 'PATCH',
                body: JSON.stringify({ price, oldPrice, version: p.version }),
              }),
            'Цена обновлена',
          )
        }
      />
    );
  const archiveOnly = tab === 'Товары' && archive;
  const scoped = data.products.filter(
    (p) => Boolean(p.archivedAt) === archiveOnly,
  );
  const grouping = ['Одежда', 'Обувь', 'Аксессуары'];
  // Saby cards can carry a category not registered in the local tag dictionary.
  const listCategories = Array.from(
    new Map(
      [
        ...scoped.map((p) => p.category.trim()).filter(Boolean),
        ...grouping.filter((value) =>
          scoped.some((p) => matchesCategory(p, value)),
        ),
      ].map((value) => [normalizeSearch(value), value]),
    ).values(),
  ).sort((a, b) => a.localeCompare(b, 'ru'));
  const categoryFilter =
    listCategories.find(
      (value) => normalizeSearch(value) === normalizeSearch(category),
    ) ?? '';
  const categoryMatch = (p: Product) =>
    !categoryFilter ||
    normalizeSearch(p.category) === normalizeSearch(categoryFilter) ||
    (grouping.includes(categoryFilter) && matchesCategory(p, categoryFilter));
  const photoReview = new Set(data.photoReview);
  const photoProblem = (p: Product) => {
    const indices = p.images.flatMap((image, i) =>
      photoReview.has(image) ? [i + 1] : [],
    );
    return indices.length ? 'Проверить фото № ' + indices.join(', ') : '';
  };
  const problem = (p: Product) =>
    unresolvedSale?.id === p.id
      ? 'проверить продажу'
      : photoProblem(p) || readyIssue(p, data.sources?.[p.id]);
  const needs = (p: Product) =>
    !p.isDemo &&
    !p.archivedAt &&
    (p.published ? Boolean(photoProblem(p)) : Boolean(problem(p)));
  const candidates = scoped.filter(
    (p) =>
      normalizeSearch(`${p.name} ${p.sku} ${p.brand}`).includes(
        normalizeSearch(search),
      ) &&
      categoryMatch(p) &&
      (!needsReview || archiveOnly || needs(p)),
  );
  const matchesPublication = (p: Product) =>
    archiveOnly ||
    !publication ||
    (publication === 'published' ? p.published : !p.published);
  const matchesPhotos = (p: Product) =>
    photoFilter === 'all' ||
    (photoFilter === 'with' ? p.images.length > 0 : p.images.length === 0);
  const publicationScope = candidates.filter(matchesPublication);
  const withPhotos = publicationScope.filter((p) => p.images.length > 0).length;
  const photoScope = candidates.filter(matchesPhotos);
  const publishedCount = photoScope.filter((p) => p.published).length;
  const list = publicationScope.filter(matchesPhotos);
  const visible = list.slice(0, visibleCount);
  const picked = list.filter((p) => selected.includes(p.id));
  const active = data.products.filter((p) => !p.archivedAt);
  const unpublished = active.filter((p) => !p.published && !p.isDemo);
  const eligible = unpublished.filter((p) => !problem(p));
  const needsCount = active.filter(needs).length;
  const reviewSet = list.filter(
    (p) => !p.archivedAt && !p.isDemo && !p.published,
  );
  const reviewProblem = problem;
  const reviewReady = reviewSet.filter(
    (p) => !p.published && !reviewProblem(p),
  ).length;
  const reviewNeedsWork = reviewSet.length - reviewReady;
  const reviewResume = reviewSummary ? savedReviewId(reviewSet) : undefined;
  const toggleProductPublication = (p: Product) => {
    const issue =
      !p.published &&
      (unresolvedSale?.id === p.id
        ? 'сначала проверьте незавершённую продажу'
        : reviewProblem(p));
    if (issue) {
      setError(
        'Нельзя опубликовать: ' + issue + '. Откройте карточку для проверки.',
      );
      return;
    }
    void run(
      () =>
        api(`/api/admin/products/${encodeURIComponent(p.id)}/publication`, {
          method: 'PATCH',
          body: JSON.stringify({ version: p.version, published: !p.published }),
        }),
      p.published ? 'Товар скрыт' : 'Товар опубликован',
    );
  };
  const resetSelection = () => {
    setVisibleCount(60);
    setSelected([]);
    setBulkTarget(null);
  };
  const prepareBulk = (
    action: BulkAction,
    products: Product[],
    label = 'выбранные товары',
    scope: BulkTarget['scope'] = 'selected',
    value?: string,
    readyOnly = false,
  ) => {
    if (!products.length) return;
    setBulkTarget({
      action,
      label,
      scope,
      value,
      readyOnly,
      items: products.map(({ id, version }) => ({ id, version })),
    });
  };
  const applyBulk = async () => {
    if (!bulkTarget || loading) return;
    const target = bulkTarget;
    if (target.items.length > 2000) {
      setError('Выберите не более 2000 товаров за одну операцию.');
      return;
    }
    let message = '';
    const ok = await run(async () => {
      const result = await api<{
        done: number;
        skipped: Record<string, number>;
      }>('/api/admin/products/bulk', {
        method: 'POST',
        body: JSON.stringify({
          action: target.action,
          items: target.items,
          scope: target.scope,
          value: target.value,
          ...(target.readyOnly ? { readyOnly: true } : {}),
        }),
      });
      message = `${target.action === 'publish' ? 'Опубликовано' : target.action === 'delete' ? 'Перенесено в архив' : 'Обновлено'}: ${result.done}`;
      const skipped = Object.entries(result.skipped);
      if (target.readyOnly && needsCount)
        message += ' · На проверку: ' + needsCount;
      if (skipped.length)
        message +=
          '. Пропущено: ' +
          skipped.map(([reason, count]) => `${reason} — ${count}`).join(', ');
    });
    if (ok) {
      setNotice(message);
      resetSelection();
      setSelecting(false);
      if (target.readyOnly && needsCount) {
        setCategory('');
        setSearch('');
        setPhotoFilter('all');
        setPublication('');
        setNeedsReview(true);
      }
    } else {
      setBulkTarget(null);
    }
  };
  return (
    <section className="admin">
      {previewPhoto && (
        <EditorPhotoPreview
          {...previewPhoto}
          onClose={() => setPreviewPhoto(null)}
        />
      )}
      <div className="admin-chrome">
        <div className="row admin-head">
          <h2>
            {editing !== undefined
              ? editing
                ? reviewActive
                  ? 'Проверка ассортимента'
                  : 'Редактирование'
                : 'Новый товар'
              : 'Управление'}
          </h2>
          <button
            disabled={uploading || loading || photoProcessing}
            onClick={() =>
              editing !== undefined
                ? (setEditing(undefined), setReviewActive(false))
                : onClose()
            }
          >
            {editing !== undefined ? 'Отмена' : 'В каталог'}
          </button>
        </div>
        {unresolvedSale && (
          <section aria-label="Незавершённая продажа">
            <p>
              Проверьте продажу {unresolvedSale.sku}:{' '}
              {unresolvedSale.request.size}, {unresolvedSale.request.quantity}{' '}
              шт. Ответ не получен.
            </p>
            <div className="row">
              <button
                type="button"
                disabled={loading}
                onClick={() => void resolveSale('check')}
              >
                Проверить продажу
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void resolveSale('retry')}
              >
                Повторить ту же продажу
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void resolveSale('cancel')}
              >
                Закрыть попытку
              </button>
            </div>
          </section>
        )}
        {saleStatus && <p role="status">{saleStatus}</p>}
        {editing === undefined && (
          <>
            {' '}
            <nav className="tabs" aria-label="Разделы управления">
              {[
                'Товары',
                ...(owner ? ['Аналитика', 'Настройки'] : ['Справочники']),
                ...(owner && !['Товары', 'Аналитика'].includes(tab)
                  ? ['Интеграции', 'Справочники', 'Доступ']
                  : []),
              ].map((t) => (
                <button
                  key={t}
                  className={tab === t ? 'selected' : ''}
                  aria-pressed={tab === t}
                  onClick={() => {
                    setTab(t);
                    setReviewSummary(false);
                    setNeedsReview(false);
                    setStockProductId(undefined);
                    setArchive(false);
                    setSelecting(false);
                    resetSelection();
                    setError('');
                    setNotice('');
                  }}
                >
                  {t}
                </button>
              ))}
            </nav>
            {selecting && (
              <div className="admin-selection-heading">
                <strong>Выбрано: {picked.length}</strong>
                <button
                  onClick={() => {
                    setSelecting(false);
                    resetSelection();
                  }}
                >
                  Отмена
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {editing !== undefined ? (
        <form
          className="quick-editor"
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              void upload(e.clipboardData.files);
            }
          }}
          onInvalid={(event) => {
            if (!(event.target instanceof HTMLInputElement)) return;
            const label = event.target.labels?.[0]?.textContent?.trim();
            setError(
              label
                ? `Проверьте поле «${label}».`
                : 'Проверьте обязательные поля.',
            );
          }}
          onSubmit={(event) => {
            const action = (
              event.nativeEvent as SubmitEvent
            ).submitter?.getAttribute('data-publish');
            void save(
              event,
              action === 'yes' ? true : action === 'no' ? false : undefined,
            );
          }}
        >
          {reviewActive && (
            <p role="status">
              Карточка {queueIndex + 1} из {queue.length} · {editing?.sku}
            </p>
          )}
          {serverVersion && (
            <section className="notice">
              <p>
                Другой сотрудник обновил:{' '}
                {editing &&
                  (
                    [
                      'name',
                      'brand',
                      'color',
                      'category',
                      'price',
                      'oldPrice',
                      'images',
                      'stock',
                      'published',
                    ] as const
                  )
                    .filter(
                      (k) =>
                        JSON.stringify(editing[k]) !==
                        JSON.stringify(serverVersion[k]),
                    )
                    .join(', ')}
                .
              </p>
              <p>
                На сервере: {serverVersion.name} · {serverVersion.brand} ·{' '}
                {serverVersion.category} · {money(serverVersion.price)} ·{' '}
                {Object.entries(serverVersion.stock)
                  .map(([k, v]) => k + ': ' + v)
                  .join(', ')}
              </p>
              <button
                type="button"
                disabled={uploading || photoProcessing}
                onClick={() => open(serverVersion)}
              >
                Загрузить версию сервера
              </button>
              <button
                type="button"
                disabled={uploading || photoProcessing}
                onClick={() => {
                  // Rebasing an obsolete quantity onto the new version can
                  // silently put an item sold by a colleague back into stock.
                  if (stockChangedOnServer) {
                    const { stock, hasSizes } = serverVersion;
                    setDraft((current) => ({
                      ...current,
                      hasSizes,
                      sizes: hasSizes
                        ? Object.entries(stock).map(([size, n]) => ({
                            size,
                            quantity: String(n),
                          }))
                        : [{ size: 'M', quantity: '0' }],
                      quantity: String(stock[NO_SIZE] ?? 0),
                    }));
                    setStockTouched(false);
                    setNotice(
                      'Остатки обновлены с сервера. Сверьте размеры перед сохранением.',
                    );
                  }
                  if (localSource)
                    setDraft((current) => ({
                      ...current,
                      price: String(serverVersion.price),
                      oldPrice: serverVersion.oldPrice
                        ? String(serverVersion.oldPrice)
                        : '',
                    }));
                  setEditing(serverVersion);
                  setServerVersion(null);
                  setError('');
                }}
              >
                {stockChangedOnServer
                  ? 'Оставить ввод и взять актуальные остатки'
                  : 'Оставить мой ввод и сверить'}
              </button>
            </section>
          )}
          <label>
            Название
            <input
              required
              maxLength={180}
              placeholder="Например, NIKE DUNK LOW | 44 | 15 990"
              className="editor-title"
              onPaste={(event) => {
                if (
                  editing ||
                  draft.price ||
                  draft.sizes.length !== 1 ||
                  draft.sizes[0].size
                )
                  return;
                const line = event.clipboardData.getData('text').trim();
                const match =
                  /^([^|;]{2,180})\s*[|;]\s*([\p{L}\d.,+/-]{1,14}|без размера)\s*[|;]\s*([1-9][0-9 \u00a0\u202f]{0,11})\s*₽?$/iu.exec(
                    line,
                  );
                if (!match) return;
                const price = Number(match[3].replace(/\s/g, ''));
                if (price > 100000000) return;
                event.preventDefault();
                const size = match[2].toUpperCase();
                changePhotoIdentity('name', titleCaseUS(match[1]));
                setDraft((d) => ({
                  ...d,
                  price: String(price),
                  hasSizes: size !== 'БЕЗ РАЗМЕРА',
                  sizes: [
                    { size: size === 'БЕЗ РАЗМЕРА' ? '' : size, quantity: '1' },
                  ],
                }));
              }}
              value={draft.name}
              onBlur={() =>
                setDraft((d) => ({ ...d, name: titleCaseUS(d.name) }))
              }
              onChange={(e) => changePhotoIdentity('name', e.target.value)}
            />
          </label>
          {reviewName(draft.name) && (
            <p className="review-warning">
              Проверьте название и модель перед публикацией.
            </p>
          )}
          <div className="quick-optional">
            <label>
              Цвет
              <input
                maxLength={36}
                disabled={photoProcessing || uploading}
                value={draft.color}
                onChange={(event) =>
                  changePhotoIdentity('color', event.target.value)
                }
              />
            </label>
            {(localSource || manufacturerSku !== undefined) && (
              <label>
                Артикул производителя
                <input
                  maxLength={64}
                  disabled={uploading || photoProcessing}
                  value={exactSku}
                  onChange={(event) =>
                    changePhotoIdentity('manufacturerSku', event.target.value)
                  }
                />
              </label>
            )}
          </div>
          <div className="editor-photos">
            <div className="admin-gallery-picker">
              <button
                type="button"
                className="upload-label admin-upload-gallery"
                disabled={
                  uploading ||
                  photoProcessing ||
                  draft.images.length >= galleryPhotoLimit
                }
                onClick={() => galleryInput.current?.click()}
              >
                <span className="admin-gallery-label">
                  <ImagePlus size={19} aria-hidden="true" />
                  Из галереи
                </span>
              </button>
              <input
                ref={galleryInput}
                aria-label="Фотографии товара"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif"
                multiple
                disabled={
                  uploading ||
                  photoProcessing ||
                  draft.images.length >= galleryPhotoLimit
                }
                tabIndex={-1}
                onChange={(e) => {
                  void upload(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            <button
              type="button"
              className="admin-process-gallery"
              disabled={
                loading || uploading || photoProcessing || !draft.images.length
              }
              onClick={() => void processGallery()}
            >
              {photoProcessing ? 'Обрабатываем…' : 'Обработать'}
            </button>
          </div>
          {uploading && <p role="status">Загружаем фотографии…</p>}
          <div className="photo-list">
            {draft.images.map((image, index) => (
              <div className="admin-photo-tile" key={image}>
                <div className="admin-photo-frame">
                  <button
                    type="button"
                    className="admin-photo-preview"
                    onClick={() => setPreviewPhoto({ image, index })}
                    aria-label={`Увеличить фото ${index + 1}`}
                  >
                    <ProductImage src={image} alt={`Фото ${index + 1}`} />
                  </button>
                  <button
                    className="admin-photo-remove"
                    type="button"
                    disabled={uploading || photoProcessing}
                    aria-label={`Удалить фото ${index + 1}`}
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Убрать фото ${index + 1} из карточки? Изменение применится после сохранения.`,
                        )
                      )
                        return;
                      if (
                        localSource &&
                        index === 0 &&
                        modelPhotos.current.has(draft.images[1])
                      ) {
                        setError('Первым оставьте фото продаваемой вещи.');
                        return;
                      }
                      modelPhotos.current.delete(image);
                      setDraft((d) => ({
                        ...d,
                        images: d.images.filter((url) => url !== image),
                      }));
                    }}
                  >
                    <span aria-hidden="true">
                      <X size={15} strokeWidth={2.25} />
                    </span>
                  </button>
                </div>
                {modelPhotos.current.has(image) && <small>Фото модели</small>}
              </div>
            ))}
          </div>
          <div className="quick-identity">
            <div className="row">
              <label>
                Бренд
                <input
                  required
                  list="brands"
                  maxLength={80}
                  disabled={uploading || photoProcessing}
                  value={draft.brand}
                  onChange={(e) => changePhotoIdentity('brand', e.target.value)}
                />
                <datalist id="brands">
                  {data.brands.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </label>
            </div>
            <label>
              Категория
              <input
                disabled={photoProcessing}
                ref={categoryInput}
                aria-invalid={
                  publicationFeedback && categoryMissing ? true : undefined
                }
                aria-describedby={
                  publicationFeedback && categoryMissing
                    ? 'editor-category-feedback'
                    : undefined
                }
                list="categories"
                value={draft.category === 'Без категории' ? '' : draft.category}
                maxLength={80}
                onChange={(e) =>
                  changePhotoIdentity('category', e.target.value)
                }
              />
              {publicationFeedback && categoryMissing && (
                <span id="editor-category-feedback">
                  Выберите категорию для публикации.
                </span>
              )}
              <datalist id="categories">
                {[
                  ...new Set([
                    ...knownTypes,
                    ...data.categories.filter((c) => c !== unknownCategory),
                  ]),
                ].map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
          </div>
          <div className="row quick-prices">
            <label>
              Цена, ₽
              <MoneyInput
                required
                min="1"
                max="100000000"
                value={draft.price}
                readOnly={Boolean(localSource)}
                onChange={(e) => setDraft({ ...draft, price: e.target.value })}
              />
            </label>
            <label>
              Старая цена, ₽
              <MoneyInput
                min="1"
                max="100000000"
                value={draft.oldPrice}
                readOnly={Boolean(localSource)}
                onChange={(e) =>
                  setDraft({ ...draft, oldPrice: e.target.value })
                }
              />
            </label>
          </div>
          {editing && <p className="notice">Артикул: {editing.sku}</p>}
          <label className="check">
            <input
              type="checkbox"
              checked={draft.hasSizes}
              disabled={stockLocked}
              onChange={(e) => {
                if (localStock) setStockTouched(true);
                setDraft({ ...draft, hasSizes: e.target.checked });
              }}
            />
            У товара есть размеры
          </label>
          {!draft.hasSizes && (
            <label>
              Количество
              <input
                required
                type="number"
                min="0"
                max="99999"
                value={draft.quantity}
                readOnly={stockLocked}
                onChange={(e) => {
                  if (localStock) setStockTouched(true);
                  setDraft({ ...draft, quantity: e.target.value });
                }}
              />
            </label>
          )}
          {draft.hasSizes && (
            <>
              {draft.sizes.length > 1 && <h3>Размеры и остатки</h3>}
              {draft.sizes.map((s, index) => (
                <div className="row admin-variant-row" key={index}>
                  <label>
                    Размер
                    <input
                      required
                      maxLength={24}
                      value={s.size}
                      readOnly={stockLocked}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          sizes: d.sizes.map((x, i) =>
                            i === index ? { ...x, size: e.target.value } : x,
                          ),
                        }))
                      }
                    />
                  </label>
                  <label>
                    Количество
                    <input
                      required
                      type="number"
                      min="0"
                      max="99999"
                      value={s.quantity}
                      readOnly={stockLocked}
                      onChange={(e) => {
                        if (localStock) setStockTouched(true);
                        setDraft((d) => ({
                          ...d,
                          sizes: d.sizes.map((x, i) =>
                            i === index
                              ? { ...x, quantity: e.target.value }
                              : x,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={`Удалить размер ${index + 1}`}
                    disabled={stockLocked || draft.sizes.length === 1}
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        sizes: d.sizes.filter((_, i) => i !== index),
                      }))
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                className="quick-add-size"
                type="button"
                disabled={stockLocked || draft.sizes.length >= 30}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    sizes: [
                      ...d.sizes,
                      { size: '', quantity: localStock ? '0' : '1' },
                    ],
                  }))
                }
              >
                Добавить размер
              </button>
            </>
          )}
          {localStock && editing?.stockConfirmed === false && !stockTouched && (
            <button
              type="button"
              className="admin-confirm-stock"
              onClick={() => setStockTouched(true)}
            >
              Подтвердить введённое наличие
            </button>
          )}
          {draft.isDemo && (
            <label className="check">
              <input
                type="checkbox"
                checked={draft.isDemo}
                onChange={(e) =>
                  setDraft({ ...draft, isDemo: e.target.checked })
                }
              />
              Демонстрационный товар
            </label>
          )}
          {reviewActive && (
            <div className="row admin-editor-save-actions">
              <button
                type="submit"
                className="primary"
                data-publish="yes"
                formNoValidate
                disabled={loading || uploading || photoProcessing}
              >
                Опубликовать и дальше
              </button>
              <button
                type="button"
                disabled={loading || uploading || photoProcessing}
                onClick={() => advance(queue, queueIndex + 1)}
              >
                Пропустить
              </button>
              <button
                type="submit"
                data-publish="no"
                disabled={loading || uploading || photoProcessing}
              >
                Оставить в черновиках
              </button>
            </div>
          )}
          {!reviewActive && (
            <div className="row admin-editor-save-actions">
              <button
                type="submit"
                className={editing?.published ? 'primary' : undefined}
                disabled={loading || uploading || photoProcessing}
              >
                Сохранить
              </button>
              {!editing?.published && (
                <button
                  type="submit"
                  className="primary"
                  data-publish="yes"
                  formNoValidate
                  aria-describedby={
                    publicationFeedback
                      ? 'editor-publication-feedback'
                      : undefined
                  }
                  disabled={loading || uploading || photoProcessing}
                >
                  Опубликовать
                </button>
              )}
            </div>
          )}
          {publicationFeedback && newPublicationIssue && (
            <p
              id="editor-publication-feedback"
              role="alert"
              className="notice admin-editor-publication-feedback"
            >
              Не опубликовано: {newPublicationIssue}.
            </p>
          )}
        </form>
      ) : (
        <>
          {tab === 'Товары' && (
            <>
              {!selecting && !archiveOnly && (
                <div className="admin-quick-actions">
                  <button className="primary" onClick={() => open()}>
                    Добавить товар
                  </button>
                  <button
                    aria-label="Опубликовать все"
                    disabled={loading || !eligible.length}
                    onClick={() =>
                      prepareBulk(
                        'publish',
                        eligible,
                        'все готовые черновики',
                        'selected',
                        undefined,
                        true,
                      )
                    }
                  >
                    Опубликовать все <span>· {eligible.length}</span>
                  </button>
                </div>
              )}
              {bulkTarget?.readyOnly && (
                <div
                  className="admin-bulk-confirm"
                  role="group"
                  aria-label="Подтверждение массового действия"
                >
                  <strong>
                    Опубликовать {productCount(bulkTarget.items.length)}?
                  </strong>
                  <p>
                    Все готовые товары, независимо от фильтров. На проверку
                    останется {needsCount}.
                  </p>
                  <button
                    className="primary"
                    disabled={loading}
                    onClick={() => void applyBulk()}
                  >
                    Подтвердить публикацию
                  </button>
                  <button
                    disabled={loading}
                    onClick={() => setBulkTarget(null)}
                  >
                    Отмена действия
                  </button>
                </div>
              )}
              <div className="admin-search">
                <input
                  aria-label="Поиск в админ-панели"
                  placeholder="Поиск, артикул, бренд"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    resetSelection();
                  }}
                />
                <button
                  aria-label="Обновить ассортимент"
                  title="Обновить"
                  onClick={() => void load()}
                  disabled={loading}
                >
                  ↻
                </button>
              </div>
              <div className="quick-filters">
                {!archiveOnly && (
                  <button
                    type="button"
                    aria-pressed={needsReview}
                    onClick={() => {
                      setNeedsReview(!needsReview);
                      setPublication('');
                      setPhotoFilter('all');
                      setSearch('');
                      setCategory('');
                      resetSelection();
                    }}
                  >
                    На проверку · {needsCount}
                  </button>
                )}
                <select
                  aria-label="Категория в админ-панели"
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    resetSelection();
                  }}
                >
                  <option value="">Все категории</option>
                  {listCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div
                className="admin-catalog-filter-grid"
                aria-label="Фотографии и публикация"
                role="group"
              >
                {(
                  [
                    ['with', 'С фото', withPhotos],
                    [
                      'without',
                      'Без фото',
                      publicationScope.length - withPhotos,
                    ],
                  ] as const
                ).map(([value, name, count]) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={photoFilter === value}
                    onClick={() => {
                      setPhotoFilter((current) =>
                        current === value ? 'all' : value,
                      );
                      resetSelection();
                    }}
                  >
                    {name}
                    <span aria-hidden="true">{count}</span>
                  </button>
                ))}
                {!archiveOnly &&
                  (
                    [
                      ['published', 'Опубликованные', publishedCount],
                      [
                        'hidden',
                        'Неопубликованные',
                        photoScope.length - publishedCount,
                      ],
                    ] as const
                  ).map(([value, name, count]) => (
                    <button
                      type="button"
                      key={value}
                      aria-label={name}
                      aria-pressed={publication === value}
                      onClick={() => {
                        setPublication((current) =>
                          current === value ? '' : value,
                        );
                        resetSelection();
                      }}
                    >
                      {value === 'published' ? 'На витрине' : 'Черновики'}
                      <span aria-hidden="true">{count}</span>
                    </button>
                  ))}
              </div>
              {tab === 'Товары' && (
                <div
                  className={
                    'admin-bulk' +
                    (!selecting && !archiveOnly ? ' is-compact' : '')
                  }
                >
                  <button
                    type="button"
                    aria-label={
                      archiveOnly ? 'Назад к товарам' : 'Открыть архив'
                    }
                    aria-pressed={archiveOnly}
                    onClick={() => {
                      setArchive(!archiveOnly);
                      setReviewSummary(false);
                      setNeedsReview(false);
                      setCategory('');
                      setPublication('');
                      setPhotoFilter('all');
                      setSelecting(false);
                      resetSelection();
                    }}
                  >
                    {archiveOnly ? 'Назад к товарам' : 'Архив'}
                  </button>
                  {!selecting ? (
                    <>
                      {archiveOnly ? (
                        owner &&
                        visible.length > 0 && (
                          <button
                            type="button"
                            className="admin-danger"
                            disabled={loading}
                            onClick={() => {
                              const confirm = window.prompt(
                                'Удаление из витрины необратимо. Введите количество показанных карточек: ' +
                                  visible.length,
                              );
                              if (confirm !== String(visible.length)) return;
                              void run(
                                () =>
                                  api('/api/admin/products/purge', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      confirm: Number(confirm),
                                      items: visible.map(({ id, version }) => ({
                                        id,
                                        version,
                                      })),
                                    }),
                                  }),
                                'Архивные карточки удалены',
                              );
                            }}
                          >
                            Удалить показанные из архива навсегда
                          </button>
                        )
                      ) : (
                        <button
                          disabled={
                            loading || (!reviewSummary && !reviewSet.length)
                          }
                          aria-label={
                            reviewSummary
                              ? 'Закрыть проверку'
                              : 'Проверить ассортимент'
                          }
                          aria-expanded={reviewSummary}
                          aria-controls="admin-review-summary"
                          onClick={() => setReviewSummary((value) => !value)}
                        >
                          {reviewSummary ? 'Закрыть' : 'Проверить'}
                        </button>
                      )}
                      {reviewSummary && !archiveOnly && (
                        <section
                          id="admin-review-summary"
                          className="admin-card"
                          aria-label="Сводка проверки ассортимента"
                        >
                          <p>
                            В списке: {reviewSet.length}. Готовы к публикации:{' '}
                            {reviewReady}. Требуют проверки: {reviewNeedsWork}.
                          </p>
                          {!reviewResume && reviewSet.length > 0 && (
                            <button
                              className="primary"
                              onClick={() =>
                                startReview(reviewSet, reviewSet[0].id)
                              }
                            >
                              Начать проверку
                            </button>
                          )}
                          {reviewResume && (
                            <button
                              type="button"
                              onClick={() =>
                                startReview(reviewSet, reviewResume)
                              }
                            >
                              Продолжить проверку
                            </button>
                          )}
                        </section>
                      )}
                      <div className="admin-bulk-grid">
                        <button
                          aria-label="Выбрать товары"
                          disabled={loading || !list.length || archiveOnly}
                          onClick={() => {
                            resetSelection();
                            setSelecting(true);
                          }}
                        >
                          Выбрать
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="admin-bulk-grid">
                        <button
                          disabled={loading || !list.length}
                          onClick={() => {
                            setBulkTarget(null);
                            setSelected(
                              visible.every((p) => selected.includes(p.id))
                                ? selected.filter(
                                    (id) => !visible.some((p) => p.id === id),
                                  )
                                : [
                                    ...new Set([
                                      ...selected,
                                      ...visible.map((p) => p.id),
                                    ]),
                                  ],
                            );
                          }}
                        >
                          {visible.length > 0 &&
                          visible.every((p) => selected.includes(p.id))
                            ? 'Снять выделение с показанных'
                            : 'Выбрать все показанные'}
                        </button>
                        {visible.length < list.length && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              setBulkTarget(null);
                              setSelected(list.map((p) => p.id));
                            }}
                          >
                            Выбрать все найденные ({list.length})
                          </button>
                        )}
                        <button
                          disabled={loading || !picked.length}
                          onClick={() => prepareBulk('publish', picked)}
                        >
                          Опубликовать выбранные
                        </button>
                        {owner && (
                          <button
                            className="admin-danger"
                            disabled={loading || !picked.length}
                            onClick={() => prepareBulk('delete', picked)}
                          >
                            Удалить выбранные
                          </button>
                        )}
                        {(['brand', 'category'] as const).map((field) => (
                          <button
                            key={field}
                            disabled={loading || !picked.length}
                            onClick={() => {
                              const value = window
                                .prompt(
                                  field === 'brand'
                                    ? 'Новый бренд'
                                    : 'Новая категория',
                                )
                                ?.trim();
                              if (value)
                                prepareBulk(
                                  field,
                                  picked,
                                  'выбранные товары',
                                  'selected',
                                  value,
                                );
                            }}
                          >
                            {field === 'brand'
                              ? 'Сменить бренд'
                              : 'Сменить категорию'}
                          </button>
                        ))}
                        {owner && (
                          <button
                            className="admin-danger"
                            disabled={loading || !active.length}
                            onClick={() =>
                              prepareBulk(
                                'delete',
                                active,
                                'весь каталог без учёта фильтров',
                                'catalogue',
                              )
                            }
                          >
                            Удалить все товары
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  {bulkTarget && !bulkTarget.readyOnly && (
                    <div
                      className="admin-bulk-confirm"
                      role="group"
                      aria-label="Подтверждение массового действия"
                    >
                      <strong>
                        {bulkTarget.action === 'delete'
                          ? 'Удалить'
                          : bulkTarget.action === 'publish'
                            ? 'Опубликовать'
                            : 'Обновить'}{' '}
                        {productCount(bulkTarget.items.length)}? ·{' '}
                        {bulkTarget.label}
                      </strong>
                      <p>
                        {bulkTarget.action === 'delete'
                          ? 'Товары уйдут в архив. В СБИС данные останутся.'
                          : (bulkTarget.value ??
                            'Без категории или подтверждённого наличия товары останутся скрытыми.')}
                      </p>
                      <button
                        className={
                          bulkTarget.action === 'delete'
                            ? 'admin-danger'
                            : 'primary'
                        }
                        disabled={loading}
                        onClick={() => void applyBulk()}
                      >
                        {bulkTarget.action === 'delete'
                          ? 'Подтвердить удаление'
                          : bulkTarget.action === 'publish'
                            ? 'Подтвердить публикацию'
                            : 'Подтвердить изменение'}
                      </button>
                      <button
                        disabled={loading}
                        onClick={() => setBulkTarget(null)}
                      >
                        Отмена действия
                      </button>
                    </div>
                  )}
                </div>
              )}
              {visible.map((p) => (
                <article
                  className={`admin-card product-admin-card${selecting && selected.includes(p.id) ? ' admin-card-selected' : ''}`}
                  key={p.id}
                >
                  <div className="row">
                    {selecting && (
                      <label className="admin-item-select">
                        <input
                          type="checkbox"
                          aria-label={`Выбрать ${p.sku}`}
                          checked={selected.includes(p.id)}
                          onChange={(e) => {
                            setBulkTarget(null);
                            setSelected((ids) =>
                              e.target.checked
                                ? [...ids, p.id]
                                : ids.filter((id) => id !== p.id),
                            );
                          }}
                        />
                      </label>
                    )}
                    <ProductImage
                      style={{
                        width: 64,
                        height: 64,
                        flex: '0 0 64px',
                        background: 'var(--product-photo-base)',
                        borderRadius: 4,
                      }}
                      src={p.images[0]}
                      alt={p.name}
                    />
                    <div>
                      <h3>{p.name}</h3>
                      <p>
                        {p.sku} · {money(p.price)}
                        <br />
                        {p.published ? 'На витрине' : 'Черновик'} ·{' '}
                        {p.isDemo
                          ? 'Демо'
                          : data.sources?.[p.id]
                            ? 'СБИС'
                            : 'Вручную'}
                        {p.category &&
                          p.category !== unknownCategory &&
                          ' · ' + p.category}
                        {!p.archivedAt && needs(p) && (
                          <span className="quick-issue">
                            {p.published ? photoProblem(p) : problem(p)}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  {!selecting && p.archivedAt && (
                    <button
                      disabled={loading}
                      onClick={() =>
                        void run(
                          () =>
                            api('/api/admin/products/' + p.id + '/restore', {
                              method: 'POST',
                              body: JSON.stringify({ version: p.version }),
                            }),
                          'Восстановлено в черновики',
                        )
                      }
                    >
                      Восстановить
                    </button>
                  )}
                  {!selecting && !p.archivedAt && (
                    <div className="row">
                      <button
                        onClick={() =>
                          reviewSummary && !p.published && !p.isDemo
                            ? startReview(reviewSet, p.id)
                            : open(p)
                        }
                      >
                        {reviewSummary && !p.published && !p.isDemo
                          ? 'Проверить'
                          : 'Редактировать'}
                      </button>
                      {!p.published && !problem(p) && (
                        <button
                          type="button"
                          className="quick-publish"
                          disabled={loading}
                          onClick={() => toggleProductPublication(p)}
                        >
                          Опубликовать
                        </button>
                      )}
                      <details className="admin-more">
                        <summary
                          aria-label={`Дополнительные действия: ${p.name}`}
                        >
                          ⋯
                        </summary>
                        <div className="admin-more-menu">
                          <button
                            type="button"
                            aria-expanded={stockProductId === p.id}
                            aria-controls={
                              stockProductId === p.id
                                ? 'admin-stock-' + p.id
                                : undefined
                            }
                            onClick={(event) => {
                              const menu =
                                event.currentTarget.closest('details');
                              if (menu) menu.open = false;
                              setStockProductId((id) =>
                                id === p.id ? undefined : p.id,
                              );
                            }}
                          >
                            Остатки и продажа
                          </button>
                          {p.published && !p.isDemo && (
                            <button
                              onClick={async () => {
                                const url = new URL('/', location.origin);
                                url.searchParams.set('product', p.id);
                                try {
                                  await navigator.clipboard.writeText(url.href);
                                  setNotice('Ссылка скопирована');
                                } catch {
                                  setNotice(url.href);
                                }
                              }}
                            >
                              Скопировать ссылку
                            </button>
                          )}
                          {(p.published || problem(p)) && (
                            <button
                              disabled={loading}
                              onClick={() => toggleProductPublication(p)}
                            >
                              {p.published ? 'Скрыть' : 'Опубликовать'}
                            </button>
                          )}
                          <button
                            disabled={loading}
                            onClick={() => {
                              if (
                                window.confirm(`Перенести «${p.name}» в архив?`)
                              )
                                void run(
                                  () =>
                                    api(`/api/admin/products/${p.id}`, {
                                      method: 'DELETE',
                                      body: JSON.stringify({
                                        version: p.version,
                                      }),
                                    }),
                                  'Товар перенесён в архив',
                                );
                            }}
                          >
                            Удалить
                          </button>
                        </div>
                      </details>
                    </div>
                  )}
                  {!selecting && !p.archivedAt && priceControl(p)}
                  {!selecting && !p.archivedAt && stockProductId === p.id && (
                    <section
                      id={'admin-stock-' + p.id}
                      aria-label={'Остатки и продажа: ' + p.name}
                    >
                      <div className="row">
                        <strong>Остатки и продажа</strong>
                        <button
                          type="button"
                          onClick={() => setStockProductId(undefined)}
                        >
                          Закрыть остатки
                        </button>
                      </div>
                      <StockControls
                        key={p.version}
                        product={p}
                        disabled={
                          loading ||
                          unresolvedSale?.id === p.id ||
                          data.sources?.[p.id]?.localStock === false
                        }
                        onSave={(stock) =>
                          run(
                            () =>
                              api('/api/admin/products/' + p.id + '/stock', {
                                method: 'PATCH',
                                body: JSON.stringify({
                                  stock,
                                  version: p.version,
                                }),
                              }),
                            'Остатки обновлены',
                          )
                        }
                      />
                      {data.sources?.[p.id]?.localStock === false ? (
                        <p>Остатки обновляются в СБИС.</p>
                      ) : (
                        <>
                          {!p.isDemo && (
                            <SaleForm
                              key={p.version}
                              product={p}
                              submit={submitSale}
                              disabled={loading || Boolean(unresolvedSale)}
                            />
                          )}
                          {p.stockConfirmed === false && (
                            <p>Наличие не подтверждено</p>
                          )}
                        </>
                      )}
                    </section>
                  )}
                </article>
              ))}
              {visible.length < list.length && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + 60)}
                >
                  Показать ещё · {visible.length} из {list.length}
                </button>
              )}
              {!list.length && <p className="notice">Товары не найдены</p>}
            </>
          )}
          {owner && tab === 'Аналитика' && <AnalyticsPanel />}
          {owner && tab === 'Доступ' && <StaffAdmin />}
          {owner && tab === 'Интеграции' && (
            <>
              <SabyPhotoRuns onChanged={() => void load()} />
              <SabyPanel />
            </>
          )}
          {owner && tab === 'Настройки' && (
            <>
              <StoreAdmin session={session} />
              <WinterSettings enabled={data?.winterSnow !== false} save={run} />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () =>
                      api('/api/admin/settings', {
                        method: 'PUT',
                        body: JSON.stringify({
                          manager: manager.trim().replace(/^@/, ''),
                        }),
                      }),
                    'Менеджер обновлён',
                  );
                }}
              >
                <label>
                  Telegram-username менеджера
                  <input
                    value={manager}
                    maxLength={32}
                    placeholder="Без @"
                    onChange={(e) => setManager(e.target.value)}
                  />
                </label>
                <button className="primary" disabled={loading}>
                  Сохранить настройки
                </button>
              </form>
            </>
          )}
          {tab === 'Справочники' && (
            <>
              <label>
                Справочник
                <select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setTag('');
                    setNewTag('');
                  }}
                >
                  <option value="brands">Бренды</option>
                  <option value="categories">Категории</option>
                </select>
              </label>
              <label>
                Текущее значение
                <select
                  value={tag}
                  onChange={(e) => {
                    setTag(e.target.value);
                    setNewTag(e.target.value);
                  }}
                >
                  <option value="">Новое значение</option>
                  {(kind === 'brands' ? data.brands : data.categories).map(
                    (t) => (
                      <option key={t}>{t}</option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Название
                <input
                  value={newTag}
                  maxLength={80}
                  onChange={(e) => setNewTag(e.target.value)}
                />
              </label>
              <div className="row">
                <button
                  disabled={loading || !newTag.trim()}
                  onClick={() =>
                    void run(() =>
                      api(`/api/admin/tags/${kind}`, {
                        method: tag ? 'PUT' : 'POST',
                        body: JSON.stringify(
                          tag
                            ? { name: tag, newName: newTag }
                            : { name: newTag },
                        ),
                      }),
                    )
                  }
                >
                  {tag ? 'Переименовать' : 'Добавить'}
                </button>
                {tag && (
                  <button
                    disabled={loading}
                    onClick={() =>
                      void run(() =>
                        api(`/api/admin/tags/${kind}`, {
                          method: 'DELETE',
                          body: JSON.stringify({ name: tag }),
                        }),
                      )
                    }
                  >
                    Удалить значение
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
function EditorPhotoPreview({
  image,
  index,
  onClose,
}: {
  image: string;
  index: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="admin-photo-dialog"
      aria-label={`Фото ${index + 1}`}
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        dialog.current?.close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div>
        <ProductImage src={image} alt={`Фото ${index + 1}`} />
        <button type="button" onClick={() => dialog.current?.close()}>
          Закрыть фото
        </button>
      </div>
    </dialog>
  );
}

function SaleForm({
  product,
  submit,
  disabled,
}: {
  product: Product;
  disabled: boolean;
  submit: (item: Product, size: string, quantity: number) => Promise<void>;
}) {
  const available = Object.entries(product.stock).filter(([, n]) => n > 0);
  const [size, setSize] = useState(available[0]?.[0] ?? '');
  const [quantity, setQuantity] = useState('1');
  if (!available.length || product.stockConfirmed === false) return null;
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        const count = Number(quantity);
        if (
          !Number.isInteger(count) ||
          count < 1 ||
          count > product.stock[size]
        )
          return;
        if (
          !window.confirm(
            'Подтвердить продажу: ' + size + ', ' + count + ' шт.?',
          )
        )
          return;
        if (!disabled) void submit(product, size, count);
      }}
    >
      <select
        aria-label="Проданный размер"
        value={size}
        onChange={(e) => setSize(e.target.value)}
      >
        {available.map(([k]) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <input
        aria-label="Проданное количество"
        type="number"
        min={1}
        max={product.stock[size]}
        value={quantity}
        onChange={(e) => setQuantity(e.target.value)}
      />
      <button disabled={disabled}>Отметить продажу</button>
    </form>
  );
}
function StaffAdmin() {
  const [staff, setStaff] = useState<{
    owners: number[];
    sellers: { id: number }[];
  } | null>(null);
  const [id, setId] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const load = () =>
    api<{ owners: number[]; sellers: { id: number }[] }>('/api/admin/staff')
      .then(setStaff)
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  const change = async (user: number, enabled: boolean) => {
    setWorking(true);
    setError('');
    try {
      await api('/api/admin/staff/' + user, {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      });
      setId('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  return (
    <section className="admin-card">
      <h3>Сотрудники</h3>
      {error && <p role="alert">{error}</p>}
      <p>Владельцы: {staff?.owners.join(', ')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (/^\d+$/.test(id)) void change(Number(id), true);
        }}
      >
        <label>
          Telegram ID продавца
          <input
            value={id}
            inputMode="numeric"
            onChange={(e) => setId(e.target.value)}
            required
          />
        </label>
        <button disabled={working}>Добавить продавца</button>
      </form>
      {staff?.sellers.map((s) => (
        <p key={s.id}>
          {s.id}{' '}
          <button
            type="button"
            disabled={working}
            onClick={() => void change(s.id, false)}
          >
            Отозвать доступ
          </button>
        </p>
      ))}
    </section>
  );
}
function StockControls({
  product: p,
  disabled,
  onSave,
}: {
  product: Product;
  disabled: boolean;
  onSave: (stock: Record<string, number>) => Promise<boolean>;
}) {
  const [stock, setStock] = useState(() =>
    Object.fromEntries(
      Object.entries(p.stock).map(([size, n]) => [size, String(n)]),
    ),
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled)
          void onSave(
            Object.fromEntries(
              Object.entries(stock).map(([size, n]) => [size, Number(n)]),
            ),
          );
      }}
    >
      {Object.entries(stock).map(([size, n]) => (
        <label className="stock-size" key={size}>
          <span>{p.hasSizes ? size : 'Всего'}</span>
          <input
            aria-label={`Остаток ${p.sku} ${size}`}
            type="number"
            min="0"
            max="99999"
            required
            readOnly={disabled}
            value={n}
            onChange={(e) => setStock({ ...stock, [size]: e.target.value })}
          />
        </label>
      ))}
      <button disabled={disabled}>Сохранить остатки</button>
    </form>
  );
}

function QuickPrice({
  product: p,
  disabled,
  onSave,
}: {
  product: Product;
  disabled: boolean;
  onSave: (price: number, oldPrice: number | null) => Promise<boolean>;
}) {
  const [price, setPrice] = useState(String(p.price)),
    [oldPrice, setOldPrice] = useState(p.oldPrice ? String(p.oldPrice) : '');
  return (
    <details className="quick-price">
      <summary>Цена и скидка</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(Number(price), oldPrice ? Number(oldPrice) : null);
        }}
      >
        <div className="row">
          <label>
            Цена, ₽
            <MoneyInput
              aria-label={`Цена ${p.sku}`}
              required
              min="1"
              max="100000000"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <label>
            Старая цена, ₽
            <MoneyInput
              aria-label={`Старая цена ${p.sku}`}
              min="1"
              max="100000000"
              value={oldPrice}
              onChange={(e) => setOldPrice(e.target.value)}
            />
          </label>
        </div>
        <button disabled={disabled}>Сохранить цену</button>
      </form>
    </details>
  );
}
