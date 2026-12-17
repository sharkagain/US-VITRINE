import { rebaseEditor, type EditRequest } from '../admin-editor-rebase';
import {
  appendStockSizes,
  renameStockSizes,
  splitStockTotal,
  type SizeRename,
} from '../../shared/stock-size-edits';
import './admin-inline-sizes.css';
import {
  categories as knownTypes,
  categoryRequiresSizes,
  findBrand,
  detectCategory,
  reviewName,
  titleCaseUS,
  unknownCategory,
} from '../../shared/merchandise';
import { readyIssue } from '../../shared/review';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { ImagePlus, X } from 'lucide-react';
import './AdminActions.css';
import { galleryPhotoLimit, type PhotoProgress } from '../../shared/photo';
import { publicationIssue } from '../../shared/publication';
import { NO_SIZE, type Product, type Session } from '../../shared/types';
import { api, ApiError } from '../api';
import { matchesCategory, money, normalizeSearch } from '../catalog';
import { MoneyInput } from './MoneyInput';
import {
  clearPendingSale,
  readPendingSale,
  saleStorageKey,
  type PendingSale,
} from '../sale-recovery';
import { ProductImage } from './ProductImage';
import { usePhotoReorder } from './usePhotoReorder';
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
  found: number;
  excluded: Record<string, number>;
  rows: { id: string; sku: string; name: string; reason?: string }[];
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
export const adminEditorBackEvent = 'vitrina:admin-editor-back';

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
  const [publishReport, setPublishReport] = useState<
    { sku: string; name: string; reason: string }[]
  >([]);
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
  const bulkConfirmation = useRef<HTMLDivElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const editorGeneration = useRef(0);
  const jobKey = 'vitrina-picked-photos-' + actor;
  const [job, setJob] = useState<PhotoProgress | null>(null);
  const [visibleCount, setVisibleCount] = useState(60);
  const [stockProductId, setStockProductId] = useState<string>();
  const [archiveTarget, setArchiveTarget] = useState<Product | null>(null);
  const [stockConflict, setStockConflict] = useState(false);
  const [freshStock, setFreshStock] = useState<string>();
  const originalSku = useRef<string | undefined>(undefined);
  const [previewPhoto, setPreviewPhoto] = useState<{
    image: string;
    index: number;
  } | null>(null);
  const [manufacturerSku, setManufacturerSku] = useState<string>();
  const modelPhotos = useRef(new Set<string>());
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const processingRequest = useRef<AbortController | null>(null);
  const pinned = useRef({ brand: false, category: false });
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
    [publication, setPublication] = useState(''),
    [photoFilter, setPhotoFilter] = useState('all'),
    [unspecifiedStockOnly, setUnspecifiedStockOnly] = useState(false),
    [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [bulkTarget, setBulkTarget] = useState<BulkTarget | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(false),
    [editing, setEditing] = useState<Product | null | undefined>(undefined),
    [draft, setDraft] = useState<Draft>(initial),
    [stockTouched, setStockTouched] = useState(false),
    [sizeInputTouched, setSizeInputTouched] = useState(false),
    [publicationFeedback, setPublicationFeedback] = useState(false),
    [uploadProgress, setUploadProgress] = useState<{
      current: number;
      total: number;
    } | null>(null),
    [manager, setManager] = useState(''),
    [kind, setKind] = useState('brands'),
    [tag, setTag] = useState(''),
    [newTag, setNewTag] = useState('');
  useEffect(() => {
    if (bulkTarget)
      bulkConfirmation.current?.scrollIntoView?.({ block: 'nearest' });
  }, [bulkTarget]);
  const uploading = uploadProgress !== null;
  const returnPoint = useRef<
    { id?: string; y: number; top?: number } | undefined
  >(undefined);
  const previousRestoration = useRef<ScrollRestoration | undefined>(undefined);
  const historyOwned = useRef(false);
  const closeEditor = () => {
    if (historyOwned.current && history.state?.vitrinaAdminEditor) {
      history.back();
      return;
    }
    historyOwned.current = false;
    editorGeneration.current++;
    processingRequest.current?.abort();
    processingRequest.current = null;
    setPhotoProcessing(false);
    setEditing(undefined);
  };
  useEffect(() => {
    const pop = () => {
      if (!historyOwned.current || history.state?.vitrinaAdminEditor) return;
      closeEditor();
    };
    const externalBack = (event: Event) => {
      if (editing === undefined) return;
      event.preventDefault();
      closeEditor();
    };
    window.addEventListener('popstate', pop);
    window.addEventListener(adminEditorBackEvent, externalBack);
    return () => {
      window.removeEventListener('popstate', pop);
      window.removeEventListener(adminEditorBackEvent, externalBack);
    };
  }, [editing]);
  useLayoutEffect(() => {
    if (editing !== undefined || !returnPoint.current) return;
    const { id, y, top } = returnPoint.current;
    returnPoint.current = undefined;
    const item = id ? document.getElementById('admin-item-' + id) : null;
    window.scrollTo({
      top:
        item && top !== undefined
          ? window.scrollY + item.getBoundingClientRect().top - top
          : y,
      behavior: 'instant',
    });
    if (previousRestoration.current !== undefined) {
      history.scrollRestoration = previousRestoration.current;
      previousRestoration.current = undefined;
    }
  }, [editing]);
  useEffect(
    () => () => {
      if (previousRestoration.current !== undefined)
        history.scrollRestoration = previousRestoration.current;
    },
    [],
  );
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
  useEffect(() => {
    if (!session.isAdmin) return;
    let id = job?.id;
    if (!id) {
      try {
        id = localStorage.getItem(jobKey) || undefined;
      } catch {}
    }
    if (!id) return;
    const url = '/api/admin/images/selected/' + encodeURIComponent(id);
    let stopped = false;
    let timer: number;
    let retries = 0;
    const poll = async () => {
      try {
        const current = await api<PhotoProgress>(url);
        if (stopped) return;
        retries = 0;
        if (current.finished) {
          try {
            localStorage.removeItem(jobKey);
          } catch {}
          setJob(null);
          setNotice(
            'Готово · обновлено фото ' +
              current.updated +
              ' · без изменений ' +
              current.skipped +
              ' · ошибок ' +
              current.failed,
          );
          void load();
          window.dispatchEvent(new Event('catalog-updated'));
          return;
        }
        setJob(current);
        timer = window.setTimeout(poll, 1500);
      } catch (e) {
        if (stopped) return;
        if (++retries < 4) {
          timer = window.setTimeout(poll, 3000);
          return;
        }
        try {
          localStorage.removeItem(jobKey);
        } catch {}
        setJob(null);
        setError(
          'Не удалось получить статус обработки. Обновите список товаров.',
        );
      }
    };
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [job?.id, jobKey, session.isAdmin]);
  const localSource = editing ? data.sources?.[editing.id] : undefined;
  const photoGrid = usePhotoReorder(
    draft.images,
    editing === undefined || uploading || loading || photoProcessing,
    (images) => {
      if (localSource && modelPhotos.current.has(images[0])) {
        setError('Первым оставьте фото продаваемой вещи.');
        return;
      }
      setError((message) =>
        message === 'Первым оставьте фото продаваемой вещи.' ? '' : message,
      );
      setDraft((current) => ({ ...current, images }));
    },
  );
  if (!session.isAdmin)
    return (
      <section className="admin">
        <h2>Доступ ограничен</h2>
        <p className="notice">Войдите через Telegram с аккаунта сотрудника.</p>
        <button onClick={onClose}>В каталог</button>
      </section>
    );
  const open = (p?: Product) => {
    if (editing === undefined) {
      const item = p ? document.getElementById('admin-item-' + p.id) : null;
      returnPoint.current = {
        id: p?.id,
        y: window.scrollY,
        top: item?.getBoundingClientRect().top,
      };
      previousRestoration.current = history.scrollRestoration;
      history.scrollRestoration = 'manual';
      history.pushState({ ...history.state, vitrinaAdminEditor: true }, '');
      historyOwned.current = true;
    }
    editorGeneration.current++;
    processingRequest.current?.abort();
    processingRequest.current = null;
    setPhotoProcessing(false);
    modelPhotos.current = new Set(p?.modelImages);
    setManufacturerSku(p ? data.manufacturerSkus?.[p.id] : undefined);
    const locallyManaged = p && data.sources?.[p.id]?.localStock;
    setStockConflict(false);
    setFreshStock(undefined);
    originalSku.current = p ? data.manufacturerSkus?.[p.id] : undefined;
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
    setSizeInputTouched(false);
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
              : [['', ''] as const]
            ).map(([size, n]) => ({
              size,
              quantity: String(n),
            })),
            isDemo: p.isDemo,
          }
        : { ...initial, images: [], sizes: [{ size: '', quantity: '1' }] },
    );
  };
  const localStock = Boolean(localSource?.localStock);
  const stockLocked = Boolean(localSource && !localStock);
  const requireSizes = categoryRequiresSizes(draft.category);
  const legacyUnsized = Boolean(editing && !editing.hasSizes);
  const editableSizes = requireSizes && !stockLocked;
  const showSizeRows = draft.hasSizes || editableSizes;
  const hasSavedSizes =
    draft.hasSizes ||
    (editableSizes &&
      (!legacyUnsized ||
        sizeInputTouched ||
        draft.sizes.some((s) => s.size.trim())));
  const draftStock = hasSavedSizes
    ? Object.fromEntries(
        draft.sizes.map((s) => [s.size.trim(), Number(s.quantity)]),
      )
    : { [NO_SIZE]: Number(draft.quantity) };
  const legacyStockTotal = editing?.stock[NO_SIZE] ?? 0;
  const enteredSizedTotal = Object.values(draftStock).reduce(
    (sum, n) => sum + n,
    0,
  );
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
  const categoryFeedback =
    publicationFeedback &&
    categoryMissing &&
    !pendingSaleForCard &&
    !localSource?.archived;
  const exactSku = manufacturerSku ?? skuFromName(draft.name);
  const modelImages = draft.images.filter((image) =>
    modelPhotos.current.has(image),
  );
  const save = async (
    e: FormEvent,
    desired?: boolean,
    withoutStock = false,
  ) => {
    e.preventDefault();
    if (uploading || photoProcessing || loading) return;
    if (manufacturerSku?.trim() && !validManufacturerSku(manufacturerSku)) {
      setError('Исправьте или очистите поле «Артикул производителя».');
      return;
    }
    if (
      desired === true &&
      !editing?.published &&
      editableSizes &&
      !hasSavedSizes
    ) {
      setError('Укажите размер и остаток перед публикацией.');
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
      !withoutStock &&
      hasSavedSizes &&
      new Set(draft.sizes.map((s) => s.size.trim())).size !== draft.sizes.length
    ) {
      setError('Размеры не должны повторяться');
      return;
    }
    const { price, oldPrice, sizes, quantity, color, ...rest } = draft;
    const publishing = desired ?? editing?.published ?? false;
    if (
      !withoutStock &&
      hasSavedSizes &&
      draft.sizes.some((s) => !s.size.trim() || !String(s.quantity).trim())
    ) {
      setError('Укажите размер и остаток для каждой строки.');
      return;
    }
    if (
      !withoutStock &&
      editableSizes &&
      legacyUnsized &&
      hasSavedSizes &&
      !splitStockTotal(
        false,
        editing!.stock,
        draft.sizes.map((s) => ({
          size: s.size.trim(),
          quantity: Number(s.quantity),
        })),
        true,
      )
    ) {
      setError('Проверьте размеры и остатки: размеры не должны повторяться.');
      return;
    }
    const input: EditRequest = {
      ...rest,
      hasSizes: hasSavedSizes,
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
          const endpoint =
            '/api/admin/products' +
            (editing ? '/' + encodeURIComponent(editing.id) : '');
          const submit = (value: EditRequest) =>
            api<Product>(endpoint, {
              method: editing ? 'PUT' : 'POST',
              body: JSON.stringify(value),
            });
          if (!editing) {
            await submit(input);
            return;
          }
          let rejection: ApiError | undefined;
          if (!withoutStock) {
            try {
              await submit(input);
              return;
            } catch (err) {
              if (!(err instanceof ApiError) || err.status !== 409) throw err;
              rejection = err;
            }
          }
          const data = await api<AdminData>('/api/admin/products');
          const latest = data.products.find((p) => p.id === editing.id);
          if (!latest || latest.archivedAt)
            throw Error('Карточка больше недоступна для редактирования.');
          if (latest.version === editing.version && rejection) throw rejection;
          const result = rebaseEditor(
            { ...editing, name: titleCaseUS(editing.name) },
            input,
            latest,
            {
              initialSku: originalSku.current,
              latestSku: data.manufacturerSkus?.[editing.id],
              withoutStock,
              lockedStock: data.sources?.[editing.id]?.localStock === false,
              lockedPrice: !!data.sources?.[editing.id],
            },
          );
          if (result.stockConflict || withoutStock) {
            setFreshStock(
              Object.entries(latest.stock)
                .map(([size, n]) => size + ': ' + n)
                .join(', '),
            );
            setStockConflict(true);
          } else {
            setFreshStock(undefined);
            setStockConflict(false);
          }
          if (result.conflicts.length)
            throw Error(
              'Одновременно изменились поля: ' +
                result.conflicts.join(', ') +
                '. Ввод оставлен в редакторе. Сверьте эти поля перед сохранением.',
            );
          if (result.stockConflict)
            throw Error(
              'Остатки уже изменились. Можно сохранить остальные правки без размеров и остатков.',
            );
          try {
            await submit(result.input);
          } catch (err) {
            if (err instanceof ApiError && err.status === 409)
              throw Error(
                'Карточка снова изменилась или изменение запрещено. ' +
                  err.message,
              );
            throw err;
          }
        },
        withoutStock
          ? 'Остальные правки сохранены. Введённые остатки оставлены в редакторе.'
          : desired === true
            ? 'Товар опубликован'
            : 'Товар сохранён',
      )
    ) {
      if (!withoutStock) {
        setStockConflict(false);
        closeEditor();
      }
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
    setError('');
    const selected = Array.from(files);
    setUploadProgress({ current: 1, total: selected.length });
    const added: string[] = [];
    try {
      if (draft.images.length + selected.length > galleryPhotoLimit)
        throw new Error(
          `В карточку можно добавить до ${galleryPhotoLimit} фотографий.`,
        );
      for (const [index, file] of selected.entries()) {
        if (generation !== editorGeneration.current) break;
        setUploadProgress({ current: index + 1, total: selected.length });
        const form = new FormData();
        form.append('image', file);
        const result = await api<{ url: string }>('/api/admin/images', {
          method: 'POST',
          body: form,
        });
        if (generation !== editorGeneration.current) break;
        added.push(result.url);
        setDraft((d) => ({ ...d, images: [...d.images, result.url] }));
      }
    } catch (e) {
      if (generation === editorGeneration.current)
        setError((e as Error).message);
    } finally {
      setUploadProgress(null);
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
  const scoped = data.products.filter((p) => !p.archivedAt);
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
  const searched = scoped.filter(
    (p) =>
      normalizeSearch(`${p.name} ${p.sku} ${p.brand} ${p.category}`).includes(
        normalizeSearch(search),
      ) ||
      (search.trim() !== '' && matchesCategory(p, search.trim())),
  );
  const publishedView = publication === 'published';
  const drafts = searched.filter((p) => !p.published);
  const publishedProducts = searched.filter((p) => p.published);
  const candidates = unspecifiedStockOnly
    ? drafts.filter((p) => !p.hasSizes)
    : drafts;
  const matchesPhotos = (p: Product) =>
    photoFilter === 'all' ||
    (photoFilter === 'with' ? p.images.length > 0 : p.images.length === 0);
  const withPhotos = candidates.filter((p) => p.images.length > 0).length;
  const photoScope = candidates.filter(matchesPhotos);
  const list = publishedView ? publishedProducts : photoScope;
  const unspecifiedStockCount = drafts.filter(
    (p) => !p.hasSizes && matchesPhotos(p),
  ).length;
  const visible = list.slice(0, visibleCount);
  const selectedIds = new Set(selected);
  const picked = list.filter((p) => selectedIds.has(p.id));
  const publishReason = (p: Product) =>
    p.published ? 'уже на витрине' : problem(p);
  const filterScope = [
    photoFilter === 'with'
      ? 'с фото'
      : photoFilter === 'without'
        ? 'без фото'
        : '',
    publication === 'published'
      ? 'на витрине'
      : publication === 'hidden'
        ? 'черновики'
        : '',
    unspecifiedStockOnly ? 'не указан остаток' : '',
    search.trim() ? `поиск «${search.trim()}»` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const primaryPublishLabel = filterScope
    ? 'Опубликовать по фильтрам'
    : 'Опубликовать из списка';
  const filterReady = list.filter((p) => !publishReason(p)).length;
  const active = data.products.filter((p) => !p.archivedAt);
  const toggleProductPublication = (p: Product) => {
    const issue =
      !p.published &&
      (unresolvedSale?.id === p.id
        ? 'сначала проверьте незавершённую продажу'
        : problem(p));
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
  const processPicked = async () => {
    if (busy.current || job || !picked.length) return;
    busy.current = true;
    setLoading(true);
    setNotice('');
    setError('');
    setBulkTarget(null);
    try {
      const current = await api<PhotoProgress>('/api/admin/images/selected', {
        method: 'POST',
        body: JSON.stringify({
          items: picked.map(({ id, version }) => ({ id, version })),
        }),
      });
      setJob(current);
      try {
        localStorage.setItem(jobKey, current.id);
      } catch {}
      resetSelection();
      setSelecting(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };
  const prepareBulk = (
    action: BulkAction,
    products: Product[],
    label = 'выбранные товары',
    scope: BulkTarget['scope'] = 'selected',
    value?: string,
  ) => {
    if (!products.length) return;
    setPublishReport([]);
    const excluded: Record<string, number> = {};
    const rows = products.map(({ id, sku, name, ...rest }) => {
      const reason =
        action === 'publish'
          ? publishReason({ id, sku, name, ...rest }) || undefined
          : undefined;
      if (reason) excluded[reason] = (excluded[reason] ?? 0) + 1;
      return { id, sku, name, reason };
    });
    const blocked = new Set(
      rows.filter((row) => row.reason).map((row) => row.id),
    );
    const accepted = products.filter((p) => !blocked.has(p.id));
    setBulkTarget({
      action,
      label,
      scope,
      value,
      found: products.length,
      rows,
      excluded,
      items: accepted.map(({ id, version }) => ({ id, version })),
    });
  };
  const applyBulk = async () => {
    if (!bulkTarget || loading || !bulkTarget.items.length) return;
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
        skippedItems?: { id: string; reason: string }[];
      }>('/api/admin/products/bulk', {
        method: 'POST',
        body: JSON.stringify({
          action: target.action,
          items: target.items,
          scope: target.scope,
          value: target.value,
          ...(target.action === 'publish' ? { readyOnly: true } : {}),
        }),
      });
      if (target.action === 'publish') {
        const denied = new Map(
          result.skippedItems?.map(({ id, reason }) => [id, reason]),
        );
        setPublishReport(
          target.rows.flatMap(({ id, sku, name, reason }) => {
            const why = reason ?? denied.get(id);
            return why ? [{ sku, name, reason: why }] : [];
          }),
        );
      }
      message = `${target.action === 'publish' ? 'Опубликовано' : target.action === 'delete' ? 'Перенесено в архив' : 'Обновлено'}: ${result.done}`;
      const totals = { ...target.excluded };
      for (const [reason, count] of Object.entries(result.skipped))
        totals[reason] = (totals[reason] ?? 0) + count;
      const skipped = Object.entries(totals);
      if (target.action === 'publish' || skipped.length)
        message +=
          ' · Пропущено: ' + skipped.reduce((sum, [, count]) => sum + count, 0);
      if (skipped.length)
        message +=
          ' (' +
          skipped.map(([reason, count]) => reason + ' — ' + count).join(', ') +
          ')';
    });
    if (ok) {
      setNotice(message);
      resetSelection();
      setSelecting(false);
    } else {
      setBulkTarget(null);
    }
  };
  return (
    <section className="admin">
      {archiveTarget && (
        <ArchiveProductDialog
          product={archiveTarget}
          disabled={loading}
          onClose={() => setArchiveTarget(null)}
          onConfirm={async () => {
            await run(async () => {
              try {
                await api(
                  `/api/admin/products/${encodeURIComponent(archiveTarget.id)}`,
                  {
                    method: 'DELETE',
                    body: JSON.stringify({ version: archiveTarget.version }),
                  },
                );
              } catch (error) {
                if (error instanceof ApiError && error.status === 409)
                  await load();
                throw error;
              }
            }, 'Товар перенесён в архив');
            setArchiveTarget(null);
          }}
        />
      )}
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
                ? 'Редактирование'
                : 'Новый товар'
              : 'Управление'}
          </h2>
          <button
            disabled={uploading || loading || photoProcessing}
            onClick={() => (editing !== undefined ? closeEditor() : onClose())}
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
                    setStockProductId(undefined);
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
      {job && (
        <p className="notice" role="status">
          Обработка фото · {job.done} из {job.total} товаров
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
              action === 'without-stock',
            );
          }}
        >
          <div className="editor-name">
            <div className="editor-name-caption">
              <label htmlFor="admin-editor-name">Название</label>
              {editing && (
                <small aria-label={`Артикул: ${editing.sku}`}>
                  {editing.sku}
                </small>
              )}
            </div>
            <input
              id="admin-editor-name"
              required
              maxLength={180}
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
          </div>
          {reviewName(draft.name) && (
            <p className="review-warning">
              Проверьте название и модель перед публикацией.
            </p>
          )}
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
                aria-invalid={categoryFeedback || undefined}
                aria-describedby={
                  categoryFeedback ? 'editor-publication-feedback' : undefined
                }
                list="categories"
                value={draft.category === 'Без категории' ? '' : draft.category}
                maxLength={80}
                onChange={(e) =>
                  changePhotoIdentity('category', e.target.value)
                }
              />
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
          {categoryFeedback && (
            <p
              id="editor-publication-feedback"
              role="alert"
              className="editor-field-error"
            >
              Не опубликовано: {newPublicationIssue}.
            </p>
          )}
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
          <details className="editor-extra">
            <summary>
              {localSource || manufacturerSku !== undefined
                ? 'Цвет и артикул производителя'
                : 'Цвет'}
            </summary>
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
          </details>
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
          {uploadProgress && (
            <p role="status">
              Загружаем фото {uploadProgress.current} из {uploadProgress.total}
            </p>
          )}
          <div className="photo-list" ref={photoGrid}>
            {draft.images.map((image, index) => (
              <div className="admin-photo-tile" key={image}>
                <div className="admin-photo-frame">
                  <button
                    type="button"
                    className="admin-photo-preview"
                    onClick={() => setPreviewPhoto({ image, index })}
                    aria-label={`Увеличить фото ${index + 1}`}
                  >
                    <ProductImage
                      draggable={false}
                      src={image}
                      alt={`Фото ${index + 1}`}
                    />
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
          {!requireSizes && (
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
          )}
          {requireSizes && stockLocked && !draft.hasSizes && (
            <p>Размеры и остатки обновляются в СБИС.</p>
          )}
          {!requireSizes && !showSizeRows && (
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
          {editableSizes &&
            legacyUnsized &&
            (legacyStockTotal > 0 || hasSavedSizes) && (
              <p role="status">
                {hasSavedSizes
                  ? `Остаток: было ${legacyStockTotal} шт., по размерам ${enteredSizedTotal} шт.`
                  : `Текущий остаток: ${legacyStockTotal} шт. Заполните размеры, чтобы заменить его.`}
              </p>
            )}
          {showSizeRows && (
            <>
              {draft.sizes.length > 1 && <h3>Размеры и остатки</h3>}
              {draft.sizes.map((s, index) => (
                <div className="row admin-variant-row" key={index}>
                  <label>
                    Размер
                    <input
                      required={hasSavedSizes}
                      maxLength={24}
                      value={s.size}
                      readOnly={stockLocked}
                      onChange={(e) => {
                        setSizeInputTouched(true);
                        setDraft((d) => ({
                          ...d,
                          sizes: d.sizes.map((x, i) =>
                            i === index ? { ...x, size: e.target.value } : x,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Количество
                    <input
                      required={hasSavedSizes}
                      type="number"
                      min="0"
                      max="99999"
                      value={s.quantity}
                      readOnly={stockLocked}
                      onChange={(e) => {
                        setSizeInputTouched(true);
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
                onClick={() => {
                  setSizeInputTouched(true);
                  setDraft((d) => ({
                    ...d,
                    sizes: [
                      ...d.sizes,
                      { size: '', quantity: localStock ? '0' : '1' },
                    ],
                  }));
                }}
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
          <div className="row admin-editor-save-actions">
            <button
              type="submit"
              className={editing?.published ? 'primary' : undefined}
              disabled={loading || uploading || photoProcessing}
            >
              Сохранить
            </button>
            {stockConflict && editing && (
              <>
                {freshStock && <small>Текущие остатки: {freshStock}</small>}
                <button
                  type="submit"
                  data-publish="without-stock"
                  formNoValidate
                  disabled={loading || uploading || photoProcessing}
                >
                  Сохранить без остатков
                </button>
              </>
            )}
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
          {publicationFeedback && newPublicationIssue && !categoryFeedback && (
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
              {publishReport.length > 0 && (
                <details className="notice">
                  <summary>
                    Какие товары пропущены ({publishReport.length})
                  </summary>
                  <ul>
                    {publishReport.map(({ sku, name, reason }) => (
                      <li key={sku}>
                        {sku} · {name}: {reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {!selecting && (
                <div className="admin-quick-actions">
                  <button className="primary" onClick={() => open()}>
                    Добавить товар
                  </button>
                  {!publishedView && (
                    <button
                      disabled={loading || !list.length}
                      onClick={() =>
                        prepareBulk(
                          'publish',
                          list,
                          filterScope
                            ? 'текущие фильтры: ' + filterScope
                            : 'текущий список без фильтров',
                        )
                      }
                    >
                      {primaryPublishLabel}{' '}
                      <span>
                        · готовы: {filterReady} из {list.length}
                      </span>
                    </button>
                  )}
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
              <div
                className="admin-catalog-filter-grid"
                aria-label="Фотографии и публикация"
                role="group"
              >
                {(
                  [
                    ['with', 'С фото', withPhotos],
                    ['without', 'Без фото', candidates.length - withPhotos],
                  ] as const
                ).map(([value, name, count]) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={photoFilter === value}
                    onClick={() => {
                      if (publishedView) setPublication('');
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
                {(
                  [
                    ['published', 'Опубликованные', publishedProducts.length],
                    ['hidden', 'Неопубликованные', photoScope.length],
                  ] as const
                ).map(([value, name, count]) => (
                  <button
                    type="button"
                    key={value}
                    aria-label={name}
                    aria-pressed={publication === value}
                    onClick={() => {
                      if (value === 'published') {
                        setPhotoFilter('all');
                        setUnspecifiedStockOnly(false);
                        setSelecting(false);
                      }
                      setPublication((current) =>
                        current === value ? '' : value,
                      );
                      resetSelection();
                    }}
                  >
                    {value === 'published' ? 'Опубликованные' : 'Черновики'}
                    <span aria-hidden="true">{count}</span>
                  </button>
                ))}
                <button
                  className="admin-unspecified-stock-filter"
                  type="button"
                  aria-pressed={unspecifiedStockOnly}
                  onClick={() => {
                    if (publishedView) setPublication('');
                    setUnspecifiedStockOnly((current) => !current);
                    resetSelection();
                  }}
                >
                  Не указан остаток
                  <span aria-hidden="true">{unspecifiedStockCount}</span>
                </button>
              </div>
              {tab === 'Товары' && (
                <div
                  className={'admin-bulk' + (!selecting ? ' is-compact' : '')}
                >
                  {!selecting ? (
                    <button
                      type="button"
                      aria-label="Выбрать товары"
                      disabled={loading || !list.length}
                      onClick={() => {
                        resetSelection();
                        setSelecting(true);
                      }}
                    >
                      Выбрать
                    </button>
                  ) : (
                    <>
                      <div className="admin-bulk-grid">
                        {picked.length > 0 && (
                          <button
                            className="primary process-picked"
                            disabled={
                              loading ||
                              !!job ||
                              !picked.some((p) => p.images.length && !p.isDemo)
                            }
                            onClick={() => void processPicked()}
                          >
                            Обработать фото
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={
                            loading ||
                            !list.length ||
                            picked.length === list.length
                          }
                          onClick={() => {
                            setBulkTarget(null);
                            setSelected(list.map((p) => p.id));
                          }}
                        >
                          Выбрать всё <span>· {list.length}</span>
                        </button>
                        {!publishedView && (
                          <button
                            disabled={loading || !picked.length}
                            onClick={() => prepareBulk('publish', picked)}
                          >
                            Опубликовать выбранные
                          </button>
                        )}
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
                  {bulkTarget && (
                    <div
                      className="admin-bulk-confirm"
                      ref={bulkConfirmation}
                      role="group"
                      aria-label="Подтверждение массового действия"
                    >
                      <strong>
                        {bulkTarget.action === 'delete'
                          ? 'Удалить'
                          : bulkTarget.action === 'publish'
                            ? bulkTarget.items.length
                              ? 'Опубликовать'
                              : 'Нет готовых товаров'
                            : 'Обновить'}{' '}
                        {bulkTarget.action !== 'publish' ||
                        bulkTarget.items.length > 0
                          ? productCount(bulkTarget.items.length) + '? · '
                          : ' · '}
                        {bulkTarget.label}
                      </strong>
                      <p>
                        {bulkTarget.action === 'delete'
                          ? 'Товары уйдут в архив. В СБИС данные останутся.'
                          : bulkTarget.action === 'publish'
                            ? `Готовы: ${bulkTarget.items.length} из ${bulkTarget.found}. Пропустим: ${bulkTarget.found - bulkTarget.items.length}.`
                            : bulkTarget.value}
                      </p>
                      {bulkTarget.action === 'publish' &&
                        Object.keys(bulkTarget.excluded).length > 0 && (
                          <p>
                            {Object.entries(bulkTarget.excluded)
                              .map(([reason, n]) => reason + ' — ' + n)
                              .join(', ')}
                          </p>
                        )}
                      <button
                        className={
                          bulkTarget.action === 'delete'
                            ? 'admin-danger'
                            : 'primary'
                        }
                        disabled={loading || !bulkTarget.items.length}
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
                  id={'admin-item-' + p.id}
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
                  {!selecting && !p.archivedAt && (
                    <div className="row">
                      <button onClick={() => open(p)}>Редактировать</button>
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
                          {p.published && (
                            <button
                              type="button"
                              disabled={loading}
                              onClick={(event) => {
                                const menu =
                                  event.currentTarget.closest('details');
                                if (menu) menu.open = false;
                                toggleProductPublication(p);
                              }}
                            >
                              Скрыть
                            </button>
                          )}
                          {!p.published && problem(p) && (
                            <button
                              disabled={loading}
                              onClick={() => toggleProductPublication(p)}
                            >
                              Опубликовать
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={loading}
                            onClick={(event) => {
                              const menu =
                                event.currentTarget.closest('details');
                              if (menu) menu.open = false;
                              setArchiveTarget(p);
                            }}
                          >
                            Удалить
                          </button>
                        </div>
                      </details>
                    </div>
                  )}
                  {!selecting && !p.archivedAt && priceControl(p)}
                  {!selecting &&
                    !p.archivedAt &&
                    data.sources?.[p.id]?.localStock !== false && (
                      <button
                        type="button"
                        aria-expanded={stockProductId === p.id}
                        aria-controls={
                          stockProductId === p.id
                            ? 'admin-stock-' + p.id
                            : undefined
                        }
                        onClick={() =>
                          setStockProductId((id) =>
                            id === p.id ? undefined : p.id,
                          )
                        }
                      >
                        Размеры и остатки
                      </button>
                    )}
                  {!selecting && !p.archivedAt && stockProductId === p.id && (
                    <section
                      id={'admin-stock-' + p.id}
                      aria-label={'Размеры и остатки: ' + p.name}
                    >
                      <StockControls
                        key={p.version}
                        product={p}
                        disabled={
                          loading ||
                          unresolvedSale?.id === p.id ||
                          data.sources?.[p.id]?.localStock === false
                        }
                        onSave={(
                          stock,
                          sizeRenames,
                          splitSizes,
                          replaceTotal,
                          addSizes,
                        ) =>
                          run(
                            () =>
                              api('/api/admin/products/' + p.id + '/stock', {
                                method: 'PATCH',
                                body: JSON.stringify({
                                  stock,
                                  ...(addSizes ? { addSizes } : {}),
                                  ...(splitSizes ? { splitSizes } : {}),
                                  ...(replaceTotal
                                    ? { replaceTotal: true }
                                    : {}),
                                  ...(sizeRenames.length
                                    ? { sizeRenames }
                                    : {}),
                                  version: p.version,
                                }),
                              }),
                            'Остатки обновлены',
                          )
                        }
                      />
                      {data.sources?.[p.id]?.localStock === false ? (
                        <p>Размеры и остатки обновляются в СБИС.</p>
                      ) : p.stockConfirmed === false ? (
                        <p>Наличие не подтверждено</p>
                      ) : null}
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
function ArchiveProductDialog({
  product,
  disabled,
  onClose,
  onConfirm,
}: {
  product: Product;
  disabled: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="admin-archive-dialog"
      role="alertdialog"
      aria-labelledby="admin-archive-title"
      aria-describedby="admin-archive-description"
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        if (!disabled) dialog.current?.close();
      }}
    >
      <h3 id="admin-archive-title">Перенести товар в архив?</h3>
      <p id="admin-archive-description">
        {product.name} · {product.sku}
      </p>
      <div>
        <button
          type="button"
          autoFocus
          disabled={disabled}
          onClick={() => dialog.current?.close()}
        >
          Отмена
        </button>
        <button
          type="button"
          className="admin-danger"
          disabled={disabled}
          onClick={() => void onConfirm()}
        >
          В архив
        </button>
      </div>
    </dialog>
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
  onSave: (
    stock: Record<string, number>,
    sizeRenames: SizeRename[],
    splitSizes?: { size: string; quantity: number }[],
    replaceTotal?: boolean,
    addSizes?: { size: string; quantity: number }[],
  ) => Promise<boolean>;
}) {
  const [stock, setStock] = useState(() =>
    Object.fromEntries(
      Object.entries(p.stock).map(([size, n]) => [size, String(n)]),
    ),
  );
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const sizeEdits = Object.entries(sizes)
    .map(([from, to]) => ({ from, to: to.trim() }))
    .filter(({ from, to }) => from !== to);
  const [error, setError] = useState('');
  const directSizes = !p.hasSizes && categoryRequiresSizes(p.category);
  const [split, setSplit] = useState<
    { id: number; size: string; quantity: string }[] | null
  >(directSizes ? [{ id: 0, size: '', quantity: '' }] : null);
  const nextRow = useRef(0);
  const total = p.stock[NO_SIZE] ?? 0;
  const remaining =
    total - (split?.reduce((sum, row) => sum + Number(row.quantity), 0) ?? 0);
  type NewRow = { id: number; size: string; quantity: string };
  const [add, setAdd] = useState<NewRow[]>([]);
  const newRows = (
    rows: NewRow[],
    update: (rows: NewRow[]) => void,
    canRemoveLast: boolean,
  ) =>
    rows.map((row, index) => (
      <div className="admin-inline-stock-row" key={row.id}>
        <label>
          Размер
          <input
            aria-label={`Новый размер ${index + 1}`}
            required
            maxLength={24}
            readOnly={disabled}
            value={row.size}
            onChange={(e) =>
              update(
                rows.map((r) =>
                  r.id === row.id ? { ...r, size: e.target.value } : r,
                ),
              )
            }
          />
        </label>
        <label>
          Остаток
          <input
            aria-label={`Остаток размера ${index + 1}`}
            required
            type="number"
            min={0}
            max={99999}
            readOnly={disabled}
            value={row.quantity}
            onChange={(e) =>
              update(
                rows.map((r) =>
                  r.id === row.id ? { ...r, quantity: e.target.value } : r,
                ),
              )
            }
          />
        </label>
        {(canRemoveLast || rows.length > 1) && (
          <button
            type="button"
            disabled={disabled}
            className="inline-size-remove"
            aria-label={`Убрать размер ${index + 1}`}
            onClick={() => update(rows.filter((r) => r.id !== row.id))}
          >
            ×
          </button>
        )}
      </div>
    ));
  if (split)
    return (
      <form
        className="admin-inline-stock"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled) return;
          const rows = split.map(({ size, quantity }) => ({
            size: size.trim(),
            quantity: Number(quantity),
          }));
          if (!splitStockTotal(p.hasSizes, p.stock, rows, directSizes)) {
            setError(
              directSizes
                ? 'Укажите размеры без повторов и остаток по каждому.'
                : 'Проверьте размеры и распределите весь остаток без повторов.',
            );
            return;
          }
          setError('');
          void onSave({ [NO_SIZE]: total }, [], rows, directSizes);
        }}
      >
        {directSizes ? (
          (total > 0 || remaining !== 0) && (
            <p role="status">
              Остаток: было {total} шт., по размерам {total - remaining} шт.
            </p>
          )
        ) : (
          <p>
            Распределите {total} шт. по размерам. Осталось распределить:{' '}
            {remaining}.
          </p>
        )}
        {newRows(split, (rows) => setSplit(rows), false)}
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          disabled={disabled || split.length >= 30}
          onClick={() =>
            setSplit([
              ...split,
              {
                id: ++nextRow.current,
                size: '',
                quantity: directSizes ? '' : '0',
              },
            ])
          }
        >
          Добавить размер
        </button>
        {!directSizes && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setSplit(null);
              setError('');
            }}
          >
            Отменить распределение
          </button>
        )}
        <button disabled={disabled || (!directSizes && remaining !== 0)}>
          Сохранить размеры и остатки
        </button>
      </form>
    );

  return (
    <form
      className="admin-inline-stock"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        const quantities = Object.fromEntries(
          Object.entries(stock).map(([size, n]) => [size, Number(n)]),
        );
        const appended = add.map(({ size, quantity }) => ({
          size: size.trim(),
          quantity: Number(quantity),
        }));
        const updated = renameStockSizes(
          p.stock,
          quantities,
          p.hasSizes,
          sizeEdits,
        );
        if (
          !updated ||
          (appended.length && !appendStockSizes(updated, appended))
        ) {
          setError('Укажи новый размер без повторов. Остатки не изменены.');
          return;
        }
        setError('');
        void onSave(
          quantities,
          sizeEdits,
          undefined,
          false,
          appended.length ? appended : undefined,
        );
      }}
    >
      {Object.entries(stock).map(([size, n]) => (
        <div className="admin-inline-stock-row" key={size}>
          {p.hasSizes && (
            <label>
              Размер
              <input
                aria-label={`Размер ${p.sku} ${size}`}
                type="text"
                maxLength={24}
                required
                readOnly={disabled}
                value={sizes[size] ?? size}
                onChange={(e) => setSizes({ ...sizes, [size]: e.target.value })}
              />
            </label>
          )}
          <label>
            {p.hasSizes ? 'Остаток' : 'Всего'}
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
        </div>
      ))}
      {newRows(add, setAdd, true)}
      {p.hasSizes && categoryRequiresSizes(p.category) && (
        <button
          type="button"
          disabled={disabled || Object.keys(stock).length + add.length >= 30}
          onClick={() =>
            setAdd([...add, { id: ++nextRow.current, size: '', quantity: '' }])
          }
        >
          Добавить размер
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {sizeEdits.length > 0 && (
        <p role="status">
          {sizeEdits
            .map(({ from, to }) => from + ' → ' + (to || '…'))
            .join(', ')}
        </p>
      )}
      <button disabled={disabled}>
        {sizeEdits.length || add.length
          ? 'Сохранить размеры и остатки'
          : 'Сохранить остатки'}
      </button>
      {!p.hasSizes && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setError('');
            setSplit([
              { id: ++nextRow.current, size: '', quantity: String(total) },
            ]);
          }}
        >
          Разбить по размерам
        </button>
      )}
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
