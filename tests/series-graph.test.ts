// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { all, cleanUp, num, pathNumbers, render, stubTextMeasuring, texts } from './helpers/series';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

describe('link series', () => {
  const links = (type: string, data: any[], extra: any = {}) => render({ series: [{ type, data, ...extra }] }).el;
  const span = (p: any) => p.__data__.endAngle - p.__data__.startAngle;

  it('read the weight of a link', () => {
    const el = links('sankey', [{ from: 'a', to: 'b', weight: 5 }, { from: 'a', to: 'c', value: 10 }]);
    expect(all(el, '.katucharts-sankey-link').map((l: any) => l.__data__.value)).toEqual([5, 10]);
    const wheel = links('dependencywheel', [{ from: 'a', to: 'b', weight: 5 }, { from: 'a', to: 'c', value: 10 }]);
    expect(all(wheel, '.katucharts-chord-arc').map((a: any) => a.__data__.value)).toEqual([15, 5, 10]);
  });

  it('accept 0 as a node id and draw links in their own color', () => {
    const data = [{ from: 0, to: 1, weight: 1, color: '#ff0000' }, { from: 1, to: 2, weight: 1 }];
    const sankey = all(links('sankey', data), '.katucharts-sankey-link');
    expect(sankey).toHaveLength(2);
    expect([sankey[0].getAttribute('fill'), sankey[0].getAttribute('stroke')]).toContain('#ff0000');
    const network = all(links('networkgraph', data), '.katucharts-network-link');
    expect(network.map(l => l.getAttribute('stroke'))).toEqual(['#ff0000', '#999']);
    expect(all(links('dependencywheel', data), '.katucharts-chord-arc')).toHaveLength(3);
  });

  it('size wheel nodes by everything that flows through them, one ribbon per direction', () => {
    const el = links('dependencywheel', [['a', 'b', 3], ['b', 'a', 1], ['a', 'c', 4], ['a', 'c', 2], ['c', 'c', 5]]);
    const arcs = all(el, '.katucharts-chord-arc').map(span);
    expect(arcs[1] / arcs[0]).toBeCloseTo(4 / 10);
    expect(arcs[2] / arcs[0]).toBeCloseTo(11 / 10);
    const ribbons = all(el, '.katucharts-chord').map((r: any) => r.__data__);
    expect(ribbons).toHaveLength(4);
    for (const { source, target } of ribbons) {
      expect(source.endAngle - source.startAngle).toBeCloseTo(target.endAngle - target.startAngle);
      expect((source.endAngle - source.startAngle) / arcs[0]).toBeCloseTo(source.value / 10);
    }
  });

  it('hide network labels when disabled and show them by default', () => {
    expect(texts(links('networkgraph', [['a', 'b']]), '.katucharts-network-label')).toEqual(['a', 'b']);
    expect(all(links('networkgraph', [['a', 'b']], { dataLabels: { enabled: false } }), '.katucharts-network-label')).toHaveLength(0);
  });

  it('draw every link of a large graph', () => {
    const data = Array.from({ length: 700 }, (_, i) => [i, Math.cos(i)]);
    expect(all(links('networkgraph', data), '.katucharts-network-link')).toHaveLength(700);
    expect(all(links('dependencywheel', data), '.katucharts-chord')).toHaveLength(700);
  }, 60000);
});

