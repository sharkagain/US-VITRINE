import { withoutInternalArticle } from '../shared/media-identity';
export { withoutInternalArticle };
type Role = 'front' | 'back' | 'detail';
type LicensedResult = { title: string; sourceUrl: string; importUrl?: string };
type Group = { role: Role; results: readonly LicensedResult[] };
export type AutoCandidate = {
  role: Role;
  title: string;
  importUrl: string;
  sourceUrl: string;
};
export type AutomaticSearch = {
  state: 'ready' | 'disabled' | 'needs-color' | 'no-confident-match';
  candidates: AutoCandidate[];
  partial: boolean;
  reason?:
    | 'not-configured'
    | 'auto-import-off'
    | 'no-approved-hosts'
    | 'color-required'
    | 'model-too-vague'
    | 'front-not-confirmed'
    | 'some-roles-unconfirmed';
};

function normal(value: string) {
  return withoutInternalArticle(value)
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}
function hasPhrase(value: string, token: string) {
  return (' ' + value + ' ').includes(' ' + token + ' ');
}

const generic = new Set(
  'stone island cp c p company nike adidas supreme moncler jacket coat parka shell overshirt shirt tee t sweatshirt hoodie sweater knit cotton wool nylon fleece polo vest gilet cap hat shoes sneakers bag trousers pants jeans black white navy gray grey green blue brown red pink orange burgundy cream beige classic new zip fastener baseball cashmere leather suede polyester rayon silk logo standard original casual sportswear insulated men mens male women womens ladies размер куртка пальто парка худи свитшот кофта рубашка футболка свитер жилет кроссовки ботинки сумка брюки джинсы мужской женский черный белый синий серый зеленый красный бежевый'.split(
    ' ',
  ),
);

const recognizableBrand =
  /(?:^| )(?:stone island|c p company|cp company|c pcompany|nike|adidas|the north face|north face|ralph lauren|loro piana|moncler|supreme|arc teryx|arcteryx|prada|gucci)(?= |$)/u;

export function specificPhotoModel(name: string) {
  const cleaned = withoutInternalArticle(name);
  // A published model code is a strong discriminator, unlike brand + garment.
  const codes = cleaned.match(/\b[a-z]*\d[a-z\d/-]*\b/gi) ?? [];
  if (
    codes.some(
      (code) =>
        code.length >= 5 &&
        /[a-z]/i.test(code) &&
        /\d.*\d/.test(code) &&
        !/^(?:19|20)\d{2}(?:ss|aw|fw)?$/i.test(code),
    )
  )
    return true;
  const title = normal(cleaned);
  const known = recognizableBrand.test(title);
  const distinct = title
    .replace(recognizableBrand, ' ')
    .split(' ')
    .filter(
      (token) =>
        token.length >= 3 && !generic.has(token) && !/^\d+$/.test(token),
    );
  return new Set(distinct).size >= (known ? 2 : 3);
}

const colors = [
  ['black', 'черный'],
  ['white', 'белый'],
  ['off white', 'молочный'],
  ['cream', 'кремовый'],
  ['gray', 'grey', 'серый'],
  ['light gray', 'light grey', 'светло серый'],
  ['dark gray', 'dark grey', 'темно серый'],
  ['charcoal', 'антрацит', 'графит'],
  ['blue', 'синий'],
  ['navy blue', 'navy', 'темно синий'],
  ['light blue', 'голубой', 'светло синий'],
  ['green', 'зеленый'],
  ['dark green', 'темно зеленый'],
  ['olive', 'оливковый'],
  ['khaki', 'хаки'],
  ['brown', 'коричневый'],
  ['beige', 'бежевый'],
  ['red', 'красный'],
  ['burgundy', 'бордовый'],
  ['pink', 'розовый'],
  ['orange', 'оранжевый'],
  ['yellow', 'желтый'],
  ['purple', 'фиолетовый'],
];
function exactColor(title: string, rawColor: string) {
  const color = normal(rawColor);
  const known = colors.findIndex((aliases) => aliases.includes(color));
  // Match longer shades first, so a "dark gray" hit isn't also a "gray" hit.
  const aliases = colors
    .flatMap((terms, group) => terms.map((term) => ({ term, group })))
    .sort((a, b) => b.term.length - a.term.length);
  const found = new Set<number>();
  let remaining = ' ' + title + ' ';
  for (const { term, group } of aliases) {
    if (!remaining.includes(' ' + term + ' ')) continue;
    remaining = remaining.replaceAll(' ' + term + ' ', '  ');
    found.add(group);
  }
  if (known >= 0) return found.size === 1 && found.has(known);
  // An exact manufacturer color name/code is accepted only with no other recognized colors.
  return Boolean(color && hasPhrase(title, color) && found.size === 0);
}

