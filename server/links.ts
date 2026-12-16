// Telegram links are deliberately bounded: large orders live in the server snapshot.
export function managerLink(manager: string, message: string) {
  return manager
    ? `https://t.me/${manager}?text=${encodeURIComponent(Buffer.from(message, 'utf8').toString('utf8'))}`
    : null;
}
export function resourceLink(
  base: string,
  bot: string | undefined,
  kind: 'product' | 'order' | 'collection',
  id: string,
  demo = false,
) {
  if (kind === 'collection')
    return bot
      ? `https://t.me/${bot}?startapp=c_${id}`
      : `${base}/c/${encodeURIComponent(id)}`;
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

type Preview = {
  url: string;
  title: string;
  description?: string;
  image?: string;
};

const escapeAttribute = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

export function resourcePreview(html: string, preview: Preview) {
  const canonical = new URL(preview.url);
  const fields: Record<string, string> = {
    'og:type': 'website',
    'og:site_name': 'ВИТРИНА US?',
    'og:url': canonical.href,
    'og:title': preview.title,
  };
  if (preview.description) fields['og:description'] = preview.description;
  if (preview.image) {
    try {
      const image = new URL(preview.image, canonical);
      if (
        image.origin === canonical.origin &&
        !image.username &&
        !image.password
      )
        fields['og:image'] = image.href;
    } catch {
      /* malformed resource, use text preview */
    }
  }
  const tags = Object.entries(fields)
    .map(
      ([name, value]) =>
        `<meta property="${name}" content="${escapeAttribute(value)}" />`,
    )
    .join('\n');
  return html.replace('</head>', () => `${tags}\n</head>`);
}
