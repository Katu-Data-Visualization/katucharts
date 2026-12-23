// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import KatuCharts from '../src/index';
import { host, nextFrame, render, setupDom } from './lifecycle-helpers';

setupDom();
afterEach(() => vi.restoreAllMocks());

describe('destroy', () => {
  it('leaves nothing in the container', () => {
    for (const options of [
      { chart: { scrollablePlotArea: { minWidth: 1500 } } },
      { accessibility: { screenReaderSection: { beforeChartFormat: '<b>{chartTitle}</b>', afterChartFormat: 'x' } } },
      { caption: { text: 'c', useHTML: true } },
    ]) {
      const el = host();
      KatuCharts.chart(el, { ...options, series: [{ type: 'line', data: [1, 2, 3] }] } as any).destroy();
      expect(el.children).toHaveLength(0);
    }
  });

  it('stops announcing new data', () => {
    const started = vi.spyOn(globalThis, 'setInterval');
    const stopped = vi.spyOn(globalThis, 'clearInterval');
    const chart = KatuCharts.chart(host(), {
      accessibility: { announceNewData: { enabled: true } }, series: [{ type: 'line', data: [1] }],
    } as any);
    const timers = started.mock.results.map(r => r.value);
    chart.destroy();
    const cleared = stopped.mock.calls.map(c => c[0]);
    expect(timers.length).toBeGreaterThan(0);
    for (const timer of timers) expect(cleared).toContain(timer);
  });

  it('cancels a pending draw', async () => {
    const { chart, el } = render({ series: [{ data: [1, 2] }] });
    chart.series[0].addPoint(3);
    chart.series[0].addPoint(4);
    const [series] = chart.series;
    chart.destroy();
    series.addPoint(5);
    chart.update({ title: { text: 't' } });
    await nextFrame();
    expect(el.children).toHaveLength(0);
  });
});

describe('listeners', () => {
  it('do not pile up over redraws and updates', () => {
    const { chart } = render({
      xAxis: { crosshair: true },
      series: [{ type: 'arearange', data: [[0, 1, 2], [1, 2, 3]] }, { type: 'line', data: [1, 2] }],
    });
    const count = () => [...chart.events.listeners.values()].reduce((n: number, l: any[]) => n + l.length, 0);
    const before = count();
    for (let i = 0; i < 5; i++) {
      chart.redraw();
      chart.update({ tooltip: { valueSuffix: `${i}` }, xAxis: { crosshair: { width: i + 1 } } });
    }
    expect(count()).toBe(before);
  });
});

describe('accessibility', () => {
  const region = (el: Element) => el.querySelector('.katucharts-screen-reader-region')!.textContent;

  it('prints titles and names as they are in the screen reader section', () => {
    const { el } = render({
      accessibility: { screenReaderSection: { beforeChartFormat: '{chartTitle}|{seriesList}|{chartTitle}' } },
      title: { text: 'Cost $& {seriesList}' },
      series: [{ type: 'line', name: "US$' x", data: [1] }],
    });
    expect(region(el)).toBe("Cost $& {seriesList}|US$' x|Cost $& {seriesList}");
  });

  it('announces the first point on the first arrow, from the current series', () => {
    const { chart, el } = render({ series: [{ type: 'line', name: 'S', data: [1, 2] }] });
    chart.redraw();
    chart.series[0].setData([8, 9]);
    const press = (key: string) => el.querySelector('svg')!.dispatchEvent(new KeyboardEvent('keydown', { key }));
    press('ArrowRight');
    expect(document.getElementById('katucharts-announcer')!.textContent).toContain('point 1: value 8');
  });

  it('describes the series groups again after a redraw', () => {
    const { chart, el } = render({ series: [{ name: 'A', data: [1] }, { name: 'B', data: [1] }] });
    chart.redraw();
    expect(el.querySelector('.katucharts-series')!.getAttribute('aria-label')).toContain('A');
  });
});
