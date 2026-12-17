// Public, deterministic rules. Never infer a size, colour, stock, price or model code.
export const unknownCategory = 'Без категории';
export const groupNames = ['Одежда', 'Обувь', 'Аксессуары'] as const;
type Group = (typeof groupNames)[number];
type Rule = [Group, string, RegExp];
const clothes = groupNames[0],
  shoes = groupNames[1],
  accessories = groupNames[2];
const rules: Rule[] = [
  [accessories, 'Носки', /носк[иаов]*|socks?/],
  [
    accessories,
    'Головные уборы',
    /шапк[аи]|панам[аы]|бейсболк[аи]|кепк[аи]|beanies?|caps?|bucket hats?|hats?/,
  ],
  [
    accessories,
    'Сумки',
    /шопп?ер[ы]?|сумк[аи]|рюкзак[и]?|портфел[ьи]|клатч[и]?|bags?|backpacks?|tote|shopper/,
  ],
  [accessories, 'Перчатки', /перчатк[аи]|варежки|gloves?|mittens/],
  [accessories, 'Ремни', /ремень|ремни|пояс[а]?|belts?/],
  [accessories, 'Очки', /очки|sunglasses|eyewear/],
  [
    accessories,
    'Украшения',
    /браслет[ы]?|цеп[ьи]|кольцо|кольца|серьги|украшения|bracelets?|necklaces?|rings?/,
  ],
  [
    accessories,
    'Другие аксессуары',
    /шарф[ы]?|кошел[ье]к|портмоне|брелок|wallets?|scarves|scarf|keychain/,
  ],
  [
    clothes,
    'Лонгсливы',
    /лонгслив[ы]?|лонг слив[ы]?|long sleeves?(?: t shirts?)?|l\/s tee/,
  ],
  [
    clothes,
    'Рубашки',
    /рубашк[аи]|сорочк[аи]|overshirts?|овер(?:шо|ше|ши)рт[ы]?|овершот[ы]?/,
  ],
  [
    clothes,
    'Худи',
    /худи|зипхуди|толстовк[аи]|hoodies?|hooded sweatshirts?|zip hood/,
  ],
  [
    clothes,
    'Верхняя одежда',
    /куртк[аи]|пуховик[и]?|микропуховик[и]?|пальто|ветровк[аи]|бомбер[ы]?|парка|парки|анорак[и]?|плащ[и]?|жилет[ы]?|шерпа|coats?|jackets?|bombers?|parkas?|windbreakers?|puffers?|anoraks?|vests?/,
  ],
  [clothes, 'Спортивные куртки', /олимпийк[аи]|track tops?/],
  [
    clothes,
    'Трикотаж',
    /свитер[аы]?|кардиган[ы]?|джемпер[ыа]?|пуловер[ы]?|трикотаж|knitwear|sweaters?|cardigans?|pullovers?/,
  ],
  [
    clothes,
    'Свитшоты',
    /свитшот[ы]?|свитшорт[ы]?|полузамок|sweatshirts?|crewneck(?:s)?|crew neck|half zip|quarter zip/,
  ],
  [clothes, 'Шорты', /шорт[ыа]?|бермуды|shorts/],
  [
    clothes,
    'Брюки и джинсы',
    /брюки|штаны|джинсы|джоггеры?|карго|чиносы|брюки и джинсы|jeans|pants|trousers|sweatpants|joggers|chinos/,
  ],
  [
    clothes,
    'Футболки',
    /футболк[аи]|майк[аи]|джерси|футболки и поло|polos? shirts?|t ?shirts?|tees?|jerseys?|tank tops?/,
  ],
  [shoes, 'Ботинки', /ботин(ки|ок)|сапоги|boots?/],
  [
    shoes,
    'Сандалии и шлёпанцы',
    /сандалии|шлепанцы|сланцы|sandals?|slides?|сандалии и шлепанцы/,
  ],
  [shoes, 'Туфли и лоферы', /лоферы|туфли|мокасины|туфли и лоферы|loafers?/],
  [shoes, 'Кеды', /кеды|кед[аы]?|chuck (taylor|70)/],
  [
    shoes,
    'Кроссовки',
    /кроссовк[аи]|кросовк[аи]|кроссы|sneakers?|trainers?|running shoes/,
  ],
];
const test = (re: RegExp) =>
  new RegExp('(?:^| )(' + re.source + ')(?: |$)', 'iu');