const viewWords: Record<Role, RegExp> = {
  front: /\bfront (?:view|angle|photo|image)\b|\bfront$|(?:^| )спереди(?: |$)/u,
  back: /\b(?:back|rear) (?:view|angle|photo|image)\b|\b(?:back|rear)$|(?:^| )сзади(?: |$)/u,
  detail:
    /\b(?:badge|patch|lens|goggle|goggles|zipper|close up|detail)\b|(?:^| )(патч|линза|молния|деталь)(?: |$)/u,
};
const detailEvidence = {
  sleeveBadge:
    /\b(?:sleeve|arm) (?:badge|patch)\b|\b(?:badge|patch) (?:on (?:the )?)?(?:sleeve|arm)\b|(?:^| )патч на рукаве(?: |$)/u,
  lens: /\b(?:lens|goggle|goggles)\b|(?:^| )линза(?: |$)/u,
  zipper: /\b(?:zipper|zip pull)\b|(?:^| )молния(?: |$)/u,
};
export function matchesIdentity(
  title: string,
  identity: { sku?: string; brand?: string },
) {
  const cleaned = normal(title);
  const sku = normal(identity.sku ?? '');
  const brand = normal(identity.brand ?? '');
  return (
    (!sku || hasPhrase(cleaned, sku)) && (!brand || hasPhrase(cleaned, brand))
  );
}
function specificDetail(name: string, title: string) {
  if (
    /\b(?:inside|inner|interior|care label|size tag)\b|(?:^| )(?:внутри|внутренний|этикетка)(?: |$)/u.test(
      title,
    )
  )
    return false;
  const type = /\bstone island\b/u.test(name)
    ? 'sleeveBadge'
    : /\b(?:c p company|cp company)\b/u.test(name)
      ? 'lens'
      : 'zipper';
  return detailEvidence[type].test(title);
}
function deduplicationKey(original: string) {
  const url = new URL(original);
  return url.origin + url.pathname;
}

function matchesPhotoView(
  title: string,
  model: string,
  color: string,
  role: Role,
) {
  const viewText = (' ' + title + ' ')
    .replaceAll(' ' + model + ' ', '  ')
    .trim();
  return (
    hasPhrase(title, model) &&
    exactColor(title, color) &&
    viewWords[role].test(viewText) &&
    (role !== 'detail' || specificDetail(model, viewText)) &&
    !Object.entries(viewWords).some(
      ([candidate, matches]) => candidate !== role && matches.test(viewText),
    )
  );
}

export function matchPhotoReferenceLinks(
  name: string,
  color: string,
  groups: readonly Group[],
) {
  const model = normal(name);
  const links: { role: Role; sourceUrl: string; title: string }[] = [];
  const used = new Set<string>();
  for (const group of groups) {
    for (const item of group.results) {
      const sourceUrl = deduplicationKey(item.sourceUrl);
      if (
        used.has(sourceUrl) ||
        !matchesPhotoView(normal(item.title), model, color, group.role)
      )
        continue;
      used.add(sourceUrl);
      links.push({ role: group.role, sourceUrl, title: item.title });
      break;
    }
  }
  return links;
}

export function matchAutomaticPhotos(
  name: string,
  color: string,
  groups: readonly Group[],
): AutomaticSearch {
  const model = normal(name);
  const candidates: AutoCandidate[] = [];
  const used = new Set<string>();
  for (const group of groups) {
    const found = group.results.find((result) => {
      if (!result.importUrl || used.has(deduplicationKey(result.importUrl)))
        return false;
      return matchesPhotoView(normal(result.title), model, color, group.role);
    });
    if (!found?.importUrl) continue;
    used.add(deduplicationKey(found.importUrl));
    candidates.push({
      role: group.role,
      title: found.title,
      importUrl: found.importUrl,
      sourceUrl: deduplicationKey(found.sourceUrl),
    });
  }
  if (!candidates.some(({ role }) => role === 'front'))
    return {
      state: 'no-confident-match',
      candidates: [],
      partial: false,
      reason: 'front-not-confirmed',
    };
  const partial = candidates.length < 3;
  return {
    state: 'ready',
    candidates,
    partial,
    ...(partial ? { reason: 'some-roles-unconfirmed' as const } : {}),
  };
}
