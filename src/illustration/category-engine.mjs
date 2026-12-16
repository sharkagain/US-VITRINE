import { buildRaisedHoodie } from './hoodie-profile.mjs';
import { buildJacket } from './jacket-profile.mjs';
import { buildTShirt } from './tee-profile.mjs';
import {
  buildPreviewModel,
  probablyRepeatedView,
  textureOverlap,
} from './preview-model.mjs';

export function buildCategoryModel(
  profile,
  front,
  back,
  size = 640,
  attestation,
) {
  if (profile === 'sweatshirt') return buildPreviewModel(front, back, size);
  if (!['tshirt', 'hoodie', 'jacket'].includes(profile))
    throw Error(
      'Для этой категории нужна настоящая серия. Оставили фотографии.',
    );
  if (textureOverlap(front, back) < 0.7 || probablyRepeatedView(front, back))
    throw Error(
      'Не удалось подтвердить, что это два разных ракурса одной вещи.',
    );
  if (profile === 'tshirt') return buildTShirt(front, back, size);
  if (profile === 'hoodie') return buildRaisedHoodie(front, back, size);
  return buildJacket(front, back, size, attestation);
}
