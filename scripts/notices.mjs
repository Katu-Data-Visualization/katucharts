/**
 * Collects the licenses of the packages whose code is inlined in the bundles.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Root folder of the installed package that owns a bundled module, or null for our own code. */
export function packageRoot(moduleId) {
  const path = moduleId.replace(/^\0/, '').split('?')[0].replace(/\\/g, '/');
  if (!path.includes('/node_modules/')) return null;

  for (let dir = dirname(path); !dir.endsWith('/node_modules'); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name) return dir;
  }
  return null;
}

export function renderNotices(moduleIds) {
  const packages = new Map();
  for (const id of moduleIds) {
    const root = packageRoot(id);
    if (!root) continue;
    const { name, version, license } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    if (packages.has(`${name}@${version}`)) continue;

    const file = readdirSync(root).find((entry) => /^(licen[cs]e|copying)(\.\w+)?$/i.test(entry));
    if (!file) throw new Error(`No license file found for bundled package ${name}@${version}`);
    packages.set(`${name}@${version}`, {
      license,
      text: readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n').trim(),
    });
  }

  const sections = [...packages]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, { license, text }]) => `${id} (${license})\n\n${text}\n`);

  return [
    'KatuCharts includes code from the following third-party packages, each under its own license.\n',
    ...sections,
  ].join(`\n${'-'.repeat(80)}\n\n`);
}
