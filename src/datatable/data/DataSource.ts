/**
 * Data loading and normalization from various sources.
 */

import type { DataTableOptions, ServerSideRequestParams } from '../../types/datatable-options';

export interface DataSourceResult {
  data: any[];
  total: number;
}

export class DataSource {
  private rawData: any[] = [];
  private arrayRows = false;
  private options: DataTableOptions;

  constructor(options: DataTableOptions) {
    this.options = options;
  }

  loadSync(): DataSourceResult {
    if (this.options.chart) {
      this.rawData = this.extractChartData(this.options.chart);
      this.arrayRows = false;
    } else if (Array.isArray(this.options.data)) {
      this.rawData = this.normalizeData(this.options.data);
    }
    return { data: this.rawData, total: this.rawData.length };
  }

  /** Request one page of rows. The result is returned, not stored, so a late response can be dropped. */
  async loadServerSide(params: ServerSideRequestParams, signal?: AbortSignal): Promise<DataSourceResult> {
    const ss = this.options.serverSide!;
    const url = ss.url!;
    const method = ss.method ?? 'GET';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(ss.headers ?? {}),
    };

    const mappedParams = ss.requestMapper ? ss.requestMapper(params) : params;

    let response: Response;
    if (method === 'GET') {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(mappedParams as Record<string, any>)) {
        qs.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
      const separator = url.includes('?') ? '&' : '?';
      response = await fetch(`${url}${separator}${qs.toString()}`, { method, headers, signal });
    } else {
      response = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(mappedParams),
        signal,
      });
    }

    if (!response.ok) {
      throw new Error(`DataTable: server request failed with status ${response.status}`);
    }

    const json = await response.json();
    if (ss.responseMapper) {
      return ss.responseMapper(json);
    }
    const data = Array.isArray(json) ? json : json?.data ?? [];
    return { data, total: json?.total ?? data.length };
  }

  setData(data: any[]): DataSourceResult {
    this.rawData = this.normalizeData(data);
    return { data: this.rawData, total: this.rawData.length };
  }

  getData(): any[] {
    return this.rawData;
  }

  /** Whether the rows came as arrays, so their fields are only positions. */
  hasArrayRows(): boolean {
    return this.arrayRows;
  }

  addRow(row: any, index?: number): void {
    const normalized = this.normalizeRow(row);
    if (index !== undefined && index >= 0 && index <= this.rawData.length) {
      this.rawData.splice(index, 0, normalized);
    } else {
      this.rawData.push(normalized);
    }
  }

  /** Remove one row by index, or every row matching a predicate; returns the removed records. */
  removeRows(target: number | ((row: any) => boolean)): any[] {
    if (typeof target !== 'function') {
      return target >= 0 && target < this.rawData.length ? this.rawData.splice(target, 1) : [];
    }
    const removed: any[] = [];
    this.rawData = this.rawData.filter(row => {
      if (!target(row)) return true;
      removed.push(row);
      return false;
    });
    return removed;
  }

  updateRow(index: number, data: Partial<any>): void {
    if (index >= 0 && index < this.rawData.length) {
      Object.assign(this.rawData[index], data);
    }
  }

  updateCell(rowIndex: number, field: string, value: any): void {
    if (rowIndex >= 0 && rowIndex < this.rawData.length) {
      this.rawData[rowIndex][field] = value;
    }
  }

  private normalizeData(data: any[]): any[] {
    this.arrayRows = Array.isArray(data[0]);
    if (!data.length) return [];
    if (this.arrayRows) {
      return data.map((row, i) => {
        const obj: Record<string, any> = {};
        (row as any[]).forEach((val, j) => {
          obj[String(j)] = val;
        });
        return obj;
      });
    }
    return data.map(row => ({ ...row }));
  }

  private normalizeRow(row: any): any {
    if (Array.isArray(row)) {
      const obj: Record<string, any> = {};
      row.forEach((val, j) => {
        obj[String(j)] = val;
      });
      return obj;
    }
    return { ...row };
  }

  private extractChartData(chart: any): any[] {
    try {
      if (typeof chart.getDataRows === 'function') {
        const rows = chart.getDataRows();
        if (rows.length < 2) return [];
        const headers = rows[0];
        return rows.slice(1).map((row: any[]) => {
          const obj: Record<string, any> = {};
          headers.forEach((h: string, i: number) => {
            obj[h] = row[i];
          });
          return obj;
        });
      }

      if (chart.series) {
        const series = typeof chart.series === 'function' ? chart.series() : chart.series;
        const rows: any[] = [];
        for (const s of series) {
          const data = s.data ?? s.options?.data ?? [];
          const name = s.name ?? s.options?.name ?? 'Series';
          for (const point of data) {
            if (typeof point === 'object' && point !== null) {
              rows.push({ series: name, ...point });
            } else {
              rows.push({ series: name, value: point });
            }
          }
        }
        return rows;
      }
    } catch {
    }
    return [];
  }

  updateOptions(options: DataTableOptions): void {
    this.options = options;
  }
}
