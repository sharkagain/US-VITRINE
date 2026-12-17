const wholeRubleFormat = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** Ignore binary rounding noise, not real fractional rubles. */
export function hasFractionalRubles(amount: number) {
  return (
    Math.abs(amount - Math.round(amount)) >
    Number.EPSILON * Math.max(1, Math.abs(amount)) * 4
  );
}

/** Presentation only. Never use formatted amounts for calculations or storage. */
export function money(amount: number) {
  const result = wholeRubleFormat.format(amount);
  return hasFractionalRubles(amount) ? `≈ ${result}` : result;
}

/** Round the displayed discount down without changing either price. */
export function wholeSalePercent(oldPrice: number, price: number) {
  return Math.floor(((oldPrice - price) * 100) / oldPrice + 1e-10);
}
