/**
 * Bubble series with features: displayNegative, zThreshold,
 * sizeBy (area/width), sizeByAbsoluteValue, zMin/zMax overrides, jitter,
 * negativeColor, data labels, and animated updates.
 */

import { scaleSqrt, scaleLinear } from 'd3-scale';
import { select, type EnterElement, type Selection } from 'd3-selection';
import 'd3-transition';
import { BaseSeries, staggerDelay, staggerSpread } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions } from '../../types/options';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';
import { arrayMin, arrayMax } from '../../utils/math';
import { setAttr, setAttrs, setStyle } from '../../utils/attrs';

export class BubbleChart extends BaseSeries {
  private sizeScale!: (v: number) => number;
  /** The points drawn, which leave out those without a value or under the z threshold, and where they are. */
  private drawnPoints: PointOptions[] = [];
  private positions: { cx: number; cy: number }[] = [];

  constructor(config: InternalSeriesConfig) {
    config.clip = false;
    super(config);
  }

  render(): void {
    const animate = this.context.animate;
    const data = this.placePoints();

    const bubbles = this.bubbles().data(data)
      .join(enter => this.addBubbles(enter), update => update, exit => this.retire(exit).remove());
    bubbles.each((d, i, nodes) => {
      this.styleBubble(nodes[i], d, i);
      setAttrs(nodes[i], { ...this.positions[i], r: animate ? 0 : this.bubbleRadius(d), fill: this.getBubbleFill(d, i, this.getColor()) });
    });

    if (animate) {
      const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
      const entryDur = animOpts.duration ?? ENTRY_DURATION;
      bubbles
        .transition().duration(entryDur).ease(EASE_ENTRY)
        .delay((_, i) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
        .attr('r', d => this.bubbleRadius(d));
    }

    this.drawLabels();

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(data.length, ENTRY_STAGGER_PER_ITEM));
    }
  }

  get isRepeatable(): boolean {
    return true;
  }

  /** Draws the bubbles where they belong, in the elements that are there already. */
  redraw(): void {
    this.group.selectAll('.katucharts-leaving').remove();
    this.group.selectAll('.katucharts-bubble').interrupt();
    this.render();
  }

  animateUpdate(duration: number): void {
    const bubbles = this.bubbles().data(this.placePoints());

    this.retire(bubbles.exit<PointOptions>())
      .transition().duration(duration).attr('r', 0).remove();

    /** New bubbles grow where they belong while the others move. */
    const enter = this.addBubbles(bubbles.enter()).each((d, i, nodes) => {
      setAttrs(nodes[i], { ...this.positions[i], r: 0, fill: this.getBubbleFill(d, i, this.getColor()) });
    });

    enter.merge(bubbles)
      .each((d, i, nodes) => this.styleBubble(nodes[i], d, i))
      .transition().duration(duration)
      .attr('cx', (_, i) => this.positions[i].cx)
      .attr('cy', (_, i) => this.positions[i].cy)
      .attr('r', d => this.bubbleRadius(d))
      .attr('fill', (d, i) => this.getBubbleFill(d, i, this.getColor()));

    this.drawLabels();
  }

  private placePoints(): PointOptions[] {
    this.drawnPoints = this.filterByZThreshold(this.data.filter(d => d.y !== null && d.y !== undefined));
    this.buildSizeScale(this.drawnPoints);
    this.positions = this.computePositions(this.drawnPoints);
    return this.drawnPoints;
  }

  private drawLabels(): void {
    this.group.selectAll('.katucharts-data-labels').remove();
    this.renderDataLabels(
      this.drawnPoints,
      (_, i) => this.positions[i].cx,
      (_, i) => this.positions[i].cy
    );
  }

  private bubbles(): Selection<SVGCircleElement, PointOptions, SVGGElement, unknown> {
    return this.group.selectAll<SVGCircleElement, PointOptions>('.katucharts-bubble');
  }

  private addBubbles(enter: Selection<EnterElement, PointOptions, any, any>): Selection<SVGCircleElement, PointOptions, any, any> {
    const bubbles = enter.append('circle').attr('class', 'katucharts-bubble');
    this.attachBubbleEvents(bubbles);
    return bubbles;
  }

  private bubbleRadius(d: PointOptions): number {
    return this.sizeScale(this.getZValue(d));
  }

  private styleBubble(el: SVGCircleElement, d: PointOptions, i: number): void {
    setAttr(el, 'fill-opacity', this.config.fillOpacity ?? 0.5);
    setAttr(el, 'stroke', this.config.lineColor || this.getBubbleFill(d, i, this.getColor()));
    setAttr(el, 'stroke-width', this.config.lineWidth ?? 1);
    setStyle(el, 'cursor', this.config.cursor || 'pointer');
  }

  private computePositions(data: PointOptions[]): { cx: number; cy: number }[] {
    const { xAxis, yAxis, plotArea, inverted } = this.context;
    const jitter = this.config.jitter;
    return data.map(d => {
      const along = this.applyJitter(xAxis.getPixelForValue(d.x ?? 0), inverted ? plotArea.height : plotArea.width, jitter?.x);
      const across = this.applyJitter(yAxis.getPixelForValue(d.y ?? 0), inverted ? plotArea.width : plotArea.height, jitter?.y);
      return inverted ? { cx: across, cy: along } : { cx: along, cy: across };
    });
  }

  private filterByZThreshold(data: PointOptions[]): PointOptions[] {
    const displayNegative = this.config.displayNegative !== false;
    const zThreshold = this.config.zThreshold ?? 0;

    if (displayNegative) return data;

    return data.filter(d => (d.z ?? 0) >= zThreshold);
  }

  private getZValue(d: PointOptions): number {
    const z = d.z ?? 1;
    return this.config.sizeByAbsoluteValue ? Math.abs(z) : z;
  }

  private buildSizeScale(data: PointOptions[]): void {
    const zValues = data.map(d => this.getZValue(d));
    const zMin = this.config.zMin ?? Math.min(arrayMin(zValues, Infinity), 0);
    const zMax = this.config.zMax ?? Math.max(arrayMax(zValues, -Infinity), 1);

    const minSize = this.parseSize(this.config.minSize, 8);
    const maxSize = this.parseSize(this.config.maxSize, 30);

    const sizeBy = this.config.sizeBy || 'area';
    if (sizeBy === 'width') {
      this.sizeScale = scaleLinear()
        .domain([zMin, zMax])
        .range([minSize, maxSize])
        .clamp(true) as any;
    } else {
      this.sizeScale = scaleSqrt()
        .domain([zMin, zMax])
        .range([minSize, maxSize])
        .clamp(true) as any;
    }
  }

  private parseSize(value: string | number | undefined, fallback: number): number {
    if (value === undefined) return fallback;
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.endsWith('%')) {
      const pct = parseFloat(value) / 100;
      return Math.min(this.context.plotArea.width, this.context.plotArea.height) * pct / 2;
    }
    return parseFloat(value) || fallback;
  }

  private getBubbleFill(d: PointOptions, i: number, seriesColor: string): string {
    if (d.color) return d.color;
    if (this.config.negativeColor && (d.z ?? 0) < (this.config.zThreshold ?? 0)) {
      return this.config.negativeColor;
    }
    if (this.config.colorByPoint) {
      const palette = this.config.colors || this.context.colors;
      if (!palette || palette.length === 0) return seriesColor;
      return palette[i % palette.length];
    }
    return seriesColor;
  }

  protected hoverPoint(d: PointOptions) {
    const index = this.drawnPoints.indexOf(d);
    const at = this.positions[index];
    return { point: d, index, plotX: at?.cx ?? 0, plotY: at?.cy ?? 0 };
  }

  /** Bubbles keep their element over updates, so the handlers read the options and data of the moment. */
  private attachBubbleEvents(bubbles: Selection<SVGCircleElement, PointOptions, any, any>): void {
    bubbles
      .on('mouseover', (event: MouseEvent, d: PointOptions) => {
        if (this.config.enableMouseTracking === false) return;
        const target = event.currentTarget as SVGCircleElement;
        select(target).interrupt('hover')
          .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
          .attr('r', this.bubbleRadius(d) + 4)
          .attr('fill-opacity', Math.min((this.config.fillOpacity ?? 0.5) + 0.3, 1));
        target.style.filter = 'drop-shadow(0 2px 6px rgba(0,0,0,0.3))';
        this.startHover(target, event);
        d.events?.mouseOver?.call(d, event);
        this.config.point?.events?.mouseOver?.call(d, event);
      })
      .on('mouseout', (event: MouseEvent, d: PointOptions) => {
        if (this.config.enableMouseTracking === false) return;
        const target = event.currentTarget as SVGCircleElement;
        select(target).interrupt('hover')
          .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
          .attr('r', this.bubbleRadius(d))
          .attr('fill-opacity', this.config.fillOpacity ?? 0.5);
        target.style.filter = '';
        const i = this.drawnPoints.indexOf(d);
        this.hovered = null;
        this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
        d.events?.mouseOut?.call(d, event);
        this.config.point?.events?.mouseOut?.call(d, event);
      })
      .on('click', (event: MouseEvent, d: PointOptions) => {
        const i = this.drawnPoints.indexOf(d);
        if (this.firePointClick(d, i, event)) {
          this.handlePointSelect(select(event.currentTarget as Element), d, i, event);
        }
      });
  }

  getBubbleLegendInfo() {
    const data = this.filterByZThreshold(
      this.data.filter(d => d.y !== null && d.y !== undefined)
    );
    if (data.length === 0) return null;

    this.buildSizeScale(data);
    const zValues = data.map(d => this.getZValue(d));
    const zMin = this.config.zMin ?? arrayMin(zValues, Infinity);
    const zMax = this.config.zMax ?? arrayMax(zValues, -Infinity);
    if (!isFinite(zMin) || !isFinite(zMax) || zMax <= 0) return null;

    const candidates = [zMax, (zMin + zMax) / 2, zMin];

    const seen = new Set<number>();
    const ranges = candidates
      .map(v => Math.round(v))
      .filter(v => v > 0 && !seen.has(v) && (seen.add(v), true))
      .map(v => ({ value: v, radius: this.sizeScale(v) }));

    if (ranges.length === 0) return null;
    return {
      sizeBy: (this.config.sizeBy || 'area') as 'area' | 'width',
      color: this.getColor(),
      ranges,
    };
  }

  getDataExtents() {
    let xMin = Infinity, xMax = -Infinity;
    let yMin = Infinity, yMax = -Infinity;

    for (const point of this.data) {
      if (point.x !== undefined && point.x !== null) {
        xMin = Math.min(xMin, point.x);
        xMax = Math.max(xMax, point.x);
      }
      if (point.y !== undefined && point.y !== null) {
        yMin = Math.min(yMin, point.y);
        yMax = Math.max(yMax, point.y);
      }
    }

    const xRange = xMax - xMin || 1;
    const yRange = yMax - yMin || 1;
    const pad = 0.08;
    xMin -= xRange * pad;
    xMax += xRange * pad;
    yMin -= yRange * pad;
    yMax += yRange * pad;

    return { xMin, xMax, yMin, yMax };
  }
}
