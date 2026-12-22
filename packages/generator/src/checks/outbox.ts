/**
 * outbox_unlimited (verify, advisory): `outboxMaxAgeDays: null` keeps in the app's D1, for ever, the contact and data
 * of the CRM events that could not be sent. Listed every time so the choice stays visible.
 */
import type { FileSystem } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { finding, type CheckFinding } from './support.js';

export async function checkOutbox(fs: FileSystem, root: string): Promise<CheckFinding[]> {
  const out: CheckFinding[] = [];
  for (const dir of ['bootstrap', 'app', 'src', 'config']) {
    for (const path of await listFiles(fs, root, dir)) {
      if (!/\.ts$/.test(path) || /\.(test|generated)\.ts$/.test(path)) continue;
      const text = await fs.read(joinPath(root, path));
      for (const m of (text ?? '').matchAll(/^(?!\s*(?:\/\/|\*)).*?\b(?:outboxMaxAgeDays|maxAgeDays)\s*:\s*null\b/gm)) out.push({ ...finding('outbox_unlimited', path, 'generator.finding.outbox_unlimited', {}, (text ?? '').slice(0, m.index + m[0].length).split('\n').length), advisory: true as const });
    }
  }
  return out;
}
