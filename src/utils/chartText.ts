import { color as d3Color } from 'd3-color';

export const DEFAULT_CHART_TEXT_SIZE = '12px';
export const DEFAULT_CHART_TEXT_COLOR = '#000000';

/**
 * Vertical band (px) reserved below a horizontal axis for rotated tick labels.
 * Long labels are truncated so their rotated drop stays within this band, and
 * the layout reserves the matching space — keeping long category names from
 * spilling past the chart edge while bounding how much height the labels claim.
 */
export const ROTATED_AXIS_LABEL_MAX_EXTENT = 130;

const AUTO_DARK_TEXT_COLOR = '#1a1a1a';
const AUTO_LIGHT_TEXT_COLOR = '#ffffff';

/**
 * WCAG 2 contrast ratio for large / bold text and graphical objects. Chart data
 * labels are bold, so dark ink is kept until it drops below this, and only then
 * swapped for white — this avoids needless light-on-mid-tone flips (e.g. dark
 * text stays on terracotta/ochre, while near-black and deep-red fills go white).
 */
const MIN_LABEL_CONTRAST = 3;

function linearizeChannel(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

function contrastRatio(lumA: number, lumB: number): number {
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

const AUTO_DARK_LUMINANCE = relativeLuminance(26, 26, 26);

/**
 * Picks a readable label color for text drawn on top of the given background
 * fill. Dark ink is preferred and kept whenever its contrast against the fill
 * meets the WCAG large-text threshold; only backgrounds dark enough to make
 * dark text illegible (deep reds, near-blacks) are switched to white. An
 * explicit `override` always wins, so caller-configured colors are never
 * second-guessed, and unparseable fills (gradients, urls, transparent) fall
 * back to the standard dark text color.
 */
export function readableTextColor(background: string | undefined, override?: string): string {
  if (override) return override;
  const c = background ? d3Color(background)?.rgb() : null;
  if (!c || isNaN(c.r) || c.opacity === 0) return DEFAULT_CHART_TEXT_COLOR;
  const bgLuminance = relativeLuminance(c.r, c.g, c.b);
  const darkContrast = contrastRatio(bgLuminance, AUTO_DARK_LUMINANCE);
  if (darkContrast >= MIN_LABEL_CONTRAST) return AUTO_DARK_TEXT_COLOR;
  const lightContrast = contrastRatio(bgLuminance, 1);
  return lightContrast >= darkContrast ? AUTO_LIGHT_TEXT_COLOR : AUTO_DARK_TEXT_COLOR;
}

/**
 * Whether default dark text would be unreadable on this chart background.
 * Unset, unparseable and mostly transparent backgrounds count as light, because
 * what shows through them is the page.
 */
export function isDarkBackground(background: string | undefined): boolean {
  const c = background ? d3Color(background)?.rgb() : null;
  if (!c || isNaN(c.r) || c.opacity < 0.5) return false;
  return readableTextColor(background) === AUTO_LIGHT_TEXT_COLOR;
}

function getRootFontSize(): number {
  if (typeof document === 'undefined') return 16;
  const size = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return size > 0 ? size : 16;
}

export function parseFontSizePx(fontSize: string | undefined): number {
  if (!fontSize) return 12;
  const fs = fontSize.trim();
  /**
   * CSS math functions (clamp/min/max) can't be parsed by parseFloat. Resolve them to the
   * largest length token they contain so layout reserves enough vertical/horizontal space —
   * under-reserving here makes titles and labels overlap the plot, while over-reserving only
   * adds a little harmless padding.
   */
  if (/^(clamp|min|max)\s*\(/i.test(fs)) {
    const inner = fs.slice(fs.indexOf('(') + 1, fs.lastIndexOf(')'));
    const tokens = inner.match(/-?\d*\.?\d+\s*(px|rem|em)/gi) || [];
    let maxPx = 0;
    for (const tok of tokens) {
      const px = parseFontSizePx(tok.trim());
      if (px > maxPx) maxPx = px;
    }
    return maxPx > 0 ? maxPx : 12;
  }
  if (fs.endsWith('px')) return parseFloat(fs) || 12;
  if (fs.endsWith('rem')) return (parseFloat(fs) || 1) * getRootFontSize();
  if (fs.endsWith('em')) return (parseFloat(fs) || 1) * getRootFontSize();
  const n = parseFloat(fs);
  return isNaN(n) ? 12 : n;
}

let _measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (_measureCtx) return _measureCtx;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  _measureCtx = canvas.getContext('2d');
  return _measureCtx;
}

/**
 * The font family text is measured against. Defaults to a generic 'sans-serif',
 * but charts set it to the host page's actual font so width estimates (axis label
 * reservations, label wrapping, legend columns) match what the browser renders —
 * an inaccurate metric otherwise forces a wide safety margin that wastes space.
 */
let _measureFontFamily = 'sans-serif';
let _measureHost: Element | null = null;
const _resolvedFamilies = new Map<string, string>();
export function setMeasureFontFamily(family: string | undefined, host?: Element): void {
  if (family && family.trim()) _measureFontFamily = family.trim();
  _measureHost = host ?? null;
  _resolvedFamilies.clear();
}

/**
 * A canvas cannot read `var(--font)` or `inherit`: it ignores the assignment and
 * keeps measuring with the previous font. Such families are resolved by the
 * browser on a hidden element inside the chart's container.
 */
function resolveMeasureFamily(family: string): string {
  if (!/var\(|^\s*(inherit|initial|unset|revert|revert-layer)\s*$/i.test(family)) return family;
  const cached = _resolvedFamilies.get(family);
  if (cached) return cached;
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return _measureFontFamily;
  const host = _measureHost?.isConnected ? _measureHost : document.body;
  if (!host) return _measureFontFamily;
  const probe = document.createElement('span');
  probe.style.display = 'none';
  probe.style.fontFamily = family;
  host.appendChild(probe);
  const computed = getComputedStyle(probe).fontFamily;
  probe.remove();
  const resolved = computed && !computed.includes('var(') ? computed : _measureFontFamily;
  _resolvedFamilies.set(family, resolved);
  return resolved;
}

/** Font of axis labels without one of their own: the axis sets it on their group, whatever the page uses. */
export const AXIS_FONT_FAMILY = 'sans-serif';

/**
 * Measure the rendered width of a text string using canvas 2d measureText.
 * Falls back to `length * fontPx * 0.62` when running in a non-DOM env.
 */
export function measureTextWidth(text: string, fontPx: number, fontWeight: string = 'normal', fontFamily?: string): number {
  const ctx = getMeasureCtx();
  if (!ctx) return text.length * fontPx * 0.62;
  ctx.font = `${fontWeight} ${fontPx}px ${fontFamily ? resolveMeasureFamily(fontFamily) : _measureFontFamily}`;
  return ctx.measureText(text).width;
}

/** Shortens `text` with an ellipsis so it renders within `maxWidth`; returned untouched when it already fits. */
export function fitTextToWidth(text: string, maxWidth: number, fontPx: number, fontWeight: string = 'normal'): string {
  if (measureTextWidth(text, fontPx, fontWeight) <= maxWidth) return text;
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = chars.slice(0, mid).join('').trimEnd() + '\u2026';
    if (measureTextWidth(candidate, fontPx, fontWeight) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join('').trimEnd() + '\u2026';
}

/** Room for the export button at the right end of a title, and as much at the left of a centred one. */
const EXPORT_BUTTON_ROOM = 42;

/** The width a title or subtitle may take before it wraps: clear of the export button, unless the page says otherwise. */
export function titleTextWidth(
  options: { exporting?: { enabled?: boolean; buttons?: { contextButton?: { enabled?: boolean } } } },
  title: { widthAdjust?: number; align?: string },
  chartWidth: number
): number {
  if (title.widthAdjust !== undefined) return chartWidth + title.widthAdjust;
  const { exporting } = options;
  if (exporting?.enabled === false || exporting?.buttons?.contextButton?.enabled === false) return chartWidth - 44;
  return chartWidth - (title.align === 'left' ? EXPORT_BUTTON_ROOM + 10 : EXPORT_BUTTON_ROOM * 2);
}

/** How many lines a text takes when it wraps between words at `maxWidth`. */
export function wrappedLineCount(text: string, maxWidth: number, fontPx: number, fontWeight: string = 'normal'): number {
  let lines = 1;
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measureTextWidth(next, fontPx, fontWeight) > maxWidth) {
      lines++;
      line = word;
    } else {
      line = next;
    }
  }
  return lines;
}
