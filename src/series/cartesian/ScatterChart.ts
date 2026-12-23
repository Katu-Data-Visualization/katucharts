/**
 * Scatter series with features: jitter, marker symbols,
 * data labels, point selection, animated updates, and negativeColor.
 */

import { symbol as d3Symbol, symbolCircle, symbolSquare, symbolDiamond, symbolTriangle, symbolTriangle2, symbolCross } from 'd3-shape';
import { select, type EnterElement, type Selection } from 'd3-selection';
import 'd3-transition';
import { BaseSeries, staggerDelay, staggerSpread } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions } from '../../types/options';
import { setAttrs, setStyle } from '../../utils/attrs';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';

const symbolMap: Record<string, any> = {
  circle: symbolCircle,
  square: symbolSquare,
  diamond: symbolDiamond,
  triangle: symbolTriangle,
  'triangle-down': symbolTriangle2,
  cross: symbolCross,
};

const DEFAULT_SYMBOL_CYCLE = ['circle', 'diamond', 'square', 'triangle', 'triangle-down'];

export class ScatterChart extends BaseSeries {
  /** The points drawn, which leave out those without a value, and where they are. */
  private drawnPoints: PointOptions[] = [];
  private cachedPositions: { cx: number; cy: number }[] = [];

  constructor(config: InternalSeriesConfig) {
    config.clip = false;
    super(config);
  }

  private resolveMarkerSymbol(): string {
    if (this.config.marker?.symbol) return this.config.marker.symbol;
    const all = this.context.allSeries || [];
    const scatterSeries = all.filter(s => s.config._internalType === 'scatter');
    if (scatterSeries.length <= 1) return 'circle';
    const idx = scatterSeries.indexOf(this);
    return DEFAULT_SYMBOL_CYCLE[idx % DEFAULT_SYMBOL_CYCLE.length];
  }

  getLegendSymbolShape(): string | null {
    return this.resolveMarkerSymbol();
  }

  render(): void {
    const animate = !!this.context.animate;
    const data = this.placePoints();
    const markers = this.markers().data(data)
      .join(enter => this.addMarkers(enter), update => update, exit => this.retire(exit).remove());
    markers.each((d, i, nodes) => {
      this.styleMarker(nodes[i], d);
      setAttrs(nodes[i], { ...this.positionAttrs(i), ...this.shapeAttrs(animate ? 0 : this.markerRadius(d)) });
    });

    if (animate) {
      this.resize(markers.transition().duration(this.getEntryDuration()).ease(EASE_ENTRY)
        .delay((_, i) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length)));
    }

