/**
 * Global search input rendering.
 */

import type { SearchOptions, DataTableLangOptions } from '../../types/datatable-options';
import type { TableTheme } from '../themes/TableTheme';
import type { EventBus } from '../../core/EventBus';
import { ICONS } from './icons';

export class SearchRenderer {
  private theme: TableTheme;
  private events: EventBus;
  private lang: DataTableLangOptions;
  private input: HTMLInputElement | null = null;
  private container: HTMLDivElement | null = null;
  private pending: ReturnType<typeof setTimeout> | null = null;
  private debounceMs = 300;

  constructor(theme: TableTheme, events: EventBus, lang: DataTableLangOptions = {}) {
    this.theme = theme;
    this.events = events;
    this.lang = lang;
  }

  /** Swap the active locale strings; takes effect on the next render. */
  setLang(lang: DataTableLangOptions): void {
    this.lang = lang;
  }

  render(parent: HTMLElement, options: SearchOptions): HTMLDivElement {
    if (this.container) this.container.remove();

    this.container = document.createElement('div');
    this.container.className = 'katucharts-dt-search';

    const icon = document.createElement('span');
    icon.className = 'katucharts-dt-search-icon';
    icon.innerHTML = ICONS.search;
    this.container.appendChild(icon);

    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.className = 'katucharts-dt-input';
    this.input.placeholder = options.placeholder ?? this.lang.search ?? 'Search…';
    if (options.inputStyle) Object.assign(this.input.style, options.inputStyle);

    this.debounceMs = options.debounceMs ?? 300;
    this.input.addEventListener('input', () => this.applySoon());
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.cancelPending();
        this.input!.value = '';
        this.events.emit('search:change', { query: '' });
      }
    });

    this.container.appendChild(this.input);
    parent.appendChild(this.container);
    return this.container;
  }

  setValue(query: string): void {
    this.cancelPending();
    if (this.input) this.input.value = query;
  }

  /** Text the user typed that has not been applied yet, or null. */
  getPending(): string | null {
    return this.pending ? this.getValue() : null;
  }

  /** Apply the typed query once the user stops typing. */
  applySoon(): void {
    this.cancelPending();
    this.pending = setTimeout(() => {
      this.pending = null;
      this.events.emit('search:change', { query: this.getValue() });
    }, this.debounceMs);
  }

  private cancelPending(): void {
    if (this.pending) clearTimeout(this.pending);
    this.pending = null;
  }

  getValue(): string {
    return this.input?.value ?? '';
  }

  focus(): void {
    this.input?.focus();
  }

  destroy(): void {
    this.cancelPending();
    if (this.container) {
      this.container.remove();
      this.container = null;
    }
    this.input = null;
  }
}
