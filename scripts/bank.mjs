import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zstdDecompressSync } from 'node:zlib';
const source = new URL('../node_modules/lmfpd-data/', import.meta.url);
const manifest = readFileSync(new URL('bundle.json', source));
const file = JSON.parse(manifest).files['shared_detector.bin'];
const data = zstdDecompressSync(
  Buffer.concat(file.parts.map((p) => readFileSync(new URL('chunks/' + p, source)))),
);
if (createHash('sha256').update(data).digest('hex') !== file.sha256) throw Error('Invalid reference bank');
const out = new URL('../dist/bank/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('unified_bank.json', out), manifest);
writeFileSync(new URL('shared_detector.bin', out), data);
console.log('Local bank verified:', JSON.parse(manifest).models.length, 'models');

const extras = new URL('../references/', import.meta.url);
const snapshot = JSON.parse(readFileSync(new URL('public.json', extras)));
if (snapshot.digest !== file.sha256 || snapshot.build !== JSON.parse(manifest).built_at)
  throw Error('Regenerate reference metadata against the matching Dubias commit');
for (const name of ['public.json', 'tokenizer_bank.json', 'LICENSE-Dubias'])
  writeFileSync(new URL(name, out), readFileSync(new URL(name, extras)));
