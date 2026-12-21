import type { Translator } from '@solobrand/core';

export type AccountMailKind = 'verify' | 'reset' | 'exists' | 'changed';

export interface AccountMail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Renders an account mail in the translator's locale. Every sentence is a
 * key in `messages/{es,en}.json`; the only free value is the link, escaped.
 */
export function renderAccountMail(
  t: Translator,
  kind: AccountMailKind,
  params: { readonly url: string; readonly minutes?: number },
): AccountMail {
  const subject = t.t(`auth.mail.${kind}.subject`);
  const lines = [t.t('auth.mail.greeting'), t.t(`auth.mail.${kind}.intro`)];
  const after: string[] = [];
  if (params.minutes !== undefined) after.push(t.t('auth.mail.expires', { minutes: params.minutes }));
  if (kind === 'verify') after.push(t.t('auth.mail.verify.not_you'));
  else if (kind === 'reset') after.push(t.t('auth.mail.ignore'));

  const text = [...lines, '', params.url, '', ...after].join('\n').trimEnd() + '\n';
  const url = escapeHtml(params.url);
  const html =
    `<!doctype html><html lang="${escapeHtml(t.locale)}"><body>` +
    lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('') +
    `<p><a href="${url}">${url}</a></p>` +
    after.map((l) => `<p>${escapeHtml(l)}</p>`).join('') +
    `</body></html>`;
  return { subject, text, html };
}
