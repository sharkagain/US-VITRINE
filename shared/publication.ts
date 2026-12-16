type PublicationCard = {
  images: readonly string[];
  category: string;
  price: number;
  stock: Readonly<Record<string, number>>;
  stockConfirmed?: boolean;
};

// A zero-stock card already published before a sale can remain a sold-out
// record. Only a new publication requires a positive confirmed quantity.
export function publicationIssue(
  card: PublicationCard,
  requireAvailable = true,
): string | null {
  if (!card.images.length) return 'без фото';
  if (!card.category.trim() || card.category.trim() === 'Без категории')
    return 'без категории';
  if (!Number.isFinite(card.price) || card.price < 1 || card.price > 100000000)
    return 'цена не подтверждена';
  if (card.stockConfirmed === false) return 'наличие не подтверждено';
  if (requireAvailable && !Object.values(card.stock).some((n) => n > 0))
    return 'нет в наличии';
  return null;
}
