export const shapeProfiles = [
  'sweatshirt',
  'tshirt',
  'hoodie',
  'jacket',
  'shoe',
];

/** Do not guess from a model name when its category is missing or ambiguous. */
export function profileFromCategory(category) {
  const clean = (category || '').trim().toLowerCase().replaceAll('ё', 'е');
  if (/^(свитшот(?:ы)?|sweatshirts?|crewnecks?)$/u.test(clean))
    return 'sweatshirt';
  if (/^(футболк[аи]|t[- ]?shirts?|tees?)$/u.test(clean)) return 'tshirt';
  if (/^(худи|hoodies|hoodie|толстовк[аи] с капюшоном)$/u.test(clean))
    return 'hoodie';
  if (/^(куртк[аи]|jackets?)$/u.test(clean)) return 'jacket';
  if (
    /^(обувь|кроссовки|кеды|ботинки|сапоги|shoes|sneakers|boots)$/u.test(clean)
  )
    return 'shoe';
  return undefined;
}

export function previewPolicy(
  profile,
  realSeriesReady,
  pilotCategories = false,
) {
  if (realSeriesReady) return 'real-series';
  if (profile === 'sweatshirt') return 'approximation';
  if (pilotCategories && ['tshirt', 'hoodie', 'jacket'].includes(profile))
    return 'approximation';
  return 'photos';
}
