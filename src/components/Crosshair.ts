import { Selection } from 'd3-selection';
import type { CrosshairOptions, PlotArea } from '../types/options';
import { EventBus } from '../core/EventBus';
import { resolveDashArray } from '../utils/dash';
import { fixedOrSignificant, numberFormat } from '../utils/format';

export class Crosshair {
  private xLine: Selection<SVGLineElement, unknown, null, undefined> | null = null;
  private yLine: Selection<SVGLineElement, unknown, null, undefined> | null = null;
  private xLabel: Selection<SVGGElement, unknown, null, undefined> | null = null;
  private yLabel: Selection<SVGGElement, unknown, null, undefined> | null = null;
  private plotArea: PlotArea;
  private hideDelay: number;
  private hideTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(
    xConfig: boolean | CrosshairOptions | undefined,
    yConfig: boolean | CrosshairOptions | undefined,
    plotGroup: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea,
    events: EventBus,
    hideDelay = 0
  ) {
    this.plotArea = plotArea;
    this.hideDelay = hideDelay;

    if (xConfig) {
      const opts = typeof xConfig === 'object' ? xConfig : {};
      const dashArray = resolveDashArray(opts.dashStyle);

      this.xLine = plotGroup.append('line')
        .attr('class', `katucharts-crosshair-x${opts.className ? ' ' + opts.className : ''}`)
        .attr('y1', 0)
        .attr('y2', plotArea.height)
        .attr('stroke', opts.color || '#ccc')
        .attr('stroke-width', opts.width || 1)
        .attr('stroke-dasharray', dashArray)
        .style('display', 'none');

      if (opts.zIndex !== undefined) {
        this.xLine.style('z-index', opts.zIndex);
      }

      if (opts.label?.enabled) {
        this.xLabel = this.createLabel(plotGroup, opts.label, 'x');
      }
    }

    if (yConfig) {
      const opts = typeof yConfig === 'object' ? yConfig : {};
      const dashArray = resolveDashArray(opts.dashStyle);

      this.yLine = plotGroup.append('line')
        .attr('class', `katucharts-crosshair-y${opts.className ? ' ' + opts.className : ''}`)
        .attr('x1', 0)
        .attr('x2', plotArea.width)
        .attr('stroke', opts.color || '#ccc')
        .attr('stroke-width', opts.width || 1)
        .attr('stroke-dasharray', dashArray)
        .style('display', 'none');

      if (opts.zIndex !== undefined) {
        this.yLine.style('z-index', opts.zIndex);
      }

      if (opts.label?.enabled) {
        this.yLabel = this.createLabel(plotGroup, opts.label, 'y');
      }
    }

    const xOpts = typeof xConfig === 'object' ? xConfig : {};
    const yOpts = typeof yConfig === 'object' ? yConfig : {};
    const xSnap = xOpts.snap !== false;
    const ySnap = yOpts.snap !== false;

    let shownFor: number | undefined;
    const follow = (data: any) => {
      shownFor = data.series?.config?.index;
      if (this.hideTimeout) {
        clearTimeout(this.hideTimeout);
        this.hideTimeout = null;
      }
      if (this.xLine) {
        const xPos = xSnap ? data.plotX : (data.event?.offsetX ?? data.plotX);
        this.xLine.attr('x1', xPos).attr('x2', xPos).attr('y2', plotArea.height).style('display', null);

        if (this.xLabel) {
          this.updateLabel(this.xLabel, xOpts.label!, data.point?.x ?? data.plotX, xPos, plotArea.height + 2, 'x');
        }
      }
      if (this.yLine) {
        const yPos = ySnap ? data.plotY : (data.event?.offsetY ?? data.plotY);
        this.yLine.attr('y1', yPos).attr('y2', yPos).attr('x2', plotArea.width).style('display', null);

        if (this.yLabel) {
          this.updateLabel(this.yLabel, yOpts.label!, data.point?.y ?? data.plotY, -2, yPos, 'y');
        }
      }
    };
    events.on('point:mouseover', follow);
    /** A redraw moved the point the lines are on. */
    events.on('point:moved', (data: any) => {
      if (!this.hideTimeout && shownFor === data.series.config.index) follow(data);
    });

    events.on('point:mouseout', () => this.scheduleHide());
  }

  /**
   * Hide the crosshair on a cancellable delay that mirrors the tooltip's, so the
   * two stay in sync. Moving slowly between point markers leaves a gap with no
   * marker hovered; hiding immediately there made the crosshair flicker off while
   * the tooltip lingered. The next `point:mouseover` cancels the pending hide.
   */
  private scheduleHide(): void {
    if (this.hideDelay <= 0) {
      this.hideAll();
      return;
    }
    if (this.hideTimeout) clearTimeout(this.hideTimeout);
    this.hideTimeout = setTimeout(() => {
      this.hideAll();
      this.hideTimeout = null;
    }, this.hideDelay);
  }

  private hideAll(): void {
    if (this.xLine) this.xLine.style('display', 'none');
    if (this.yLine) this.yLine.style('display', 'none');
    if (this.xLabel) this.xLabel.style('display', 'none');
    if (this.yLabel) this.yLabel.style('display', 'none');
  }

  private createLabel(
    group: Selection<SVGGElement, unknown, null, undefined>,
    labelCfg: NonNullable<CrosshairOptions['label']>,
    axis: 'x' | 'y'
  ): Selection<SVGGElement, unknown, null, undefined> {
    const g = group.append('g')
      .attr('class', `katucharts-crosshair-label-${axis}`)
      .style('display', 'none');

    g.append('rect')
      .attr('rx', labelCfg.borderRadius ?? 3)
      .attr('fill', labelCfg.backgroundColor || 'rgba(0,0,0,0.75)')
      .attr('stroke', labelCfg.borderColor || 'none')
      .attr('stroke-width', labelCfg.borderWidth ?? 0);

    g.append('text')
      .attr('fill', (labelCfg.style?.color as string) || '#fff')
      .attr('font-size', (labelCfg.style?.fontSize as string) || '10px')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'central');

    return g;
  }

  private updateLabel(
    labelGroup: Selection<SVGGElement, unknown, null, undefined>,
    labelCfg: NonNullable<CrosshairOptions['label']>,
    value: any,
    x: number,
    y: number,
    axis: 'x' | 'y'
  ): void {
    labelGroup.style('display', null);

    let text: string;
    if (labelCfg.formatter) {
      text = labelCfg.formatter.call({ value });
    } else if (labelCfg.format) {
      text = labelCfg.format.replace(/\{value\}/g, String(value));
    } else {
      text = typeof value === 'number' ? fixedOrSignificant(value, 2, v => numberFormat(Math.round(v))) : String(value);
    }

    const padding = labelCfg.padding ?? 4;
    const textEl = labelGroup.select('text');
    textEl.text(text).attr('x', x).attr('y', y);

    const bbox = (textEl.node() as SVGTextElement)?.getBBox();
    if (bbox) {
      labelGroup.select('rect')
        .attr('x', bbox.x - padding)
        .attr('y', bbox.y - padding)
        .attr('width', bbox.width + padding * 2)
        .attr('height', bbox.height + padding * 2);
    }
  }

  destroy(): void {
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
    if (this.xLine) this.xLine.remove();
    if (this.yLine) this.yLine.remove();
    if (this.xLabel) this.xLabel.remove();
    if (this.yLabel) this.yLabel.remove();
  }
}
