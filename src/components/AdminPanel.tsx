import { fetchShoe, type Presentation } from '../illustration/admin-shoe';
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { ImagePlus, Maximize2, X } from 'lucide-react';
import './AdminActions.css';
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
import { PhotoBatch } from './PhotoBatch';
import AnalyticsPanel from './AnalyticsPanel';
import { SabyPanel } from './SabyPanel';
import { SabyPhotoRuns } from './SabyPhotoRuns';
import { WinterSettings } from './WinterSettings';
import { PhotoProcessor } from './PhotoProcessor';
import { EditorPhotoBatchButton } from './EditorPhotoBatch';
import {
  PhotoPreparationRateLimited,
  prepareAutoProductPhotos,
  findPhotoReferenceLinks,
  type PhotoReference,
  type AutoPhotoResult,
} from '../auto-product-photos';
import { Spin360Editor } from './Spin360Editor';
import { SavedIllustration } from './SavedIllustration';
import type { Spin360 } from '../../shared/spin360';
import type { IllustrationLaunchRequest } from './IllustrationPilot';
import { chooseChainAction } from '../illustration/chain-decision';
import { resolvePreviewMaskPair } from '../illustration/chain-mask';
import {
  profileFromCategory,
  previewPolicy,
} from '../illustration/profile-catalog.mjs';

const IllustrationPilot =
  import.meta.env.VITE_ASTRA_ILLUSTRATION_PILOT === '1'
    ? lazy(() => import('./IllustrationPilot'))
    : null;

import { skuFromName, validManufacturerSku } from '../../shared/media-identity';
import { supplierMedia, supplierFrames, uploadSpin } from '../supplier-media';

