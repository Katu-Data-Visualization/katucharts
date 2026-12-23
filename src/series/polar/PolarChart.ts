import { lineRadial, areaRadial, curveLinearClosed, curveLinear, arc as d3Arc } from 'd3-shape';
import { scaleLinear } from 'd3-scale';
import { select } from 'd3-selection';
import { format as d3Format } from 'd3-format';
import 'd3-transition';
import { BaseSeries } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions } from '../../types/options';
import { resolveFillPaint } from '../../utils/gradient';
import { DEFAULT_CHART_TEXT_SIZE } from '../../utils/chartText';
import { resolvePane } from '../../utils/pane';
import { arrayMax, correctFloat, stepValues } from '../../utils/math';
import { groupSlots, stackKey } from '../../core/StackComputer';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';

const POLAR_TICK_SI = d3Format('~s');
function formatPolarTick(v: number): string {
  if (v === 0) return '0';
  return v >= 1000 ? POLAR_TICK_SI(v).replace('G', 'B') : String(v);
}

function formatPolarDataLabel(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (Math.abs(v) < 1000) return String(v);
  const s = Math.round(v).toString();
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function computePolarNiceTicks(rawMax: number): { ticks: number[]; niceMax: number; gridMax: number } {
  if (rawMax <= 0) return { ticks: [1], niceMax: 1, gridMax: 1 };
  const rawStep = rawMax / 2;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const residual = rawStep / magnitude;
  let niceStep: number;
  if (residual < 1.5) niceStep = 1 * magnitude;
  else if (residual < 3) niceStep = 2 * magnitude;
  else if (residual < 7) niceStep = 5 * magnitude;
  else niceStep = 10 * magnitude;
  const niceMax = Math.max(niceStep, Math.floor(rawMax / niceStep) * niceStep);
  const gridMax = rawMax * 1.15;
  const ticks = niceMax > 0 ? [Math.round(niceMax * 1e6) / 1e6] : [];
  return { ticks, niceMax, gridMax };
}

function computePolarRadius(plotAreaW: number, plotAreaH: number, paneCfg: any): number {
  const paneSize = paneCfg?.size;
  let pct: number;
  if (typeof paneSize === 'string' && paneSize.trim().endsWith('%')) {
    pct = parseFloat(paneSize) / 100;
  } else if (typeof paneSize === 'number') {
    pct = paneSize > 1 ? paneSize / 100 : paneSize;
  } else {
    pct = 0.85;
  }
  const base = (Math.min(plotAreaW, plotAreaH) * pct) / 2;
  return Math.max(20, base - 30);
}

type PolarSubType = 'line' | 'area' | 'column';

/** From where to where a point reaches on the radial axis, in percent when its series is stacked that way. */
interface RadialSpan {
  base: number;
  top: number;
}

/** Widest gap, in radians, on each side of a column. */
const COLUMN_GAP = 0.02;

export class PolarChart extends BaseSeries {
  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  render(): void {
    // Spokes are spaced 2π / point count, so an empty series has nothing to place.
    if (this.data.length === 0) return;
    const subType = this.resolvePolarSubType();
    if (subType === 'column') {
      this.renderColumnPolar();
    } else {
      this.renderLineAreaPolar(subType);
    }
  }

  /** The visible polar series of the chart: they share one radial scale, one set of spokes and one grid. */
  private visiblePolarSeries(): PolarChart[] {
    const all = (this.context.allSeries ?? []).filter((s): s is PolarChart =>
      s instanceof PolarChart && s.visible && s.data.length > 0);
    return all.length > 0 ? all : [this];
  }

  /** `radar` is another name for `polar`, so only the shape tells the series that group or stack together. */
  private slotConfig() {
    return { ...this.config, _internalType: this.resolvePolarSubType() };
  }

  /**
   * Span of every point of the visible series. Stacked series start where the
   * previous one of their stack ends; negative values stack the other way from zero.
   */
  private radialSpans(): Map<PolarChart, RadialSpan[]> {
    const series = this.visiblePolarSeries();
    const totals = new Map<string, number[]>();
    for (const s of series) {
      if (!s.config.stacking) continue;
      const key = stackKey(s.slotConfig());
      const sums = totals.get(key) ?? [];
      totals.set(key, sums);
      s.data.forEach((d, i) => { sums[i] = (sums[i] ?? 0) + Math.abs(d.y ?? 0); });
    }

    const stacks = new Map<string, { above: number[]; below: number[] }>();
    const spans = new Map<PolarChart, RadialSpan[]>();
    for (const s of series) {
      if (!s.config.stacking) {
        spans.set(s, s.unstackedSpans());
        continue;
      }
      const key = stackKey(s.slotConfig());
      const stack = stacks.get(key) ?? { above: [], below: [] };
      stacks.set(key, stack);
      const isPercent = s.config.stacking === 'percent';
      spans.set(s, s.data.map((d, i) => {
        const value = d.y ?? 0;
        const ends = value < 0 ? stack.below : stack.above;
        const base = ends[i] ?? 0;
        ends[i] = base + (isPercent ? value / (totals.get(key)![i] || 1) * 100 : value);
        return { base, top: ends[i] };
      }));
    }
    return spans;
  }

  private unstackedSpans(): RadialSpan[] {
    return this.data.map(d => ({ base: 0, top: d.y ?? 0 }));
  }

  private sharedScale(spans: Map<PolarChart, RadialSpan[]>): { spokes: number; ticks: number[]; gridMin: number; gridMax: number } {
    const spokes = Math.max(this.data.length, ...Array.from(spans.values(), own => own.length));
    let rawMin = 0;
    let rawMax = 1;
    let allPercent = true;
    for (const [s, own] of spans) {
      if (s.config.stacking !== 'percent') allPercent = false;
      for (const { top } of own) {
        rawMin = Math.min(rawMin, top);
        rawMax = Math.max(rawMax, top);
      }
    }
    const axisCfg = this.context.yAxis?.config;
    const autoMax = allPercent ? 100 : computePolarNiceTicks(rawMax).gridMax;
    /** Below zero the axis starts under the lowest value, so that it does not collapse into the centre. */
    const signedStep = computePolarNiceTicks((rawMax - rawMin) / 2).niceMax;
    const autoMin = rawMin >= 0 ? 0
      : allPercent ? -100
      : (Math.ceil(rawMin / signedStep * 2) - 1) * signedStep / 2;

    const axisMax = typeof axisCfg?.max === 'number' ? axisCfg.max : null;
    const axisMin = typeof axisCfg?.min === 'number' && axisCfg.min < (axisMax ?? autoMax) ? axisCfg.min : null;
    const gridMin = axisMin ?? (axisMax !== null && axisMax <= autoMin ? 0 : autoMin);
    if (gridMin !== 0 || (axisMax !== null && axisMax > 0)) {
      const gridMax = axisMax ?? autoMax;
      const { ticks: [niceStep] } = computePolarNiceTicks(gridMax - gridMin);
      const autoStep = axisMin === null && gridMin < 0 ? (allPercent ? 50 : signedStep)
        : niceStep < gridMax - gridMin ? niceStep : niceStep / 2;
      const step = axisCfg?.tickInterval ?? autoStep;
      const first = (Math.floor(gridMin / step) + 1) * step;
      return { spokes, ticks: stepValues(first, gridMax, step, 20).filter(t => t < gridMax).map(correctFloat), gridMin, gridMax };
    }
    if (allPercent) return { spokes, ticks: [50, 100], gridMin: 0, gridMax: 100 };
    const { ticks, gridMax } = computePolarNiceTicks(rawMax);
    return { spokes, ticks, gridMin: 0, gridMax };
  }

  /**
   * Draws the grid once per chart, behind every series, and the tick labels once
   * above them, in groups of their own so hiding or dimming a series leaves them
   * alone. The series render in order: the first brings the grid, the last the labels.
   */
  private renderSharedGrid(
    cx: number, cy: number, radius: number, spokes: number, rScale: any, ticks: number[], spans: Map<PolarChart, RadialSpan[]>
  ): void {
    const series = this.visiblePolarSeries();
    const isFirst = series[0] === this;
    const isLast = series[series.length - 1] === this;
    if (!isFirst && !isLast) return;

    /**
     * Tick labels go where the data reaches least: on a spoke, clear of the
     * lines, or between two of them when columns stand on the spokes.
     */
    const spokeReach = Array.from({ length: spokes }, (_, i) =>
      Math.max(...Array.from(spans.values(), own => own[i]?.top ?? 0)));
    const columns = series.find(s => s.resolvePolarSubType() === 'column');
    const reach = columns ? spokeReach.map((v, i) => Math.max(v, spokeReach[(i + 1) % spokes])) : spokeReach;
    const angleStep = 2 * Math.PI / spokes;
    const tickAngle = reach.indexOf(Math.min(...reach)) * angleStep
      + (columns ? columns.placementOffset(spokes) + angleStep / 2 : 0);

    const { chartGroup } = this.context;
    const place = (g: any, name: string) => g.attr('class', name).attr('transform', `translate(${cx},${cy})`);
    if (isFirst) {
      chartGroup.selectAll('.katucharts-polar-grid, .katucharts-polar-ticks').remove();
      const names = Array.from({ length: spokes }, (_, i) => series.find(s => s.data[i]?.name)?.data[i].name);
      this.renderGrid(place(chartGroup.insert('g', ':first-child'), 'katucharts-polar-grid'), radius, spokes, rScale, ticks, names);
    }
    if (isLast) {
      this.renderTickLabels(place(chartGroup.append('g'), 'katucharts-polar-ticks'), rScale, ticks,
        tickAngle - Math.PI / 2);
    }
  }

  /** Angle, in radians, between a spoke and the points of its category. */
  private placementOffset(spokes: number): number {
    const { pointPlacement } = this.config;
    if (pointPlacement === 'between') return Math.PI / spokes;
    return typeof pointPlacement === 'number' ? pointPlacement * Math.PI / 180 : 0;
  }

  private resolvePolarSubType(): PolarSubType {
    const t = (this.config as any).polarType || (this.config as any)._polarSubType || 'area';
    if (t === 'column' || t === 'bar') return 'column';
    if (t === 'line') return 'line';
    return 'area';
  }

  private renderLineAreaPolar(subType: PolarSubType): void {
    const { plotArea } = this.context;
    const animate = this.context.animate;
    const data = this.data;
    const color = this.getColor();
    const paneCfg = resolvePane(this.context.pane, (this.config as any).pane);
    const radius = computePolarRadius(plotArea.width, plotArea.height, paneCfg);
    const cx = plotArea.width / 2;
    const cy = plotArea.height / 2;

    const spans = this.radialSpans();
    const { spokes, ticks, gridMin, gridMax } = this.sharedScale(spans);
    const rScale = scaleLinear().domain([gridMin, gridMax]).range([0, radius]).clamp(true);
    const lowest = Math.min(gridMin, 0);
    const markerRadius = this.config.marker?.radius ?? 4;
    const markerEnabled = this.config.marker?.enabled !== false;
    const placementOffset = this.placementOffset(spokes);
    const angleStep = (2 * Math.PI) / spokes;
    const connectEnds = this.config.connectEnds !== false;
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.5;

    const g = this.group.append('g')
      .attr('transform', `translate(${cx},${cy})`);

    this.renderSharedGrid(cx, cy, radius, spokes, rScale, ticks, spans);

    const curveType = connectEnds ? curveLinearClosed : curveLinear;
    const own = spans.get(this) ?? this.unstackedSpans();
    const tops = own.map(span => span.top);
    const isDrawn = (_: PointOptions, i: number): boolean => data[i].y != null && tops[i] >= lowest;

    const lineGen = lineRadial<PointOptions>()
      .angle((_, i) => i * angleStep + placementOffset)
      .radius((_, i) => rScale(tops[i]))
      .defined(isDrawn)
      .curve(curveType);
    const collapsedLine = lineRadial<PointOptions>()
      .angle((_, i) => i * angleStep + placementOffset)
      .radius(0)
      .defined(isDrawn)
      .curve(curveType);

    const linePath = g.append('path')
      .datum(data)
      .attr('fill', 'none')
      .attr('stroke', color)
      .attr('stroke-width', this.config.lineWidth ?? 2);

    if (subType === 'area') {
      /** Only an area standing on another one has a hole; the others fill from the centre. */
      const innerRadii = own.some(span => span.base !== 0) ? own.map(span => rScale(span.base)) : own.map(() => 0);
      const areaGen = areaRadial<PointOptions>()
        .angle((_, i) => i * angleStep + placementOffset)
        .innerRadius((_, i) => innerRadii[i])
        .outerRadius((_, i) => rScale(tops[i]))
        .defined(isDrawn)
        .curve(curveType);
      const collapsedArea = areaRadial<PointOptions>()
        .angle((_, i) => i * angleStep + placementOffset)
        .innerRadius(0)
        .outerRadius(0)
        .defined(isDrawn)
        .curve(curveType);

      const areaPath = g.append('path')
        .datum(data)
        .attr('fill', resolveFillPaint(this.config.fillColor, g, color))
        .attr('fill-opacity', this.config.fillOpacity ?? 0.3);

      if (animate) {
        areaPath.attr('d', collapsedArea(data) || '')
          .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .attr('d', areaGen(data) || '');
      } else {
        areaPath.attr('d', areaGen as any);
      }
    }

    if (animate) {
      linePath.attr('d', collapsedLine(data) || '')
        .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY)
        .attr('d', lineGen(data) || '');
    } else {
      linePath.attr('d', lineGen as any);
    }

    if (markerEnabled) {
      const minMarkerValue = Math.max(1, arrayMax(tops, 1)) * 0.02 + lowest;
      const isHidden = (d: PointOptions, i: number): boolean => d.y == null || tops[i] < minMarkerValue;
      const points = g.selectAll('.katucharts-polar-point')
        .data(data)
        .join('circle')
        .attr('class', 'katucharts-polar-point')
        .attr('cx', (_, i) => rScale(tops[i]) * Math.cos(i * angleStep - Math.PI / 2 + placementOffset))
        .attr('cy', (_, i) => rScale(tops[i]) * Math.sin(i * angleStep - Math.PI / 2 + placementOffset))
        .attr('fill', this.config.marker?.fillColor || color)
        .attr('stroke', this.config.marker?.lineColor || this.autoBorderColor())
        .attr('stroke-width', this.config.marker?.lineWidth ?? 1)
        .style('display', (d: PointOptions, i: number) => isHidden(d, i) ? 'none' : null)
        .style('cursor', this.config.cursor || 'pointer');

      if (animate) {
        points.attr('r', 0).attr('opacity', 0)
          .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .delay((_: any, i: number) => i * ENTRY_STAGGER_PER_ITEM)
          .attr('r', markerRadius).attr('opacity', 1);
      } else {
        points.attr('r', markerRadius);
      }

      this.renderPolarDataLabels(g, data, tops, rScale, angleStep, placementOffset, lowest);

      if (this.config.enableMouseTracking !== false) {
        const hoverRadius = this.config.marker?.states?.hover?.radius ?? markerRadius + 3;

        points
          .on('mouseover', (event: MouseEvent, d: PointOptions) => {
            const target = select(event.currentTarget as SVGCircleElement);
            target.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER).attr('r', hoverRadius);
            target.style('filter', 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))');

            const i = data.indexOf(d);
            const px = rScale(tops[i]) * Math.cos(i * angleStep - Math.PI / 2 + placementOffset);
            const py = rScale(tops[i]) * Math.sin(i * angleStep - Math.PI / 2 + placementOffset);
            this.context.events.emit('point:mouseover', {
              point: d, index: i, series: this, event,
              plotX: cx + px, plotY: cy + py,
            });
            d.events?.mouseOver?.call(d, event);
          })
          .on('mouseout', (event: MouseEvent, d: PointOptions) => {
            const target = select(event.currentTarget as SVGCircleElement);
            target.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER).attr('r', markerRadius);
            target.style('filter', '');

            const i = data.indexOf(d);
            this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
            d.events?.mouseOut?.call(d, event);
          })
          .on('click', (event: MouseEvent, d: PointOptions) => {
            this.firePointClick(d, data.indexOf(d), event);
          });
      }
    }
  }

  private renderColumnPolar(): void {
    const { plotArea, colors } = this.context;
    const animate = this.context.animate;
    const data = this.data;
    const color = this.getColor();
    const paneCfg = resolvePane(this.context.pane, (this.config as any).pane);
    const radius = computePolarRadius(plotArea.width, plotArea.height, paneCfg);
    const cx = plotArea.width / 2;
    const cy = plotArea.height / 2;

    const spans = this.radialSpans();
    const { spokes, ticks, gridMin, gridMax } = this.sharedScale(spans);
    const rScale = scaleLinear().domain([gridMin, gridMax]).range([0, radius]).clamp(true);
    const angleStep = (2 * Math.PI) / spokes;
    const placementOffset = this.placementOffset(spokes);
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;
    const colorByPoint = this.config.colorByPoint === true;

    const g = this.group.append('g')
      .attr('transform', `translate(${cx},${cy})`);

    this.renderSharedGrid(cx, cy, radius, spokes, rScale, ticks, spans);

    const arcGen = d3Arc<any>().cornerRadius(2);

    const bars = g.selectAll('.katucharts-polar-bar')
      .data(data)
      .join('path')
      .attr('class', 'katucharts-polar-bar')
      .attr('fill', (d: PointOptions, i: number) =>
        d.color || (colorByPoint ? colors[i % colors.length] : color)
      )
      .attr('stroke', this.config.borderColor || 'none')
      .attr('stroke-width', this.config.borderWidth ?? 0)
      .style('cursor', this.config.cursor || 'pointer');

    const own = spans.get(this) ?? this.unstackedSpans();
    const barRadii = (i: number): [number, number] => [rScale(own[i]?.base ?? 0), rScale(own[i]?.top ?? 0)];
    const slot = this.columnSlot();
    const slotAngle = angleStep / slot.count;
    const gap = Math.min(COLUMN_GAP, slotAngle * 0.1);
    /** The columns of a category stand side by side around its spoke. */
    const barStart = (i: number): number => i * angleStep + placementOffset - angleStep / 2 + slot.index * slotAngle;
    const barPath = (i: number, progress: number): string => {
      const [baseR, targetR] = barRadii(i);
      return arcGen({
        innerRadius: baseR,
        outerRadius: baseR + (targetR - baseR) * progress,
        startAngle: barStart(i) + gap,
        endAngle: barStart(i) + slotAngle - gap,
      }) || '';
    };

    if (animate) {
      bars.each(function(_: PointOptions, i: number) {
        select(this).attr('d', barPath(i, 0))
          .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY).delay(i * ENTRY_STAGGER_PER_ITEM)
          .attrTween('d', () => (t: number) => barPath(i, t));
      });
    } else {
      bars.attr('d', (_: PointOptions, i: number) => barPath(i, 1));
    }

    if (this.config.enableMouseTracking !== false) {
      bars
        .on('mouseover', (event: MouseEvent, d: PointOptions) => {
          const target = select(event.currentTarget as SVGPathElement);
          target.style('filter', 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))');
          bars.interrupt('highlight');
          bars.attr('opacity', 1);
          bars.filter((o: any) => o !== d).transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', inactiveOpacity);

          const i = data.indexOf(d);
          const midAngle = barStart(i) + slotAngle / 2 - Math.PI / 2;
          const [baseR, targetR] = barRadii(i);
          const r = (baseR + targetR) / 2;
          this.context.events.emit('point:mouseover', {
            point: d, index: i, series: this, event,
            plotX: cx + r * Math.cos(midAngle), plotY: cy + r * Math.sin(midAngle),
          });
          d.events?.mouseOver?.call(d, event);
        })
        .on('mouseout', (event: MouseEvent, d: PointOptions) => {
          const target = select(event.currentTarget as SVGPathElement);
          target.style('filter', '');
          bars.interrupt('highlight');
          bars.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1);

          const i = data.indexOf(d);
          this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
          d.events?.mouseOut?.call(d, event);
        })
        .on('click', (event: MouseEvent, d: PointOptions) => {
          this.firePointClick(d, data.indexOf(d), event);
        });
    }
  }

  /** Place of this series, or of its stack, among the visible column series. */
  private columnSlot(): { count: number; index: number } {
    const columns = this.visiblePolarSeries().filter(s => s.resolvePolarSubType() === 'column');
    const slots = groupSlots(columns.map(s => s.slotConfig()), columns.map(() => true), columns.map(() => ''));
    return slots[columns.indexOf(this)] ?? { count: 1, index: 0 };
  }

  private renderPolarDataLabels(g: any, data: PointOptions[], tops: number[], rScale: any, angleStep: number, placementOffset: number, lowest: number): void {
    const dlCfg: any = this.config.dataLabels || {};
    if (dlCfg.enabled !== true) return;
    const fontSize = (dlCfg.style?.fontSize as string) || DEFAULT_CHART_TEXT_SIZE;
    const fontColor = (dlCfg.style?.color as string) || this.autoLabelColor();
    const fontWeight = (dlCfg.style?.fontWeight as string) || 'normal';
    const placed: { x: number; y: number }[] = [];
    const collisionRadius = 16;
    const labelPadding = 6;
    const dataMax = Math.max(1, arrayMax(data.map(d => Math.abs(d.y ?? 0)), 1));
    const minVisibleValue = dataMax * 0.02;
    const smallCutoff = dataMax * 0.5;

    const candidates = data
      .map((d, i) => ({ d, i, v: Math.abs(d.y ?? 0) }))
      .filter(o => o.d.y != null && o.d.y !== 0 && tops[o.i] >= lowest && o.v >= minVisibleValue);
    const bigs = candidates.filter(c => c.v >= smallCutoff);
    const smalls = candidates.filter(c => c.v < smallCutoff);
    // When the small slices collapse to a single representative label, keep the
    // largest of them so bigger values are always the ones that get labelled.
    smalls.sort((a, b) => b.v - a.v);
    const smallRepresentative = smalls.length > 0 ? smalls[0] : null;
    const toRender = smallRepresentative ? [...bigs, smallRepresentative] : bigs;
    toRender.sort((a, b) => a.i - b.i);

    for (const { d, i } of toRender) {
      const angle = i * angleStep - Math.PI / 2 + placementOffset;
      const r = rScale(tops[i]);
      const markerX = r * Math.cos(angle);
      const markerY = r * Math.sin(angle);
      const hcDeg = ((angle + Math.PI / 2) * 180 / Math.PI + 360) % 360;
      let textAnchor: string;
      if (hcDeg > 20 && hcDeg < 160) textAnchor = 'start';
      else if (hcDeg > 200 && hcDeg < 340) textAnchor = 'end';
      else textAnchor = 'middle';
      let baseline: string;
      if (hcDeg < 45 || hcDeg > 315) baseline = 'text-after-edge';
      else if (hcDeg > 135 && hcDeg < 225) baseline = 'text-before-edge';
      else baseline = 'middle';
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      const x = markerX + nx * labelPadding;
      const y = markerY + ny * labelPadding;
      let collides = false;
      for (const p of placed) {
        if ((p.x - x) ** 2 + (p.y - y) ** 2 < collisionRadius * collisionRadius) { collides = true; break; }
      }
      if (collides) continue;
      placed.push({ x, y });
      g.append('text')
        .attr('class', 'katucharts-polar-datalabel')
        .attr('x', x)
        .attr('y', y)
        .attr('text-anchor', textAnchor)
        .attr('dominant-baseline', baseline)
        .attr('fill', fontColor)
        .attr('font-size', fontSize)
        .attr('font-weight', fontWeight)
        .attr('stroke', this.labelHaloColor())
        .attr('stroke-width', 3)
        .attr('stroke-linejoin', 'round')
        .attr('paint-order', 'stroke fill')
        .style('pointer-events', 'none')
        .text(formatPolarDataLabel(d.y as number));
    }
  }

  private renderTickLabels(g: any, rScale: any, ticks: number[], tickSpokeAngle: number): void {
    for (const tick of ticks) {
      const r = rScale(tick);
      const tickLabelX = r * Math.cos(tickSpokeAngle) + 5 * Math.cos(tickSpokeAngle + Math.PI / 2);
      const tickLabelY = r * Math.sin(tickSpokeAngle) + 5 * Math.sin(tickSpokeAngle + Math.PI / 2);
      g.append('text')
        .attr('x', tickLabelX)
        .attr('y', tickLabelY)
        .attr('text-anchor', 'middle')
        .attr('dominant-baseline', 'middle')
        .attr('font-size', DEFAULT_CHART_TEXT_SIZE)
        .attr('fill', this.autoLabelColor())
        .attr('stroke', this.labelHaloColor())
        .attr('stroke-width', 3)
        .attr('stroke-linejoin', 'round')
        .attr('paint-order', 'stroke fill')
        .style('pointer-events', 'none')
        .text(formatPolarTick(tick));
    }
  }

  private renderGrid(g: any, radius: number, count: number, rScale: any, ticks: number[], names: (string | undefined)[]): void {
    const gridInterp = (this.config as any).gridLineInterpolation
      || ((this.config as any)._yAxis ?? (this.config as any).yAxis)?.gridLineInterpolation
      || 'circle';
    const usePolygon = gridInterp === 'polygon';
    const angleStep = (2 * Math.PI) / count;

    if (usePolygon) {
      const pts: string[] = [];
      for (let j = 0; j < count; j++) {
        const a = j * angleStep - Math.PI / 2;
        pts.push(`${radius * Math.cos(a)},${radius * Math.sin(a)}`);
      }
      g.append('polygon')
        .attr('points', pts.join(' '))
        .attr('fill', 'none')
        .attr('stroke', '#d0d0d0')
        .attr('stroke-width', 0.8);
    } else {
      g.append('circle')
        .attr('r', radius)
        .attr('fill', 'none')
        .attr('stroke', '#d0d0d0')
        .attr('stroke-width', 0.8);
    }

    for (const tick of ticks) {
      const r = rScale(tick);
      /** Zero inside the plot is where the columns start, so it is drawn like the rim. */
      const [stroke, strokeWidth] = tick === 0 ? ['#d0d0d0', 0.8] : ['#e6e6e6', 0.5];

      if (usePolygon) {
        const pts: string[] = [];
        for (let j = 0; j < count; j++) {
          const a = j * angleStep - Math.PI / 2;
          const x = r * Math.cos(a);
          const y = r * Math.sin(a);
          pts.push(`${x},${y}`);
        }
        g.append('polygon')
          .attr('points', pts.join(' '))
          .attr('fill', 'none')
          .attr('stroke', stroke)
          .attr('stroke-width', strokeWidth);
      } else {
        g.append('circle')
          .attr('r', r)
          .attr('fill', 'none')
          .attr('stroke', stroke)
          .attr('stroke-width', strokeWidth);
      }
    }

    for (let i = 0; i < count; i++) {
      const angle = i * angleStep - Math.PI / 2;
      g.append('line')
        .attr('x1', 0).attr('y1', 0)
        .attr('x2', radius * Math.cos(angle))
        .attr('y2', radius * Math.sin(angle))
        .attr('stroke', '#ccc')
        .attr('stroke-width', 0.5);

      const categories = (this.context.xAxis as any)?.config?.categories;
      const spokeLabel = (categories && categories[i]) || names[i] || `${i}`;
      const labelR = radius + 28;
      g.append('text')
        .attr('x', labelR * Math.cos(angle))
        .attr('y', labelR * Math.sin(angle))
        .attr('text-anchor', 'middle')
        .attr('dominant-baseline', 'middle')
        .attr('font-size', DEFAULT_CHART_TEXT_SIZE)
        .attr('fill', this.autoLabelColor())
        .text(spokeLabel);
    }
  }

  getDataExtents() {
    return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
  }
}
