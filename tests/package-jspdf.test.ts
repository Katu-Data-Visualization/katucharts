import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ExportModule } from '../src/export/Export';

const load = (): Promise<any> => (ExportModule as any).loadJsPDF();

class InstalledPDF {}
class GlobalPDF {}
class InjectedPDF {}

beforeEach(() => {
  (ExportModule as any).jsPDFLoader = null;
});

afterEach(() => {
  ExportModule.setJsPDF(null);
  delete (globalThis as any).jspdf;
  vi.doUnmock('jspdf');
  document.head.innerHTML = '';
});

describe('jsPDF resolution', () => {
  it('uses the installed package', async () => {
    vi.doMock('jspdf', () => ({ jsPDF: InstalledPDF }));
    expect(await load()).toBe(InstalledPDF);
  });

  it('prefers a page global, and an injected constructor over both', async () => {
    vi.doMock('jspdf', () => ({ jsPDF: InstalledPDF }));
    (globalThis as any).jspdf = { jsPDF: GlobalPDF };
    expect(await load()).toBe(GlobalPDF);
    ExportModule.setJsPDF(InjectedPDF);
    expect(await load()).toBe(InjectedPDF);
    ExportModule.setJsPDF(null);
    expect(await load()).toBe(GlobalPDF);
  });

  it('falls back to a pinned CDN script', async () => {
    vi.doMock('jspdf', () => { throw new Error('not installed'); });
    const pending = load();
    const script = await vi.waitFor(() => {
      const found = document.head.querySelector('script');
      if (!found) throw new Error('no script yet');
      return found;
    });
    expect(script.src).toBe('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js');
    expect(script.integrity).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
    expect(script.crossOrigin).toBe('anonymous');

    (globalThis as any).jspdf = { jsPDF: GlobalPDF };
    script.dispatchEvent(new Event('load'));
    expect(await pending).toBe(GlobalPDF);
  });
});
