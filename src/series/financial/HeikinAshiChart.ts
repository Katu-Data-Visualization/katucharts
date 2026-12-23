import { CandlestickChart } from './CandlestickChart';
import type { InternalSeriesConfig } from '../../types/options';
import { correctFloat } from '../../utils/math';

export class HeikinAshiChart extends CandlestickChart {
  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  /**
   * Transforms raw OHLC data into Heikin-Ashi candles before rendering.
   * HA values smooth out price action by averaging open/close and
   * adjusting high/low to the HA range.
   */
  processData(): void {
    super.processData();

    if (this.data.length === 0) return;

    const haData: any[] = [];
    /** Last real candle, carried across gaps. */
    let prev: { open: number; close: number } | null = null;

    for (let i = 0; i < this.data.length; i++) {
      const d = this.data[i] as any;
      if ((d.open ?? d.y ?? d.close) == null) {
        haData.push({ ...d, open: null, high: null, low: null, close: null, y: null });
        continue;
      }

      const open = d.open ?? d.y ?? d.close;
      const high = d.high ?? open;
      const low = d.low ?? open;
      const close = d.close ?? open;

      const haClose = correctFloat((open + high + low + close) / 4);

      const haOpen: number = correctFloat(prev ? (prev.open + prev.close) / 2 : (open + close) / 2);
      prev = { open: haOpen, close: haClose };

      const haHigh = Math.max(high, haOpen, haClose);
      const haLow = Math.min(low, haOpen, haClose);

      haData.push({
        ...d,
        open: haOpen,
        high: haHigh,
        low: haLow,
        close: haClose,
        y: haClose,
      });
    }

    this.data = haData;
  }
}
