// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import KatuCharts from '../src/index';
import { render, resizeHost, setupDom, texts, ys } from './lifecycle-helpers';

setupDom();

describe('chart.update merges axes', () => {
  const base = () => render({ xAxis: { categories: ['a', 'b', 'c'] }, yAxis: { min: 0, max: 50 }, series: [{ data: [1, 2, 3] }] });

  it('given as an object', () => {
    const { chart } = base();
    chart.update({ xAxis: { title: { text: 'Month' } }, yAxis: { title: { text: 'EUR' } } });
    expect(chart.xAxis[0].config.categories).toEqual(['a', 'b', 'c']);
    expect(chart.yAxis[0].config).toMatchObject({ min: 0, max: 50, title: { text: 'EUR' } });
  });

  it('given as an array, by position and id', () => {
    const { chart } = render({
      yAxis: [{ min: 0, max: 9 }, { id: 'right', opposite: true, max: 5 }],
      series: [{ data: [1, 2, 3] }, { yAxis: 1, data: [1, 2, 3] }],
    });
    chart.update({ yAxis: [{ max: 20 }] });
    expect(chart.yAxis.map((a: any) => a.config.max)).toEqual([20, 5]);
    chart.update({ yAxis: [{ id: 'right', min: 1 }] });
    expect(chart.yAxis[1].config).toMatchObject({ opposite: true, min: 1, max: 5 });
    chart.update({ yAxis: { max: 30 } });
    expect(chart.yAxis.map((a: any) => a.config.max)).toEqual([30, 5]);
    chart.update({ yAxis: [{}] }, true, true);
    expect(chart.yAxis).toHaveLength(1);
  });

  it('and keeps the default axis options when a second axis joins', () => {
    const { chart } = base();
    const { gridLineColor } = chart.yAxis[0].config;
    chart.update({ yAxis: [{}, { opposite: true }] });
    expect(chart.yAxis[0].config).toMatchObject({ gridLineColor, max: 50 });
    chart.addAxis({ id: 'third' }, false);
    expect(chart.yAxis).toHaveLength(3);
    chart.update({ title: { text: 't' } });
    expect(chart.yAxis[2].config.id).toBe('third');
  });
});

describe('chart.update and the series list', () => {
  const three = () => render({ series: [{ name: 'A', data: [1] }, { name: 'B', data: [2] }, { name: 'C', data: [3] }] });

  it('removes the series a shorter list leaves out, unless told not to', () => {
    const { chart } = three();
    const c = chart.series[2];
    chart.update({ series: [{ name: 'A', data: [1] }, { name: 'C', data: [30] }] });
    expect(chart.series.map((s: any) => [s.name, ys(s)[0]])).toEqual([['A', 1], ['C', 30]]);
    expect(chart.series[1]).toBe(c);
    chart.update({ series: [{ data: [7] }] }, true, false);
    expect(chart.series.map((s: any) => ys(s)[0])).toEqual([7, 30]);
  });

  it('matches by id when the order changes', () => {
    const { chart } = render({ series: [{ id: 'a', data: [1] }, { id: 'b', data: [2] }] });
    const [a, b] = chart.series;
    a.hide();
    chart.update({ series: [{ id: 'b' }, { id: 'a' }] });
    expect(chart.series).toEqual([b, a]);
    expect(chart.series.map((s: any) => s.visible)).toEqual([true, false]);
  });
});

