// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, setupDom } from './lifecycle-helpers';

setupDom();
afterEach(() => vi.useRealTimers());

const MARKS = { column: '.katucharts-column', scatter: '.katucharts-scatter-point', bubble: '.katucharts-bubble' };
const points = (y: number) => [{ x: 0, y: 30, z: 5 }, { x: 1, y, z: 5 }, { x: 2, y: 20, z: 5 }];

function hovering(type: keyof typeof MARKS, animation = false) {
  const { chart, el } = render({
    chart: { animation }, yAxis: { min: 0, max: 100 }, tooltip: { hideDelay: 0 },
    series: [{ type, name: 'S', animation: false, data: points(40) }],
  });
  const mark = el.querySelectorAll(MARKS[type])[1];
  mark.dispatchEvent(new MouseEvent('mouseover'));
  const tooltip = () => {
    const box = el.querySelector<HTMLElement>('.katucharts-tooltip');
    return box && box.style.display !== 'none' ? box.textContent! : '';
  };
  return { chart, el, tooltip };
}

describe('a hovered mark', () => {
  for (const type of Object.keys(MARKS) as (keyof typeof MARKS)[]) {
    for (const animation of [false, true]) {
      it(`shows its new value after a data update (${type}, animation ${animation})`, () => {
        const { chart, tooltip } = hovering(type, animation);
        expect(tooltip()).toContain('40');
        chart.series[0].setData(points(42));
        expect(tooltip()).toContain('42');
        expect(tooltip()).not.toContain('40');
      });
    }

    it(`takes its tooltip along when the series is replaced (${type})`, () => {
      vi.useFakeTimers();
      const { chart, tooltip } = hovering(type);
      chart.series[0].updateSeries({ type: 'area' });
      vi.advanceTimersByTime(1000);
      expect(tooltip()).toBe('');
    });
  }
});

describe('drawing again', () => {
  it('shows points edited in place when their series is updated', () => {
    const { chart, el } = render({
      chart: { animation: false }, yAxis: { min: 0, max: 100 }, series: [{ type: 'column', animation: false, data: points(40) }],
    });
    chart.series[0].data[1].color = '#ff0000';
    chart.series[0].updateSeries({});
    expect(el.querySelectorAll('.katucharts-column')[1].getAttribute('fill')).toBe('#ff0000');
  });

  it('brings the navigator to the data of an options update', () => {
    const { chart, el } = render({
      chart: { animation: false }, navigator: { enabled: true }, series: [{ type: 'line', animation: false, data: [1, 9, 1, 9] }],
    });
    const drawn = () => [...el.querySelectorAll('[class*="navigator"] path')].map(p => p.getAttribute('d')).join();
    const before = drawn();
    expect(before).not.toBe('');
    chart.update({ series: [{ data: [9, 1, 5, 5] }] });
    expect(drawn()).not.toBe(before);
  });
});
