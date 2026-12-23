import { treemap, treemapSquarify, treemapBinary, treemapDice, treemapSlice, treemapSliceDice } from 'd3-hierarchy';
import { select } from 'd3-selection';
import { color as d3Color, hsl } from 'd3-color';
import 'd3-transition';
import { BaseSeries, staggerDelay } from '../BaseSeries';
import type { InternalSeriesConfig, TreemapLevelOptions, BorderRadiusOptions } from '../../types/options';
import { templateFormat, stripHtmlTags } from '../../utils/format';
import { buildTree, findSameNode, isFlatTree } from './hierarchyData';
import { DEFAULT_CHART_TEXT_SIZE, parseFontSizePx, readableTextColor } from '../../utils/chartText';

interface LabelSegment {
  text: string;
  fontSize: string;
  fontWeight: string;
}

/** Longer labels never fit a cell, and unclosed tags make the markup scan quadratic. */
const MAX_LABEL_CHARS = 1000;

/**
 * Parses a label template containing <br/> line breaks and <b style="font-size: ...">
 * tags into an array of lines, each containing styled text segments.
 */
function parseLabelSegments(
  raw: string,
  defaultFontSize: string,
  defaultFontWeight: string,
): LabelSegment[][] {
  if (!raw) return [];
  const lines = raw.slice(0, MAX_LABEL_CHARS).split(/<br\s*\/?>/i);
  return lines.map(line => {
    const segments: LabelSegment[] = [];
    const tagRe = /<b(?:\s+style="([^"]*)")?\s*>([\s\S]*?)<\/b>/gi;
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(line)) !== null) {
      if (m.index > lastIdx) {
        const plain = stripHtmlTags(line.slice(lastIdx, m.index));
        if (plain) segments.push({ text: plain, fontSize: defaultFontSize, fontWeight: defaultFontWeight });
      }
      const styleStr = m[1] || '';
      const fontSizeMatch = styleStr.match(/font-size\s*:\s*([^;"]+)/i);
      const weightMatch = styleStr.match(/font-weight\s*:\s*([^;"]+)/i);
      const inner = stripHtmlTags(m[2]);
      if (inner) {
        segments.push({
          text: inner,
          fontSize: fontSizeMatch ? fontSizeMatch[1].trim() : defaultFontSize,
          fontWeight: weightMatch ? weightMatch[1].trim() : 'bold',
        });
      }
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < line.length) {
      const plain = stripHtmlTags(line.slice(lastIdx));
      if (plain) segments.push({ text: plain, fontSize: defaultFontSize, fontWeight: defaultFontWeight });
    }
    return segments;
  });
}
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  ENTRY_DATALABEL_DELAY,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';

function resolveBorderRadius(val: number | BorderRadiusOptions | undefined): number {
  if (val === undefined) return 4;
  if (typeof val === 'number') return val;
  return val.radius ?? 4;
}

export class TreemapChart extends BaseSeries {
  private currentRoot: any = null;
  /** Data the current drill position belongs to. */
  private drillData: any[] | null = null;

  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  protected viewState(): object {
    return { currentRoot: this.currentRoot };
  }

  /** Height taken from the top of a drilled treemap when the breadcrumbs have no room above the plot. */
  private breadcrumbStrip(): number {
    const breadcrumbs = (this.config as any).breadcrumbs;
    if (breadcrumbs?.position?.y !== undefined) return 0;
    return this.context.plotArea.y < 28 ? 22 : 0;
  }

  render(): void {
    const { plotArea, colors } = this.context;
    const animate = this.context.animate;
    const data = this.data;
    const levels: TreemapLevelOptions[] = (this.config as any).levels || [];
    const colorByPoint = this.config.colorByPoint !== false;
    const allowTraversing = (this.config as any).allowTraversingTree === true || (this.config as any).allowDrillToNode === true;
    const interactByLeaf = (this.config as any).interactByLeaf ?? (allowTraversing ? false : true);
    const alternateDirection = (this.config as any).alternateStartingDirection === true;
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;

    const root = buildTree(data);
    const isFlat = isFlatTree(data);
    if (this.currentRoot && this.drillData !== data) {
      this.currentRoot = findSameNode(root, this.currentRoot);
    }
    this.drillData = data;

    const renderNode = allowTraversing && this.currentRoot
      ? this.currentRoot
      : root;

    const tileAlgorithms: Record<string, any> = {
      squarify: treemapSquarify,
      squarified: treemapSquarify,
      binary: treemapBinary,
      dice: treemapDice,
      slice: treemapSlice,
      sliceDice: treemapSliceDice,
      sliceAndDice: treemapSliceDice,
      strip: treemapSlice,
      stripes: treemapSlice,
    };
    const defaultAlgo = (this.config as any).layoutAlgorithm || 'squarified';
    const algorithm = tileAlgorithms[defaultAlgo] || treemapSquarify;
    const layoutStartDir = (this.config as any).layoutStartingDirection || 'vertical';
    const seriesOpacity = this.config.opacity ?? 1;

    const resolvedTile = alternateDirection
      ? treemapSliceDice
      : (defaultAlgo === 'sliceAndDice' || defaultAlgo === 'sliceDice')
        ? (layoutStartDir === 'horizontal' ? treemapSliceDice : treemapSliceDice)
        : algorithm;

    const sortFn = (a: any, b: any) => {
      const aSort = a.data?.sortIndex ?? 0;
      const bSort = b.data?.sortIndex ?? 0;
      if (aSort !== bSort) return aSort - bSort;
      return (b.value || 0) - (a.value || 0);
    };
    renderNode.sort(sortFn);

    /** The layout needs its root at depth 0, which a node drilled into is not. */
    const rootDepth = renderNode.depth;
    renderNode.each((node: any) => { node.depth -= rootDepth; });
    const top = renderNode !== root ? this.breadcrumbStrip() : 0;
    treemap()
      .size([plotArea.width, plotArea.height - top])
      .tile(resolvedTile)
      .padding(1)
      (renderNode);
    renderNode.each((node: any) => {
      node.depth += rootDepth;
      node.y0 += top;
      node.y1 += top;
    });

    const leaves = (allowTraversing && !interactByLeaf)
      ? (renderNode.children || renderNode.leaves())
      : renderNode.leaves();

    const getLevelConfig = (depth: number): TreemapLevelOptions | undefined =>
      levels.find(l => l.level === depth);

    const colorAxisClasses: Array<{ from?: number; to?: number; color: string }> = (this.config as any).colorAxis?.dataClasses || [];
    const dataClassPalette = colorAxisClasses.map(c => c.color);

    const getNodeColor = (d: any, i: number): string => {
      if (d.data.color) return d.data.color;
      const lc = getLevelConfig(d.depth);
      if (lc?.color) {
        const variation = lc.colorVariation;
        if (variation?.key === 'brightness' && d.parent?.children) {
          const siblings = d.parent.children;
          const idx = siblings.indexOf(d);
          const total = siblings.length;
          const factor = total > 1 ? -0.5 + (idx / (total - 1)) * (variation.to ?? 0.5) : 0;
          const hslC = hsl(d3Color(lc.color)?.toString() || lc.color);
          hslC.l = Math.max(0.1, Math.min(0.95, hslC.l + factor * 0.3));
          return hslC.toString();
        }
        return lc.color;
      }
      if (isFlat) {
        const colored = d.ancestors().find((n: any) => n.data.color);
        if (colored) return colored.data.color;
      }
      if (dataClassPalette.length > 0) {
        return dataClassPalette[i % dataClassPalette.length];
      }
      if (colorByPoint) {
        const baseColor = colors[i % colors.length];
        const parentLc = d.parent ? getLevelConfig(d.parent.depth) : undefined;
        if (parentLc?.colorVariation?.key === 'brightness') {
          const siblings = d.parent?.children || [];
          const idx = siblings.indexOf(d);
          const total = siblings.length;
          const to = parentLc.colorVariation.to ?? 0.5;
          const factor = total > 1 ? (idx / (total - 1)) * to : to * 0.5;
          const hslC = hsl(d3Color(baseColor)?.toString() || baseColor);
          hslC.l = Math.max(0.1, Math.min(0.95, hslC.l + factor * 0.3));
          return hslC.toString();
        }
        return baseColor;
      }
      return this.getColor();
    };

    const cells = this.group.selectAll('.katucharts-treemap-cell')
      .data(leaves)
      .join('rect')
      .attr('class', 'katucharts-treemap-cell')
      .attr('x', (d: any) => d.x0)
      .attr('y', (d: any) => d.y0)
      .attr('width', (d: any) => Math.max(0, d.x1 - d.x0))
      .attr('height', (d: any) => Math.max(0, d.y1 - d.y0))
      .attr('fill', (d: any, i: number) => {
        const c = getNodeColor(d, i);
        d._color = c;
        return c;
      })
      .attr('stroke', (d: any) => {
        const lc = getLevelConfig(d.depth);
        return lc?.borderColor || this.config.borderColor || this.autoBorderColor();
      })
      .attr('stroke-width', (d: any) => {
        const lc = getLevelConfig(d.depth);
        return lc?.borderWidth ?? this.config.borderWidth ?? 1;
      })
      .attr('rx', resolveBorderRadius(this.config.borderRadius))
      .style('cursor', this.config.cursor || 'pointer');

    if (animate) {
      cells.attr('opacity', 0)
        .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY)
        .delay((_: any, i: number) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, leaves.length))
        .attr('opacity', seriesOpacity);
    } else if (seriesOpacity !== 1) {
      cells.attr('opacity', seriesOpacity);
    }

    if (this.config.enableMouseTracking !== false) {
      cells
        .on('mouseover', (event: MouseEvent, d: any) => {
          const target = select(event.currentTarget as SVGRectElement);
          const fill = target.attr('fill');
          const brightness = this.config.states?.hover?.brightness ?? 0.3;
          const brighter = d3Color(fill)?.brighter(brightness)?.toString() || fill;
          target.transition('fill').duration(HOVER_DURATION).ease(EASE_HOVER).attr('fill', brighter);
          target.style('filter', 'drop-shadow(0 2px 4px rgba(0,0,0,0.2))');
          cells.interrupt('highlight');
          cells.attr('opacity', 1);
          cells.filter((o: any) => o !== d)
            .transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('opacity', inactiveOpacity);

          const i = leaves.indexOf(d);
          this.context.events.emit('point:mouseover', {
            point: { ...d.data, value: d.value }, index: i, series: this, event,
            plotX: (d.x0 + d.x1) / 2, plotY: (d.y0 + d.y1) / 2,
          });
        })
        .on('mouseout', (event: MouseEvent, d: any) => {
          const target = select(event.currentTarget as SVGRectElement);
          const i = leaves.indexOf(d);
          const origColor = getNodeColor(d, i);
          target.transition('fill').duration(HOVER_DURATION).ease(EASE_HOVER).attr('fill', origColor);
          target.style('filter', '');
          cells.interrupt('highlight');
          cells.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1);

          this.context.events.emit('point:mouseout', { point: d.data, index: i, series: this, event });
        })
        .on('click', (event: MouseEvent, d: any) => {
          const i = leaves.indexOf(d);

          if (allowTraversing && d.children) {
            this.currentRoot = d;
            this.group.selectAll('*').remove();
            this.render();
            return;
          }

          this.firePointClick(d.data, i, event);
        });
    }

    if (allowTraversing && this.currentRoot && this.currentRoot !== root) {
      this.renderBreadcrumbs(plotArea, root);
    }

    this.renderLabels(leaves, getLevelConfig);
  }

  /**
   * Renders breadcrumb navigation trail showing the path from root to current node.
   */
  private renderBreadcrumbs(plotArea: any, root: any): void {
    const breadcrumbsCfg = (this.config as any).breadcrumbs || {};
    const position = breadcrumbsCfg.position || {};
    const bx = position.x ?? 0;
    const by = position.y ?? (this.breadcrumbStrip() ? 11 : -20);
    const separator = breadcrumbsCfg.separator ?? ' / ';
    const style = breadcrumbsCfg.style || {};
    const fontSize = (style.fontSize as string) || '11px';
    const fontColor = (style.color as string) || this.autoLabelColor();

    const trail: any[] = [];
    let node = this.currentRoot;
    while (node) {
      trail.unshift(node);
      node = node.parent;
    }

    const crumbG = this.group.append('g')
      .attr('class', 'katucharts-treemap-breadcrumbs')
      .attr('transform', `translate(${bx},${by})`);

    let offsetX = 0;

    trail.forEach((n, i) => {
      const name = n.data?.name || (i === 0 ? 'Root' : `Level ${i}`);
      const isLast = i === trail.length - 1;

      const crumb = crumbG.append('text')
        .attr('x', offsetX)
        .attr('y', 0)
        .attr('font-size', fontSize)
        .attr('fill', isLast ? '#999' : '#2f7ed8')
        .attr('dominant-baseline', 'middle')
        .style('cursor', isLast ? 'default' : 'pointer')
        .style('text-decoration', isLast ? 'none' : 'underline')
        .text(name);

      if (!isLast) {
        crumb.on('click', () => {
          this.currentRoot = n.parent ? n : null;
          this.group.selectAll('*').remove();
          this.render();
        });
      }

      const textLen = (crumb.node() as SVGTextElement)?.getComputedTextLength?.() || name.length * 7;
      offsetX += textLen;

      if (!isLast) {
        crumbG.append('text')
          .attr('x', offsetX)
          .attr('y', 0)
          .attr('font-size', fontSize)
          .attr('fill', fontColor)
          .attr('dominant-baseline', 'middle')
          .style('pointer-events', 'none')
          .text(separator);
        offsetX += separator.length * 5;
      }
    });
  }

  private renderLabels(leaves: any[], getLevelConfig: (d: number) => TreemapLevelOptions | undefined): void {
    const dlCfg = this.config.dataLabels || {};
    const dlEnabled = dlCfg.enabled !== false;
    if (!dlEnabled) return;

    const defaultFontSize = (dlCfg.style?.fontSize as string) || DEFAULT_CHART_TEXT_SIZE;
    const labelColorOverride = dlCfg.color || (dlCfg.style?.color as string) || undefined;
    const defaultFontWeight = (dlCfg.style?.fontWeight as string) || 'normal';
    const align = (dlCfg.align as string) || 'left';
    const verticalAlign = (dlCfg.verticalAlign as string) || 'top';
    const padX = (dlCfg.x as number) ?? 4;
    const padY = (dlCfg.y as number) ?? 4;

    this.group.selectAll('.katucharts-treemap-label').remove();

    leaves.forEach((d: any, i: number) => {
      const lc = getLevelConfig(d.depth);
      const lcDl = lc?.dataLabels;
      if (lcDl?.enabled === false) return;

      const w = d.x1 - d.x0;
      const h = d.y1 - d.y0;
      if (w < 30 || h < 16) return;

      let rawText = '';
      if (dlCfg.formatter) {
        rawText = dlCfg.formatter.call({
          point: d.data, series: { name: this.config.name },
          x: d.data.x, y: d.data.y ?? d.data.value,
        });
      } else {
        const fmt = dlCfg.format || (dlCfg as any).pointFormat;
        if (fmt) {
          rawText = templateFormat(fmt, {
            point: d.data, series: { name: this.config.name },
            x: d.data.x, y: d.data.y ?? d.data.value,
          });
        } else {
          rawText = d.data.name || '';
        }
      }

      const segments = parseLabelSegments(rawText, defaultFontSize, defaultFontWeight);

      let anchorX: number;
      if (align === 'right') anchorX = d.x1 - padX;
      else if (align === 'center') anchorX = (d.x0 + d.x1) / 2;
      else anchorX = d.x0 + padX;
      const textAnchor = align === 'right' ? 'end' : align === 'center' ? 'middle' : 'start';

      let anchorY: number;
      if (verticalAlign === 'bottom') anchorY = d.y1 - padY;
      else if (verticalAlign === 'middle') anchorY = (d.y0 + d.y1) / 2;
      else anchorY = d.y0 + padY;

      const textEl = this.group.append('text')
        .attr('class', 'katucharts-treemap-label')
        .attr('x', anchorX)
        .attr('text-anchor', textAnchor)
        .attr('fill', readableTextColor(d._color, labelColorOverride))
        .style('pointer-events', 'none');

      let currentY = anchorY;
      segments.forEach((line, lineIdx) => {
        if (line.length === 0) return;
        const lineFontPxs = line.map(s => parseFontSizePx(s.fontSize));
        const lineHeightPx = Math.max(...lineFontPxs) * 1.15;
        currentY += lineHeightPx;
        line.forEach((seg, segIdx) => {
          const tspan = textEl.append('tspan')
            .attr('font-size', seg.fontSize)
            .attr('font-weight', seg.fontWeight)
            .text(seg.text);
          if (segIdx === 0) {
            tspan.attr('x', anchorX).attr('y', currentY);
          }
        });
        void lineIdx;
      });

      if (this.context.animate) {
        textEl.attr('opacity', 0)
          .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .delay(staggerDelay(i, ENTRY_DATALABEL_DELAY, ENTRY_STAGGER_PER_ITEM, leaves.length))
          .attr('opacity', 1);
      }

      const textNode = textEl.node() as SVGTextElement | null;
      if (textNode) {
        try {
          const bbox = textNode.getBBox();
          if (bbox.height + padY > h || bbox.width + padX > w) {
            textEl.remove();
          }
        } catch (_e) { void _e; }
      }
    });
  }

  getDataExtents() {
    return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
  }
}
