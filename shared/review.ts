import { publicationIssue } from './publication';
import { categoryRequiresSizes, reviewName } from './merchandise';
import type { Product } from './types';
export function manualPublicationAdvisory(
  p: Product,
  source?: { issue: string | null } | null,
) {
  if (reviewName(p.name) === 'сверить модель') return 'сверить модель';
  if (source?.issue === 'ml_mask_review') return 'проверить фото';
  return '';
}

// Readiness for an explicit human publication, not Saby automation.
export function readyIssue(
  p: Product,
  source?: {
    archived: number;
    issue: string | null;
    localStock?: boolean;
  } | null,
) {
  if (p.archivedAt || source?.archived) return 'исключён из ассортимента';
  if (p.isDemo) return 'демо';
  if (!p.name.trim()) return 'нет названия';
  const problem = reviewName(p.name);
  if (problem && problem !== 'сверить модель') return problem;
  if (!p.images.length) return 'без фото';
  if (p.modelImages?.includes(p.images[0])) return 'нужно фото вещи';
  if (source?.localStock && p.stockConfirmed !== true)
    return 'наличие не подтверждено';
  if (
    source?.issue &&
    !['photos_missing', 'category_unresolved', 'ml_mask_review'].includes(
      source.issue,
    )
  ) {
    if (source.issue === 'price_review') return 'сверить цену';
    if (source.issue.startsWith('ml_') || source.issue === 'photos_pending')
      return 'проверить фото';
    return 'сверить данные СБИС';
  }
  if (
    p.oldPrice !== undefined &&
    (!Number.isFinite(p.oldPrice) || p.oldPrice <= p.price)
  )
    return 'проверить скидку';
  if (categoryRequiresSizes(p.category) && !p.hasSizes)
    return 'указать размеры';
  if (p.hasSizes && !p.sizes.some((s) => s.trim() && p.stock[s] > 0))
    return 'нет размера в наличии';
  return publicationIssue(p);
}
