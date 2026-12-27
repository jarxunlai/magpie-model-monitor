// Assemble a new immutable directory. Never update a mounted plugin in place.
import { readFileSync, mkdirSync, cpSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (!process.argv[2]) throw Error('Specify a release parent directory');
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw Error('Unexpected version string');
const dst = resolve(process.argv[2], manifest.version);
if (existsSync(dst)) throw Error('Refusing to overwrite an existing release');
for (const f of [
  manifest.main,
  'ui/app.js',
  manifest.magpie.page.file,
  'dist/bank/shared_detector.bin',
  'dist/bank/public.json',
  'dist/bank/tokenizer_bank.json',
  'dist/bank/LICENSE-Dubias',
  'dist/library.js',
  'node_modules/lmfpd-sdk/index.js',
  'node_modules/lmfpd-data/LICENSE',
]) {
  if (!existsSync(join(root, f))) throw Error('Missing build input: ' + f);
}
mkdirSync(dst, { recursive: true });
for (const dir of ['dist', 'page', 'ui', 'node_modules/lmfpd-sdk']) {
  cpSync(join(root, dir), join(dst, dir), { recursive: true, force: false, errorOnExist: true });
}
copyFileSync(join(root, 'node_modules/lmfpd-data/LICENSE'), join(dst, 'LICENSE-lmfpd-data'));
const { scripts, devDependencies, dependencies, ...base } = manifest;
writeFileSync(
  join(dst, 'package.json'),
  JSON.stringify({ ...base, dependencies: { 'lmfpd-sdk': dependencies['lmfpd-sdk'] } }, null, 2) + '\n',
  { flag: 'wx' },
);
console.log(dst);
