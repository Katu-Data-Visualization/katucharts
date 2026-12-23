import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import ts from 'typescript';
// @ts-ignore plain build script
import { addExtensions } from '../scripts/declarations.mjs';
import manifest from '../package.json';

const root = process.cwd();

/** Type-checks a snippet that lives next to the sources and returns its error messages. */
function typeErrors(source: string): string[] {
  const { config } = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, root);
  const file = resolve(root, 'src/snippet.ts').replace(/\\/g, '/');
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists } = host;
  host.fileExists = (name) => name === file || fileExists(name);
  host.getSourceFile = (name, ...rest) =>
    name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2020) : getSourceFile(name, ...rest);
  const program = ts.createProgram([file], { ...options, noEmit: true, emitDeclarationOnly: false }, host);
  return program.getSemanticDiagnostics(program.getSourceFile(file))
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('option types', () => {
  it('accept the options the library implements and reject unknown ones', () => {
    expect(typeErrors(`
      import type { KatuChartsOptions, SeriesOptions } from './types/options';
      const series: SeriesOptions[] = [
        { type: 'columnrange', data: [[0, 1, 2]] },
        { type: 'areasplinerange' }, { type: 'vbp' },
        { type: 'sma', linkedTo: 'a', params: { period: 3 } },
        { type: 'custom-type' },
      ];
      export const options: KatuChartsOptions = {
        chart: { scrollablePlotArea: { minWidth: 900, scrollPositionX: 1 } },
        pane: { startAngle: -90, endAngle: 90 },
        series,
      };
    `)).toEqual([]);

    expect(typeErrors(`
      import type { KatuChartsOptions } from './types/options';
      export const a: KatuChartsOptions = { bogus: 1 };
      export const b: KatuChartsOptions = { chart: { type: 42 } };
    `)).toHaveLength(2);
  }, 60000);
});

describe('table factory type', () => {
  it('lets the registered factory be called without a check', () => {
    expect(typeErrors(`
      import KatuCharts, { dataTable } from './index';
      import { DataTableModule } from './datatable';
      KatuCharts.use(DataTableModule);
      const data = [{ name: 'Alpha', value: 1.5 }];
      export const rows: any[] = KatuCharts.dataTable('container', { data }).getData();
      export const table = dataTable('container', { data });
    `)).toEqual([]);
  }, 60000);
});

describe('package manifest', () => {
  it('lists types first in every export condition and gives require a .cjs file', () => {
    for (const conditions of Object.values(manifest.exports)) {
      expect(Object.keys(conditions)).toEqual(['import', 'require']);
      for (const target of Object.values(conditions)) expect(Object.keys(target)[0]).toBe('types');
      expect(conditions.require.default).toMatch(/\.cjs$/);
      expect(conditions.require.types).toMatch(/\.d\.cts$/);
    }
    expect(manifest.main).toBe(manifest.exports['.'].require.default);
  });
});

describe('declaration specifiers', () => {
  const files = [resolve('/d/core/Chart.d.ts'), resolve('/d/utils/index.d.ts')];
  const rewrite = (source: string, extension: string) =>
    addExtensions(source, resolve('/d/index.d.ts'), extension, (path: string) => files.includes(path));

  it('get an extension only when relative', () => {
    expect(rewrite(`import { Chart } from './core/Chart';\nexport * from "./utils";\nimport { Selection } from 'd3-selection';`, '.js'))
      .toBe(`import { Chart } from './core/Chart.js';\nexport * from "./utils/index.js";\nimport { Selection } from 'd3-selection';`);
    expect(rewrite(`type T = import('./core/Chart').Chart;`, '.cjs')).toBe(`type T = import('./core/Chart.cjs').Chart;`);
  });

  it('fail when the target does not exist', () => {
    expect(() => rewrite(`export * from './missing';`, '.js')).toThrow(/missing/);
  });
});
