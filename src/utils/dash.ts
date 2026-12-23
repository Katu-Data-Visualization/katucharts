import type { DashStyleType } from '../types/options';

export const DASH_STYLE_MAP: Record<string, string> = {
  'Solid': 'none',
  'ShortDash': '6,2',
  'ShortDot': '2,2',
  'ShortDashDot': '6,2,2,2',
  'ShortDashDotDot': '6,2,2,2,2,2',
  'Dot': '2,6',
  'Dash': '8,6',
  'LongDash': '16,6',
  'DashDot': '8,6,2,6',
  'LongDashDot': '16,6,2,6',
  'LongDashDotDot': '16,6,2,6,2,6',
};

export function resolveDashArray(style?: DashStyleType | string): string {
  if (!style || style === 'Solid') return 'none';
  return DASH_STYLE_MAP[style] || 'none';
}
