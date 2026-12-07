/**
 * 0.1.20: each app sets its own password policy in `config/auth.ts` → `passwords`:
 * `minLength` (never below 8) and `rejectCommon` (refuse the common-password list; true keeps
 * today's behaviour). `config/auth.ts` lives in the app and its zod schema drops keys it does not
 * declare, so without this an app writing `rejectCommon: false` would be silently ignored.
 *
 *   - the schema's `passwords` gains `rejectCommon: z.boolean()` beside `minLength`;
 *   - the defaults' `passwords: { minLength: N }` gains `rejectCommon: true` (nothing changes);
 *   - both or neither: a file it cannot patch is left alone, and UPGRADE-0.1.20.md says what to add.
 *
 * Idempotent: a config that already mentions rejectCommon is left as it is.
 */
export const description = 'config/auth.ts: passwords.rejectCommon, the app’s own password policy';

const SCHEMA = /^([ \t]*)minLength: z\.number\(\)\.int\(\)\.min\(8\),[ \t]*$/m;
const DEFAULTS = /passwords: \{ minLength: (\d+) \}/;

/** The patched config, or null when one of the two places is not there. */
export function patchAuthConfig(source) {
  const schema = SCHEMA.exec(source);
  const defaults = DEFAULTS.exec(source);
  if (schema === null || defaults === null) return null;
  const i = schema[1];
  const object = /^([ \t]*)passwords: z\.object\(\{[ \t]*$/m.exec(source);
  const titled =
    object === null
      ? source
      : source.replace(object[0], `${object[1]}/** The app's password policy: every path that sets a password (register, owner setup, reset, change) uses it. */\n${object[0]}`);
  return titled
    .replace(
      schema[0],
      `${i}/** Minimum length in characters (code points). Never below 8. */\n${schema[0]}\n` +
        `${i}/** Refuse passwords from the common-password list ("password", "12345678", …). false = any password of minLength. */\n` +
        `${i}rejectCommon: z.boolean(),`,
    )
    .replace(defaults[0], `passwords: { minLength: ${defaults[1]}, rejectCommon: true }`);
}

const NOTE = `# Upgrade to 0.1.20: config/auth.ts by hand

Each app now sets its own password policy in \`config/auth.ts\` → \`passwords\`.
\`sb upgrade\` could not patch yours. Add to the schema's \`passwords\` object:

\`\`\`ts
rejectCommon: z.boolean(),
\`\`\`

and to the defaults: \`passwords: { minLength: 12, rejectCommon: true }\` (\`true\` keeps the
common-password list; \`false\` accepts any password of \`minLength\`, which is never below 8).
Delete this file once done.
`;

export default async function (api) {
  const path = 'config/auth.ts';
  let source;
  try {
    source = (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    api.log('config/auth.ts: not found, nothing to do');
    return;
  }
  if (/\brejectCommon\b/.test(source)) {
    api.log('config/auth.ts: already has passwords.rejectCommon');
    return;
  }
  const patched = patchAuthConfig(source);
  if (patched !== null) {
    await api.write(path, patched);
    api.log('config/auth.ts: passwords.rejectCommon (true: unchanged behaviour)');
    return;
  }
  await api.write('UPGRADE-0.1.20.md', NOTE);
  api.log('config/auth.ts: has local changes it cannot patch; see UPGRADE-0.1.20.md');
}
