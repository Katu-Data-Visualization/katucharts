import { pie as d3Pie, arc as d3Arc } from 'd3-shape';
import { interpolate } from 'd3-interpolate';
import { select } from 'd3-selection';
import 'd3-transition';
import { BaseSeries, staggerDelay, type SeriesContext } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions, DataLabelOptions, BorderRadiusOptions } from '../../types/options';
import { resolveFillPaint } from '../../utils/gradient';
import { arrayMax } from '../../utils/math';
import { readableTextColor } from '../../utils/chartText';
import {
  normalizeDataLabelConfigs,
  labelFontMetrics,
  measureLabel,
  resolveLabelText,
  estimateLabelLines,
  wrapLabelLines,
  connectorPath,
  applyLabelStyle,
  type LabelFontMetrics,
} from './directLabels';
import {
  ENTRY_DURATION,
  ENTRY_DELAY_BASE,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';

/** Whether an angle (clockwise from the top, any multiple of a turn) points to the right half. */
function isRightSide(angle: number): boolean {
  const turn = 2 * Math.PI;
  return ((angle % turn) + turn) % turn < Math.PI;
}

export class PieChart extends BaseSeries {
  private selectedIndices: Set<number> = new Set();

  constructor(config: InternalSeriesConfig) {
    super(config);
    config.showInLegend = config.showInLegend ?? false;
  }

  /**
   * Selection is tracked by the slice's index among all slices, hidden ones
   * included, so hiding a slice does not move it; a data replacement re-indexes the
   * slices, so drop the selection to avoid a stale index highlighting the wrong
   * (or a removed) slice after an update.
   */
  setData(data: PointOptions[], redraw = true, animation = true): void {
    this.selectedIndices.clear();
    super.setData(data, redraw, animation);
  }

  /**
   * Value-bearing points eligible for the legend — one entry per slice, in data
   * order. Mirrors the renderer's filter so palette colours line up with slices.
   */
  private legendPoints(): PointOptions[] {
    return this.data.filter(d => d.y !== null && d.y !== undefined && (d.y ?? 0) > 0);
  }

  /**
   * One legend entry per slice (name + slice colour), so a pie can show a
   * per-slice legend instead of a single series item. Hidden slices report
   * `visible: false` so the legend can strike them through.
   */
  getMultiLegendItems(): { label: string; color: string; visible?: boolean }[] | null {
    const cfgColors = this.config.colors;
    const ctxColors = this.context?.colors ?? [];
    return this.legendPoints().map((d, i) => ({
      label: d.name ?? String(d.y ?? ''),
      color: d.color ?? (cfgColors ? cfgColors[i % cfgColors.length] : ctxColors[i % ctxColors.length]),
      visible: d.visible !== false,
    }));
  }

  /**
   * Toggles the slice at `position`, redraws, and returns its new visible state
   * so the legend can update the item. Reuses the `point.visible` convention the
   * renderer already honours to drop hidden slices.
   */
  toggleLegendItem(position: number): boolean | null {
    const point = this.legendPoints()[position];
    if (!point) return null;
    point.visible = point.visible === false;
    this.redraw();
    return point.visible !== false;
  }

  /** The enabled data-label sets configured on this pie, in array form. */
  private dataLabelConfigs(): DataLabelOptions[] {
    return normalizeDataLabelConfigs(
      this.config.dataLabels as DataLabelOptions | DataLabelOptions[] | undefined
    );
  }

  init(context: SeriesContext): void {
    const hasLabels = this.dataLabelConfigs().length > 0;
    if (hasLabels) {
      this.config.clip = false;
    }
    super.init(context);

    if (hasLabels) {
      const svg = this.group.select(function() {
        return (this as unknown as SVGElement).ownerSVGElement;
      }) as any;
      if (!svg.empty()) {
        svg.style('overflow', 'visible');
      }
    }
  }

  render(): void {
    const { plotArea } = this.context;
    const ignoreHidden = this.config.ignoreHiddenPoint !== false;
    const rawData = this.data.filter(d => d.y !== null && d.y !== undefined && (d.y ?? 0) > 0);
    /**
     * Tag each value-bearing slice with its stable index in the full list so
     * palette colours stay pinned to a slice even when a preceding slice is
     * hidden — otherwise the visible-list index shifts and the legend (which
     * indexes the full list) and the pie disagree on colours.
     */
    rawData.forEach((d, i) => { (d as any)._paletteIndex = i; });
    const data = ignoreHidden
      ? rawData.filter(d => d.visible !== false)
      : rawData;
    const animate = this.context.animate;

    const outsideDls = this.dataLabelConfigs().filter(d => (d.distance ?? 30) >= 0);
    const labelsEnabled = outsideDls.length > 0;

    const center = this.config.center || ['50%', '50%'];
    const cx = this.resolvePercent(center[0], plotArea.width);
    const cy = this.resolvePercent(center[1], plotArea.height);

    const startAngle = (this.config.startAngle ?? 0) * Math.PI / 180;
    const endAngle = this.config.endAngle !== undefined
      ? this.config.endAngle * Math.PI / 180
      : startAngle + 2 * Math.PI;

    const totalValue = data.reduce((s, d) => s + (d.y ?? 0), 0);

    const pieGen = d3Pie<PointOptions>()
      .value(d => d.y ?? 0)
      .sort(null)
      .startAngle(startAngle)
      .endAngle(endAngle);

    const pieData = pieGen(data);

    const totalAngleSpan = endAngle - startAngle;
    const angleDenom = totalAngleSpan !== 0 ? totalAngleSpan : 2 * Math.PI;
    for (const d of pieData) {
      (d.data as any).percentage = ((d.endAngle - d.startAngle) / angleDenom) * 100;
      (d.data as any).total = totalValue;
    }

    /**
     * Reserve plot space for external labels from their measured text width, not a
     * flat radial estimate. A label like "Organic Search 42%" needs far more
     * horizontal room than `distance + 10`, so without this the pie is sized too
     * large and the labels run off the edge of a narrow (mobile) card. The vertical
     * reserve stays radial since side labels stack vertically; the horizontal
     * reserve is capped per side so one very long label can't collapse the pie —
     * the renderer's ellipsis fallback covers that residual case.
     */
    const labelMargins = labelsEnabled
      ? this.measureLabelMargins(pieData, outsideDls, plotArea.width)
      : { horizontal: 0, vertical: 0 };

    const availableW = plotArea.width - labelMargins.horizontal * 2;
    const availableH = plotArea.height - labelMargins.vertical;
    const availableSpace = Math.min(availableW, availableH);
    const minDim = Math.min(plotArea.width, plotArea.height);
    const hasExplicitSize = this.config.size !== undefined && this.config.size !== null;
    const rawOuterDiameter = hasExplicitSize
      ? this.resolvePercent(this.config.size!, minDim)
      : availableSpace;
    const minSize = this.config.minSize ? this.resolvePercent(this.config.minSize, minDim) : 0;
    const outerDiameter = labelsEnabled
      ? Math.max(Math.min(rawOuterDiameter, availableSpace), minSize)
      : Math.max(hasExplicitSize ? rawOuterDiameter : minDim, minSize);
    const outerRadius = outerDiameter / 2;
    const innerRadius = this.resolvePercent(this.config.innerSize ?? (this.config._internalType === 'donut' ? '50%' : 0), outerRadius * 2) / 2;
    const depth = this.config.depth ?? 0;

    const fillColor = this.config.fillColor;
    if (totalValue === 0 && fillColor) {
      const g = this.group.append('g').attr('transform', `translate(${cx},${cy})`);
      const emptyArc = d3Arc<any>()
        .innerRadius(innerRadius).outerRadius(outerRadius)
        .startAngle(startAngle).endAngle(endAngle);
      g.append('path').attr('d', emptyArc({}) as string).attr('fill', resolveFillPaint(fillColor, g, '#cccccc'));
      return;
    }

    const borderRadiusVal = this.resolveBorderRadius(this.config.borderRadius);
    const arcGen = d3Arc<any>()
      .innerRadius(innerRadius)
      .outerRadius(outerRadius)
      .cornerRadius(borderRadiusVal);

    const slicedOffset = this.config.slicedOffset ?? 10;
    const arcHover = d3Arc<any>()
      .innerRadius(innerRadius)
      .outerRadius(outerRadius + slicedOffset * 0.4)
      .cornerRadius(borderRadiusVal);

    const g = this.group.append('g')
      .attr('transform', `translate(${cx},${cy})`);

    if (depth > 0) {
      this.render3DEffect(g, pieData, innerRadius, outerRadius, depth);
    }

    const allowSelect = this.config.allowPointSelect === true;
    const hoverBrightness = this.config.states?.hover?.brightness ?? 0.1;
    const selectColor = this.config.states?.select?.color;
    const selectBorderColor = this.config.states?.select?.borderColor;
    const selectBorderWidth = this.config.states?.select?.borderWidth;
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;

    const getSliceColor = (d: any, i: number): string => this.resolveSliceColor(d.data, i);

    const computeSlicedTranslate = (d: any): string => {
      const midAngle = (d.startAngle + d.endAngle) / 2;
      const tx = slicedOffset * Math.sin(midAngle);
      const ty = -slicedOffset * Math.cos(midAngle);
      return `translate(${tx},${ty})`;
    };

    const self = this;

    const slices = g.selectAll('.katucharts-pie-slice')
      .data(pieData)
      .join('path')
      .attr('class', 'katucharts-pie-slice')
      .style('display', (d) => d.data.visible === false ? 'none' : null)
      .attr('fill', (d, i) => getSliceColor(d, i))
      .attr('stroke', this.config.borderColor || this.autoBorderColor())
      .attr('stroke-width', this.config.borderWidth ?? 1)
      .attr('opacity', this.config.opacity ?? 1)
      .style('cursor', this.config.cursor || 'pointer');

    slices.each(function(d: any) {
      const el = select(this);
      if (d.data.sliced || self.selectedIndices.has(d.data._paletteIndex)) {
        el.attr('transform', computeSlicedTranslate(d));
      }
    });

    if (animate) {
      slices.each(function(d: any, i: number) {
        const el = select(this);
        const startArc = { startAngle: d.startAngle, endAngle: d.startAngle };
        const interp = interpolate(startArc, d);
        el
          .transition()
          .duration(ENTRY_DURATION)
          .ease(EASE_ENTRY)
          .delay(ENTRY_DELAY_BASE + i * ENTRY_STAGGER_PER_ITEM)
          .attrTween('d', () => (t: number) => arcGen(interp(t))!);
      });
    } else {
      slices.attr('d', arcGen as any);
    }

    if (this.config.enableMouseTracking !== false) {
      slices
        .on('mouseover', function(event: MouseEvent, d: any) {
          const target = select(this);
          const i = pieData.indexOf(d);
          const isSelected = self.selectedIndices.has(d.data._paletteIndex);

          if (!isSelected) {
            target.transition('arc').duration(HOVER_DURATION).ease(EASE_HOVER).attr('d', arcHover(d)!);
          }
          target.style('filter', 'drop-shadow(0 2px 6px rgba(0,0,0,0.25))');

          slices.interrupt('highlight');
          slices.attr('opacity', self.config.opacity ?? 1);
          slices.filter((o: any) => o !== d)
            .transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('opacity', inactiveOpacity);

          const centroid = arcGen.centroid(d);
          self.context.events.emit('point:mouseover', {
            point: d.data, index: i, series: self, event,
            plotX: cx + centroid[0], plotY: cy + centroid[1],
          });
          d.data.events?.mouseOver?.call(d.data, event);
          self.config.point?.events?.mouseOver?.call(d.data, event);
        })
        .on('mouseout', function(event: MouseEvent, d: any) {
          const target = select(this);
          const i = pieData.indexOf(d);
          const isSelected = self.selectedIndices.has(d.data._paletteIndex);

          if (!isSelected) {
            target.transition('arc').duration(HOVER_DURATION).ease(EASE_HOVER).attr('d', arcGen(d)!);
          }
          target.style('filter', '');
          slices.interrupt('highlight');
          slices.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('opacity', self.config.opacity ?? 1);

          self.context.events.emit('point:mouseout', { point: d.data, index: i, series: self, event });
          d.data.events?.mouseOut?.call(d.data, event);
          self.config.point?.events?.mouseOut?.call(d.data, event);
        })
        .on('click', function(event: MouseEvent, d: any) {
          const i = pieData.indexOf(d);
          const dataIdx = self.data.indexOf(d.data);
          if (!self.firePointClick(d.data, dataIdx >= 0 ? dataIdx : i, event)) return;

          if (allowSelect) {
            const wasSelected = self.selectedIndices.has(d.data._paletteIndex);
            if (wasSelected) {
              self.selectedIndices.delete(d.data._paletteIndex);
              select(this).transition('slice').duration(HOVER_DURATION).ease(EASE_HOVER).attr('transform', '');
              d.data.events?.unselect?.call(d.data, event);
              self.config.point?.events?.unselect?.call(d.data, event);
            } else {
              self.selectedIndices.add(d.data._paletteIndex);
              select(this).transition('slice').duration(HOVER_DURATION).ease(EASE_HOVER).attr('transform', computeSlicedTranslate(d));
              d.data.events?.select?.call(d.data, event);
              self.config.point?.events?.select?.call(d.data, event);
            }

            if (selectColor || selectBorderColor || selectBorderWidth !== undefined) {
              slices.each(function(sd: any, si: number) {
                const el = select(this);
                if (self.selectedIndices.has(sd.data._paletteIndex)) {
                  if (selectColor) el.attr('fill', selectColor);
                  if (selectBorderColor) el.attr('stroke', selectBorderColor);
                  if (selectBorderWidth !== undefined) el.attr('stroke-width', selectBorderWidth);
                } else {
                  el.attr('fill', getSliceColor(sd, si));
                  el.attr('stroke', self.config.borderColor || self.autoBorderColor());
                  el.attr('stroke-width', self.config.borderWidth ?? 1);
                }
              });
            }
          }
        });
    }

    /**
     * Render every data-label set — several are allowed per point (e.g. the
     * name outside the slice plus the percentage inside it). Each set declutters
     * itself: outside sets via vertical distribution, inside sets by hiding the
     * labels of small slices that would collide near the centre.
     */
    for (const dlCfg of this.dataLabelConfigs()) {
      this.renderPieLabels(g, pieData, arcGen, outerRadius, endAngle - startAngle, dlCfg, cx);
    }

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + pieData.length * ENTRY_STAGGER_PER_ITEM);
    }
  }

  /**
   * The colour of slice `index`: an explicit per-point colour wins, then the
   * series palette, then the chart palette — matching the slice fill so labels,
   * connectors and measurement all agree.
   */
  private resolveSliceColor(point: any, index: number): string {
    if (point.color) return point.color;
    const i = point._paletteIndex ?? index;
    if (this.config.colors) return this.config.colors[i % this.config.colors.length];
    const ctxColors = this.context.colors;
    return ctxColors[i % ctxColors.length];
  }

  /**
   * Plot space to reserve for external labels, measured from real text widths.
   * Horizontal: the widest `distance + textWidth + connectorPadding` over each
   * side, capped at a third of the plot width per side so a single long label
   * can't shrink the pie to nothing.
   *
   * Vertical: the pie is centred in the plot, so the top and bottom labels each
   * sit `distance` beyond the radius plus their own text height. Reserving
   * `2 * (distance + labelHeight)` shrinks the pie just enough that those labels
   * stay inside the plot instead of riding up over the subtitle.
   */
  private measureLabelMargins(
    pieData: any[], dlCfgs: DataLabelOptions[], plotWidth: number
  ): { horizontal: number; vertical: number } {
    let leftReq = 0, rightReq = 0, vertical = 0;
    for (const dlCfg of dlCfgs) {
      const distance = dlCfg.distance ?? 30;
      const connectorPadding = dlCfg.connectorPadding ?? 5;
      const metrics = labelFontMetrics(dlCfg);
      vertical = Math.max(vertical, 2 * (distance + metrics.labelHeight));
      for (const d of pieData) {
        const sliceColor = this.resolveSliceColor(d.data, d.index);
        const { text } = resolveLabelText(dlCfg, d.data, this.config.name, sliceColor);
        const required = distance + measureLabel(text, metrics) + connectorPadding;
        const midAngle = (d.startAngle + d.endAngle) / 2;
        if (isRightSide(midAngle)) rightReq = Math.max(rightReq, required);
        else leftReq = Math.max(leftReq, required);
      }
    }
    const horizontal = Math.min(Math.max(leftReq, rightReq), plotWidth * 0.22);
    return { horizontal, vertical };
  }

  private renderPieLabels(
    g: any, pieData: any[], arcGen: any,
    outerRadius: number, totalAngle: number, dlCfg: DataLabelOptions,
    centerX: number
  ): void {
    if (!dlCfg || dlCfg.enabled === false) return;

    const plotW = this.context.plotArea.width;
    const plotH = this.context.plotArea.height;
    const plotHalfWidth = plotW / 2;
    const plotHalfHeight = plotH / 2;
    const labelDistance = dlCfg.distance ?? 30;
    const connectorWidth = dlCfg.connectorWidth ?? 1;
    const connectorColor = dlCfg.connectorColor;
    const connectorPadding = dlCfg.connectorPadding ?? 5;
    /**
     * Rounding the elbow is opt-in rather than the conventional opt-out: the
     * option was declared but never wired, so honouring its documented `true`
     * default would silently re-shape every existing pie's connectors.
     */
    const softConnector = dlCfg.softConnector === true;
    const alignTo = dlCfg.alignTo;
    const isInside = labelDistance < 0;
    const colorOverride = dlCfg.color || (dlCfg.style?.color as string);
    /**
     * Outside labels sit on the chart background, so they follow it for contrast
     * the way every other series does. Inside labels sit on their own slice and
     * are resolved per-slice further down — a single background-derived colour
     * would be wrong for at least one of the two.
     */
    const outsideColor = this.autoLabelColor(colorOverride);

    /**
     * The font the label is actually painted in — size resolved to real pixels
     * (configs commonly use `rem`/`em`, and `parseFloat('1.4rem')` is 1.4, which
     * would collapse every label box), and the bold weight included so measured
     * widths match the glyphs rather than running a few percent narrow.
     */
    const metrics = labelFontMetrics(dlCfg);
    const fontSize = metrics.fontSize;
    const fontPx = metrics.fontPx;
    const labelHeight = metrics.labelHeight;

    interface LabelInfo {
      lx: number; ly: number; text: string; midAngle: number;
      centroid: [number, number]; percentage: number; data: any;
      visible: boolean; color: string; inlineColor?: string; availWidth?: number;
    }
    const labels: LabelInfo[] = [];

    pieData.forEach((d: any, idx: number) => {
      if (d.data.visible === false) return;
      const percentage = (d.data as any).percentage as number;
      const centroid = arcGen.centroid(d) as [number, number];
      const midAngle = (d.startAngle + d.endAngle) / 2;
      const sliceColor = this.resolveSliceColor(d.data, idx);
      const labelR = outerRadius + labelDistance;
      let lx = labelR * Math.sin(midAngle);
      let ly = -labelR * Math.cos(midAngle);

      if (alignTo === 'plotEdges' || alignTo === 'connectors') {
        const isRight = isRightSide(midAngle);
        lx = isRight ? plotHalfWidth - 5 : -(plotHalfWidth - 5);
      }

      /**
       * Resolve the rendered text and any inline `color:` from the label markup
       * (e.g. `<b style="color:{point.color}">{point.name}</b>`) via the same path
       * the sizing pre-pass measured, so width and drawing stay in lockstep.
       */
      const { text, inlineColor } = resolveLabelText(dlCfg, d.data, this.config.name, sliceColor);

      labels.push({ lx, ly, text, midAngle, centroid, percentage, data: d.data, visible: true, color: sliceColor, inlineColor });
    });

    if (!isInside && !dlCfg.allowOverlap) {
      /**
       * Pre-compute each label's available width from its initial anchor so the
       * vertical declutter can reserve the real (wrapped) height — a long name
       * that breaks onto 2-3 lines needs more room than a single line, otherwise
       * stacked multi-line labels overlap.
       */
      for (const l of labels) {
        const anchorX = centerX + l.lx;
        l.availWidth = (l.lx >= 0 ? plotW - anchorX : anchorX) - 6;
      }
      const rightLabels = labels.filter(l => isRightSide(l.midAngle));
      const leftLabels = labels.filter(l => !isRightSide(l.midAngle));
      this.distribute(rightLabels, plotHalfHeight, metrics);
      this.distribute(leftLabels, plotHalfHeight, metrics);

      const labelR = outerRadius + labelDistance;
      for (const l of labels) {
        if (!l.visible) continue;
        const clampedLy = Math.max(-labelR, Math.min(labelR, l.ly));
        const newLx = Math.sqrt(Math.max(0, labelR * labelR - clampedLy * clampedLy));
        const isRight = isRightSide(l.midAngle);
        l.lx = isRight ? Math.max(newLx, outerRadius * 0.3) : -Math.max(newLx, outerRadius * 0.3);
        /**
         * Record the horizontal space left between the label anchor (centre + lx)
         * and the near plot edge. Long names wrap onto multiple lines at render
         * time (see wrapLabelLines) instead of being ellipsis-truncated, so the
         * full name stays readable when there's vertical room.
         */
        const anchorX = centerX + l.lx;
        l.availWidth = (l.lx >= 0 ? plotW - anchorX : anchorX) - 6;
      }
    } else if (isInside && !dlCfg.allowOverlap) {
      /**
       * Inside labels sit on their slice's centroid, and thin slices push those
       * centroids together near the middle. Keep the higher-value labels and hide
       * any that would overlap one already kept, so small slices drop their label
       * instead of stacking an unreadable clump of percentages at the centre.
       */
      const kept: { l: number; r: number; t: number; b: number }[] = [];
      const ordered = labels.filter(l => l.visible).sort((a, b) => b.percentage - a.percentage);
      for (const l of ordered) {
        const w = measureLabel(l.text, metrics);
        const h = fontPx * 1.1;
        const cx = l.centroid[0], cy = l.centroid[1];
        const box = { l: cx - w / 2, r: cx + w / 2, t: cy - h / 2, b: cy + h / 2 };
        const clash = kept.some(k => box.l < k.r && box.r > k.l && box.t < k.b && box.b > k.t);
        if (clash) { l.visible = false; continue; }
        kept.push(box);
      }
    }

    const labelsGroup = g.append('g').attr('class', 'katucharts-pie-labels');

    labels.forEach((info) => {
      if (!info.visible) return;
      const { lx, ly, text, midAngle, centroid, color: sliceColor, inlineColor } = info;
      const isRight = isRightSide(midAngle);
      const lineColor = connectorColor || sliceColor;

      if (connectorWidth > 0 && labelDistance >= 0) {
        const edgeR = outerRadius + connectorPadding;
        const ex = edgeR * Math.sin(midAngle);
        const ey = -edgeR * Math.cos(midAngle);
        const connectorShape = dlCfg.connectorShape || 'fixedOffset';

        if (connectorShape === 'straight') {
          labelsGroup.append('line')
            .attr('class', 'katucharts-pie-connector')
            .attr('x1', centroid[0]).attr('y1', centroid[1])
            .attr('x2', lx).attr('y2', ly)
            .attr('stroke', lineColor)
            .attr('stroke-width', connectorWidth);
        } else if (connectorShape === 'crookedLine') {
          const crookDist = dlCfg.crookDistance ?? '70%';
          const crookFraction = typeof crookDist === 'string'
            ? parseFloat(crookDist) / 100 : crookDist / labelDistance;
          const crookR = outerRadius + labelDistance * crookFraction;
          const crookX = crookR * Math.sin(midAngle);
          const crookY = -crookR * Math.cos(midAngle);
          labelsGroup.append('path')
            .attr('class', 'katucharts-pie-connector')
            .attr('d', connectorPath([centroid, [crookX, crookY], [lx, ly]], softConnector))
            .attr('fill', 'none')
            .attr('stroke', lineColor)
            .attr('stroke-width', connectorWidth);
        } else if (typeof connectorShape === 'function') {
          const customPath = connectorShape({
            connectorPosition: { from: centroid, to: [lx, ly] },
            labelDistance, labelPosition: [lx, ly],
          });
          labelsGroup.append('path')
            .attr('class', 'katucharts-pie-connector')
            .attr('d', customPath)
            .attr('fill', 'none')
            .attr('stroke', lineColor)
            .attr('stroke-width', connectorWidth);
        } else {
          const breakR = outerRadius + labelDistance * 0.5;
          const breakX = breakR * Math.sin(midAngle);
          const breakY = -breakR * Math.cos(midAngle);

          labelsGroup.append('path')
            .attr('class', 'katucharts-pie-connector')
            .attr('d', connectorPath([[ex, ey], [breakX, breakY], [lx, ly]], softConnector))
            .attr('fill', 'none')
            .attr('stroke', lineColor)
            .attr('stroke-width', connectorWidth);
        }
      }

      const labelX = (isInside ? centroid[0] : lx) + (dlCfg.x ?? 0);
      const labelEl = labelsGroup.append('text')
        .attr('x', labelX)
        .attr('y', (isInside ? centroid[1] : ly) + (dlCfg.y ?? 0))
        .attr('text-anchor', isInside ? 'middle' : (isRight ? 'start' : 'end'))
        .attr('dominant-baseline', 'middle')
        .attr('font-size', fontSize)
        .attr('fill', inlineColor
          || (isInside ? readableTextColor(sliceColor, colorOverride) : outsideColor))
        .style('pointer-events', 'none');
      if (!isInside && info.availWidth) {
        wrapLabelLines(labelEl, text, info.availWidth, metrics, labelX);
      } else {
        labelEl.text(text);
      }

      applyLabelStyle(labelEl, dlCfg, metrics);
    });
  }

  /**
   * Rank-based label distribution. Packs the side's labels into the available
   * vertical span using rank-based priority (higher percentage = higher rank)
   * and greedy placement with relaxation. A label is dropped only when it cannot
   * fit the plot height (capacity) or when packing would slide it further than
   * `maxDisplacement` from its slice — the latter thins densely clustered
   * regions instead of fanning every label out on a long leader line.
   */
  private distribute(
    labels: { lx: number; ly: number; text: string; midAngle: number; percentage: number; visible: boolean; availWidth?: number }[],
    halfHeight: number,
    metrics: LabelFontMetrics
  ): void {
    const active = labels.filter(l => l.visible);
    if (active.length <= 1) return;

    const top = -(halfHeight - 5);
    const bottom = halfHeight - 5;
    const originalLength = bottom - top;

    interface Box {
      target: number;
      size: number;
      rank: number;
      pos: number;
      removed: boolean;
      label: typeof active[0];
    }

    const labelHeight = metrics.labelHeight;
    const boxes: Box[] = active.map(l => ({
      target: l.ly - top,
      size: labelHeight * estimateLabelLines(l.text, l.availWidth ?? Infinity, metrics),
      rank: l.percentage,
      pos: 0,
      removed: false,
      label: l,
    }));

    /**
     * Cap how far a label may slide from its slice before it is dropped, so
     * heavily clustered regions thin out (the smallest slices there lose their
     * labels) instead of fanning every label across the plot on long leaders.
     */
    const maxDisplacement = labelHeight * 3;
    this.distributeBoxes(boxes, originalLength, maxDisplacement);

    for (const box of boxes) {
      if (box.removed) {
        box.label.visible = false;
      } else {
        box.label.ly = top + box.pos + box.size / 2;
      }
    }
  }

  private distributeBoxes(
    boxes: { target: number; size: number; rank: number; pos: number; removed: boolean }[],
    length: number,
    maxDisplacement: number
  ): void {
    const remaining = boxes.filter(b => !b.removed);
    if (remaining.length === 0) return;

    /**
     * Capacity cull: drop the lowest-ranked labels that cannot fit the vertical
     * span at all. The length stays fixed across this whole routine — unlike the
     * old recursion it never shrinks, so culling cannot cascade.
     */
    let totalSize = remaining.reduce((s, b) => s + b.size, 0);
    if (totalSize > length) {
      const ranked = [...remaining].sort((a, b) => a.rank - b.rank);
      let i = 0;
      while (totalSize > length && i < ranked.length) {
        ranked[i].removed = true;
        totalSize -= ranked[i].size;
        i++;
      }
    }

    /**
     * Pack the survivors, then drop the lowest-ranked label that packing forced
     * more than `maxDisplacement` from its slice and re-pack. Removing one label
     * relaxes its neighbours, so this converges to the largest set that fits
     * without any label drifting too far — clusters thin, sparse regions keep
     * every label.
     */
    for (let guard = 0; guard <= boxes.length; guard++) {
      const alive = remaining.filter(b => !b.removed);
      if (alive.length <= 1) break;
      alive.sort((a, b) => a.target - b.target);

      /**
       * Greedy top-down placement at each label's ideal position, pushed down to
       * clear the one above, then clamped up from the bottom so the stack stays
       * in view. Since the survivors fit, this leaves no overlaps.
       */
      for (let i = 0; i < alive.length; i++) {
        alive[i].pos = alive[i].target;
        if (i > 0) {
          const minPos = alive[i - 1].pos + alive[i - 1].size;
          if (alive[i].pos < minPos) alive[i].pos = minPos;
        }
      }
      for (let i = alive.length - 1; i >= 0; i--) {
        const maxPos = (i === alive.length - 1)
          ? length - alive[i].size
          : alive[i + 1].pos - alive[i].size;
        if (alive[i].pos > maxPos) alive[i].pos = Math.max(0, maxPos);
      }

      /**
       * Relaxation: nudge each label back toward its slice without reintroducing
       * overlap, so labels sit as close to their target as the packing allows.
       */
      for (let pass = 0; pass < 5; pass++) {
        for (let i = 0; i < alive.length; i++) {
          const proposed = alive[i].pos + (alive[i].target - alive[i].pos) * 0.3;
          const minPos = i > 0 ? alive[i - 1].pos + alive[i - 1].size : 0;
          const maxPos = i < alive.length - 1
            ? alive[i + 1].pos - alive[i].size
            : length - alive[i].size;
          alive[i].pos = Math.max(minPos, Math.min(maxPos, proposed));
        }
      }

      let worst: typeof alive[0] | null = null;
      for (const b of alive) {
        if (Math.abs(b.pos - b.target) <= maxDisplacement) continue;
        if (!worst || b.rank < worst.rank) worst = b;
      }
      if (!worst) break;
      worst.removed = true;
    }
  }

  /**
   * Renders pseudo-3D side effect below pie slices using the depth config.
   */
  private render3DEffect(g: any, pieData: any[], innerRadius: number, outerRadius: number, depth: number): void {
    const { colors } = this.context;
    const sideGroup = g.insert('g', ':first-child').attr('class', 'katucharts-pie-3d');

    for (const d of pieData) {
      const i = pieData.indexOf(d);
      const baseColor = d.data.color
        || (this.config.colors ? this.config.colors[i % this.config.colors.length] : colors[i % colors.length]);

      const startA = d.startAngle - Math.PI / 2;
      const endA = d.endAngle - Math.PI / 2;

      if (startA > 0 && endA > 0) continue;
      if (startA < 0 && endA < 0 && startA < -Math.PI && endA < -Math.PI) continue;

      const sideArc = d3Arc<any>()
        .innerRadius(innerRadius)
        .outerRadius(outerRadius)
        .startAngle(d.startAngle)
        .endAngle(d.endAngle);

      sideGroup.append('path')
        .attr('d', sideArc({}) as string)
        .attr('fill', baseColor)
        .attr('opacity', 0.7)
        .attr('transform', `translate(0,${depth})`);
    }
  }

  private resolvePercent(value: string | number, total: number): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.endsWith('%')) {
      return (parseFloat(value) / 100) * total;
    }
    return parseFloat(value) || 0;
  }

  private resolveBorderRadius(val: number | BorderRadiusOptions | undefined): number {
    if (val === undefined) return 3;
    if (typeof val === 'number') return val;
    return val.radius ?? 3;
  }

  getDataExtents() {
    return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
  }
}

