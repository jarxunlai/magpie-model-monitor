// Exercise the full updater against the current public release without touching any user store.
// With a directory argument, read the official files from disk. Otherwise download via the production source.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import assert from 'node:assert/strict';
import { Library, PublicSource } from '../dist/library.js';
import { Store } from '../dist/store.js';
import { bank } from '../dist/probes.js';
const path = process.argv[2],
  home = mkdtempSync(join(tmpdir(), 'mm-bank-acceptance-'));
let db = new Store(home);
try {
  const b = await bank();
  const source = path
    ? {
        async latest() {
          return { commit: b.holdout.commit, hash: b.bankHash, date: b.build };
        },
        async download() {
          const entries = [
            'data/unified_bank.json',
            'data/unified_reference.jsonl',
            'data/shared_detector.bin',
            'holdout/report/latest.json',
            'holdout/samples.jsonl',
          ];
          return Object.fromEntries(
            entries.map((name) => [
              name,
              readFileSync(
                name.includes('shared_detector')
                  ? 'dist/bank/shared_detector.bin'
                  : join(path, basename(name)),
              ),
            ]),
          );
        },
      }
    : new PublicSource();
  // Simulate an outdated installed release to exercise staging even when already up-to-date.
  const manager = new Library(db, source);
  manager.current = async () => ({ ...b, bankHash: '0'.repeat(64), build: '2020-01-01T00:00:00.000Z' });
  await manager.action('check');
  const check = (await manager.view()).update;
  assert.ok(check.available);
  await manager.action('prepare', check.latest.hash);
  const preview = (await manager.view()).update.ready;
  assert.ok(preview);
  console.log('Staged', preview.build, preview.changes, preview.holdout);
  await manager.action('apply', preview.digest);
  db.close();
  db = new Store(home);
  const restarted = new Library(db);
  const selected = await restarted.current();
  assert.equal(selected.digest, preview.digest);
  assert.ok(selected.dataVersion.startsWith('git-'));
  if (selected.digest === b.digest) {
    assert.deepEqual(selected.entries, b.entries);
    assert.deepEqual({ ...selected.holdout, commit: b.holdout.commit }, b.holdout);
  }
  const status = await restarted.view();
  assert.equal(status.update.previous, b.build);
  await restarted.action('rollback', status.update.previousDigest);
  assert.equal((await restarted.current()).dataVersion, b.dataVersion);
  assert.equal(db.used(), 0);
  console.log('Activation, process reopen and rollback verified. Model calls: 0.');
} finally {
  db.close();
  rmSync(home, { recursive: true, force: true });
}