describe('trees', () => {
  const flat = [
    { id: 'eu', name: 'Europe' }, { id: 'as', name: 'Asia' },
    { name: 'France', parent: 'eu', value: 3 }, { name: 'Spain', parent: 'eu', value: 1 }, { name: 'Japan', parent: 'as', value: 4 },
  ];
  const arcs = (data: any[], extra: any = {}) => all(render({ series: [{ type: 'sunburst', data, ...extra }] }).el, '.katucharts-sunburst-arc').map((a: any) => a.__data__);
  const cells = (data: any[]) => all(render({ series: [{ type: 'treemap', data }] }).el, '.katucharts-treemap-cell').map((a: any) => a.__data__);

  it('with several tops hang from one centre', () => {
    const nodes = arcs(flat);
    expect(nodes.map(n => [n.data.name, n.depth, n.value])).toEqual(expect.arrayContaining([
      ['Europe', 1, 4], ['Asia', 1, 4], ['France', 2, 3], ['Spain', 2, 1], ['Japan', 2, 4],
    ]));
    expect(nodes).toHaveLength(5);
  });

  it('with one top keep it in the centre', () => {
    const nodes = arcs([{ id: 'w', name: 'World' }, { name: 'A', parent: 'w', value: 1 }, { name: 'B', parent: 'World', value: 3 }]);
    expect(nodes.map(n => [n.data.name, n.depth])).toEqual([['A', 1], ['B', 1]]);
    expect(nodes[1].x1 - nodes[1].x0).toBeCloseTo(2 * Math.PI * 0.75);
  });

  it('survive missing parents, loops and repeated ids', () => {
    expect(arcs([{ id: 'a', parent: 'b', value: 1 }, { id: 'b', parent: 'a', value: 1 }, { id: 'c', parent: 'gone', value: 1 }, { id: 'c', value: 1 }, { id: 's', parent: 's', value: 1 }])).toHaveLength(5);
  });

  it('accept ids on nested data', () => {
    expect(arcs([{ id: 'x', name: 'X', children: [{ id: 'y', name: 'Y', value: 2 }] }]).map(n => n.data.name)).toEqual(['X', 'Y']);
  });

  it('draw treemap leaves only, sized by their own value', () => {
    const nodes = cells(flat);
    expect(nodes.map(n => n.data.name).sort()).toEqual(['France', 'Japan', 'Spain']);
    expect(cells([{ name: 'A', value: 6 }, { name: 'B', value: 2 }]).map(n => n.value)).toEqual([6, 2]);
  });

  it('show new data after a drill', () => {
    const nested = (v: string) => [{ name: 'G', children: [{ name: v, value: 1 }, { name: `${v}2`, value: 1 }] }, { name: 'H', value: 1 }];
    const { chart, el } = render({ series: [{ type: 'treemap', allowDrillToNode: true, data: nested('old') }] });
    all(el, '.katucharts-treemap-cell').find((c: any) => c.__data__.data.name === 'G')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(all(el, '.katucharts-treemap-cell').map((c: any) => c.__data__.data.name)).toEqual(['old', 'old2']);
    (chart.series?.[0] ?? chart.seriesInstances[0]).setData(nested('new'), true, false);
    expect(all(el, '.katucharts-treemap-cell').map((c: any) => c.__data__.data.name)).toEqual(['new', 'new2']);
  });

  it('parse hostile label markup in bounded time', () => {
    const started = Date.now();
    cells([{ name: '</b>' + '<b>'.repeat(60000), value: 1 }]);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe('wordcloud', () => {
  it('draws [name, weight] rows', () => {
    const { el } = render({ series: [{ type: 'wordcloud', data: [['one', 3], ['two', 1]] }] });
    expect(texts(el, '.katucharts-wordcloud text')).toEqual(['one', 'two']);
  });
});

describe('bio series', () => {
  it('phylogenetic scale bar states the length it spans', () => {
    const tree = (len: number) => ({ name: '', children: [{ name: 'A', branchLength: len }, { name: 'B', branchLength: len / 2 }] });
    const bar = (len: number) => {
      const { el } = render({ series: [{ type: 'phylotree', treeData: tree(len), showBranchLengths: true, data: [] }] });
      const line = all(el, '.katucharts-phylo-tree > line')[0];
      if (!line) return null;
      const xs = all(el, '.katucharts-phylo-leaf').map(l => pathNumbers(l.getAttribute('transform'))[0]);
      return { label: Number(texts(el, '.katucharts-phylo-tree > text')[0]), px: num(line, 'x2'), perUnit: Math.max(...xs) / len };
    };
    for (const len of [0.4, 12, 3000]) {
      const b = bar(len)!;
      expect(b.px).toBeCloseTo(b.label * b.perUnit, 1);
    }
    expect(bar(0)).toBeNull();
  });

  it('violins of identical values have finite outlines', () => {
    for (const values of [[5, 5, 5, 5], [0, 0], [3]]) {
      for (const bandwidth of [undefined, 0]) {
        const { el } = render({ series: [{ type: 'violin', bandwidth, data: [{ x: 0, custom: { values } }] }] });
        const paths = all(el, '.katucharts-violin-point path');
        expect(paths).toHaveLength(2);
        for (const p of paths) expect(p.getAttribute('d')).not.toMatch(/NaN|Infinity/);
      }
    }
  });

  it('clustered heatmap leaves null cells out of the scale and keeps labels inside', () => {
    const { chart, el } = render({
      series: [{
        type: 'clusteredheatmap', xLabels: ['a', 'b'], yLabels: ['gene one', 'gene two'],
        rowDendrogram: { children: [{ name: 'r0' }, { name: 'r1' }] },
        data: [{ x: 0, y: 0, value: 5 }, { x: 1, y: 0, value: null }, { x: 0, y: 1, value: 9 }, { x: 1, y: 1, value: 7 }],
      }],
    });
    const cells = all(el, '.katucharts-cheatmap-cells rect');
    expect(cells[1].getAttribute('fill')).toBe('#e4e4e4');
    expect(new Set(cells.map(c => c.getAttribute('fill'))).size).toBe(4);
    const [mx, , hx] = pathNumbers(all(el, '.katucharts-cheatmap-row-dendro path')[0].getAttribute('d'));
    expect(hx).toBeLessThan(mx);
    const plot = (chart.series?.[0] ?? chart.seriesInstances[0]).context.plotArea;
    for (const t of all(el, '.katucharts-cheatmap-labels text')) {
      expect(num(t, 'x')).toBeLessThan(plot.width - 5);
      expect(num(t, 'y')).toBeLessThanOrEqual(plot.height);
    }
  });

  it('venn accepts set names with quotes and brackets', () => {
    const { el } = render({
      series: [{ type: 'venn', data: [{ sets: ['A"]'], value: 3 }, { sets: ['B_C'], value: 3 }, { sets: ['A"]', 'B_C'], value: 1, name: 'both' }] }],
    });
    expect(all(el, '.katucharts-venn-area')).toHaveLength(3);
  });
});

describe('sankey with explicit node columns', () => {
  const draw = (links: any[], nodes: any[]) => {
    const { chart, el } = render({ series: [{ type: 'sankey', data: links, nodes }] });
    const rects = all(el, '.katucharts-sankey-node').map((r: any) => r.__data__);
    return { rects, height: chart.series[0].context.plotArea.height, links: all(el, '.katucharts-sankey-link').map((l: any) => l.__data__) };
  };
  const at = (id: string, column: number) => ({ id, column });

  it.each([1, 1e6, 1e12])('fits the plot whatever the size of the weights (x%d)', unit => {
    const { rects, links, height } = draw(
      [{ from: 'a', to: 'c', weight: 40 * unit }, { from: 'b', to: 'c', weight: 10 * unit }],
      [at('a', 0), at('b', 0), at('c', 1)]);
    expect(rects).toHaveLength(3);
    for (const n of rects) {
      expect(n.y0).toBeGreaterThanOrEqual(0);
      expect(n.y1).toBeLessThanOrEqual(height + 0.01);
    }
    expect(links[0].width / links[1].width).toBeCloseTo(4);
    expect(links[0].width).toBeGreaterThan(height / 2);
  });

  it('leaves room for nodes too small to see', () => {
    const small = Array.from({ length: 12 }, (_, i) => `s${i}`);
    const { rects, height } = draw(
      [{ from: 'big', to: 'z', weight: 4e7 }, ...small.map(from => ({ from, to: 'z', weight: 1 }))],
      [at('big', 0), ...small.map(id => at(id, 0)), at('z', 1)]);
    expect(rects).toHaveLength(14);
    expect(Math.max(...rects.map((n: any) => n.y1))).toBeLessThanOrEqual(height + 0.01);
  });
});
