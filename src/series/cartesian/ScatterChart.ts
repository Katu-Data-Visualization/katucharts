/**
 * Scatter series with features: jitter, marker symbols,
 * data labels, point selection, animated updates, and negativeColor.
 */

import { symbol as d3Symbol, symbolCircle, symbolSquare, symbolDiamond, symbolTriangle, symbolTriangle2, symbolCross } from 'd3-shape';
import { select } from 'd3-selection';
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
    const color = this.getColor();
    const data = this.data.filter(d => d.y !== null && d.y !== undefined);
    const radius = this.config.marker?.radius ?? 4;
    const animate = this.context.animate;
    const markerSymbol = this.resolveMarkerSymbol();

    this.cachedPositions = this.computePositions(data);

    if (markerSymbol === 'circle') {
      this.renderCircles(data, color, radius, !!animate);
    } else {
      this.renderSymbols(data, color, radius, markerSymbol, !!animate);
    }

    this.renderDataLabels(
      data,
      (_, i) => this.cachedPositions[i].cx,
      (_, i) => this.cachedPositions[i].cy
    );

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(data.length, ENTRY_STAGGER_PER_ITEM));
    }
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

  animateUpdate(duration: number): void {
    const color = this.getColor();
    const data = this.data.filter(d => d.y !== null && d.y !== undefined);
    const radius = this.config.marker?.radius ?? 4;

    this.cachedPositions = this.computePositions(data);

    const markerSymbol = this.resolveMarkerSymbol();
    const useCircles = markerSymbol === 'circle';

    if (useCircles) {
      const circles = this.group.selectAll<SVGCircleElement, PointOptions>('.katucharts-scatter-point')
        .data(data);

      circles.exit().transition().duration(duration).attr('r', 0).remove();

      const enter = circles.enter().append('circle')
        .attr('class', 'katucharts-scatter-point')
        .attr('r', 0)
        .attr('fill', d => this.getPointFill(d, color))
        .attr('stroke', d => d.marker?.lineColor ?? this.config.marker?.lineColor ?? color)
        .attr('stroke-width', d => d.marker?.lineWidth ?? this.config.marker?.lineWidth ?? 1)
        .attr('opacity', this.config.opacity ?? 1)
        .style('cursor', this.config.cursor || 'pointer');

      const merged = enter.merge(circles);
      merged
        .attr('fill', d => this.getPointFill(d, color))
        .attr('stroke', d => d.marker?.lineColor ?? this.config.marker?.lineColor ?? color)
        .transition().duration(duration)
        .attr('cx', (_, i) => this.cachedPositions[i].cx)
        .attr('cy', (_, i) => this.cachedPositions[i].cy)
        .attr('r', d => d.marker?.radius ?? radius);
      this.attachScatterEvents(merged, data, radius, color, 'circle');
    } else {
      const symbolType = symbolMap[markerSymbol] || symbolCircle;

      const symbols = this.group.selectAll<SVGPathElement, PointOptions>('.katucharts-scatter-point')
        .data(data);

      symbols.exit().transition().duration(duration).attr('opacity', 0).remove();

      const enter = symbols.enter().append('path')
        .attr('class', 'katucharts-scatter-point')
        .attr('fill', d => this.getPointFill(d, color))
        .attr('stroke', d => d.marker?.lineColor ?? this.config.marker?.lineColor ?? color)
        .attr('stroke-width', d => d.marker?.lineWidth ?? this.config.marker?.lineWidth ?? 1)
        .attr('opacity', this.config.opacity ?? 1)
        .style('cursor', this.config.cursor || 'pointer');

      const merged = enter.merge(symbols);
      merged
        .attr('fill', d => this.getPointFill(d, color))
        .attr('stroke', d => d.marker?.lineColor ?? this.config.marker?.lineColor ?? color)
        .transition().duration(duration)
        .attr('transform', (_, i) =>
          `translate(${this.cachedPositions[i].cx},${this.cachedPositions[i].cy})`
        )
        .attr('d', (d: PointOptions) => {
          const r = d.marker?.radius ?? radius;
          return d3Symbol().type(symbolType).size(Math.PI * r * r)() as string;
        });
      this.attachScatterEvents(merged, data, radius, color, 'symbol', symbolType);
    }

    this.group.selectAll('.katucharts-data-labels').remove();
    this.renderDataLabels(
      data,
      (_, i) => this.cachedPositions[i].cx,
      (_, i) => this.cachedPositions[i].cy
    );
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

  private renderCircles(
    data: PointOptions[], color: string,
    radius: number, animate: boolean
  ): void {
    const circles = this.group.selectAll('.katucharts-scatter-point')
      .data(data)
      .join('circle')
      .attr('class', 'katucharts-scatter-point')
      .attr('cx', (_, i) => this.cachedPositions[i].cx)
      .attr('cy', (_, i) => this.cachedPositions[i].cy)
      .attr('fill', d => this.getPointFill(d, color))
      .attr('stroke', d => d.marker?.lineColor ?? this.config.marker?.lineColor ?? color)
      .attr('stroke-width', d => d.marker?.lineWidth ?? this.config.marker?.lineWidth ?? 1)
      .attr('opacity', this.config.opacity ?? 1)
      .style('cursor', this.config.cursor || 'pointer');

    if (animate) {
      circles
        .attr('r', 0)
        .transition().duration(this.getEntryDuration()).ease(EASE_ENTRY)
        .delay((_, i) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
        .attr('r', d => d.marker?.radius ?? radius);
    } else {
      circles.attr('r', d => d.marker?.radius ?? radius);
    }

    this.attachScatterEvents(circles, data, radius, color, 'circle');
  }

  private renderSymbols(
    data: PointOptions[], color: string,
    radius: number,
    markerSymbol: string, animate: boolean
  ): void {
    const symbolType = symbolMap[markerSymbol] || symbolCircle;

    const symbols = this.group.selectAll('.katucharts-scatter-point')
      .data(data)
      .join('path')
      .attr('class', 'katucharts-scatter-point')
      .attr('transform', (_, i) =>
        `translate(${this.cachedPositions[i].cx},${this.cachedPositions[i].cy})`
      )
      .attr('fill', d => this.getPointFill(d, color))
      .attr('stroke', d => d.marker?.lineColor ?? this.config.marker?.lineColor ?? color)
      .attr('stroke-width', d => d.marker?.lineWidth ?? this.config.marker?.lineWidth ?? 1)
      .attr('opacity', this.config.opacity ?? 1)
      .style('cursor', this.config.cursor || 'pointer');

    const perPointPath = (d: PointOptions) => {
      const r = d.marker?.radius ?? radius;
      return d3Symbol().type(symbolType).size(Math.PI * r * r)() as string;
    };

    if (animate) {
      const zeroGen = d3Symbol().type(symbolType).size(0);
      symbols
        .attr('d', zeroGen as any)
        .transition().duration(this.getEntryDuration()).ease(EASE_ENTRY)
        .delay((_, i) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
        .attr('d', perPointPath as any);
    } else {
      symbols.attr('d', perPointPath as any);
    }

    this.attachScatterEvents(symbols, data, radius, color, 'symbol', symbolType);
  }

  private attachScatterEvents(
    elements: any, data: PointOptions[],
    radius: number, color: string,
    type: 'circle' | 'symbol',
    symbolType?: any
  ): void {
    if (this.config.enableMouseTracking === false) return;

    const hoverState = this.config.states?.hover;
    const hoverFillColor = hoverState?.marker?.fillColor;
    const hoverLineWidth = this.config.marker?.states?.hover?.lineWidth;
    const haloConfig = hoverState?.halo;
    const haloSize = haloConfig?.size ?? 10;
    const haloOpacity = haloConfig?.opacity ?? 0.25;

    /** One halo serves every point: it moves behind the hovered one. */
    this.group.selectAll('.katucharts-halo').remove();
    const halo = this.group.insert('circle', ':first-child')
      .attr('r', 0)
      .attr('opacity', 0)
      .attr('class', 'katucharts-halo')
      .style('pointer-events', 'none');

    elements
      .on('mouseover', (event: MouseEvent, d: PointOptions) => {
        const target = event.currentTarget as SVGElement;
        const i = data.indexOf(d);

        if (i >= 0) {
          halo.interrupt('halo')
            .attr('cx', this.cachedPositions[i].cx)
            .attr('cy', this.cachedPositions[i].cy)
            .attr('fill', d.color || this.config.marker?.fillColor || color)
            .attr('r', 0)
            .attr('opacity', 0)
            .transition('halo').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('r', haloSize)
            .attr('opacity', haloOpacity);
        }

        const ptRadius = d.marker?.radius ?? radius;
        const ptHoverRadius = d.marker?.states?.hover?.radius ?? this.config.marker?.states?.hover?.radius ?? (ptRadius + 3);

        const targetSel = select(target).interrupt('hover');
        const tween = targetSel.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER);
        if (type === 'circle') {
          tween.attr('r', ptHoverRadius);
        } else if (symbolType) {
          const ptHoverSize = Math.PI * ptHoverRadius * ptHoverRadius;
          tween.attr('d', d3Symbol().type(symbolType).size(ptHoverSize)() as string);
        }
        target.style.filter = 'drop-shadow(0 1px 4px rgba(0,0,0,0.3))';
        if (hoverFillColor) tween.style('fill', hoverFillColor);
        if (hoverLineWidth !== undefined) tween.style('stroke-width', String(hoverLineWidth));

        this.context.events.emit('point:mouseover', {
          point: d, index: i, series: this, event,
          plotX: this.cachedPositions[i]?.cx ?? 0,
          plotY: this.cachedPositions[i]?.cy ?? 0,
        });
        d.events?.mouseOver?.call(d, event);
        this.config.point?.events?.mouseOver?.call(d, event);
      })
      .on('mouseout', (event: MouseEvent, d: PointOptions) => {
        const target = event.currentTarget as SVGElement;
        const i = data.indexOf(d);

        halo.transition('halo').duration(HOVER_DURATION).ease(EASE_HOVER)
          .attr('r', 0)
          .attr('opacity', 0);

        const ptRadius = d.marker?.radius ?? radius;

        const targetSel = select(target).interrupt('hover');
        const tween = targetSel.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER);
        if (type === 'circle') {
          tween.attr('r', ptRadius);
        } else if (symbolType) {
          const ptSize = Math.PI * ptRadius * ptRadius;
          tween.attr('d', d3Symbol().type(symbolType).size(ptSize)() as string);
        }
        target.style.filter = '';
        tween.style('fill', null).style('stroke-width', null);

        this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
        d.events?.mouseOut?.call(d, event);
        this.config.point?.events?.mouseOut?.call(d, event);
      })
      .on('click', (event: MouseEvent, d: PointOptions) => {
        const i = data.indexOf(d);
        if (this.firePointClick(d, i, event)) {
          this.handlePointSelect(select(event.currentTarget as Element), d, i, event);
        }
      });
  }
}
