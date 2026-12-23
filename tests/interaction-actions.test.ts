// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { all, cleanUp, num, render, stubTextMeasuring } from './helpers/series';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const square = (name: string, lon: number, lat: number) => ({
  type: 'Feature',
  properties: { name },
  geometry: { type: 'Polygon', coordinates: [[[lon, lat], [lon, lat + 10], [lon + 10, lat + 10], [lon + 10, lat], [lon, lat]]] },
});
const mapData = { type: 'FeatureCollection', features: [square('a', 0, 0), square('b', 40, 20), square('c', 150, 0)] };

describe('allowPointSelect', () => {
  for (const type of ['column', 'bar', 'scatter', 'bubble', 'waterfall']) {
    it(`gives a ${type} mark its own colour back when it is unselected`, () => {
      const { el } = render({ chart: { type }, series: [{ allowPointSelect: true, states: { select: { color: '#ff00ff' } }, data: [4, 6, 5].map((y, x) => ({ x, y, z: y })) }] });
      const mark = all(el, '.katucharts-series *').find(e => (e as any).__data__ && e.getAttribute('fill') && (e as any).__on?.some((o: any) => o.type === 'click'))!;
      const before = mark.getAttribute('fill');
      click(mark);
      expect(mark.getAttribute('fill')).toBe('#ff00ff');
      click(mark);
      expect(mark.getAttribute('fill')).toBe(before);
    });
  }
});

describe('linkedTo', () => {
  it('hides and shows linked series with the one they are bound to', () => {
    const { chart } = render({ series: [
      { id: 'a', name: 'A', data: [1, 2] },
      { name: 'by id', linkedTo: 'a', data: [1, 2] },
      { name: 'next', linkedTo: ':next', data: [1, 2] },
      { name: 'B', data: [1, 2] },
      { name: 'previous', linkedTo: ':previous', data: [1, 2] },
      { name: 'previous again', linkedTo: ':previous', data: [1, 2] },
    ] });
    const shown = () => chart.series.map((s: any) => Number(s.visible)).join('');
    chart.series[0].setVisible(false, false);
    expect(shown()).toBe('001111');
    chart.series[3].setVisible(false, false);
    expect(shown()).toBe('000000');
    chart.series[0].setVisible(true, false);
    expect(shown()).toBe('110000');
  });
});

describe('clicks across bundles', () => {
  it('share the list of handled clicks, so another bundle does not fire them again', async () => {
    const first = (await import('../src/series/BaseSeries')).handledClicks;
    vi.resetModules();
    const second = (await import('../src/series/BaseSeries')).handledClicks;
    expect(second).toBe(first);
  });
});

describe('drilling into a hierarchy', () => {
  const data = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { name: 'a1', parent: 'a', value: 3 }, { name: 'a2', parent: 'a', value: 2 }, { name: 'b1', parent: 'b', value: 4 }];
  const named = (el: Element, name: string) => all(el, '.katucharts-series *').find(e => (e as any).__data__?.data?.name === name)!;

  for (const type of ['treemap', 'sunburst']) {
    it(`keeps the ${type} way back inside a chart that has no title`, () => {
      const { chart, el } = render({ title: { text: null }, chart: { type }, series: [{ allowDrillToNode: true, data }] });
      click(named(el, 'A'));
      const crumbs = all(el, '[class*=breadcrumbs]')[0];
      const y = Number(crumbs.getAttribute('transform')!.match(/,\s*(-?[\d.]+)/)![1]);
      expect(chart.plotTop + y).toBeGreaterThanOrEqual(8);
      click(crumbs.querySelector('text')!);
      expect(named(el, 'B')).toBeTruthy();
    });

    it(`keeps the ${type} level through a redraw`, () => {
      const { chart, el } = render({ chart: { type }, series: [{ allowDrillToNode: true, data }] });
      click(named(el, 'A'));
      chart.redraw();
      expect(named(el, 'a1')).toBeTruthy();
      expect(named(el, 'B')).toBeUndefined();
    });
  }

  it('leaves the breadcrumbs of an untitled treemap clear of its cells', () => {
    const { el } = render({ title: { text: null }, chart: { type: 'treemap' }, series: [{ allowDrillToNode: true, data }] });
    click(named(el, 'A'));
    expect(Math.min(...all(el, '.katucharts-treemap-cell').map(c => num(c, 'y')))).toBeGreaterThanOrEqual(20);
  });
});