describe('chart.update applies', () => {
  it('plot options, size, background, legend and tooltip', () => {
    const { chart, el } = render({ series: [{ name: 'S', data: [1, 2, 3] }] });
    chart.update({
      plotOptions: { series: { dataLabels: { enabled: true }, lineWidth: 7 } },
      chart: { height: 300, backgroundColor: '#112233' },
      legend: { enabled: false },
      tooltip: { valueSuffix: 'zz' },
    });
    expect(chart.series[0].config.lineWidth).toBe(7);
    expect(el.querySelector('svg')!.getAttribute('height')).toBe('300');
    expect(el.querySelectorAll('.katucharts-background')).toHaveLength(1);
    expect(el.querySelector('.katucharts-background')!.getAttribute('fill')).toBe('#112233');
    expect(texts(el, '.katucharts-legend text')).toEqual([]);
    expect(texts(el, '.katucharts-data-labels text')).toEqual(['1', '2', '3']);
    chart.events.emit('point:mouseover', { point: chart.series[0].data[1], index: 1, series: chart.series[0], plotX: 5, plotY: 5 });
    expect(el.querySelectorAll('.katucharts-tooltip')).toHaveLength(1);
    expect(el.querySelector('.katucharts-tooltip')!.textContent).toContain('2zz');
  });

  it('exporting options without resetting the others', () => {
    const { chart } = render({ exporting: { filename: 'my', scale: 4 }, series: [{ data: [1] }] });
    chart.update({ title: { text: 't' } });
    expect(chart.options.exporting).toMatchObject({ filename: 'my', scale: 4 });
  });

  it('visibility set in the options', () => {
    const { chart, el } = render({ series: [{ data: [1, 2] }, { data: [3, 4] }] });
    chart.series[0].hide();
    chart.update({ series: [{ visible: true }, { visible: false }] });
    expect(chart.series.map((s: any) => s.visible)).toEqual([true, false]);
    const groups = Array.from(el.querySelectorAll<SVGElement>('.katucharts-series'));
    expect(groups.map(g => g.style.display)).toEqual(['', 'none']);
  });

  it('a change of type to a series that takes it from the chart', () => {
    const { chart } = render({ chart: { type: 'line' }, series: [{ data: [1, 2] }, { type: 'area', data: [1, 2] }] });
    chart.update({ chart: { type: 'column' } });
    expect(chart.series.map((s: any) => s.type)).toEqual(['column', 'area']);
  });
});

describe('changes made at run time survive', () => {
  it('data through update, resize and type change', () => {
    const { chart } = render({ series: [{ type: 'line', data: [1, 2, 3] }] });
    chart.series[0].setData([{ x: 0, y: 7 }, { x: 1, y: 8 }]);
    chart.update({ title: { text: 't' } });
    chart.setSize(650, 400);
    chart.series[0].addPoint(9);
    chart.update({ series: [{ type: 'column' }] });
    expect(ys(chart.series[0])).toEqual([7, 8, 9]);
    chart.update({ series: [{ data: [1] }] });
    expect(ys(chart.series[0])).toEqual([1]);
  });

  it('hidden series and hidden pie slices', () => {
    const { chart } = render({ series: [{ type: 'line', data: [1, 2] }, { type: 'pie', showInLegend: true, data: [['a', 1], ['b', 2]] }] });
    chart.series[0].hide();
    chart.series[1].toggleLegendItem(0);
    chart.setSize(650, 400);
    chart.redraw();
    chart.update({ title: { text: 't' } });
    expect(chart.series[0].visible).toBe(false);
    expect(chart.series[1].data[0].visible).toBe(false);
  });

  it('series objects', () => {
    const { chart, el } = render({ series: [{ data: [1, 2, 3] }] });
    const first = chart.series[0];
    const added = chart.addSeries({ data: [1, 2] });
    chart.setSize(650, 400);
    chart.redraw();
    chart.update({ subtitle: { text: 's' } });
    expect(chart.series).toEqual([first, added]);
    added.hide();
    expect(chart.series[1].visible).toBe(false);
    added.setData([5, 6, 7]);
    expect(el.querySelectorAll('.katucharts-series')).toHaveLength(2);
  });

  it('axis objects', () => {
    const { chart } = render({ series: [{ data: [1, 2, 3] }] });
    const [axis] = chart.xAxis;
    chart.update({ title: { text: 't' } });
    chart.redraw();
    expect(chart.xAxis[0]).toBe(axis);
    axis.setExtremes(0, 1);
    expect(chart.xAxis[0].getExtremes()).toMatchObject({ min: 0, max: 1 });
  });

  it('series added without a redraw', () => {
    const { chart, el } = render({ series: [{ data: [1, 2, 3] }] });
    const added = chart.addSeries({ data: [4] }, false);
    added.addPoint(5, false);
    chart.series[0].addPoint(4);
    expect(chart.series[1]).toBe(added);
    expect(ys(added)).toEqual([4, 5]);
    expect(el.querySelectorAll('.katucharts-series')).toHaveLength(2);
  });
});

