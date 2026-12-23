/**
 * Builds the package: one Vite build per entry, then the declarations and the
 * third-party notices. With BUILD_ENTRY set, only that bundle is built.
 */

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { finishDeclarations } from './declarations.mjs';
import { renderNotices } from './notices.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

/** `index` comes first because its build empties the output folder. */
const ENTRIES = ['index', 'bio', 'finance', 'datatable', 'react'];
const only = process.env.BUILD_ENTRY;

const bundledModules = new Set();
for (const entry of only ? [only] : ENTRIES) {
  process.env.BUILD_ENTRY = entry;
  const results = await build({ root });
  for (const { output } of [results].flat()) {
    for (const chunk of output) {
      if (chunk.type !== 'chunk') continue;
      for (const [id, { renderedLength }] of Object.entries(chunk.modules)) {
        if (renderedLength > 0) bundledModules.add(id);
      }
    }
  }
}

if (!only) {
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  const { status } = spawnSync(process.execPath, [tsc, '-p', root], { cwd: root, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);

  finishDeclarations(dist);
  writeFileSync(join(dist, 'THIRD-PARTY-NOTICES.txt'), renderNotices(bundledModules));
}
