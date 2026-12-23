// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, footer, mount, seq, wait } from './datatable-helpers';

const respond = (body: any, status = 200) => new Response(JSON.stringify(body), { status });
const query = (call: any[]) => Object.fromEntries(new URL(call[0], 'http://x').searchParams);

afterEach(() => vi.unstubAllGlobals());

describe('server-side mode', () => {
  const options = { serverSide: { enabled: true, url: '/api', debounceMs: 5 }, pagination: { pageSize: 10 } };

  it('shows the page it receives and asks again when the query changes', async () => {
    const fetch = vi.fn(async () => respond({ data: seq(10), total: 95 }));
    vi.stubGlobal('fetch', fetch);
    const { table, host } = mount(options);
    expect(host.querySelector<HTMLElement>('.katucharts-dt-loading')!.style.display).toBe('flex');
    await wait(10);
    expect(all(host, 'tr.katucharts-dt-row')).toHaveLength(10);
    expect(footer(host)).toBe('Showing 1-10 of 95');

    table.goToPage(2);
    await wait(10);
    expect(footer(host)).toBe('Showing 11-20 of 95');
    table.sort('id', 'desc');
    table.setFilter('name', 'zzz');
    table.search('q');
    await wait(30);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(query(fetch.mock.calls[1] as any)).toMatchObject({ page: '2', pageSize: '10' });
    expect(query(fetch.mock.calls[2] as any)).toEqual({
      page: '1', pageSize: '10', sort: '[{"column":"id","direction":"desc"}]', filters: '{"name":"zzz"}', search: 'q',
    });
    expect(all(host, 'tr.katucharts-dt-row')).toHaveLength(10);
  });

  it('opens on the initial page and column visibility', async () => {
    const fetch = vi.fn(async () => respond({ data: seq(10), total: 95 }));
    vi.stubGlobal('fetch', fetch);
    const { host } = mount({
      ...options, initialState: { pagination: { pageSize: 10, pageIndex: 2 }, columnVisibility: { id: false } },
    });
    await wait(10);
    expect(query(fetch.mock.calls[0] as any)).toMatchObject({ page: '3' });
    expect(footer(host)).toBe('Showing 21-30 of 95');
    expect(all(host, 'thead tr:first-child th')).toHaveLength(1);
  });

  it('ignores late responses', async () => {
    const pending: Array<(r: Response) => void> = [];
    vi.stubGlobal('fetch', () => new Promise(resolve => pending.push(resolve)));
    const { table } = mount(options);
    table.goToPage(1);
    await wait(5);
    pending[1](respond({ data: [{ id: 'new' }], total: 1 }));
    await wait(5);
    pending[0](respond({ data: [{ id: 'old' }], total: 1 }));
    await wait(5);
    expect(table.getData()).toEqual([{ id: 'new' }]);
  });

  it('reports a failed request and stops when destroyed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => respond({}, 500));
    const error = vi.fn();
    const { host } = mount({ ...options, events: { error } });
    await wait(10);
    expect(error).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('No data available');

    let resolve!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise(r => { resolve = r; }));
    const late = mount(options);
    late.table.destroy();
    resolve(respond({ data: seq(2) }));
    await wait(5);
    expect(late.host.innerHTML).toBe('');
  });

  it('keeps the last loadFromUrl call, not the last response', async () => {
    const pending: Array<(r: Response) => void> = [];
    vi.stubGlobal('fetch', () => new Promise(resolve => pending.push(resolve)));
    const { table } = mount({ data: [] });
    const first = table.loadFromUrl('/a');
    const second = table.loadFromUrl('/b');
    pending[1](respond([{ id: 'b' }]));
    await second;
    pending[0](respond([{ id: 'a' }]));
    await first;
    expect(table.getData()).toEqual([{ id: 'b' }]);
  });
});
