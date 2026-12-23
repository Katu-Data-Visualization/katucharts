/**
 * Area and AreaSpline series with features:
 * stacking (normal/percent), negativeFillColor, zones, markers,
 * trackByArea, connectNulls, dashStyle, data labels, and animated updates.
 */

import { area, line, curveLinear, curveCatmullRom, curveStep, curveStepAfter, curveStepBefore, symbol as d3Symbol, symbolCircle, symbolSquare, symbolDiamond, symbolTriangle, symbolTriangle2, symbolCross } from 'd3-shape';
import { Selection } from 'd3-selection';
import 'd3-transition';
import { BaseSeries, resolveDashArray, staggerDelay } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions } from '../../types/options';
import { lttbDecimate } from '../../utils/decimation';
import { HoverManager } from '../../interaction/HoverManager';
import { stackedValues } from './stacking';
import { clipToBand, zoneBands } from './zones';
import { isGradientColor, resolveFillPaint } from '../../utils/gradient';
import {
  ENTRY_DURATION,
  ENTRY_DATALABEL_DELAY,
  ENTRY_STAGGER_PER_ITEM,
  EASE_ENTRY,
} from '../../core/animationConstants';

const symbolMap: Record<string, any> = {
  circle: symbolCircle,
  square: symbolSquare,
  diamond: symbolDiamond,
  triangle: symbolTriangle,
  'triangle-down': symbolTriangle2,
  cross: symbolCross,
};

export class AreaChart extends BaseSeries {
  protected isSpline = false;
  private areaPath: Selection<SVGPathElement, any, any, any> | null = null;
  private linePath: Selection<SVGPathElement, any, any, any> | null = null;
  private negAreaPath: Selection<SVGPathElement, any, any, any> | null = null;
  /** What the fill on screen was resolved from. */
  private drawnFill = '';

  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  /** Axis value a point is drawn at: its y, on top of the series below when stacked. */
  private plotValue = (d: PointOptions): number => this.config.stacking
    ? stackedValues(this.context, this.config).top(d)
    : (d.y ?? 0);

  /** Plot-x for a point; an inverted chart swaps the axes. */
  private plotX = (d: PointOptions, i: number): number => this.context.inverted
    ? this.context.yAxis.getPixelForValue(this.plotValue(d))
    : this.context.xAxis.getPixelForValue(d.x ?? i);

  private plotY = (d: PointOptions, i: number): number => this.context.inverted
    ? this.context.xAxis.getPixelForValue(d.x ?? i)
    : this.context.yAxis.getPixelForValue(this.plotValue(d));

