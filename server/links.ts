// Telegram links are deliberately bounded: large orders live in the server snapshot.
export function managerLink(manager: string, message: string) {
  return manager
    ? `https://t.me/${manager}?text=${encodeURIComponent(Buffer.from(message, 'utf8').toString('utf8'))}`
    : null;
}
export function resourceLink(
  base: string,
  bot: string | undefined,
  kind: 'product' | 'order',
  id: string,
  demo = false,
) {
  if (bot) {
    const payload = `${kind === 'product' ? 'p' : 'o'}_${Buffer.from(id).toString('base64url')}`;
    return `https://t.me/${bot}?startapp=${payload}`;
  }
  return `${base}/?${kind}=${encodeURIComponent(id)}${demo ? '&mode=demo' : ''}`;
}
export function orderMessage(
  manager: string,
  heading: string,
  lines: string[],
  ending: string,
) {
  let message = `${heading}\n\n${ending}`;
  for (let count = 1; count <= lines.length; count++) {
    const candidate = `${heading}\n\n${lines.slice(0, count).join('\n\n')}\n\n${count < lines.length ? `Ещё ${lines.length - count} позиций — по ссылке.\n` : ''}${ending}`;
    if (
      candidate.length > 4000 ||
      (managerLink(manager, candidate)?.length ?? 0) > 3500
    )
      break;
    message = candidate;
  }
  if (message === `${heading}\n\n${ending}` && lines.length)
    message = `${heading}\nВсе ${lines.length} позиций — по ссылке.\n\n${ending}`;
  return message;
}
