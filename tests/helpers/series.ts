import KatuCharts from '../../src/index';
import '../../src/bio';

const charts: any[] = [];

/** Renders without animation into a sized container; `cleanUp` destroys what was rendered. */
export function render(options: any, width = 600, height = 400): { chart: any; el: HTMLElement } {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: width });
  Object.defineProperty(el, 'clientHeight', { value: height });
  document.body.appendChild(el);
  const chart = KatuCharts.chart(el, { ...options, chart: { animation: false, width, height, ...options.chart } } as any) as any;
  charts.push(chart);
  return { chart, el };
}

export function stubTextMeasuring(): void {
  const proto = SVGElement.prototype as any;
  proto.getBBox ??= () => ({ x: 0, y: 0, width: 10, height: 10 });
  proto.transform ??= { baseVal: { consolidate: () => null } };
  proto.getComputedTextLength ??= function (this: SVGElement) { return (this.textContent ?? '').length * 6; };
}

export function cleanUp(): void {
  while (charts.length) charts.pop().destroy?.();
  document.body.innerHTML = '';
}

export const all = (el: Element, selector: string): Element[] => Array.from(el.querySelectorAll(selector));
export const texts = (el: Element, selector: string): (string | null)[] => all(el, selector).map(t => t.textContent);
export const num = (el: Element, name: string): number => Number(el.getAttribute(name));
/** Every number of a path, in order. */
export const pathNumbers = (d: string | null): number[] => (d?.match(/-?\d+(\.\d+)?(e-?\d+)?/gi) ?? []).map(Number);
