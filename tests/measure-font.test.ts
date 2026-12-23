import { afterEach, describe, expect, it, vi } from 'vitest';

/** Records the font each measurement runs with, dropping what a real canvas cannot parse. */
function stubCanvas() {
  let font = '10px sans-serif';
  const used: string[] = [];
  const ctx = {
    get font() { return font; },
    set font(v: string) { if (!/var\(|inherit/.test(v)) font = v; },
    measureText: (t: string) => { used.push(font); return { width: t.length * 7 }; },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  return used;
}

describe('text measuring font', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); document.body.innerHTML = ''; });

  it.each(['var(--font-mono), monospace', 'inherit'])('resolves "%s" through the page before measuring', async (family) => {
    const used = stubCanvas();
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el) =>
      el.tagName === 'SPAN' ? ({ fontFamily: '"Space Mono", monospace' } as CSSStyleDeclaration) : real(el));
    const { measureTextWidth, setMeasureFontFamily } = await import('../src/utils/chartText');
    const host = document.body.appendChild(document.createElement('div'));
    setMeasureFontFamily('Arial', host);

    measureTextWidth('Server A', 11, 'normal', family);

    expect(used).toEqual(['normal 11px "Space Mono", monospace']);
    expect(host.childElementCount).toBe(0);
  });

  it('leaves plain families alone', async () => {
    const used = stubCanvas();
    const { measureTextWidth } = await import('../src/utils/chartText');
    measureTextWidth('Server A', 11, 'bold', 'Georgia, serif');
    expect(used).toEqual(['bold 11px Georgia, serif']);
  });
});
