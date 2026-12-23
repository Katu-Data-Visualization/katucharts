// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { render, setupDom } from './lifecycle-helpers';

setupDom();
beforeAll(() => {
  const proto = SVGElement.prototype as any;
  proto.getScreenCTM = () => ({ inverse: () => ({}) });
  proto.createSVGPoint = () => ({ x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y }; } });
});

/** Points reported while the mouse sits on the point with the given x. */
function hover(chart: any, el: Element, x: number): any[] {
  const seen: any[] = [];
  chart.events.on('point:mouseover', (e: any) => seen.push(e));
  const point = chart.series[0].data.find((p: any) => p.x === x);
  const along = chart.xAxis[0].getPixelForValue(x);
  const across = chart.yAxis[0].getPixelForValue(point.y);
  const [clientX, clientY] = chart.options.chart.inverted ? [across, along] : [along, across];
  el.querySelector('svg')!.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY, bubbles: true }));
  return seen;
}

describe('hovering a line', () => {
  const data = [1, 2, 3, 4, 5, 6, 7, 8];

  it('finds the point on reversed, inverted and unsorted charts', () => {
    for (const options of [
      { xAxis: { reversed: true }, series: [{ type: 'line', data }] },
      { chart: { inverted: true }, series: [{ type: 'line', data }] },
      { series: [{ type: 'line', data: [[5, 1], [1, 6], [3, 2], [0, 5]] }] },
    ]) {
      const { chart, el } = render(options);
      expect(hover(chart, el, 1).map(e => e.point.x)).toEqual([1]);
    }
  });

  it('reports where the point is on an inverted chart', () => {
    const { chart, el } = render({ chart: { inverted: true }, series: [{ type: 'line', data }] });
    const [e] = hover(chart, el, 2);
    expect(e.plotY).toBeCloseTo(chart.xAxis[0].getPixelForValue(2));
    expect(e.plotX).toBeCloseTo(chart.yAxis[0].getPixelForValue(3));
  });

  it('reports the index in the series data', () => {
    const { chart, el } = render({ series: [{ type: 'line', data: [1, null, null, 4, 5] }] });
    expect(hover(chart, el, 3)[0].index).toBe(3);
    const long = render({ series: [{ type: 'line', data: Array.from({ length: 20000 }, (_, i) => (i % 50) + 1) }] });
    const seen: any[] = [];
    long.chart.events.on('point:mouseover', (e: any) => seen.push(e));
    long.el.querySelector('svg')!.dispatchEvent(new MouseEvent('mousemove', { clientX: 300, clientY: 100, bubbles: true }));
    expect(seen[0].index).toBe(seen[0].point.x);
  });
});
