// Shop identifiers are not manufacturer part numbers. In this catalogue
// X + digits is a Saby nomenclature number; 200… is an internal EAN.
export const withoutInternalArticle = (value: string) =>
  value
    .normalize('NFKC')
    .replace(
      /(?<![\p{L}\p{N}_])(?:US(?:\s*[-‐‑–—]\s*|\s+)\d+|X\d{5,}|200\d{10})(?![\p{L}\p{N}_])/giu,
      ' ',
    );

export function validManufacturerSku(value: string) {
  const sku = value.trim();
  return (
    /^[a-z0-9][a-z0-9._/-]{3,63}$/i.test(sku) &&
    /\d/.test(sku) &&
    withoutInternalArticle(sku) === sku
  );
}

export function skuFromName(name: string) {
  const codes = withoutInternalArticle(name)
    .match(/\b[a-z0-9][a-z0-9-]{4,}\b/gi)
    ?.filter(
      (sku) =>
        /[a-z]/i.test(sku) && /\d.*\d/.test(sku) && validManufacturerSku(sku),
    );
  return codes?.length === 1 ? codes[0] : '';
}