const compiled = rules.map(([group, category, pattern]) => ({
  group,
  category,
  pattern: test(pattern),
}));
export const categories = Array.from(new Set(rules.map((r) => r[1])));
const plain = (name: string) =>
  name
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}/]+/gu, ' ')
    .trim();
const aliases: Record<string, string> = {
  поло: 'Футболки',
  'зип худи': 'Худи',
  рюкзаки: 'Сумки',
  'головные уборы': 'Головные уборы',
  'горнолыжные куртки': 'Верхняя одежда',
  шапки: 'Головные уборы',
  'верхняя одежда': 'Верхняя одежда',
  'спортивные куртки': 'Спортивные куртки',
  'другие аксессуары': 'Другие аксессуары',
  юбки: 'Юбки',
};
const groups = new Map<string, Group>([
  ...groupNames.map((g) => [plain(g), g] as const),
  ...rules.map(([g, label]) => [plain(label), g] as const),
  ['юбки', clothes],
]);
export function categoryGroup(name: string): Group | undefined {
  return groups.get(plain(name));
}
export function normalizedFolder(folder: string) {
  const key = plain(folder);
  return Object.hasOwn(aliases, key)
    ? aliases[key]
    : (categories.find((c) => plain(c) === key) ??
        compiled.find((r) => r.pattern.exec(key)?.[1] === key)?.category ??
        groupNames.find((c) => plain(c) === key));
}
const fixes: [RegExp, string][] = [
  [/С(?=\.?\s*P\.\s*COMPANY|AV EMPT|OMME DES)/gu, 'C'],
  [/(?:C\.\s*P\.?\s*|C\s+P\s+|CP\s*)COMPANY\b/g, 'C.P. COMPANY'],
  [/\bCOMME DES GAR(?:S|C|Ç)ONS?\b/g, 'COMME DES GARÇONS'],
  [/\bMAISON MARGELA\b/g, 'MAISON MARGIELA'],
  [/\b(?:RAULF|RAILF|RALPH) LOUREN\b/g, 'RALPH LAUREN'],
  [/\bBILLIONERS BOYS CLUB\b/g, 'BILLIONAIRE BOYS CLUB'],
  [/\bOFF[ -]?WHITE\b/g, 'OFF-WHITE'],
  [/\bNIKEX (?=OFF-WHITE)/g, 'NIKE X '],
  [/\bMARSELO BURLON\b/g, 'MARCELO BURLON'],
  [/\bDOLCHE (?:& )?GABBANA\b/g, 'DOLCE & GABBANA'],
  [/\bDRES VAN NOTEN\b/g, 'DRIES VAN NOTEN'],
  [/\bDIEZEL\b/g, 'DIESEL'],
  [/\bDICKES\b/g, 'DICKIES'],
  [/\bUNICLO\b/g, 'UNIQLO'],
  [/\bTRAVIS SKOTT\b/g, 'TRAVIS SCOTT'],
  [/\bSALAMON(?= X MAISON MARGIELA)/g, 'SALOMON'],
  [/\b(VOPOOR|VAPOUR) STREET\b/g, 'VAPOR STREET'],
  [/\bAIR FORSE 1\b/g, 'AIR FORCE 1'],
  [/\bINSTAPAMP\b/g, 'INSTAPUMP'],
  [/\bATMOSTHERE\b/g, 'ATMOSPHERE'],
  [/\bJORDAN (1|4) HI\b/g, 'JORDAN $1 HIGH'],
  [/\bNIKE "DUNK" HI\b/g, 'NIKE DUNK HIGH'],
  [/\bPAINTBOLL CAMO\b/g, 'PAINTBALL CAMO'],
  [/\bDOOUBLE MESH\b/g, 'DOUBLE MESH'],
  [/\bNEYLON METAL\b/g, 'NYLON METAL'],
  [/\bFREINDS\b/g, 'FRIENDS'],
  [/\bBAMBY\b/g, 'BAMBI'],
  [/МИКПОПУХОВИК/gu, 'МИКРОПУХОВИК'],
  [/CВИТШОТ/gu, 'СВИТШОТ'],
  [/\sХ\s/gu, ' X '],
];
const variants = [
  'C.P. COMPANY',
  'STONE ISLAND',
  'CHROME HEARTS',
  'MAISON MARGIELA',
  'COMME DES GARÇONS',
  'DOLCE & GABBANA',
  'BILLIONAIRE BOYS CLUB',
  'DRIES VAN NOTEN',
  'POLO RALPH LAUREN',
  'RALPH LAUREN',
  'BALENCIAGA',
  'OFF-WHITE',
  'CAV EMPT',
  'GALLERY DEPT',
  'PHILIPP PLEIN',
  'PALM ANGELS',
  'MARCELO BURLON',
  'JORDAN',
  'NIKE',
  'ADIDAS',
  'AAPE',
  'BAPE',
  'ALYX',
  'SUPREME',
  'DIESEL',
  'DICKIES',
  'UNIQLO',
  'KAWS',
  'VLONE',
  'VETEMENTS',
  'STUSSY',
  'STÜSSY',
  'MONCLER',
  'CARHARTT',
  'GIVENCHY',
  'GAP',
  'SALOMON',
  'REEBOK',
  'TIMBERLAND',
  'YOHJI YAMAMOTO',
  'RAF SIMONS',
  'GUESS',
  'LACOSTE',
  'PROJECT GRAILZ',
  'BURBERRY',
  'DIOR',
  'CORTEIZ',
  'DENIM TEARS',
  'CACTUS JACK',
  'EVISU',
  'FEAR OF GOD',
  'RHUDE',
  'RICK OWENS',
  'ALO YOGA',
  'AMI PARIS',
  'TRUE RELIGION',
  'MARTINE ROSE',
  'HERON PRESTON',
  'KENZO',
  'TRAVIS SCOTT',
  'CONVERSE',
  'DREW',
  'COACH',
  'ГОША РУБЧИНСКИЙ',
  'DRAKE',
  'ERD',
  'PROTOCOL INDEX',
  'POSTY & CO',
  'MY HOMIE',
  'ACW',
  'NUMBER (N)INE',
  'NEW BALANCE',
  'ASICS',
  'PUMA',
  'THE NORTH FACE',
  'CARHARTT WIP',
  'LEVI’S',
  'U.S.POLO',
];
export function titleCaseUS(raw: string, limit = 180) {
  const original = raw.trim().replace(/\s+/gu, ' ');
  let result = original
    .toLocaleUpperCase('ru')
    .replace(/[«»“”„]|''/g, '"')
    .replace(/'"|"'(?=\s|$)/g, '"');
  for (const [re, val] of fixes) result = result.replace(re, val);
  result = result
    .replace(/([0-9A-ZА-ЯЁ])"(?=[А-ЯЁ])/gu, '$1" ')
    .replace(/\s*"([^"]+)"\s*/gu, (_, s: string) => ' "' + s.trim() + '" ')
    .trim()
    .replace(
      /^STONE ISLAND "PATCH PROGRAM\|CORROSION СВИТШОТ$/,
      'STONE ISLAND "PATCH PROGRAM | CORROSION" СВИТШОТ',
    )
    .replace(/^STONE ISLAND 'SHADOW PROJECT"/, 'STONE ISLAND "SHADOW PROJECT"');
  if (result.length <= limit) return result;
  return original.toUpperCase().length <= limit
    ? original.toUpperCase()
    : original;
}
const brandTokens = variants
  .map((b) => [plain(b), b])
  .sort((a, b) => b[0].length - a[0].length);
export function findBrand(title: string, extra: string[] = []) {
  const text = ' ' + plain(title) + ' ';
  const hits = [
    ...brandTokens,
    ...extra
      .filter(
        (b) =>
          b.length >= 2 &&
          b.toLowerCase() !== 'не указан' &&
          b.length <= 80 &&
          plain(b),
      )
      .map((b) => [plain(b), titleCaseUS(b, 80)]),
  ]
    .map(([key, b]) => ({ at: text.indexOf(' ' + key + ' '), b }))
    .filter((v) => v.at !== -1)
    .sort((a, b) => a.at - b.at || b.b.length - a.b.length);
  return hits[0]?.b;
}
export function detectCategory(raw: string): string | undefined {
  const text = plain(titleCaseUS(raw));
  // Polo Ralph Lauren is a brand. Clothing types always take priority over a shoe brand.
  const clean = text.replace(/(?:^| )polo ralph lauren(?= |$)/g, ' ').trim();
  const hit = compiled.find((r) => r.pattern.test(clean));
  if (hit) return hit.category;
  if (clean === 'c p company outline') return 'Верхняя одежда';
  if (test(/поло|polo/).test(clean)) return 'Футболки';
  if (test(/shirt|shirts/).test(clean)) return 'Рубашки';
  if (
    test(
      /(?:air )?jordan (?:[1-9]|[12]\d|3[0-9])(?: high| hi| low| mid)?|(?:nike )?(?:air force 1|dunk|vapor street|air max|air zoom|blazer)|(?:adidas )?(?:samba|ozweego)|instapump|raf simons orion|yeezy (?:boost )?[0-9]{3}|new balance [0-9]{3,4}/,
    ).test(clean)
  )
    return 'Кроссовки';
  if (
    /^(?:maison margiela replica|acw x converse|salomon x maison margiela)$/.test(
      clean,
    )
  )
    return 'Обувь';
  return undefined;
}
export function reviewName(raw: string) {
  const key = plain(titleCaseUS(raw));
  if (/^(?:тест|test|пример|sample|черновик)(?: |$)/u.test(key))
    return 'тестовая карточка';
  if (
    /(?:rainboll|recoloryr|patch program corrosion|jordan 1 high coffee|^acw x converse$|^maison margiela replica$|^salomon x maison margiela$|air force 1 hi x off white|^bape x m m |^футболка nine$)/.test(
      key,
    )
  )
    return 'сверить модель';
  return '';
}
export function cleanedBrand(raw: string, name: string) {
  return !raw.trim() || raw.trim().toLowerCase() === 'не указан'
    ? (findBrand(name) ?? 'Не указан')
    : titleCaseUS(raw, 80);
}
export function suggestCategory(name: string, folder = '', remembered = '') {
  const section = normalizedFolder(folder);
  return remembered || detectCategory(name) || section || unknownCategory;
}

// Never use a closed silhouette to fill holes in sandals, open shoes or apparel.
export function isClosedSneaker(name: string, category: string) {
  const section = normalizedFolder(category);
  const detected = detectCategory(name);
  if (
    /(?:босонож|сандал|шл[её]п|сабо|сланц|crocs|sandals?|slides?|clogs?|open toe|cut[- ]out|mesh|сетчат|прозрачн)/iu.test(
      name,
    )
  )
    return false;
  const closed = (kind?: string) => kind === 'Кроссовки' || kind === 'Кеды';
  if (detected && !closed(detected) && detected !== 'Обувь') return false;
  if (section && section !== 'Обувь') return closed(section);
  return closed(detected);
}