type AdminData = {
  illustrationEnabled?: boolean;
  supplierCatalog?: boolean;
  manufacturerSkus?: Record<string, string>;
  products: Product[];
  photoWarnings?: Record<string, string[]>;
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
  photoAngles: boolean;
  brand: string;
  category: string;
  hasSizes: boolean;
  quantity: string;
  price: string;
  oldPrice: string;
  images: string[];
  spin360: Spin360 | null;
  sizes: { size: string; quantity: string }[];
  isDemo: boolean;
};
const initial: Draft = {
  name: '',
  color: '',
  photoAngles: false,
  brand: 'Не указан',
  category: '',
  hasSizes: true,
  quantity: '1',
  price: '',
  oldPrice: '',
  images: [],
  spin360: null,
  sizes: [{ size: 'M', quantity: '1' }],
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
  const acceptedSabyReferencePhotos = useRef(new Set<string>());
  const approvedPreview = useRef<
    { key: string; frames: Blob[]; pair: [string, string] } | undefined
  >(undefined);
  const [removePack, setRemovePack] = useState(false);
  const [presentation, setPresentation] = useState<Presentation>('pair');
  const autoSpinApplied = useRef(false);
  const previousAutoSpin = useRef<Spin360 | null>(null);
  const autoPhotoAbort = useRef<AbortController | null>(null);
  const launchSequence = useRef(0);
  const activePhotoIdentity = useRef('');
  const localPairConfirmations = useRef(new Set<string>());
  const closedJacketConfirmations = useRef(new Set<string>());
  const [illustrationLaunch, setIllustrationLaunch] = useState<
    IllustrationLaunchRequest & { identity: string }
  >();

  const [manufacturerSku, setManufacturerSku] = useState<string>();
  const modelPhotos = useRef(new Set<string>());
  const autoPhotoUrls = useRef(new Set<string>());
  const [autoPhotoRunning, setAutoPhotoRunning] = useState(false);
  const [autoPhotoNotice, setAutoPhotoNotice] = useState('');
  const [mayFindReferences, setMayFindReferences] = useState(false);
  const categoryInput = useRef<HTMLInputElement>(null);
  const [photoReferences, setPhotoReferences] = useState<PhotoReference[]>([]);
  useEffect(() => () => autoPhotoAbort.current?.abort(), []);
  const [processingPhoto, setProcessingPhoto] = useState<{
    image: string;
    index: number;
  } | null>(null);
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
    autoPhotoAbort.current?.abort();
    autoPhotoAbort.current = null;
    setAutoPhotoRunning(false);
    setIllustrationLaunch(undefined);
    setAutoPhotoNotice('');
    setMayFindReferences(false);
    setPhotoReferences([]);
    approvedPreview.current = undefined;
    setRemovePack(false);
    setPresentation('pair');
    autoPhotoUrls.current.clear();
    modelPhotos.current = new Set(p?.modelImages);
    setManufacturerSku(p ? data.manufacturerSkus?.[p.id] : undefined);
    autoSpinApplied.current = false;
    previousAutoSpin.current = null;
    const locallyManaged = p && data.sources?.[p.id]?.localStock;
    setServerVersion(null);
    setEditing(p ?? null);
    setStockTouched(false);
    setPublicationFeedback(false);
    setError('');
    setNotice('');
    setDraft(
      p
        ? {
            name: p.name,
            color: p.color ?? '',
            photoAngles:
              (p as Product & { photoAngles?: boolean }).photoAngles === true,
            brand: p.brand,
            category: p.category,
            hasSizes: p.hasSizes,
            quantity: String(p.stock[NO_SIZE] ?? (locallyManaged ? 0 : 1)),
            price: String(p.price),
            oldPrice: p.oldPrice ? String(p.oldPrice) : '',
            images: p.images,
            spin360: p.spin360 ?? null,
            sizes: (p.hasSizes
              ? Object.entries(p.stock)
              : [['M', locallyManaged ? 0 : 1] as [string, number]]
            ).map(([size, n]) => ({
              size,
              quantity: String(n),
            })),
            isDemo: p.isDemo,
          }
        : { ...initial, images: [], sizes: [{ size: 'M', quantity: '1' }] },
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
  const suggestion =
    draft.brand.trim() === 'Не указан' || !draft.brand.trim()
      ? [...new Set([...data.brands, 'STONE ISLAND'])]
          .filter((b) => b !== 'Не указан' && b.length >= 3)
          .sort((a, b) => b.length - a.length)
          .find((b) =>
            (
              ' ' +
              draft.name
                .toLocaleUpperCase('ru')
                .replace(/[^\p{L}\p{N}]+/gu, ' ') +
              ' '
            ).includes(
              ' ' +
                b.toLocaleUpperCase('ru').replace(/[^\p{L}\p{N}]+/gu, ' ') +
                ' ',
            ),
          )
      : undefined;
  const exactSku = manufacturerSku ?? skuFromName(draft.name);
  const knownBrand =
    draft.brand.trim().toLowerCase() === 'не указан' ? '' : draft.brand.trim();
  const supplierBrand = knownBrand || suggestion || '';
  const modelImages = draft.images.filter((image) =>
    modelPhotos.current.has(image),
  );
  const hasPair =
    draft.images.length >= 2 &&
    draft.images[0] !== draft.images[1] &&
    modelPhotos.current.has(draft.images[0]) ===
      modelPhotos.current.has(draft.images[1]);
  const stockChangedOnServer =
    !!serverVersion &&
    !!editing &&
    (serverVersion.hasSizes !== editing.hasSizes ||
      serverVersion.stockConfirmed !== editing.stockConfirmed ||
      JSON.stringify(serverVersion.stock) !== JSON.stringify(editing.stock));
  const save = async (e: FormEvent, desired?: boolean) => {
    e.preventDefault();
    if (uploading || loading) return;
    if (manufacturerSku?.trim() && !validManufacturerSku(manufacturerSku)) {
      setError(
        'Проверьте артикул производителя в разделе фото или уберите его.',
      );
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
    const { price, oldPrice, sizes, quantity, color, photoAngles, ...rest } =
      draft;
    const publishing = desired ?? editing?.published ?? false;
    const input = {
      ...rest,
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
      ...(photoAngles ||
      (editing as (Product & { photoAngles?: boolean }) | null)?.photoAngles
        ? { photoAngles }
        : {}),
      ...(oldPrice ? { oldPrice: Number(oldPrice) } : {}),
      stock: draftStock,
      published: publishing,
      ...(!stockLocked && (stockTouched || (publishing && !editing?.published))
        ? { stockConfirmed: true }
        : {}),
      ...(editing ? { version: editing.version } : {}),
    };
    const approved =
      canApprove && !removePack ? approvedPreview.current : undefined;
    const pending =
      approved &&
      !draft.spin360 &&
      approved.key === previewKey &&
      approved.pair.every((url) => draft.images.includes(url))
        ? approved
        : undefined;
    let partial = '';
    if (
      await run(
        async () => {
          const saved = await api<Product>(
            `/api/admin/products${editing ? `/${editing.id}` : ''}`,
            {
              method: editing ? 'PUT' : 'POST',
              body: JSON.stringify(input),
            },
          );
          if (canApprove && removePack && saved.illustration360) {
            try {
              await api(
                '/api/admin/products/' +
                  encodeURIComponent(saved.id) +
                  '/illustration',
                {
                  method: 'DELETE',
                  body: JSON.stringify({ version: saved.version }),
                },
              );
            } catch {
              partial =
                'Карточка сохранена, но обзор не удалён. Проверьте текущую версию.';
            }
          }
          if (pending) {
            try {
              const body = new FormData();
              body.set('version', String(saved.version));
              body.set('approved', 'true');
              body.set('front', pending.pair[0]);
              body.set('back', pending.pair[1]);
              pending.frames.forEach((frame, i) =>
                body.append('frames', frame, i + '.webp'),
              );
              await api(
                '/api/admin/products/' +
                  encodeURIComponent(saved.id) +
                  '/illustration',
                { method: 'POST', body },
              );
            } catch (err) {
              partial =
                'Карточка сохранена, но 3D-визуализация не добавлена. ' +
                (err instanceof Error ? err.message : 'Повторите расчёт.');
            }
          }
        },
        desired === true ? 'Товар опубликован' : 'Товар сохранён',
      )
    ) {
      if (partial) {
        setNotice('');
        setError(partial);
        setEditing(undefined);
        return;
      }
      if (pending) setNotice('Товар и 3D-визуализация сохранены.');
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
    if (!files || uploading) return [];
    const generation = editorGeneration.current;
    setUploading(true);
    setError('');
    const selected = Array.from(files);
    const added: string[] = [];
    try {
      if (draft.images.length + selected.length > 8)
        throw new Error('Не более 8 фотографий');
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
    return generation === editorGeneration.current ? added : [];
  };
  const apparel = draft.name + ' ' + draft.category;
  const hasHoodInName = /худи|hood|капюшон/i.test(draft.name);
  const knownProfile = profileFromCategory(draft.category);
  const legacySweatshirt =
    !hasHoodInName && /свитшот|sweatshirt|crewneck/i.test(apparel);
  const shapeProfile =
    knownProfile ?? (legacySweatshirt ? 'sweatshirt' : undefined);
  const stagedProfiles =
    import.meta.env.VITE_ASTRA_LAB_CATEGORY_PROFILES === '1';
  const illustrationEligible =
    IllustrationPilot !== null &&
    previewPolicy(shapeProfile, false, stagedProfiles) === 'approximation' &&
    !(
      hasHoodInName &&
      (shapeProfile === 'sweatshirt' || shapeProfile === 'jacket')
    );
  const canApprove =
    session.role === 'owner' &&
    data.illustrationEnabled === true &&
    import.meta.env.VITE_ASTRA_ILLUSTRATION_PILOT === '1';
  const shoeEligible = IllustrationPilot !== null && knownProfile === 'shoe';
  const exactShoeSku = exactSku;
  const pairIdentity = JSON.stringify([
    editing?.id,
    draft.name,
    draft.brand,
    draft.color,
    draft.category,
    exactSku,
    presentation,
  ]);
  activePhotoIdentity.current = pairIdentity;
  const firstPair: [string, string] | undefined =
    hasPair &&
    draft.images[0] &&
    draft.images[1] &&
    draft.images[0] !== draft.images[1] &&
    draft.images
      .slice(0, 2)
      .every((url) => /^\/(?:uploads|images)\/[a-z\d._-]+$/i.test(url))
      ? [draft.images[0], draft.images[1]]
      : undefined;
  const acceptedPairKey = JSON.stringify([pairIdentity, firstPair]);
  const trustedFirstPair =
    firstPair !== undefined &&
    ((draft.photoAngles &&
      editing?.photoAngles === true &&
      editing.images[0] === firstPair[0] &&
      editing.images[1] === firstPair[1] &&
      editing.name === draft.name &&
      editing.brand === draft.brand &&
      (editing.color ?? '') === draft.color &&
      editing.category === draft.category) ||
      localPairConfirmations.current.has(acceptedPairKey));
  const liveIllustrationLaunch =
    illustrationLaunch?.identity === pairIdentity &&
    illustrationLaunch.pair.every((url) => draft.images.includes(url))
      ? illustrationLaunch
      : undefined;
  const displayedPair = liveIllustrationLaunch?.pair ?? firstPair;
  const previewKey = JSON.stringify([pairIdentity, displayedPair]);
  const cancelAutomaticPhotos = () => {
    autoPhotoAbort.current?.abort();
    autoPhotoAbort.current = null;
    setAutoPhotoRunning(false);
    setUploading(false);
    setIllustrationLaunch(undefined);
    setAutoPhotoNotice('Отменено. Исходные фото не изменились.');
  };
  const findAndProcessPhotos = async () => {
    if (
      (editing !== null &&
        !localSource &&
        !illustrationEligible &&
        !shoeEligible) ||
      uploading ||
      loading ||
      autoPhotoAbort.current
    )
      return;
    if ((illustrationEligible || shoeEligible) && draft.spin360) {
      setIllustrationLaunch(undefined);
      setAutoPhotoNotice(
        'В карточке уже есть настоящая серия 360°. Оставили её без изменений.',
      );
      return;
    }
    if (illustrationEligible && firstPair) {
      if (
        shapeProfile === 'jacket' &&
        !closedJacketConfirmations.current.has(acceptedPairKey)
      ) {
        if (
          !window.confirm(
            'Это короткая симметричная куртка без капюшона? На обоих фото она застёгнута?',
          )
        ) {
          setAutoPhotoNotice('Тип куртки не подтверждён. Оставили фотографии.');
          return;
        }
        closedJacketConfirmations.current.add(acceptedPairKey);
      }

      if (!trustedFirstPair) {
        if (
          !window.confirm(
            'Первое фото — перед, второе — спинка этой же вещи? Исходные фото сохранятся.',
          )
        ) {
          setAutoPhotoNotice(
            'Пара не подтверждена. Исходные фото не изменились.',
          );
          return;
        }
        localPairConfirmations.current.add(acceptedPairKey);
      }
      const decision = chooseChainAction({
        hasRealSpin: false,
        images: draft.images,
        confirmedPair: firstPair,
      });
      if (decision.kind !== 'prepare-pair') return;
      const controller = new AbortController();
      const generation = editorGeneration.current;
      autoPhotoAbort.current = controller;
      setAutoPhotoRunning(true);
      setUploading(true);
      setMayFindReferences(false);
      setPhotoReferences([]);
      setIllustrationLaunch(undefined);
      setAutoPhotoNotice(
        'Подготавливаем свои фото. Поиск в интернете не нужен…',
      );
      try {
        const needsMask = firstPair.some((url) => url.startsWith('/uploads/'));
        const masks = needsMask
          ? await resolvePreviewMaskPair(decision.pair, {
              signal: controller.signal,
              allowProcess: true,
            })
          : undefined;
        if (
          controller.signal.aborted ||
          generation !== editorGeneration.current ||
          activePhotoIdentity.current !== pairIdentity ||
          autoPhotoAbort.current !== controller
        )
          return;
        if (masks === null) {
          setAutoPhotoNotice(
            'Не нашлось двух надёжных масок. Оставили исходные фото.',
          );
          return;
        }
        setIllustrationLaunch({
          identity: pairIdentity,
          id: ++launchSequence.current,
          pair: firstPair,
          evidence: 'seller-confirmed',
          ...(masks ? { masks } : {}),
        });
        setAutoPhotoNotice(
          'Свои фото подготовлены. 3D-визуализация рассчитывается ниже.',
        );
      } catch {
        if (
          !controller.signal.aborted &&
          generation === editorGeneration.current
        )
          setAutoPhotoNotice(
            'Не удалось подготовить маски. Оставили исходные фото.',
          );
      } finally {
        if (autoPhotoAbort.current === controller) {
          autoPhotoAbort.current = null;
          if (generation === editorGeneration.current) {
            setAutoPhotoRunning(false);
            setUploading(false);
          }
        }
      }
      return;
    }
    if (
      illustrationEligible &&
      (draft.images.length >= 2 || (editing !== null && !localSource))
    ) {
      setAutoPhotoNotice(
        'Подтверждённая пара не найдена. Оставили исходные фото.',
      );
      return;
    }
    if (!draft.name.trim() || !draft.color.trim()) {
      setAutoPhotoNotice('Укажите название и цвет.');
      return;
    }
    if (
      shoeEligible &&
      (!localSource ||
        (!!draft.images.length && !modelPhotos.current.has(draft.images[0]))) &&
      supplierBrand
    ) {
      const controller = new AbortController();
      const generation = editorGeneration.current;
      autoPhotoAbort.current = controller;
      setAutoPhotoRunning(true);
      setUploading(true);
      setAutoPhotoNotice('Ищем 360° по артикулу и цвету…');
      try {
        const spin = await fetchShoe(
          {
            ...(exactShoeSku.trim()
              ? { sku: exactShoeSku.trim() }
              : { name: draft.name.trim() }),
            color: draft.color.trim(),
            brand: supplierBrand,
            presentation,
          },
          controller.signal,
          setAutoPhotoNotice,
        );
        if (
          controller.signal.aborted ||
          generation !== editorGeneration.current ||
          activePhotoIdentity.current !== pairIdentity
        )
          return;
        if (spin) {
          previousAutoSpin.current = draft.spin360;
          autoSpinApplied.current = true;
          setDraft((d) => ({
            ...d,
            brand: supplierBrand,
            spin360: spin,
          }));
          setAutoPhotoNotice(
            '360° · Фото модели. Серия добавлена в черновик. Сохраните карточку.',
          );
          return;
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          generation !== editorGeneration.current ||
          activePhotoIdentity.current !== pairIdentity
        )
          return;
        setAutoPhotoNotice('Серия недоступна. Проверяем отдельные фотографии.');
      } finally {
        if (autoPhotoAbort.current === controller) {
          autoPhotoAbort.current = null;
          setAutoPhotoRunning(false);
          setUploading(false);
        }
      }
    }
    if (shoeEligible && draft.images.length >= 8) {
      setAutoPhotoNotice('Точная серия не найдена. Галерея заполнена.');
      return;
    }
    if (
      modelImages.length &&
      !(data.supplierCatalog && exactSku && !draft.spin360)
    ) {
      setAutoPhotoNotice(
        'В галерее уже есть фото модели. Уберите их перед повторным поиском.',
      );
      return;
    }
    if (exactSku && !validManufacturerSku(exactSku)) {
      setAutoPhotoNotice('Проверьте артикул на бирке производителя.');
      return;
    }
    if (data.supplierCatalog && exactSku && !supplierBrand) {
      setAutoPhotoNotice('Укажите бренд для сверки артикула и цвета.');
      return;
    }
    if (
      localSource &&
      (!draft.images.length || modelPhotos.current.has(draft.images[0]))
    ) {
      setAutoPhotoNotice(
        'Сначала добавьте фото именно этой вещи. Снимки поставщика можно приложить только дополнительно.',
      );
      return;
    }
    if (localSource && editing) {
      const firstPhoto = editing.id + ':' + draft.images[0];
      if (!acceptedSabyReferencePhotos.current.has(firstPhoto)) {
        if (
          !window.confirm(
            'Первое фото показывает именно продаваемую вещь? Найденные фото дополнят галерею, но не подтверждают её состояние.',
          )
        )
          return;
        acceptedSabyReferencePhotos.current.add(firstPhoto);
      }
    }
    const controller = new AbortController();
    const generation = editorGeneration.current;
    autoPhotoAbort.current = controller;
    setUploading(true);
    setAutoPhotoRunning(true);
    setMayFindReferences(false);
    setPhotoReferences([]);
    setIllustrationLaunch(undefined);
    setAutoPhotoNotice('Ищем и обрабатываем фото…');
    setError('');
    const apply = (result: AutoPhotoResult, rateLimited = false) => {
      if (
        controller.signal.aborted ||
        generation !== editorGeneration.current ||
        (illustrationEligible && activePhotoIdentity.current !== pairIdentity)
      )
        return;
      if (result.added > 0) {
        for (const url of result.images.slice(draft.images.length)) {
          autoPhotoUrls.current.add(url);
          modelPhotos.current.add(url);
        }
        setDraft((current) => ({
          ...current,
          brand:
            suggestion &&
            (!current.brand.trim() || current.brand === 'Не указан')
              ? suggestion
              : current.brand,
          images: result.images,
          photoAngles: current.photoAngles || result.photoAngles === true,
        }));
        const illustration =
          illustrationEligible &&
          shapeProfile === 'sweatshirt' &&
          !rateLimited &&
          result.previewPair;
        if (illustration) {
          setIllustrationLaunch({
            identity: JSON.stringify([
              editing?.id,
              draft.name,
              suggestion && (!draft.brand.trim() || draft.brand === 'Не указан')
                ? suggestion
                : draft.brand,
              draft.color,
              draft.category,
              exactSku,
              presentation,
            ]),
            id: ++launchSequence.current,
            pair: illustration,
            masks: illustration,
            evidence: 'exact-match-front-back',
          });
        }
        setAutoPhotoNotice(
          `В черновике: ${result.added}. Обработано: ${result.processed}.` +
            (illustration
              ? ' Ниже рассчитывается 3D-визуализация модели.'
              : illustrationEligible
                ? ' Для автоматического обзора нужна точная пара переда и спинки.'
                : '') +
            (result.originals
              ? ` Оригиналов сохранено: ${result.originals}.`
              : '') +
            (rateLimited
              ? ' Достигнут лимит обработки.'
              : result.status === 'incomplete'
                ? ' Не все ракурсы найдены или обработаны.'
                : ''),
        );
      } else {
        setAutoPhotoNotice(result.warnings[0] ?? 'Фото не добавлены.');
        setMayFindReferences(result.referencesAvailable === true);
      }
    };
    try {
      const signal = controller.signal;
      const supplier =
        data.supplierCatalog && exactSku && supplierBrand
          ? await supplierMedia(exactSku, draft.color, supplierBrand, signal)
          : undefined;
      // Do not silently relax an exact variant lookup to a title-only match.
      if (supplier && supplier.state !== 'ready') {
        setAutoPhotoNotice(
          'В каталоге поставщика нет точного совпадения. Текущие фото сохранены.',
        );
        setMayFindReferences(true);
        return;
      }
      const canAddPhotos = !modelImages.length && draft.images.length < 8;
      if (canAddPhotos && (!supplier || supplier.photos?.length)) {
        const result = await prepareAutoProductPhotos(
          {
            name: draft.name,
            color: draft.color,
            ...(exactSku ? { sku: exactSku } : {}),
            ...(knownBrand ? { brand: knownBrand } : {}),
          },
          { signal, existing: draft.images, approved: supplier?.photos },
        );
        apply(result);
        if (!result.images.length && supplier?.frames?.length) {
          setAutoPhotoNotice(
            'Найдена серия 360°. Добавьте главное фото и повторите поиск.',
          );
          return;
        }
      } else if (!draft.images.length) {
        setAutoPhotoNotice(
          'Найдена серия 360°. Добавьте главное фото и повторите поиск.',
        );
        return;
      } else if (!supplier?.frames?.length || draft.spin360) {
        setAutoPhotoNotice('Новых материалов нет. Галерея сохранена.');
        return;
      }
      if (
        !shoeEligible &&
        supplier?.frames?.length &&
        !draft.spin360 &&
        !signal.aborted
      ) {
        const files = await supplierFrames(
          supplier.frames,
          signal,
          setAutoPhotoNotice,
        );
        const series = await uploadSpin(files, signal, setAutoPhotoNotice);
        if (signal.aborted || generation !== editorGeneration.current) return;
        autoSpinApplied.current = true;
        previousAutoSpin.current = null;
        setDraft((current) => ({
          ...current,
          spin360: { ...series, modelOnly: true },
        }));
        setAutoPhotoNotice(
          'Серия 360° модели добавлена в черновик. Проверьте фото перед сохранением.',
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof PhotoPreparationRateLimited)
          apply(error.partial, true);
        else
          setAutoPhotoNotice(
            error instanceof Error
              ? error.message
              : 'Не удалось подготовить фото.',
          );
      }
    } finally {
      if (autoPhotoAbort.current === controller) {
        autoPhotoAbort.current = null;
        if (generation === editorGeneration.current) {
          setAutoPhotoRunning(false);
          setUploading(false);
        }
      }
    }
  };
  const lookupReferenceLinks = async () => {
    if (uploading || loading || autoPhotoAbort.current) return;
    if (!draft.name.trim() || !draft.color.trim()) {
      setAutoPhotoNotice('Укажите название и цвет.');
      return;
    }
    const controller = new AbortController();
    const generation = editorGeneration.current;
    autoPhotoAbort.current = controller;
    setAutoPhotoRunning(true);
    setPhotoReferences([]);
    setAutoPhotoNotice('Ищем ссылки…');
    try {
      const links = await findPhotoReferenceLinks(
        {
          name: draft.name,
          color: draft.color,
          sku: exactSku,
          brand: knownBrand,
        },
        controller.signal,
      );
      if (controller.signal.aborted || generation !== editorGeneration.current)
        return;
      setPhotoReferences(links);
      setAutoPhotoNotice(
        links.length
          ? 'Найдены справочные ссылки. Фото не добавлены.'
          : 'Точных ссылок не найдено. Можно загрузить фото из галереи.',
      );
    } catch (error) {
      if (!controller.signal.aborted && generation === editorGeneration.current)
        setAutoPhotoNotice(
          error instanceof Error ? error.message : 'Поиск ссылок недоступен.',
        );
    } finally {
      if (autoPhotoAbort.current === controller) autoPhotoAbort.current = null;
      if (!controller.signal.aborted && generation === editorGeneration.current)
        setAutoPhotoRunning(false);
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
    const savedPhotos = modelImages.filter(
      (url) => !autoPhotoUrls.current.has(url),
    );
    const savedSpin =
      !autoSpinApplied.current &&
      (draft.spin360?.modelPhoto || draft.spin360?.modelOnly);
    const changingVariant =
      differs &&
      (field !== 'name' ||
        !exactSku ||
        (manufacturerSku === undefined && skuFromName(value) !== exactSku));
    if (changingVariant && (savedPhotos.length || savedSpin)) {
      if (
        !window.confirm(
          'При смене модели или цвета нужно убрать прежние материалы поставщика. Убрать их из черновика?',
        )
      )
        return;
      for (const url of savedPhotos) autoPhotoUrls.current.add(url);
      if (savedSpin) {
        autoSpinApplied.current = true;
        previousAutoSpin.current = null;
      }
    }
    if (field === 'manufacturerSku') setManufacturerSku(value);
    if (differs) setIllustrationLaunch(undefined);
    setPhotoReferences([]);
    setMayFindReferences(false);
    const changed =
      (autoPhotoUrls.current.size > 0 || autoSpinApplied.current) && differs;
    const disqualified = changed ? new Set(autoPhotoUrls.current) : null;
    const disqualifiedSpin = changed && autoSpinApplied.current;
    const preservedSpin =
      changingVariant &&
      (previousAutoSpin.current?.modelPhoto ||
        previousAutoSpin.current?.modelOnly)
        ? null
        : previousAutoSpin.current;
    if (disqualifiedSpin) {
      autoSpinApplied.current = false;
      previousAutoSpin.current = null;
    }
    if (disqualified) {
      for (const url of disqualified) modelPhotos.current.delete(url);
      autoPhotoUrls.current.clear();
      setAutoPhotoNotice(
        disqualifiedSpin
          ? 'Данные модели изменились. Найденная серия и новые фото сняты.'
          : 'Данные модели изменились. Найденные фото убраны из черновика.',
      );
    }
    setDraft((current) => ({
      ...current,
      ...(field === 'manufacturerSku' ? {} : { [field]: value }),
      images: disqualified
        ? current.images.filter((url) => !disqualified.has(url))
        : current.images,
      photoAngles:
        current.photoAngles &&
        !current.images.slice(0, 2).some((url) => disqualified?.has(url)),
      spin360: disqualifiedSpin ? preservedSpin : current.spin360,
    }));
  };
  const retainAutoPhotoSource = (previous: string, next: string) => {
    if (modelPhotos.current.delete(previous)) modelPhotos.current.add(next);
    if (autoPhotoUrls.current.delete(previous)) autoPhotoUrls.current.add(next);
  };
  const priceControl = (p: Product) =>
    data.sources?.[p.id] ? (
      <p className="notice">
        {data.sources[p.id].localStock
          ? 'Цена из СБИС'
          : 'Цена и остатки из СБИС'}
        {data.sources[p.id].issue ? ` · ${data.sources[p.id].issue}` : ''}
      </p>
    ) : (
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
  const candidates = scoped.filter(
    (p) =>
      normalizeSearch(`${p.name} ${p.sku} ${p.brand}`).includes(
        normalizeSearch(search),
      ) && categoryMatch(p),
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
  const unpublished = active.filter((p) => !p.published);
  const reviewSet = list.filter((p) => !p.archivedAt && !p.isDemo);
  const reviewProblem = (p: Product) =>
    data.sources?.[p.id]?.archived ? 'исключён из СБИС' : publicationIssue(p);
  const reviewReady = reviewSet.filter(
    (p) => !p.published && !reviewProblem(p),
  ).length;
  const reviewNeedsWork = reviewSet.filter((p) => reviewProblem(p)).length;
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
  ) => {
    if (!products.length) return;
    setBulkTarget({
      action,
      label,
      scope,
      value,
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
        }),
      });
      message = `${target.action === 'publish' ? 'Опубликовано' : target.action === 'delete' ? 'Перенесено в архив' : 'Обновлено'}: ${result.done}`;
      const skipped = Object.entries(result.skipped);
      if (skipped.length)
        message +=
          '. Пропущено: ' +
          skipped.map(([reason, count]) => `${reason} — ${count}`).join(', ');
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
      {previewPhoto && (
        <EditorPhotoPreview
          {...previewPhoto}
          onClose={() => setPreviewPhoto(null)}
        />
      )}
      {processingPhoto && (
        <PhotoProcessor
          image={processingPhoto.image}
          onClose={() => setProcessingPhoto(null)}
          onApply={(url) => {
            retainAutoPhotoSource(processingPhoto.image, url);
            setDraft((d) => ({
              ...d,
              images: d.images.map((image, index) =>
                index === processingPhoto.index ? url : image,
              ),
            }));
          }}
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
            disabled={uploading || loading}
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
                'Справочники',
                ...(owner
                  ? ['Настройки', 'Интеграции', 'Аналитика', 'Доступ']
                  : []),
              ].map((t) => (
                <button
                  key={t}
                  className={tab === t ? 'selected' : ''}
                  onClick={() => {
                    setTab(t);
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
                      'spin360',
                      'photoAngles',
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
                disabled={uploading}
                onClick={() => open(serverVersion)}
              >
                Загрузить версию сервера
              </button>
              <button
                type="button"
                disabled={uploading}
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
          {suggestion && editing !== null && (
            <button
              type="button"
              disabled={uploading || autoPhotoRunning}
              onClick={() => changePhotoIdentity('brand', suggestion)}
            >
              Подставить бренд {suggestion}
            </button>
          )}
          <label>
            Название
            <input
              required
              disabled={autoPhotoRunning || uploading}
              maxLength={180}
              value={draft.name}
              onChange={(e) => changePhotoIdentity('name', e.target.value)}
            />
          </label>
          <label>
            Цвет
            <input
              maxLength={36}
              disabled={autoPhotoRunning || uploading}
              value={draft.color}
              onChange={(event) =>
                changePhotoIdentity('color', event.target.value)
              }
            />
          </label>
          {(illustrationEligible ||
            shoeEligible ||
            editing === null ||
            localSource) && (
            <>
              {data.supplierCatalog && (
                <label>
                  Артикул производителя
                  <input
                    maxLength={64}
                    disabled={uploading || autoPhotoRunning}
                    value={exactSku}
                    onChange={(event) =>
                      changePhotoIdentity('manufacturerSku', event.target.value)
                    }
                  />
                </label>
              )}
              <button
                type="button"
                className="primary admin-find-process-photo"
                aria-disabled={
                  uploading ||
                  loading ||
                  autoPhotoRunning ||
                  (!illustrationEligible &&
                    !shoeEligible &&
                    draft.images.length >= 8 &&
                    !(data.supplierCatalog && exactSku && !draft.spin360))
                }
                aria-describedby="photo-search-feedback"
                onClick={() => {
                  if (
                    !uploading &&
                    !loading &&
                    !autoPhotoRunning &&
                    (illustrationEligible ||
                      shoeEligible ||
                      draft.images.length < 8 ||
                      (data.supplierCatalog && exactSku && !draft.spin360))
                  )
                    void findAndProcessPhotos();
                }}
              >
                Найти и обработать
              </button>
              <p
                id="photo-search-feedback"
                className="admin-media-feedback"
                role="status"
                aria-atomic="true"
              >
                {autoPhotoNotice}
              </p>
              {autoPhotoRunning && (
                <button type="button" onClick={cancelAutomaticPhotos}>
                  Отменить обработку
                </button>
              )}
              {mayFindReferences && (
                <button
                  type="button"
                  aria-disabled={autoPhotoRunning || uploading}
                  onClick={() => void lookupReferenceLinks()}
                >
                  Найти ссылки
                </button>
              )}
              {photoReferences.length > 0 && (
                <ul aria-label="Справочные ссылки на товар">
                  {photoReferences.map(({ role, sourceUrl }) => (
                    <li key={sourceUrl}>
                      <a
                        href={sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {role === 'front'
                          ? 'Спереди'
                          : role === 'back'
                            ? 'Сзади'
                            : 'Деталь'}{' '}
                        · {new URL(sourceUrl).hostname}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="admin-gallery-picker">
            <button
              type="button"
              className="upload-label admin-upload-gallery"
              disabled={uploading}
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
              disabled={uploading}
              tabIndex={-1}
              onChange={(e) => {
                void upload(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
          {uploading && !autoPhotoRunning && (
            <p role="status">Обрабатываем фотографии…</p>
          )}
          <EditorPhotoBatchButton
            key={editing?.id ?? 'new'}
            images={draft.images}
            disabled={uploading}
            onApply={(updates) => {
              for (const { source, url } of updates)
                retainAutoPhotoSource(source, url);
              const replacements = new Map(
                updates.map(({ source, url }) => [source, url]),
              );
              setDraft((current) => ({
                ...current,
                images: current.images.map(
                  (image) => replacements.get(image) ?? image,
                ),
              }));
            }}
          />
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
                    <span className="admin-photo-zoom">
                      <Maximize2 size={15} aria-hidden="true" />
                    </span>
                  </button>
                  <button
                    className="admin-photo-remove"
                    type="button"
                    disabled={uploading}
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
                        setAutoPhotoNotice(
                          'Сначала уберите дополнительные фото модели, чтобы они не стали главными.',
                        );
                        setError('Первым оставьте фото продаваемой вещи.');
                        return;
                      }
                      modelPhotos.current.delete(image);
                      autoPhotoUrls.current.delete(image);
                      setDraft((d) => ({
                        ...d,
                        images: d.images.filter((url) => url !== image),
                        photoAngles: index >= 2 && d.photoAngles,
                      }));
                    }}
                  >
                    <span aria-hidden="true">
                      <X size={15} strokeWidth={2.25} />
                    </span>
                  </button>
                </div>
                {modelPhotos.current.has(image) && <small>Фото модели</small>}
                {/-a[1-5]\.webp$/.test(image) && (
                  <button
                    type="button"
                    className="admin-photo-process"
                    disabled={uploading}
                    onClick={() => setProcessingPhoto({ image, index })}
                    aria-label={`Исправить маску фото ${index + 1}`}
                  >
                    Исправить маску
                  </button>
                )}
              </div>
            ))}
          </div>
          {hasPair && !draft.spin360 && (
            <label className="check admin-photo-angles">
              <input
                type="checkbox"
                checked={draft.photoAngles}
                disabled={loading || uploading}
                onChange={(event) => {
                  if (event.target.checked && firstPair)
                    localPairConfirmations.current.add(acceptedPairKey);
                  else {
                    localPairConfirmations.current.delete(acceptedPairKey);
                    setIllustrationLaunch(undefined);
                  }
                  setDraft({ ...draft, photoAngles: event.target.checked });
                }}
              />
              Ракурсы · первые два фото — перед и спинка
            </label>
          )}
          {session.role === 'owner' &&
            data.illustrationEnabled &&
            editing?.illustration360 &&
            !draft.spin360 &&
            !removePack && (
              <SavedIllustration
                key={editing.id + ':' + editing.version}
                id={editing.id}
              />
            )}
          {canApprove && editing?.illustration360 && !draft.spin360 && (
            <label className="check">
              <input
                type="checkbox"
                checked={removePack}
                onChange={(e) => setRemovePack(e.target.checked)}
              />
              Убрать сохранённую 3D-визуализацию при сохранении
            </label>
          )}
          {!removePack &&
            IllustrationPilot &&
            illustrationEligible &&
            !draft.spin360 &&
            displayedPair && (
              <Suspense fallback={null}>
                <IllustrationPilot
                  key={previewKey}
                  onApproved={
                    canApprove
                      ? (frames) => {
                          approvedPreview.current = frames
                            ? { frames, key: previewKey, pair: displayedPair }
                            : undefined;
                        }
                      : undefined
                  }
                  pair={displayedPair}
                  profile={shapeProfile}
                  confirmClosedJacket={closedJacketConfirmations.current.has(
                    acceptedPairKey,
                  )}
                  trusted={trustedFirstPair || !!liveIllustrationLaunch}
                  launchRequest={liveIllustrationLaunch}
                />
              </Suspense>
            )}
          <Spin360Editor
            key={'spin-' + (editing?.id ?? 'new')}
            shoe={
              shoeEligible
                ? {
                    sku: exactShoeSku,
                    presentation,
                    setPresentation,
                    find: findAndProcessPhotos,
                  }
                : undefined
            }
            value={draft.spin360}
            disabled={loading || uploading}
            productBrand={data.supplierCatalog ? supplierBrand : knownBrand}
            skuShown={
              !!data.supplierCatalog && (editing === null || !!localSource)
            }
            exactSku={exactSku}
            onSkuChange={(value) =>
              changePhotoIdentity('manufacturerSku', value)
            }
            productColor={draft.color}
            onChange={(spin360, source) => {
              if (source === 'internet' && !autoSpinApplied.current)
                previousAutoSpin.current = draft.spin360;
              if (source !== 'internet') previousAutoSpin.current = null;
              autoSpinApplied.current = source === 'internet';
              setDraft((current) => ({ ...current, spin360 }));
            }}
            onUploadingChange={setUploading}
          />
          <div className="row">
            <label>
              Бренд
              <input
                required
                list="brands"
                maxLength={80}
                disabled={uploading || autoPhotoRunning}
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
              disabled={autoPhotoRunning}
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
              onChange={(e) => changePhotoIdentity('category', e.target.value)}
            />
            {publicationFeedback && categoryMissing && (
              <span id="editor-category-feedback">
                Выберите категорию для публикации.
              </span>
            )}
            <datalist id="categories">
              {data.categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <div className="row">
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
              <h3>Размеры и остатки</h3>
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
          <label className="check">
            <input
              type="checkbox"
              checked={draft.isDemo}
              onChange={(e) => setDraft({ ...draft, isDemo: e.target.checked })}
            />
            Демонстрационный товар
          </label>
          {reviewActive && (
            <div className="row">
              <button
                type="submit"
                className="primary"
                data-publish="yes"
                formNoValidate
                disabled={loading || uploading}
              >
                Опубликовать и дальше
              </button>
              <button
                type="button"
                disabled={loading || uploading}
                onClick={() => advance(queue, queueIndex + 1)}
              >
                Пропустить
              </button>
              <button
                type="submit"
                data-publish="no"
                disabled={loading || uploading}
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
                disabled={loading || uploading}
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
                  disabled={loading || uploading}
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
              <div className="row">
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
                      aria-pressed={publication === value}
                      onClick={() => {
                        setPublication((current) =>
                          current === value ? '' : value,
                        );
                        resetSelection();
                      }}
                    >
                      {name}
                      <span aria-hidden="true">{count}</span>
                    </button>
                  ))}
              </div>
              {tab === 'Товары' && (
                <div className="admin-bulk">
                  <button
                    type="button"
                    aria-pressed={archiveOnly}
                    onClick={() => {
                      setArchive(!archiveOnly);
                      setCategory('');
                      setPublication('');
                      setPhotoFilter('all');
                      setSelecting(false);
                      resetSelection();
                    }}
                  >
                    {archiveOnly ? 'Назад к товарам' : 'Открыть архив'}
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
                          disabled={loading || !reviewSet.length}
                          aria-expanded={reviewSummary}
                          aria-controls="admin-review-summary"
                          onClick={() => setReviewSummary((value) => !value)}
                        >
                          {reviewSummary
                            ? 'Закрыть проверку'
                            : 'Проверить ассортимент'}
                        </button>
                      )}
                      {reviewSummary && publication !== 'archive' && (
                        <section
                          id="admin-review-summary"
                          className="admin-card"
                          aria-label="Сводка проверки ассортимента"
                        >
                          <p>
                            В списке: {reviewSet.length}. Готовы к публикации:{' '}
                            {reviewReady}. Требуют проверки: {reviewNeedsWork}.
                          </p>
                          <p>Выберите товар кнопкой «Проверить».</p>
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
                      <button className="primary" onClick={() => open()}>
                        Добавить товар
                      </button>
                      <div className="admin-bulk-grid">
                        <button
                          disabled={loading || !list.length || archiveOnly}
                          onClick={() => {
                            resetSelection();
                            setSelecting(true);
                          }}
                        >
                          Выбрать товары
                        </button>
                        <button
                          disabled={loading || !unpublished.length}
                          onClick={() =>
                            prepareBulk(
                              'publish',
                              unpublished,
                              'все черновики без учёта фильтров',
                            )
                          }
                        >
                          Опубликовать все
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
                  {bulkTarget && (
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
                            'Без фото, категории или подтверждённого наличия товары останутся скрытыми.')}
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
                        background: 'white',
                        borderRadius: 4,
                      }}
                      src={p.images[0]}
                      alt={p.name}
                    />
                    <div>
                      <h3>{p.name}</h3>
                      <p>
                        {p.sku} · {money(p.price)}
                        {p.images.some((image) =>
                          data.photoWarnings?.[image]?.some(
                            (w) => w !== 'interior_repaired',
                          ),
                        ) && (
                          <span className="photo-warning">
                            Проверить маску фото
                          </span>
                        )}
                        <br />
                        {p.published ? 'Опубликован' : 'Скрыт'} ·{' '}
                        {p.isDemo
                          ? 'Демо'
                          : data.sources?.[p.id]
                            ? 'СБИС'
                            : 'Вручную'}
                        {!p.images.length && ' · Без фото'}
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
                          reviewSummary && !p.isDemo
                            ? startReview(reviewSet, p.id)
                            : open(p)
                        }
                      >
                        {reviewSummary && !p.isDemo
                          ? 'Проверить'
                          : 'Редактировать'}
                      </button>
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
                          <button
                            disabled={loading}
                            onClick={() => toggleProductPublication(p)}
                          >
                            {p.published ? 'Скрыть' : 'Опубликовать'}
                          </button>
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
              <PhotoBatch
                products={data.products}
                onChanged={() => void load()}
              />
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
