// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { select } from 'd3-selection';

const measured = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../src/utils/chartText', async (original) => ({
  ...await original<typeof import('../src/utils/chartText')>(),
  measureTextWidth: (text: string) => { measured.calls++; return text.length * 10; },
}));

import { labelFontMetrics, resolveLabelText, wrapLabelLines } from '../src/series/pie/directLabels';

const metrics = labelFontMetrics({});

function wrap(text: string, width: number, maxLines?: number): string[] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  wrapLabelLines(select(el), text, width, metrics, 0, maxLines);
  return el.children.length ? Array.from(el.children, c => c.textContent!) : [el.textContent!];
}

describe('pie labels', () => {
  it('fill the last line before the ellipsis', () => {
    expect(wrap('one two', 100)).toEqual(['one two']);
    expect(wrap('one two three', 60)).toEqual(['one', 'two', 'three']);
    expect(wrap('one two three four five', 60)).toEqual(['one', 'two', 'three…']);
    expect(wrap('aaaa bbbb cccc', 90, 1)).toEqual(['aaaa bbb…']);
    expect(wrap('a bbbbbbbb c', 20, 1)).toEqual(['a…']);
  });

  it('cap very long names', () => {
    const text = (name: string) => resolveLabelText({ format: '{point.name}' }, { name }, 's', '#000').text;
    expect(text('x'.repeat(1000))).toHaveLength(1000);
    expect(text(`<b style="color:red">${'x'.repeat(995)}</b>`)).toHaveLength(995);
    const long = text('word<b '.repeat(2000));
    expect(long).toHaveLength(1001);
    measured.calls = 0;
    expect(wrap(long, 200)).toEqual(['word<b word<b word<b', 'word<b word<b word<b', 'word<b word<b word<…']);
    expect(measured.calls).toBeLessThan(200);
  });
});