describe('addSeries', () => {
  it('resolves the series like an initial one', () => {
    const { chart } = render({
      chart: { type: 'column' },
      plotOptions: { column: { stacking: 'normal', dataLabels: { enabled: true } } },
      series: [{ data: [1, 2, 3] }],
    });
    chart.addSeries({ data: [3, 4, 5] });
    expect(chart.series[1].type).toBe('column');
    expect(chart.series[1].config).toMatchObject({ index: 1, stacking: 'normal' });
    expect(chart.series[1].config.dataLabels.enabled).toBe(true);
    expect(chart.series[1].getColor()).not.toBe(chart.series[0].getColor());
  });
});

describe('responsive rules', () => {
  const axes = {
    xAxis: [{ categories: ['Jan', 'Feb', 'Mar'] }],
    yAxis: [{ min: 0, max: 100, title: { text: 'L' } }, { opposite: true, min: 0, max: 5 }],
    series: [{ data: [10, 20, 30] }, { yAxis: 1, data: [4, 5, 1] }],
  };

  it('the built-in one keeps every axis and its options', () => {
    const { chart } = render(axes, 450);
    expect(chart.xAxis[0].config.categories).toEqual(['Jan', 'Feb', 'Mar']);
    expect(chart.yAxis.map((a: any) => a.config.max)).toEqual([100, 5]);
    expect(chart.yAxis.map((a: any) => a.config.labels.style.fontSize)).toEqual(['9px', '9px']);
  });

  it('a plain axis object in the user\'s rule goes to the first axis', () => {
    const { chart } = render({
      ...axes,
      responsive: { rules: [{ condition: { maxWidth: 500 }, chartOptions: { yAxis: { max: 60 } } }] },
    }, 450);
    expect(chart.yAxis.map((a: any) => a.config.max)).toEqual([60, 5]);
  });

  it('stop applying when the chart grows, and keep run-time changes', () => {
    const { chart, el } = render({
      ...axes,
      responsive: { rules: [{ condition: { maxWidth: 500 }, chartOptions: { legend: { enabled: false }, series: [{ lineWidth: 9 }] } }] },
    });
    chart.series[0].setData([1, 2, 3]);
    chart.series[1].hide();
    resizeHost(el, 450);
    chart.reflow();
    expect(chart.series[0].config.lineWidth).toBe(9);
    expect(chart.options.legend.enabled).toBe(false);
    resizeHost(el, 800);
    chart.reflow();
    expect(chart.series[0].config.lineWidth).not.toBe(9);
    expect(chart.options.legend.enabled).not.toBe(false);
    expect(ys(chart.series[0])).toEqual([1, 2, 3]);
    expect(chart.series[1].visible).toBe(false);
  });
});

describe('separate charts', () => {
  it('do not write on the shared defaults', () => {
    render({ chart: undefined, series: [{ type: 'bar', data: [1, 2] }] });
    const { chart } = render({ chart: { inverted: true }, series: [{ type: 'line', data: [1, 2] }] });
    expect(chart.options.chart.inverted).toBe(true);
  });

  it('keep their own time zone setting', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const options = (useUTC: boolean) => ({
      time: { useUTC },
      xAxis: { type: 'datetime', labels: { style: {} } },
      series: [{ data: [[Date.UTC(2024, 2, 9, 22), 1], [Date.UTC(2024, 2, 10, 12), 2]] }],
    });
    const { chart, el } = render(options(true));
    const labels = () => texts(el, '.katucharts-axis-x .tick text');
    const first = labels();
    render(options(false));
    chart.redraw();
    expect(labels()).toEqual(first);
    vi.unstubAllEnvs();
  });
});

