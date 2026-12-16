// Treat «бу» as a standalone marker, never part of a word such as «Бутсы».
// Include parentheses or brackets only when they wrap a marker by itself.
const markers =
  /[ \t]*(?:(?:\(\s*(?:б\/у|бу)\s*\)|\[\s*(?:б\/у|бу)\s*\]|(?<![\p{L}\p{M}\p{N}_])(?:б\/у|бу)(?![\p{L}\p{M}\p{N}_]))[ \t]*)+/giu;

export function cleanProductName(name: string): string {
  const cleaned = name.replace(markers, (match, offset: number) => {
    const next = name[offset + match.length];
    if (!offset || !next || /[,.;:!?)]/.test(next)) return '';
    const previous = name[offset - 1];
    if (/[(\[]/.test(previous)) return '';
    return /^\s|\s$/.test(match) ||
      (/[\p{L}\p{N}]/u.test(previous) && /[\p{L}\p{N}]/u.test(next))
      ? ' '
      : '';
  });
  // Leave marker-only names for manual correction rather than blanking them.
  return cleaned || name;
}
