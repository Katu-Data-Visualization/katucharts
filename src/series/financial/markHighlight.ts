import type { Selection } from 'd3-selection';
import { HOVER_DURATION, EASE_HOVER } from '../../core/animationConstants';

type Group = Selection<SVGGElement, unknown, null, undefined>;

/**
 * Hover state of a series of many marks: the hovered one is copied above the
 * others, which fade as one group. A transition per mark makes hovering a long
 * series stutter.
 */
export class MarkHighlight {
  /** Parent of the marks. */
  readonly marks: Group;
  private readonly overlay: Group;

  constructor(seriesGroup: Group, name: string) {
    this.marks = seriesGroup.append('g').attr('class', `katucharts-${name}-marks`);
    this.overlay = seriesGroup.append('g')
      .attr('class', `katucharts-${name}-hover`)
      .style('pointer-events', 'none');
  }

  /** Fades every mark to `opacity` and returns the copy of `mark` to emphasise. */
  show(mark: Group, opacity: number): Group {
    this.overlay.selectAll('*').remove();
    const copy = this.overlay.append(() => mark.node()!.cloneNode(true) as SVGGElement)
      .attr('class', null)
      .attr('opacity', 1);
    this.fade(opacity);
    return copy;
  }

  hide(): void {
    this.overlay.selectAll('*').remove();
    this.fade(1);
  }

  private fade(opacity: number): void {
    this.marks.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', opacity);
  }
}