describe('titles', () => {
  it('setTitle makes room for a new title', () => {
    const { chart } = render({ series: [{ data: [1, 2] }] });
    const top = chart.plotTop;
    chart.setTitle({ text: 'A title' }, { text: 'and more' });
    expect(chart.plotTop).toBeGreaterThan(top);
    chart.redraw();
    expect(chart.options.title.text).toBe('A title');
  });
});

describe('draw events', () => {
  it('fire after an update and a legend toggle', () => {
    const redraw = vi.fn();
    const { chart } = render({ chart: { events: { redraw } }, series: [{ data: [1, 2] }] });
    chart.update({ title: { text: 't' } });
    expect(redraw).toHaveBeenCalledTimes(1);
    chart.series[0].hide();
    expect(redraw).toHaveBeenCalledTimes(2);
  });
});

describe('drilldown', () => {
  const options = {
    chart: { type: 'column' },
    plotOptions: { column: { dataLabels: { enabled: true } } },
    xAxis: { type: 'category' },
    drilldown: { animation: false, series: [{ id: 'd', name: 'Detail', data: [['x', 5], ['y', 6]] }] },
    series: [{ name: 'Top', data: [{ name: 'A', y: 1, drilldown: 'd' }, { name: 'B', y: 2 }] }],
  };

  it('honours plotOptions and returns to the same series', () => {
    const { chart } = render(options);
    const top = chart.series[0];
    top.addPoint({ name: 'C', y: 3 });
    chart.events.emit('point:click', { point: top.data[0], index: 0, series: top });
    expect(chart.series.map((s: any) => s.name)).toEqual(['Detail']);
    expect(chart.series[0].config.dataLabels.enabled).toBe(true);
    chart.update({ title: { text: 't' } });
    expect(ys(chart.series[0])).toEqual([5, 6]);
    chart.interactions.drilldown.drillUp();
    expect(chart.series[0]).toBe(top);
    expect(ys(top)).toEqual([1, 2, 3]);
  });

  it('ignores a second click while it animates', () => {
    const { chart } = render({ ...options, drilldown: { ...options.drilldown, animation: { duration: 400 } } });
    const click = () => chart.events.emit('point:click', { point: chart.series[0].data[0], index: 0, series: chart.series[0] });
    click();
    click();
    expect(chart.interactions.drilldown.getCurrentLevel()).toBe(1);
  });
});

describe('range selector', () => {
  it('keeps its window when the chart is drawn again', () => {
    const day = 86400000;
    const { chart } = render({
      rangeSelector: { enabled: true, buttons: [{ type: 'day', count: 5, text: '5d' }], selected: 0 },
      xAxis: { type: 'datetime' },
      series: [{ type: 'line', data: Array.from({ length: 60 }, (_, i) => [i * day, i]) }],
    });
    const window = () => { const { min, max } = chart.xAxis[0].getExtremes(); return [+min / day, +max / day]; };
    expect(window()).toEqual([54, 59]);
    chart.redraw();
    expect(window()).toEqual([54, 59]);
  });
});

describe('global options', () => {
  it('set later do not restyle a chart on its next update', () => {
    const { chart } = render({ series: [{ data: [1, 2] }] });
    const before = chart.options.colors.slice();
    KatuCharts.setOptions({ colors: ['#123456'] });
    chart.update({ title: { text: 't' } });
    KatuCharts.setOptions({ colors: before });
    expect(chart.options.colors).toEqual(before);
  });
});