/**
 * Default gap between the funnel's widest edge and the label column. Matches the
 * pie's default so the whole proportion family reads the same `distance` rule:
 * absent or positive puts the label outside with a leader line, negative puts it
 * back inside the shape.
 */
const FUNNEL_LABEL_DISTANCE = 30;

interface FunnelLabelPlacement {
  point: PointOptions;
  index: number;
  /** Vertical centre of the segment — the row its label sits on. */
  midY: number;
  topWidth: number;
  bottomWidth: number;
  color: string;
}

export class FunnelChart extends BaseSeries {
  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  /**
   * Whether the series is drawn widest-last (pyramid) rather than widest-first
   * (funnel). Both orientations share this render; only the draw order and the
   * end that tapers to a point differ. Applying the reversal here — instead of
   * mutating the stored data — keeps it immune to the data refresh that runs
   * before every draw.
   */
  protected get isPyramid(): boolean {
    return false;
  }

  render(): void {
    const { plotArea } = this.context;
    // A collapsed plot (tiny or hidden container) leaves no room for any band,
    // and band widths are derived by dividing by the plot height.
    if (!(plotArea.width > 0 && plotArea.height > 0)) return;
    const data = this.data.filter(d => d.y !== null && d.y !== undefined);
    // A pyramid is a funnel drawn bottom-up, so the smallest value forms the
    // apex and the largest the base. srcIndex preserves the caller's original
    // data order for event payloads regardless of draw direction.
    const drawOrder = data.map((d, i) => ({ d, srcIndex: i }));
    if (this.isPyramid) drawOrder.reverse();
    const animate = this.context.animate;
    const totalHeight = plotArea.height * 0.8;
    const segmentHeight = totalHeight / (data.length || 1);
    const maxValue = Math.max(1, arrayMax(data.map(d => d.y), 1));
    const startY = (plotArea.height - totalHeight) / 2;
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;

    /**
     * Stamp each stage's share of the total so `{point.percentage:.0f}%` resolves
     * in label formats and tooltips, matching what the pie does. Unlike the pie,
     * funnel data is filtered only for null/undefined — negatives and zeros
     * survive — so magnitudes are summed and the denominator is guarded.
     */
    const totalValue = data.reduce((sum, d) => sum + Math.abs(d.y ?? 0), 0);
    for (const d of data) {
      (d as any).total = totalValue;
      (d as any).percentage = totalValue ? (Math.abs(d.y ?? 0) / totalValue) * 100 : 0;
    }

    const dlCfgs = this.dataLabelConfigs();
    /**
     * Reserve horizontal room for labels placed beside the funnel, then derive
     * both the width and the centre from what is left. Reserving without also
     * re-centring would just push the label column off the plot edge.
     */
    const reserve = this.measureFunnelLabelMargins(data, dlCfgs, plotArea.width);
    const remaining = plotArea.width - reserve.left - reserve.right;
    const usable = Math.max(plotArea.width * 0.25, remaining);
    const maxWidth = Math.min(usable, plotArea.width * 0.7);
    const minWidth = maxWidth * 0.15;
    const centerX = Math.max(
      usable / 2,
      Math.min(plotArea.width - usable / 2, reserve.left + remaining / 2),
    );

    const segments: any[] = [];
    /**
     * Label geometry is collected here and drawn after every segment, so a later
     * segment's fill can no longer paint over an earlier stage's label.
     */
    const placements: FunnelLabelPlacement[] = [];

    // Clamp to >= 0 so a negative value can't produce a negative width, which
    // would invert a band and render a crossed segment.
    const values = drawOrder.map(({ d }) => Math.max(0, d.y ?? 0));

    // Precompute each band's vertical span and top/bottom widths. A pyramid is a
    // straight-sided triangle: the width grows linearly with depth from a
    // zero-width apex to the full-width base, and each band's height encodes its
    // value, so the horizontal cuts divide the triangle without bending its
    // edges. A funnel keeps equal-height bands whose width tracks the value and
    // tapers to a neck at the bottom.
    const geometry: { y: number; height: number; topWidth: number; bottomWidth: number }[] = [];
    if (this.isPyramid) {
      const total = values.reduce((sum, v) => sum + v, 0) || 1;
      const widthAtDepth = (depth: number) => maxWidth * (depth / totalHeight);
      let depth = 0;
      for (const v of values) {
        const height = totalHeight * (v / total);
        geometry.push({
          y: startY + depth,
          height,
          topWidth: widthAtDepth(depth),
          bottomWidth: widthAtDepth(depth + height),
        });
        depth += height;
      }
    } else {
      values.forEach((v, i) => {
        const fraction = v / maxValue;
        const nextFraction = i < values.length - 1 ? values[i + 1] / maxValue : fraction * 0.5;
        geometry.push({
          y: startY + i * segmentHeight,
          height: segmentHeight,
          topWidth: minWidth + (maxWidth - minWidth) * fraction,
          bottomWidth: minWidth + (maxWidth - minWidth) * nextFraction,
        });
      });
    }

    drawOrder.forEach(({ d, srcIndex }, i) => {
      const { y, height, topWidth, bottomWidth } = geometry[i];

      const path = [
        `M ${centerX - topWidth / 2} ${y}`,
        `L ${centerX + topWidth / 2} ${y}`,
        `L ${centerX + bottomWidth / 2} ${y + height}`,
        `L ${centerX - bottomWidth / 2} ${y + height}`,
        'Z',
      ].join(' ');

      const color = this.resolveSegmentColor(d, i);
      const el = this.group.append('path')
        .attr('d', path)
        .attr('stroke', this.config.borderColor || this.autoBorderColor())
        .attr('stroke-width', this.config.borderWidth ?? 1)
        .attr('class', 'katucharts-funnel-segment')
        .style('cursor', this.config.cursor || 'pointer');

      segments.push(el);

      if (animate) {
        el.attr('fill', color).attr('opacity', 0)
          .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .delay(staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, drawOrder.length))
          .attr('opacity', 1);
      } else {
        el.attr('fill', color);
      }

      placements.push({ point: d, index: srcIndex, midY: y + height / 2, topWidth, bottomWidth, color });

      if (this.config.enableMouseTracking !== false) {
        el.on('mouseover', (event: MouseEvent) => {
          el.transition('move').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('transform', `translate(0, -3)`)
            .style('filter', 'drop-shadow(0 2px 4px rgba(0,0,0,0.2))');
          segments.forEach(s => s.interrupt('highlight'));
          segments.forEach(s => s.attr('opacity', 1));
          segments.forEach((s, j) => {
            if (j !== i) s.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', inactiveOpacity);
          });
          this.context.events.emit('point:mouseover', {
            point: d, index: srcIndex, series: this, event,
            plotX: centerX, plotY: y + height / 2,
          });
          d.events?.mouseOver?.call(d, event);
        }).on('mouseout', (event: MouseEvent) => {
          el.transition('move').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('transform', '')
            .style('filter', '');
          segments.forEach(s => s.interrupt('highlight'));
          segments.forEach(s => s.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1));
          this.context.events.emit('point:mouseout', { point: d, index: srcIndex, series: this, event });
          d.events?.mouseOut?.call(d, event);
        }).on('click', (event: MouseEvent) => {
          this.firePointClick(d, srcIndex, event);
        });
      }
    });

    for (const dlCfg of dlCfgs) {
      this.renderFunnelLabels(placements, dlCfg, centerX, maxWidth, segmentHeight);
    }
  }

  /** The enabled data-label sets configured on this funnel, in array form. */
  private dataLabelConfigs(): DataLabelOptions[] {
    return normalizeDataLabelConfigs(
      this.config.dataLabels as DataLabelOptions | DataLabelOptions[] | undefined
    );
  }

  /**
   * The colour of segment `index`: an explicit per-point colour wins, then the
   * series palette, then the chart palette — matching the pie so the segment,
   * its label and its leader line all agree.
   */
  private resolveSegmentColor(point: any, index: number): string {
    if (point.color) return point.color;
    if (this.config.colors) return this.config.colors[index % this.config.colors.length];
    const ctxColors = this.context.colors;
    return ctxColors[index % ctxColors.length];
  }

  /**
   * Which side of the funnel a label sits on. A single right-hand column is the
   * default: the funnel is a symmetric vertical stack, so alternating sides both
   * makes the eye zig-zag and doubles the width reserved for labels, halving the
   * funnel itself. `alternate` and `align` remain available for the other reads.
   * A negative `distance` means inside the segment, matching the pie's rule.
   */
  private labelSide(dlCfg: DataLabelOptions, index: number): 'inside' | 'left' | 'right' {
    if ((dlCfg.distance ?? FUNNEL_LABEL_DISTANCE) < 0) return 'inside';
    if (dlCfg.alternate) return index % 2 === 0 ? 'right' : 'left';
    if (dlCfg.align === 'left') return 'left';
    return 'right';
  }

  /**
   * Horizontal plot space to reserve per side, measured from real text widths —
   * the funnel counterpart of `PieChart.measureLabelMargins`. Capped per side so
   * one very long stage name shrinks its own label (by wrapping) instead of
   * collapsing the funnel.
   */
  private measureFunnelLabelMargins(
    data: PointOptions[], dlCfgs: DataLabelOptions[], plotWidth: number
  ): { left: number; right: number } {
    let left = 0, right = 0;
    data.forEach((d, i) => {
      for (const dlCfg of dlCfgs) {
        const side = this.labelSide(dlCfg, i);
        if (side === 'inside') continue;
        const metrics = labelFontMetrics(dlCfg);
        const { text } = resolveLabelText(dlCfg, d, this.config.name, this.resolveSegmentColor(d, i));
        const required = (dlCfg.distance ?? FUNNEL_LABEL_DISTANCE)
          + (dlCfg.connectorPadding ?? 5)
          + measureLabel(text, metrics);
        if (side === 'left') left = Math.max(left, required);
        else right = Math.max(right, required);
      }
    });
    const cap = plotWidth * 0.32;
    return { left: Math.min(left, cap), right: Math.min(right, cap) };
  }

  /**
   * Draws one data-label set beside (or inside) the funnel. Segments are already
   * evenly spaced and each owns exactly one row, so there is nothing to
   * declutter vertically — the only risk is a label wrapping taller than its row,
   * which is capped rather than resolved by the pie's rank-based packing.
   */
  private renderFunnelLabels(
    placements: FunnelLabelPlacement[], dlCfg: DataLabelOptions,
    centerX: number, maxWidth: number, segmentHeight: number
  ): void {
    const plotW = this.context.plotArea.width;
    const distance = dlCfg.distance ?? FUNNEL_LABEL_DISTANCE;
    const connectorWidth = dlCfg.connectorWidth ?? 1;
    const connectorColor = dlCfg.connectorColor;
    const connectorPadding = dlCfg.connectorPadding ?? 5;
    const softConnector = dlCfg.softConnector === true;
    const metrics = labelFontMetrics(dlCfg);
    const colorOverride = dlCfg.color || (dlCfg.style?.color as string);
    const outsideColor = this.autoLabelColor(colorOverride);
    const maxLines = Math.max(1, Math.min(3, Math.floor(segmentHeight / metrics.lineHeight)));

    const labelsGroup = this.group.append('g').attr('class', 'katucharts-funnel-labels');

    for (const place of placements) {
      const side = this.labelSide(dlCfg, place.index);
      const { text, inlineColor } = resolveLabelText(dlCfg, place.point, this.config.name, place.color);
      const midY = place.midY;
      const labelY = midY + (dlCfg.y ?? 0);

      if (side === 'inside') {
        const insideX = centerX + (dlCfg.x ?? 0);
        const insideEl = labelsGroup.append('text')
          .attr('class', 'katucharts-funnel-label')
          .attr('x', insideX)
          .attr('y', labelY)
          .attr('text-anchor', 'middle')
          .attr('dominant-baseline', 'middle')
          .attr('font-size', metrics.fontSize)
          .attr('fill', inlineColor || readableTextColor(place.color, colorOverride))
          .style('pointer-events', 'none')
          .text(text);
        applyLabelStyle(insideEl, dlCfg, metrics);
        continue;
      }

      const dir = side === 'right' ? 1 : -1;
      /**
       * Start the leader on the segment's own slanted edge at the label's row —
       * at the vertical midpoint that edge's half-width is the mean of the top
       * and bottom half-widths — so connectors follow the taper instead of all
       * leaving from one vertical line.
       */
      const edgeHalf = (place.topWidth + place.bottomWidth) / 4;
      const startX = centerX + dir * (edgeHalf + connectorPadding);
      const gutterX = centerX + dir * (maxWidth / 2 + distance);
      const labelX = gutterX + (dlCfg.x ?? 0);

      if (connectorWidth > 0) {
        /**
         * The label normally sits on its own segment's row, so the leader is a
         * single horizontal run; an elbow appears only when `y` nudges the label
         * off that row, and inventing one otherwise would just look contrived.
         */
        const points: [number, number][] = labelY === midY
          ? [[startX, midY], [gutterX, midY]]
          : [[startX, midY], [(startX + gutterX) / 2, midY], [gutterX, labelY]];
        labelsGroup.append('path')
          .attr('class', 'katucharts-funnel-connector')
          .attr('d', connectorPath(points, softConnector))
          .attr('fill', 'none')
          .attr('stroke', connectorColor || place.color)
          .attr('stroke-width', connectorWidth);
      }

      const availWidth = (side === 'right' ? plotW - labelX : labelX) - 4;
      const el = labelsGroup.append('text')
        .attr('class', 'katucharts-funnel-label')
        .attr('x', labelX)
        .attr('y', labelY)
        .attr('text-anchor', side === 'right' ? 'start' : 'end')
        .attr('dominant-baseline', 'middle')
        .attr('font-size', metrics.fontSize)
        .attr('fill', inlineColor || outsideColor)
        .style('pointer-events', 'none');
      wrapLabelLines(el, text, availWidth, metrics, labelX, maxLines);
      applyLabelStyle(el, dlCfg, metrics);
    }
  }

  getDataExtents() {
    return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
  }
}

export class PyramidChart extends FunnelChart {
  protected get isPyramid(): boolean {
    return true;
  }
}
