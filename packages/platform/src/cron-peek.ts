/**
 * One question to the app's D1 (`env.DB`) without booting the app: the cron runs every 5 minutes, on a fresh
 * app each time, and most of the time there is nothing to do. True or false is the answer; null, that
 * there is no way to know from here (another binding, a failure): then boot and look.
 */
export async function cronPeek(env: Readonly<Record<string, unknown>>, sql: string, params: readonly (string | number)[]): Promise<boolean | null> {
  const db = env['DB'] as { prepare?: (sql: string) => { bind(...values: unknown[]): { first(): Promise<unknown> } } } | undefined | null;
  if (typeof db?.prepare !== 'function') return null;
  try {
    return (await db.prepare(sql).bind(...params).first()) !== null;
  } catch (error) {
    // The table is made on first use: without it, nothing was ever written.
    return error instanceof Error && /no such table/i.test(error.message) ? false : null;
  }
}
