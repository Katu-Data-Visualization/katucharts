import { afterEach, beforeAll } from 'vitest';
import KatuCharts from '../src/index';
import '../src/bio';
import '../src/finance';

const charts: any[] = [];

export function setupDom(): void {
  beforeAll(() => {
    const proto = SVGElement.prototype as any;
    proto.getBBox ??= () => ({ x: 0, y: 0, width: 10, height: 10 });
    proto.getComputedTextLength ??= function (this: SVGElement) { return (this.textContent ?? '').length * 6; };
  });
  afterEach(() => {
    while (charts.length) charts.pop().destroy?.();
    document.body.innerHTML = '';
  });
}

export function host(width = 800, height = 400): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true });
  document.body.appendChild(el);
  return el;
}

export function resizeHost(el: HTMLElement, width: number, height = 400): void {
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true });
}

/** A chart without animations, in a host of the given size. */
export function render(options: any, width = 800, height = 400): { chart: any; el: HTMLElement } {
  const el = host(width, height);
  const chart = KatuCharts.chart(el, { ...options, chart: { animation: false, ...options.chart } }) as any;
  charts.push(chart);
  return { chart, el };
}

export const ys = (series: any): (number | null)[] => series.data.map((p: any) => p.y);
export const nextFrame = () => new Promise(resolve => setTimeout(resolve, 60));
export const texts = (el: Element, selector: string) => Array.from(el.querySelectorAll(selector)).map(t => t.textContent);
