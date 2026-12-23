// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { nextFrame, render, setupDom } from './lifecycle-helpers';

setupDom();
beforeAll(() => {
  const proto = SVGElement.prototype as any;
  proto.getScreenCTM = () => ({ inverse: () => ({}) });
  proto.createSVGPoint = () => ({ x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y }; } });
});

const all = (el: Element, selector: string): Element[] => [...el.querySelectorAll(selector)];
const attrs = (el: Element, selector: string, name: string) => all(el, selector).map(e => e.getAttribute(name));
const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
const animated = { animation: true };

describe('drawing over what is there', () => {
  it.each([
    ['column', '.katucharts-column'], ['bar', '.katucharts-column'],
    ['scatter', '.katucharts-scatter-point'], ['bubble', '.katucharts-bubble'],
  ])('keeps the %s elements when only the title changes', (type, mark) => {
    const { chart, el } = render({ series: [{ type, data: [[0, 5, 1], [1, 6, 2]] }] });
    const before = all(el, mark);
    chart.update({ title: { text: 'Other' } });
    expect(before).toHaveLength(2);
    expect(all(el, mark)).toHaveLength(2);
    expect(all(el, mark).every((e, i) => e === before[i])).toBe(true);
  });

  it('leaves a series alone when another one changes inside the same axes', async () => {
    const { chart, el } = render({
      series: [{ type: 'line', data: [0, 10, 0] }, { type: 'line', data: [1, 2, 3] }],
    });
    const [first, second] = all(el, '.katucharts-line');
    chart.series[1].setData([3, 2, 1]);
    await nextFrame();
    expect(all(el, '.katucharts-line').includes(first)).toBe(true);
    expect(all(el, '.katucharts-line').includes(second)).toBe(false);
  });

  it('draws every series again when the scale changes', async () => {
    const data = [{ type: 'column', data: [1, 2] }, { type: 'column', data: [1, 2] }];
    const { chart, el } = render({ series: data });
    chart.series[1].setData([1, 200]);
    await nextFrame();
    const drawn = attrs(el, '.katucharts-column', 'height');
    const fresh = render({ series: [data[0], { type: 'column', data: [1, 200] }] });
    expect(drawn).toEqual(attrs(fresh.el, '.katucharts-column', 'height'));
  });

  it('swaps the shapes when stacking is switched on', () => {
    const { chart, el } = render({ series: [{ type: 'column', data: [1, 2] }, { type: 'column', data: [3, 4] }] });
    chart.update({ plotOptions: { series: { stacking: 'normal' } } });
    expect(all(el, '.katucharts-column').map(e => e.nodeName)).toEqual(['path', 'path', 'path', 'path']);
  });

  it('gives a line its new colour and width on an animated update', () => {
    const { chart, el } = render({ chart: animated, series: [{ type: 'line', data: [1, 2] }] });
    chart.update({ series: [{ color: '#123456', lineWidth: 5 }] });
    expect(attrs(el, '.katucharts-line', 'stroke')).toEqual(['#123456']);
    expect(attrs(el, '.katucharts-line', 'stroke-width')).toEqual(['5']);
  });

  it('draws the axes again only when they change', async () => {
    const { chart, el } = render({ series: [{ type: 'line', data: [0, 10, 0] }] });
    const tick = all(el, '.tick')[0];
    chart.series[0].setData([0, 10, 5]);
    await nextFrame();
    expect(all(el, '.tick')[0] === tick).toBe(true);
    chart.series[0].setData([0, 100, 5]);
    await nextFrame();
    expect(all(el, '.tick').includes(tick)).toBe(false);
  });
});

describe('entry animation', () => {
  it.each([['scatter', '.katucharts-scatter-point'], ['bubble', '.katucharts-bubble']])(
    'does not replay for a %s chart on update()', async (type, mark) => {
      const { chart, el } = render({ chart: animated, series: [{ type, data: [[0, 5, 1], [1, 6, 2]] }] });
      await wait(1500);
      const before = attrs(el, mark, 'r');
      expect(before.every(r => Number(r) > 0)).toBe(true);
      chart.update({ title: { text: 'Other' } });
      expect(attrs(el, mark, 'r')).toEqual(before);
    });
});

describe('hover over a redraw', () => {
  const move = (el: Element, type: string, clientX: number, clientY: number) =>
    el.querySelector('svg')!.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));
  const setUp = (data: number[]) => {
    const { chart, el } = render({ series: [{ type: 'line', data }, { type: 'line', data: [1, 2, 3] }] });
    const events: string[] = [];
    chart.events.on('point:mouseover', (e: any) => events.push(`over ${e.point.x}`));
    chart.events.on('point:mouseout', (e: any) => events.push(`out ${e.point.x}`));
    move(el, 'mousemove', chart.xAxis[0].getPixelForValue(2), chart.yAxis[0].getPixelForValue(data[2]));
    return { chart, el, events };
  };

  it('stays on the point when another series gets data, and ends when the pointer leaves', async () => {
    const { chart, el, events } = setUp([5, 6, 7, 8]);
    expect(events).toEqual(['over 2']);
    chart.series[1].addPoint({ x: 3, y: 3 });
    await nextFrame();
    chart.redraw();
    expect(events).toEqual(['over 2']);
    move(el, 'mouseleave', 9999, 9999);
    expect(events).toEqual(['over 2', 'out 2']);
  });

  it('ends when the point is gone', async () => {
    const { chart, events } = setUp([5, 6, 7, 8]);
    chart.series[0].setData([5, 6]);
    await nextFrame();
    expect(events).toEqual(['over 2', 'out 2']);
  });

  it.each([
    ['column', '.katucharts-column'], ['scatter', '.katucharts-scatter-point'], ['bubble', '.katucharts-bubble'],
  ])('ends when a hovered %s mark is removed', async (type, mark) => {
    const { chart, el } = render({ series: [{ type, data: [[0, 5, 1], [1, 6, 2]] }] });
    const events: string[] = [];
    chart.events.on('point:mouseout', (e: any) => events.push(`out ${e.point.x}`));
    all(el, mark)[1].dispatchEvent(new MouseEvent('mouseover'));
    chart.series[0].setData([[0, 5, 1]]);
    await nextFrame();
    expect(all(el, mark)).toHaveLength(1);
    expect(events).toEqual(['out 1']);
  });
});
