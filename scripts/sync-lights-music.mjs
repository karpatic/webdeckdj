// Run from either checkout. WebDeckDJ never imports out of its own origin.
// The allowlist keeps the controller, profiles and device logic in their host.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = resolve(root, process.env.LIGHTS_DIR || '../lights', 'music');
const dest = resolve(root, 'vendor/lights/music');
const modules = ['analyzer', 'blend', 'blend-ui', 'catalog', 'codec', 'continuity', 'cue', 'editor', 'edits', 'examples', 'index', 'legacy', 'mapping', 'pair', 'recipes', 'registry'];
const files = modules.map(name => name + '.mjs').concat('editor.css');
const check = process.argv.includes('--check');
if (!check) await mkdir(dest, { recursive: true });
for (const file of files) {
  const bytes = await readFile(resolve(source, file));
  const output = resolve(dest, file);
  if (check) {
    if (!bytes.equals(await readFile(output))) throw Error('Run node scripts/sync-lights-music.mjs to refresh ' + file);
  } else await writeFile(output, bytes);
}
console.log('Lights music ' + (check ? 'matches' : 'copied from') + ' ' + source);