describe('maps', () => {
  const globe = (extra: any[] = []) => render({
    chart: { map: mapData },
    mapView: { projection: { name: 'Orthographic' } },
    series: [{ type: 'map', data: [], options3d: { enabled: true, autoRotate: false } }, ...extra],
  });
  const turn = (series: any, rotate: [number, number]) => {
    series.globeProjection.rotate(rotate);
    series.redrawGlobe();
  };

  it('keep a turned globe turned through redraw, resize and update', () => {
    const { chart } = globe();
    turn(chart.series[0], [-60, -20]);
    const angle = () => chart.series[0].globeProjection.rotate().slice(0, 2).map(Math.round);
    chart.redraw();
    expect(angle()).toEqual([-60, -20]);
    chart.setSize(500, 300, false);
    expect(angle()).toEqual([-60, -20]);
    chart.update({ title: { text: 'new' } });
    expect(angle()).toEqual([-60, -20]);
  });

  it('move points and flows with the globe and hide those on its far side', () => {
    const { chart, el } = globe([
      { type: 'mappoint', data: [{ id: 'near', lon: 5, lat: 5 }, { id: 'far', lon: 155, lat: 5 }] },
      { type: 'flowmap', data: [{ from: 'near', to: [45, 25] }, { from: 'near', to: 'far' }] },
    ]);
    const hidden = (sel: string) => all(el, sel).map(e => e.getAttribute('display') === 'none');
    const [near, far] = all(el, '.katucharts-mappoint-marker');
    expect(hidden('.katucharts-mappoint-marker')).toEqual([false, true]);
    expect(hidden('.katucharts-flowmap-link')).toEqual([false, true]);

    turn(chart.series[0], [-30, 0]);
    const [x, y] = chart.series[0].globeProjection([5, 5]);
    expect(num(near, 'cx')).toBeCloseTo(x);
    expect(num(near, 'cy')).toBeCloseTo(y);

    turn(chart.series[0], [-155, 0]);
    expect(near.getAttribute('display')).toBe('none');
    expect(far.getAttribute('display')).toBeNull();
  });

  it('start over when the projection changes', () => {
    const { chart } = globe();
    turn(chart.series[0], [-60, -20]);
    chart.update({ mapView: { projection: { name: 'Orthographic', rotation: [10, 0] } } });
    expect(chart.series[0].globeProjection.rotate()[0]).not.toBe(-60);
  });
});

describe('fullscreen where the browser has none for elements', () => {
  const open = () => {
    const { chart, el } = render({ chart: { type: 'column' }, series: [{ name: 'S', data: [1, 2] }] });
    el.style.position = 'relative';
    el.style.width = '300px';
    el.style.marginTop = '40px';
    chart.exporter.toggleFullScreen();
    return { chart, el, close: () => Array.from(el.querySelectorAll('button')).find(b => b.textContent === '\u2715') };
  };
  const restored = (el: HTMLElement) => {
    expect(el.style.position).toBe('relative');
    expect(el.style.width).toBe('300px');
    expect(el.style.marginTop).toBe('40px');
    expect(el.style.top).toBe('');
    expect(document.body.style.overflow).toBe('');
  };

  it('covers the page, and the close button gives it back', () => {
    const { chart, el, close } = open();
    expect(el.style.position).toBe('fixed');
    expect(document.body.style.overflow).toBe('hidden');
    expect(chart.chartWidth).toBe(window.innerWidth);
    close()!.click();
    restored(el);
    expect(chart.chartWidth).toBe(600);
    expect(close()).toBeUndefined();
  });

  it('ends with Escape, with the menu item again, and with the chart', () => {
    const byKey = open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    restored(byKey.el);
    const byMenu = open();
    byMenu.chart.exporter.toggleFullScreen();
    restored(byMenu.el);
    const byDestroy = open();
    byDestroy.chart.destroy();
    restored(byDestroy.el);
  });
});