  render(): void {
    const color = this.getColor();
    const data = this.getFilteredData();
    const animate = this.context.animate;

    if (this.config.zones?.length) {
      this.renderZones(data, color);
    } else if (this.config.negativeFillColor || this.config.negativeColor) {
      this.renderWithNegativeColor(data, color, !!animate);
    } else {
      this.renderMainArea(data, color, !!animate);
    }

    this.renderMarkers(data, color, !!animate);

    if (this.config.trackByArea) {
      this.renderAreaHoverTargets(data, color);
    } else {
      this.renderHoverTargets(data, color);
    }

    this.renderDataLabels(
      data.filter(d => d.y !== null && d.y !== undefined),
      this.plotX,
      this.plotY
    );

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + ENTRY_DATALABEL_DELAY);
    }
  }

  private renderMainArea(data: PointOptions[], color: string, animate: boolean): void {
    const { areaGen, lineGen } = this.buildGenerators();
    const lineColor = this.config.lineColor || color;
    const fillValue = this.resolveFill(color);
    const targetFillOpacity = this.fillOpacity();

    this.areaPath = this.group.append('path')
      .datum(data)
      .attr('d', areaGen as any)
      .attr('fill', fillValue)
      .attr('class', 'katucharts-area');

    this.linePath = this.group.append('path')
      .datum(data)
      .attr('d', lineGen as any)
      .attr('fill', 'none')
      .attr('stroke', lineColor)
      .attr('stroke-width', this.config.lineWidth ?? 2)
      .attr('stroke-linecap', this.config.linecap || 'round')
      .attr('stroke-dasharray', resolveDashArray(this.config.dashStyle))
      .attr('class', 'katucharts-area-line');

    if (animate) {
      const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
      const duration = animOpts.duration ?? ENTRY_DURATION;
      this.areaPath
        .attr('fill-opacity', 0)
        .transition('entry').duration(duration).ease(EASE_ENTRY)
        .attr('fill-opacity', targetFillOpacity);

      this.animateLineEntry(this.linePath);
    } else {
      this.areaPath.attr('fill-opacity', targetFillOpacity);
    }
  }

  private fillKey(color: string): string {
    return JSON.stringify([this.config.fillColor, this.config.fillOpacity, color]);
  }

  private resolveFill(color: string): string {
    this.drawnFill = this.fillKey(color);
    return resolveFillPaint(this.config.fillColor, this.group, color);
  }

  private fillOpacity(): number {
    return this.config.fillOpacity ?? (isGradientColor(this.config.fillColor) ? 1 : 0.75);
  }

  private renderWithNegativeColor(data: PointOptions[], color: string, animate: boolean): void {
    const threshold = this.config.threshold ?? 0;
    const { areaGen, lineGen } = this.buildGenerators();
    const fillOpacity = this.config.fillOpacity ?? (isGradientColor(this.config.fillColor) ? 1 : 0.75);
    const negFill = resolveFillPaint(this.config.negativeFillColor || this.config.negativeColor, this.group, color);
    const posFill = resolveFillPaint(this.config.fillColor, this.group, color);
    const lineColor = this.config.lineColor || color;

    const hasPos = data.some(d => d.y !== null && d.y !== undefined && (d.y as number) >= threshold);
    const hasNeg = data.some(d => d.y !== null && d.y !== undefined && (d.y as number) < threshold);

    /** Both fills are the whole area, each clipped to its side of the threshold. */
    if (hasPos) {
      this.areaPath = this.group.append('path')
        .datum(data)
        .attr('d', areaGen as any)
        .attr('fill', posFill)
        .attr('fill-opacity', fillOpacity)
        .attr('clip-path', clipToBand(this.group, this.context, 'y', { from: threshold, to: Infinity }))
        .attr('class', 'katucharts-area katucharts-area-positive');
    }

    if (hasNeg) {
      this.negAreaPath = this.group.append('path')
        .datum(data)
        .attr('d', areaGen as any)
        .attr('fill', negFill)
        .attr('fill-opacity', fillOpacity)
        .attr('clip-path', clipToBand(this.group, this.context, 'y', { from: -Infinity, to: threshold }))
        .attr('class', 'katucharts-area katucharts-area-negative');
    }

    this.linePath = this.group.append('path')
      .datum(data)
      .attr('d', lineGen as any)
      .attr('fill', 'none')
      .attr('stroke', lineColor)
      .attr('stroke-width', this.config.lineWidth ?? 2)
      .attr('stroke-linecap', this.config.linecap || 'round')
      .attr('stroke-dasharray', resolveDashArray(this.config.dashStyle))
      .attr('class', 'katucharts-area-line');

    if (animate) {
      const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
      const duration = animOpts.duration ?? ENTRY_DURATION;
      if (this.areaPath) {
        this.areaPath.attr('fill-opacity', 0)
          .transition('entry').duration(duration).ease(EASE_ENTRY)
          .attr('fill-opacity', fillOpacity);
      }
      if (this.negAreaPath) {
        this.negAreaPath.attr('fill-opacity', 0)
          .transition('entry').duration(duration).ease(EASE_ENTRY)
          .attr('fill-opacity', fillOpacity);
      }
      this.animateLineEntry(this.linePath);
    }
  }

  private renderZones(data: PointOptions[], baseColor: string): void {
    const zoneAxis = this.config.zoneAxis || 'y';
    const fillOpacity = this.config.fillOpacity ?? 0.75;
    const lineWidth = this.config.lineWidth ?? 2;
    const { areaGen, lineGen } = this.buildGenerators();
    const areaShape = areaGen(data);
    const lineShape = lineGen(data);

    for (const band of zoneBands(this.config.zones!)) {
      const { zone } = band;
      const color = zone?.color || baseColor;
      const fillColor = zone ? (zone.fillColor || color) : this.config.fillColor;

      this.group.append('path')
        .datum(data)
        .attr('d', areaShape)
        .attr('fill', resolveFillPaint(fillColor, this.group, color))
        .attr('fill-opacity', fillOpacity)
        .attr('clip-path', clipToBand(this.group, this.context, zoneAxis, band))
        .attr('class', 'katucharts-area katucharts-zone');

      this.group.append('path')
        .datum(data)
        .attr('d', lineShape)
        .attr('fill', 'none')
        .attr('stroke', color)
        .attr('stroke-width', lineWidth)
        .attr('stroke-dasharray', resolveDashArray(zone?.dashStyle || this.config.dashStyle))
        .attr('clip-path', clipToBand(this.group, this.context, zoneAxis, band, zoneAxis === 'y' ? lineWidth : 0))
        .attr('class', 'katucharts-area-line katucharts-zone');
    }
  }

  protected getCurve() {
    if (this.isSpline) return curveCatmullRom.alpha(0.5);
    const step = this.config.step;
    if (step === 'left') return curveStepAfter;
    if (step === 'center') return curveStep;
    if (step === 'right') return curveStepBefore;
    return curveLinear;
  }

  private getFilteredData(): PointOptions[] {
    let filtered: PointOptions[];
    if (this.config.connectNulls) {
      filtered = this.data.filter(d => d.y !== null && d.y !== undefined);
    } else {
      filtered = this.data;
    }

    if (this.context?.plotArea) {
      const pixelWidth = this.context.plotArea.width;
      const threshold = pixelWidth * 4;
      if (filtered.length > threshold) {
        filtered = lttbDecimate(filtered, Math.floor(threshold));
      }
    }

    return filtered;
  }

  private buildGenerators() {
    const { xAxis, yAxis } = this.context;
    const curveFactory = this.getCurve();
    const { top, base } = stackedValues(this.context, this.config);

    const along = (d: PointOptions): number => xAxis.getPixelForValue(d.x ?? 0);
    const topPixel = (d: PointOptions): number => yAxis.getPixelForValue(top(d));
    const basePixel = (d: PointOptions): number => yAxis.getPixelForValue(base(d));

    const areaGen = area<PointOptions>().curve(curveFactory);
    const lineGen = line<PointOptions>().curve(curveFactory);
    if (this.context.inverted) {
      areaGen.y(along).x0(basePixel).x1(topPixel);
      lineGen.x(topPixel).y(along);
    } else {
      areaGen.x(along).y0(basePixel).y1(topPixel);
      lineGen.x(along).y(topPixel);
    }

    if (!this.config.connectNulls) {
      areaGen.defined(d => d.y !== null && d.y !== undefined);
      lineGen.defined(d => d.y !== null && d.y !== undefined);
    }

    return { areaGen, lineGen };
  }

  get isRepeatable(): boolean {
    return true;
  }

  animateUpdate(duration: number): void {
    /**
     * Zones and negative-fill split the series into several paths (and a
     * separate negAreaPath) that a single area+line transition can't represent,
     * so morphing here would strand the negative fill and orphan the zone paths.
     * Rebuild from render() instead (without replaying the entry animation).
     */
    if (this.config.zones?.length || this.config.negativeFillColor || this.config.negativeColor) {
      const prevAnimate = this.context.animate;
      this.context.animate = false;
      this.group.selectAll('*').remove();
      this.areaPath = null;
      this.linePath = null;
      this.negAreaPath = null;
      this.render();
      this.context.animate = prevAnimate;
      return;
    }

    const data = this.getFilteredData();
    const { areaGen, lineGen } = this.buildGenerators();
    const color = this.getColor();

    if (this.areaPath && !this.areaPath.empty()) {
      /** A gradient is a new element each time it is resolved. */
      if (this.fillKey(color) !== this.drawnFill) {
        this.areaPath.interrupt('entry').attr('fill', this.resolveFill(color)).attr('fill-opacity', this.fillOpacity());
      }
      this.areaPath.datum(data).transition().duration(duration).attr('d', areaGen as any);
    }
    if (this.linePath && !this.linePath.empty()) {
      this.linePath
        .attr('stroke', this.config.lineColor || color)
        .attr('stroke-width', this.config.lineWidth ?? 2)
        .attr('stroke-linecap', this.config.linecap || 'round');
      this.drawDashes(this.linePath, this.config.dashStyle);
      this.linePath.datum(data).transition().duration(duration).attr('d', lineGen as any);
    }

    this.group.selectAll('.katucharts-hover-targets').remove();
    this.group.selectAll('.katucharts-markers').remove();
    this.group.selectAll('.katucharts-data-labels').remove();

    this.renderMarkers(data, color, false);
    if (this.config.trackByArea) {
      this.renderAreaHoverTargets(data, color);
    } else {
      this.renderHoverTargets(data, color);
    }
    this.renderDataLabels(
      data.filter(d => d.y !== null && d.y !== undefined),
      this.plotX,
      this.plotY
    );
  }

  private animateLineEntry(path: Selection<SVGPathElement, any, any, any>): void {
    const totalLen = (path.node() as SVGPathElement)?.getTotalLength?.() || 0;
    if (totalLen > 0) {
      const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
      const duration = animOpts.duration ?? ENTRY_DURATION;
      const defer = animOpts.defer ?? 0;
      const origDash = path.attr('stroke-dasharray');
      path
        .attr('stroke-dasharray', `${totalLen} ${totalLen}`)
        .attr('stroke-dashoffset', totalLen)
        .transition('entry').delay(defer).duration(duration).ease(EASE_ENTRY)
        .attr('stroke-dashoffset', 0)
        .on('end', () => path.attr('stroke-dasharray', origDash === 'none' ? null : origDash));
    }
  }

  protected renderMarkers(data: PointOptions[], color: string, animate: boolean): void {
    const markerConfig = this.config.marker;
    if (markerConfig?.enabled !== true) return;

    const radius = markerConfig?.radius ?? 4;
    const markerSymbol = markerConfig?.symbol || 'circle';
    const markersGroup = this.group.append('g').attr('class', 'katucharts-markers');
    const validData = data.filter(d => d.y !== null && d.y !== undefined);

    if (markerSymbol === 'circle') {
      const circles = markersGroup.selectAll('circle')
        .data(validData)
        .join('circle')
        .attr('cx', this.plotX)
        .attr('cy', this.plotY)
        .attr('fill', d => d.color || markerConfig?.fillColor || color)
        .attr('stroke', markerConfig?.lineColor || this.autoBorderColor())
        .attr('stroke-width', markerConfig?.lineWidth ?? 1)
        .attr('class', 'katucharts-marker');

      if (animate) {
        circles.attr('r', 0)
          .transition('entry')
          .delay((_, i) => staggerDelay(i, ENTRY_DATALABEL_DELAY, ENTRY_STAGGER_PER_ITEM, validData.length))
          .duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .attr('r', (d) => d.marker?.radius ?? radius);
      } else {
        circles.attr('r', (d) => d.marker?.radius ?? radius);
      }
    } else {
      const symbolType = symbolMap[markerSymbol] || symbolCircle;

      const paths = markersGroup.selectAll('path')
        .data(validData)
        .join('path')
        .attr('transform', (d, i) => `translate(${this.plotX(d, i)},${this.plotY(d, i)})`)
        .attr('fill', d => d.color || markerConfig?.fillColor || color)
        .attr('stroke', markerConfig?.lineColor || this.autoBorderColor())
        .attr('stroke-width', markerConfig?.lineWidth ?? 1)
        .attr('class', 'katucharts-marker');

      if (animate) {
        const zeroGen = d3Symbol().type(symbolType).size(0);
        paths.attr('d', zeroGen as any)
          .transition('entry')
          .delay((_, i) => staggerDelay(i, ENTRY_DATALABEL_DELAY, ENTRY_STAGGER_PER_ITEM, validData.length))
          .duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .attr('d', (d) => {
            const r = d.marker?.radius ?? radius;
            return d3Symbol().type(symbolType).size(Math.PI * r * r)() as string;
          });
      } else {
        paths.attr('d', (d) => {
          const r = d.marker?.radius ?? radius;
          return d3Symbol().type(symbolType).size(Math.PI * r * r)() as string;
        });
      }
    }
  }

  /**
   * Track hover by area fill region, not just individual points.
   */
  private renderAreaHoverTargets(data: PointOptions[], color: string): void {
    if (this.config.enableMouseTracking === false) return;

    const { areaGen } = this.buildGenerators();
    const validData = data.filter(d => d.y !== null && d.y !== undefined);

    const hitPath = this.group.append('path')
      .datum(validData)
      .attr('d', areaGen as any)
      .attr('fill', 'transparent')
      .attr('class', 'katucharts-hover-targets')
      .style('cursor', this.config.cursor || 'pointer');

    const closestIndex = (event: MouseEvent): number => {
      const { plotArea, inverted, xAxis } = this.context;
      const pointer = inverted ? event.offsetY - (plotArea.y || 0) : event.offsetX - (plotArea.x || 0);
      let closestIdx = 0;
      let closestDist = Infinity;
      validData.forEach((d, i) => {
        const dist = Math.abs(xAxis.getPixelForValue(d.x ?? 0) - pointer);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = i;
        }
      });
      return closestIdx;
    };

    /** Position in the series data, which holds more points than are drawn here. */
    const dataIndex = (idx: number): number => {
      const index = this.data.indexOf(validData[idx]);
      return index >= 0 ? index : idx;
    };

    hitPath
      .on('mousemove', (event: MouseEvent) => {
        const closestIdx = closestIndex(event);
        const d = validData[closestIdx];
        this.context.events.emit('point:mouseover', {
          point: d, index: dataIndex(closestIdx), series: this, event,
          plotX: this.plotX(d, closestIdx),
          plotY: this.plotY(d, closestIdx),
        });
      })
      .on('mouseout', (event: MouseEvent) => {
        this.context.events.emit('point:mouseout', { point: validData[0], index: dataIndex(0), series: this, event });
      })
      .on('click', (event: MouseEvent) => {
        const closestIdx = closestIndex(event);
        const d = validData[closestIdx];
        this.firePointClick(d, dataIndex(closestIdx), event);
      });
  }

  private renderHoverTargets(data: PointOptions[], color: string): void {
    if (this.config.enableMouseTracking === false) return;

    const hoverState = this.config.marker?.states?.hover;
    const haloConfig = this.config.states?.hover?.halo;

    new HoverManager({
      series: this,
      group: this.group,
      data,
      xAxis: this.context.xAxis,
      yAxis: this.context.yAxis,
      plotArea: this.context.plotArea,
      events: this.context.events,
      haloSize: haloConfig?.size ?? 10,
      haloOpacity: haloConfig?.opacity ?? 0.25,
      markerRadius: 0,
      hoverRadius: hoverState?.radius ?? 6,
      hoverLineWidth: 1,
      cursor: this.config.cursor || 'pointer',
      lineWidthPlus: 0,
      baseLineWidth: this.config.lineWidth ?? 2,
      getY: this.plotValue,
      getColor: (d) => d.color || color,
      onClick: (d, index, marker, event) => this.handlePointSelect(marker, d, index, event),
    });
  }
}

export class AreaSplineChart extends AreaChart {
  protected isSpline = true;
}
