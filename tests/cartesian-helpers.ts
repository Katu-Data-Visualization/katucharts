import KatuCharts from '../src/index';
import '../src/finance';

const charts: any[] = [];

export function polyfillSvg(): void {
  const proto = SVGElement.prototype as any;
  proto.getBBox ??= function () { return { x: 0, y: 0, width: 40, height: 12 }; };
  proto.getComputedTextLength ??= function () { return (this.textContent?.length ?? 0) * 7; };
}

/** Renders without animation, so the final geometry is on the marks at once. */
export function render(options: any, width = 600, height = 400): { chart: any; el: HTMLElement } {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: width });
  Object.defineProperty(el, 'clientHeight', { value: height });
  document.body.appendChild(el);
  const chart: any = KatuCharts.chart(el, {
    ...options,
    chart: { animation: false, width, height, ...options.chart },
  });
  charts.push(chart);
  return { chart, el };
}

export function cleanUp(): void {
  charts.splice(0).forEach(c => c.destroy());
  document.body.innerHTML = '';
}

export function rects(el: HTMLElement, selector: string) {
  return Array.from(el.querySelectorAll(selector)).map(r => {
    const n = (name: string) => parseFloat(r.getAttribute(name) ?? 'NaN');
    return { x: n('x'), y: n('y'), w: n('width'), h: n('height'), fill: r.getAttribute('fill') };
  });
}

export function plot(chart: any): { width: number; height: number } {
  return chart.series[0].context.plotArea;
}