    this.addHalo();
    this.drawLabels();

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(data.length, ENTRY_STAGGER_PER_ITEM));
    }
  }

  get isRepeatable(): boolean {
    return true;
  }

  /** Draws the markers where they belong, in the elements that are there already. */
  redraw(): void {
    this.group.selectAll('.katucharts-leaving').remove();
    this.group.selectAll('.katucharts-scatter-point').interrupt();
    this.render();
  }

  animateUpdate(duration: number): void {
    const markers = this.markers().data(this.placePoints());

    this.resize(
      this.retire(markers.exit<PointOptions>()).transition().duration(duration),
      0
    ).remove();

    /** New markers grow where they belong while the others move. */
    const enter = this.addMarkers(markers.enter()).each((_, i, nodes) => {
      setAttrs(nodes[i], { ...this.positionAttrs(i), ...this.shapeAttrs(0) });
    });
    const moved = enter.merge(markers)
      .each((d, i, nodes) => this.styleMarker(nodes[i], d))
      .transition().duration(duration);
    for (const name of this.usesCircles() ? ['cx', 'cy'] : ['transform']) {
      moved.attr(name, (_, i) => this.positionAttrs(i)[name]);
    }
    this.resize(moved);

    this.addHalo();
    this.drawLabels();
  }

  private placePoints(): PointOptions[] {
    this.drawnPoints = this.data.filter(d => d.y !== null && d.y !== undefined);
    this.cachedPositions = this.computePositions(this.drawnPoints);
    return this.drawnPoints;
  }

  private drawLabels(): void {
    this.group.selectAll('.katucharts-data-labels').remove();
    this.renderDataLabels(
      this.drawnPoints,
      (_, i) => this.cachedPositions[i].cx,
      (_, i) => this.cachedPositions[i].cy
    );
  }

  private usesCircles(): boolean {
    return this.resolveMarkerSymbol() === 'circle';
  }

  /** The markers on screen. Circles and the other symbols are different elements, so a change between them starts over. */
  private markers(): Selection<SVGElement, PointOptions, SVGGElement, unknown> {
    const first = this.group.node()?.querySelector('.katucharts-scatter-point');
    if (first && (first.nodeName === 'circle') !== this.usesCircles()) {
      this.group.selectAll('.katucharts-scatter-point').remove();
    }
    return this.group.selectAll<SVGElement, PointOptions>('.katucharts-scatter-point');
  }

  private addMarkers(enter: Selection<EnterElement, PointOptions, any, any>): Selection<SVGElement, PointOptions, any, any> {
    const markers = enter.append<SVGElement>(this.usesCircles() ? 'circle' : 'path')
      .attr('class', 'katucharts-scatter-point');
    this.attachScatterEvents(markers);
    return markers;
  }

  private markerRadius(d: PointOptions): number {
    return d.marker?.radius ?? this.config.marker?.radius ?? 4;
  }

  private positionAttrs(i: number): Record<string, string | number> {
    const { cx, cy } = this.cachedPositions[i];
    return this.usesCircles() ? { cx, cy } : { transform: `translate(${cx},${cy})` };
  }

  private shapeAttrs(radius: number): Record<string, string | number> {
    if (this.usesCircles()) return { r: radius };
    const type = symbolMap[this.resolveMarkerSymbol()] || symbolCircle;
    return { d: d3Symbol().type(type).size(Math.PI * radius * radius)() as string };
  }

  /** Takes markers to a radius, by default their own. */
  private resize(change: any, radius?: number): any {
    const name = this.usesCircles() ? 'r' : 'd';
    return change.attr(name, (d: PointOptions) => this.shapeAttrs(radius ?? this.markerRadius(d))[name]);
  }

  private styleMarker(el: SVGElement, d: PointOptions): void {
    const { marker, opacity = 1, cursor } = this.config;
    const color = this.getColor();
    setAttrs(el, {
      fill: this.getPointFill(d, color),
      stroke: d.marker?.lineColor ?? marker?.lineColor ?? color,
      'stroke-width': d.marker?.lineWidth ?? marker?.lineWidth ?? 1,
      opacity,
    });
    setStyle(el, 'cursor', cursor || 'pointer');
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

  private getPointFill(d: PointOptions, seriesColor: string): string {
    if (d.color) return d.color;
    if (d.marker?.fillColor) return d.marker.fillColor;
    if (this.config.marker?.fillColor) return this.config.marker.fillColor;
    if (this.config.negativeColor && (d.y ?? 0) < (this.config.threshold ?? 0)) {
      return this.config.negativeColor;
    }
    return seriesColor;
  }

  private getEntryDuration(): number {
    const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
    return animOpts.duration ?? ENTRY_DURATION;
  }

  /** One halo serves every point: it moves behind the hovered one. */
  private addHalo(): void {
    this.group.selectAll('.katucharts-halo').remove();
    if (this.config.enableMouseTracking === false) return;
    this.group.insert('circle', ':first-child')
      .attr('r', 0)
      .attr('opacity', 0)
      .attr('class', 'katucharts-halo')
      .style('pointer-events', 'none');
  }

  protected hoverPoint(d: PointOptions) {
    const index = this.drawnPoints.indexOf(d);
    const at = this.cachedPositions[index];
    return { point: d, index, plotX: at?.cx ?? 0, plotY: at?.cy ?? 0 };
  }

  /** Markers keep their element over updates, so the handlers read the options and data of the moment. */
  private attachScatterEvents(markers: Selection<SVGElement, PointOptions, any, any>): void {
    markers
      .on('mouseover', (event: MouseEvent, d: PointOptions) => {
        if (this.config.enableMouseTracking === false) return;
        const target = event.currentTarget as SVGElement;
        const i = this.drawnPoints.indexOf(d);
        const hoverState = this.config.states?.hover;
        const hoverFillColor = hoverState?.marker?.fillColor;
        const hoverLineWidth = this.config.marker?.states?.hover?.lineWidth;

        if (i >= 0) {
          this.group.select('.katucharts-halo').interrupt('halo')
            .attr('cx', this.cachedPositions[i].cx)
            .attr('cy', this.cachedPositions[i].cy)
            .attr('fill', d.color || this.config.marker?.fillColor || this.getColor())
            .attr('r', 0)
            .attr('opacity', 0)
            .transition('halo').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('r', hoverState?.halo?.size ?? 10)
            .attr('opacity', hoverState?.halo?.opacity ?? 0.25);
        }

        const hoverRadius = d.marker?.states?.hover?.radius ?? this.config.marker?.states?.hover?.radius ?? (this.markerRadius(d) + 3);
        const tween = select(target).interrupt('hover').transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER);
        this.resize(tween, hoverRadius);
        target.style.filter = 'drop-shadow(0 1px 4px rgba(0,0,0,0.3))';
        if (hoverFillColor) tween.style('fill', hoverFillColor);
        if (hoverLineWidth !== undefined) tween.style('stroke-width', String(hoverLineWidth));

        this.startHover(target, event);
        d.events?.mouseOver?.call(d, event);
        this.config.point?.events?.mouseOver?.call(d, event);
      })
      .on('mouseout', (event: MouseEvent, d: PointOptions) => {
        if (this.config.enableMouseTracking === false) return;
        const target = event.currentTarget as SVGElement;
        const i = this.drawnPoints.indexOf(d);

        this.group.select('.katucharts-halo').transition('halo').duration(HOVER_DURATION).ease(EASE_HOVER)
          .attr('r', 0)
          .attr('opacity', 0);

        const tween = select(target).interrupt('hover').transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER);
        this.resize(tween, this.markerRadius(d));
        target.style.filter = '';
        tween.style('fill', null).style('stroke-width', null);

        this.hovered = null;
        this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
        d.events?.mouseOut?.call(d, event);
        this.config.point?.events?.mouseOut?.call(d, event);
      })
      .on('click', (event: MouseEvent, d: PointOptions) => {
        if (this.firePointClick(d, this.drawnPoints.indexOf(d), event)) {
          this.handlePointSelect(select(event.currentTarget as Element), d, this.drawnPoints.indexOf(d), event);
        }
      });
  }
}
