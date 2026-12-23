/**
 * Makes the emitted declarations resolvable in every TypeScript module mode.
 *
 * `tsc` copies the extensionless relative imports of the sources into the .d.ts
 * files, and node16/nodenext resolution rejects those. Relative specifiers get
 * a .js extension, and each file gains a .d.cts twin (with .cjs specifiers) so
 * that CommonJS consumers see CommonJS types.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const RELATIVE_SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}(?:\/[^'"]*)?)\2/g;

/** Rewrites the relative specifiers of one declaration file to end in `extension`. */
export function addExtensions(source, file, extension, exists = existsSync) {
  return source.replace(RELATIVE_SPECIFIER, (_match, keyword, quote, specifier) => {
    const target = resolve(dirname(file), specifier);
    let path = specifier;
    if (!exists(`${target}.d.ts`)) {
      if (!exists(join(target, 'index.d.ts'))) {
        throw new Error(`Cannot resolve "${specifier}" imported by ${file}`);
      }
      path = `${specifier.replace(/\/$/, '')}/index`;
    }
    return `${keyword}${quote}${path}${extension}${quote}`;
  });
}

export function finishDeclarations(dir) {
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.d.ts'))
    .map((name) => join(dir, name));

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    writeFileSync(file, addExtensions(source, file, '.js'));
    writeFileSync(file.replace(/\.d\.ts$/, '.d.cts'), addExtensions(source, file, '.cjs'));
  }
}
