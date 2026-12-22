import { describe, expect, it } from 'vitest';
import { memoryFileSystem } from '../engine/fs.js';
import { checkOutbox } from './outbox.js';

describe('outbox_unlimited (advisory)', () => {
  it('lists an outbox that keeps people’s data for ever, with its line; a number, a comment or a test is fine', async () => {
    const fs = memoryFileSystem({
      'bootstrap/app.ts': 'platformProvider({\n  outbox,\n  outboxMaxAgeDays: null,\n});\n',
      'src/worker.ts': '// maxAgeDays: null would keep them\nflushPlatformOutboxOf(app, { maxAgeDays: 7 });\n',
      'app/x.test.ts': 'platformProvider({ outboxMaxAgeDays: null });\n',
    });
    expect(await checkOutbox(fs, '')).toMatchObject([{ kind: 'outbox_unlimited', path: 'bootstrap/app.ts', line: 3, advisory: true }]);
  });
});
