import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'path';

const entries: Record<string, { entry: string; name: string; fileName: string; external?: string[] }> = {
  index: {
    entry: resolve(__dirname, 'src/index.ts'),
    name: 'KatuCharts',
    fileName: 'katucharts',
  },
  bio: {
    entry: resolve(__dirname, 'src/bio.ts'),
    name: 'KatuChartsBio',
    fileName: 'katucharts-bio',
  },
  finance: {
    entry: resolve(__dirname, 'src/finance.ts'),
    name: 'KatuChartsFinance',
    fileName: 'katucharts-finance',
  },
  datatable: {
    entry: resolve(__dirname, 'src/datatable.ts'),
    name: 'KatuChartsDataTable',
    fileName: 'katucharts-datatable',
  },
  react: {
    entry: resolve(__dirname, 'src/react.tsx'),
    name: 'KatuChartsReact',
    fileName: 'katucharts-react',
    external: ['react', 'react-dom'],
  },
};

const target = process.env.BUILD_ENTRY || 'index';
const config = entries[target];

/**
 * Copies the UMD bundle to a .cjs file for `require`. Inside a "type": "module"
 * package Node parses .js files as ES modules, where a UMD wrapper exports nothing.
 */
const commonJsCopy: Plugin = {
  name: 'commonjs-copy',
  enforce: 'post',
  generateBundle(options, bundle) {
    if (options.format !== 'umd') return;
    for (const output of Object.values(bundle)) {
      if (output.type === 'chunk') {
        this.emitFile({ type: 'asset', fileName: `${config.fileName}.cjs`, source: output.code });
      }
    }
  },
};

export default defineConfig({
  plugins: [commonJsCopy],
  /** React's script-tag builds define no global for the automatic JSX runtime. */
  esbuild: target === 'react'
    ? { jsx: 'transform', jsxFactory: 'createElement', jsxInject: `import { createElement } from 'react'` }
    : undefined,
  define: {
    __KATU_LICENSE_PUBLIC_KEY__: JSON.stringify(
      process.env.KATU_LICENSE_PUBLIC_KEY || '3ab57dfcba56a3c6b1949906ef075ff6536f2a40b328a77733e4d8d837cb6abe',
    ),
    __KATU_LICENSE_VERIFY_URL__: JSON.stringify(
      process.env.KATU_LICENSE_VERIFY_URL || 'https://charts.katudv.com/api/v1/license/verify',
    ),
  },
  build: {
    lib: {
      entry: config.entry,
      name: config.name,
      formats: ['es', 'umd'],
      fileName: (format) => `${config.fileName}.${format}.js`,
    },
    sourcemap: false,
    emptyOutDir: target === 'index',
    rollupOptions: {
      /** Optional peers stay as bare imports so the consumer's own copy is used. */
      external: ['jspdf', ...(config.external ?? [])],
      output: {
        exports: 'named',
        globals: {
          react: 'React',
          'react-dom': 'ReactDOM',
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.{test,spec}.ts', 'tests/**/*.{test,spec}.ts'],
  },
});
