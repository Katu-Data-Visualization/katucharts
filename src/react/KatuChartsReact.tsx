import {
  useRef,
  useEffect,
  forwardRef,
  memo,
  type HTMLAttributes,
} from 'react';
import type { KatuChartsOptions } from '../types/options';

/**
 * Options accepted by the component. {@link KatuChartsOptions} drives editor
 * autocomplete when an object literal is written inline, while the `object` arm
 * lets options assembled elsewhere — a separate `const`, or a value typed with
 * the caller's own interface — be passed straight through without a type
 * annotation or cast.
 */
export type KatuChartsReactOptions = KatuChartsOptions | object;

interface KatuChartsStatic {
  chart(container: string | HTMLElement, options: KatuChartsReactOptions): KatuChartInstance;
}

interface KatuChartInstance {
  update(options: KatuChartsReactOptions, ...args: any[]): void;
  destroy(): void;
  replaceCallbacks?(replacements: ReadonlyMap<Function, Function>): void;
}

export interface KatuChartsReactProps {
  katuCharts: KatuChartsStatic;
  /**
   * The chart is updated when their data or the source text of a callback
   * changes. An inline callback that only closes over a new value is swapped in
   * without redrawing, so text already drawn keeps the old value until the next
   * redraw: to redraw on such a change, put the value in the options or give
   * the chart a new `key`. Memoize options (`useMemo`) to skip the comparison.
   */
  options: KatuChartsReactOptions;
  callback?: (chart: KatuChartInstance) => void;
  containerProps?: HTMLAttributes<HTMLDivElement>;
  /**
   * Name of an alternative chart factory on the library object (e.g.
   * "stockChart"); falls back to `chart` when absent or unknown.
   */
  constructorType?: string;
  /** When false, options-prop changes never touch the chart. Defaults to true. */
  allowChartUpdate?: boolean;
  /** When true, options changes destroy and recreate the chart instead of updating it in place. */
  immutable?: boolean;
  /**
   * Extra arguments forwarded to `chart.update` after the options object.
   * Defaults to `[true, true]`: redraw, and drop the series and axes the new
   * options leave out.
   */
  updateArgs?: any[];
}

/**
 * Whether two options objects would draw the same chart. Callbacks count as
 * equal when their source is; the pairs whose reference differs are collected
 * in `callbacks`.
 */
function sameOptions(prev: any, next: any, callbacks: Map<Function, Function>, seen = new Map<object, object>()): boolean {
  if (Object.is(prev, next)) return true;
  if (typeof prev === 'function' && typeof next === 'function') {
    if (prev.toString() !== next.toString()) return false;
    callbacks.set(prev, next);
    return true;
  }
  if (typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) return false;
  if (seen.get(prev) === next) return true;
  seen.set(prev, next);

  if (prev instanceof Date || next instanceof Date) return prev instanceof Date && next instanceof Date && +prev === +next;
  if (Array.isArray(prev) !== Array.isArray(next)) return false;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    if (!sameOptions(prev[key], next[key], callbacks, seen)) return false;
  }
  return true;
}

const KatuChartsReactInner = forwardRef<HTMLDivElement, KatuChartsReactProps>(
  ({ katuCharts, options, callback, containerProps, constructorType, allowChartUpdate, immutable, updateArgs }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<KatuChartInstance | null>(null);
    const prevOptionsRef = useRef<KatuChartsReactOptions | null>(null);
    const isInitialMount = useRef(true);

    const setRefs = (el: HTMLDivElement | null) => {
      containerRef.current = el;
      if (typeof ref === 'function') {
        ref(el);
      } else if (ref) {
        (ref as React.MutableRefObject<HTMLDivElement | null>).current = el;
      }
    };

    const createChart = (container: HTMLElement, chartOptions: KatuChartsReactOptions): KatuChartInstance => {
      const factory =
        (constructorType && typeof (katuCharts as any)[constructorType] === 'function'
          ? (katuCharts as any)[constructorType]
          : katuCharts.chart) as KatuChartsStatic['chart'];
      const chart = factory.call(katuCharts, container, chartOptions);
      chartRef.current = chart;
      prevOptionsRef.current = chartOptions;
      return chart;
    };

    /**
     * A chart that throws (e.g. on malformed data) is logged and left empty
     * instead of propagating out of the effect, where React would unmount the
     * whole tree. The next options change tries to build it again. The user's
     * callback runs outside that guard, so its own errors surface normally and
     * never orphan a chart that was built successfully.
     */
    const tryCreateChart = (container: HTMLElement, chartOptions: KatuChartsReactOptions): void => {
      let chart: KatuChartInstance;
      try {
        chart = createChart(container, chartOptions);
      } catch (err) {
        console.error('KatuCharts: the chart could not be rendered with these options.', err);
        chartRef.current = null;
        prevOptionsRef.current = null;
        container.replaceChildren();
        return;
      }
      callback?.(chart);
    };

    useEffect(() => {
      if (!containerRef.current) return;

      tryCreateChart(containerRef.current, options);

      return () => {
        chartRef.current?.destroy();
        chartRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [katuCharts, constructorType]);

    useEffect(() => {
      if (isInitialMount.current) {
        isInitialMount.current = false;
        return;
      }

      if (allowChartUpdate === false) return;

      if (!chartRef.current) {
        if (containerRef.current) tryCreateChart(containerRef.current, options);
        return;
      }

      const callbacks = new Map<Function, Function>();
      if (prevOptionsRef.current && sameOptions(prevOptionsRef.current, options, callbacks)) {
        if (callbacks.size > 0) chartRef.current.replaceCallbacks?.(callbacks);
        prevOptionsRef.current = options;
      } else if (prevOptionsRef.current) {
        if (immutable && containerRef.current) {
          chartRef.current.destroy();
          tryCreateChart(containerRef.current, options);
        } else {
          try {
            chartRef.current.update(options, ...(updateArgs ?? [true, true]));
            prevOptionsRef.current = options;
          } catch (err) {
            console.error('KatuCharts: the chart could not be updated with these options; rebuilding it.', err);
            try { chartRef.current.destroy(); } catch { /* already broken; the rebuild replaces it */ }
            chartRef.current = null;
            if (containerRef.current) tryCreateChart(containerRef.current, options);
          }
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [options]);

    return <div {...containerProps} ref={setRefs} />;
  }
);

KatuChartsReactInner.displayName = 'KatuChartsReact';

export const KatuChartsReact = memo(KatuChartsReactInner);
