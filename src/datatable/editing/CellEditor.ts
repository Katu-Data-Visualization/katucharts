/**
 * Inline cell editing with built-in and custom editors.
 */

import type {
  InternalColumnDef, EditingOptions, CustomEditorFn,
} from '../../types/datatable-options';
import type { EventBus } from '../../core/EventBus';
import type { TableTheme } from '../themes/TableTheme';
import { toDate, toDateInputValue } from '../data/dates';

interface Editor {
  element: HTMLElement | null;
  getValue: () => any;
  destroy: () => void;
}

interface ActiveEditor extends Editor {
  td: HTMLTableCellElement;
  column: InternalColumnDef;
  rowIndex: number;
  row: any;
  originalValue: any;
  /** What the editor reported when it opened; committing it again is not an edit. */
  initialValue: any;
  /** The cell's formatted content, put back when the editor closes. */
  content: Node[];
}

export class CellEditor {
  private events: EventBus;
  private theme: TableTheme;
  private options: EditingOptions;
  private activeEditor: ActiveEditor | null = null;

  constructor(events: EventBus, theme: TableTheme, options: EditingOptions) {
    this.events = events;
    this.theme = theme;
    this.options = options;
  }

  startEditing(
    td: HTMLTableCellElement,
    value: any,
    row: any,
    column: InternalColumnDef,
    rowIndex: number
  ): void {
    if (!this.options.enabled) return;
    if (column.editable === false) return;
    if (this.activeEditor?.td === td) return;
    this.finish();

    const content = Array.from(td.childNodes);
    td.replaceChildren();
    const editor = this.createEditor(td, value, row, column);
    if (editor.element) td.appendChild(editor.element);
    td.classList.add('is-editing');

    this.activeEditor = {
      ...editor,
      td,
      column,
      rowIndex,
      row,
      originalValue: value,
      initialValue: editor.getValue(),
      content,
    };

    const field = td.lastElementChild;
    if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.focus();

    this.events.emit('cell:edit:start', { row, column: column.field, value, rowIndex });
  }

  private createEditor(
    td: HTMLTableCellElement,
    value: any,
    row: any,
    column: InternalColumnDef
  ): Editor {
    const editorType = column.editor ?? this.inferEditorType(column);

    if (typeof editorType === 'function') {
      const result = (editorType as CustomEditorFn)(td, value, row, column);
      return { element: null, getValue: result.getValue, destroy: result.destroy };
    }

    switch (editorType) {
      case 'text': return this.createTextEditor(value);
      case 'number': return this.createNumberEditor(value);
      case 'select': return this.createSelectEditor(value, column);
      case 'date': return this.createDateEditor(value);
      case 'checkbox': return this.createCheckboxEditor(value);
      default: return this.createTextEditor(value);
    }
  }

  private createTextEditor(value: any): Editor {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value != null ? String(value) : '';
    this.styleEditorInput(input);

    this.attachEditorEvents(input);

    return {
      element: input,
      getValue: () => {
        const text = input.value;
        if (typeof value !== 'number') return text;
        if (text.trim() === '') return null;
        return isNaN(Number(text)) ? text : Number(text);
      },
      destroy: () => input.remove(),
    };
  }

  private createNumberEditor(value: any): Editor {
    const input = document.createElement('input');
    input.type = 'number';
    input.value = value != null ? String(value) : '';
    this.styleEditorInput(input);

    this.attachEditorEvents(input);

    return {
      element: input,
      getValue: () => input.value ? Number(input.value) : null,
      destroy: () => input.remove(),
    };
  }

  private createSelectEditor(value: any, column: InternalColumnDef): Editor {
    const select = document.createElement('select');
    this.styleEditorInput(select);

    const options = [...(column.editorOptions ?? column.filterOptions ?? [])];
    /**
     * Without an entry for the current value the browser would show the first
     * option as if it were already chosen.
     */
    if (!options.some(opt => String(opt) === String(value))) options.unshift(value);
    for (const opt of options) {
      const option = document.createElement('option');
      option.textContent = opt == null ? '' : String(opt);
      if (String(opt) === String(value)) option.selected = true;
      select.appendChild(option);
    }

    select.addEventListener('change', () => this.commit());
    select.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.cancel();
    });
    select.addEventListener('blur', () => {
      if (this.options.saveOnBlur !== false) this.commit();
      else this.cancel();
    });

    return {
      element: select,
      getValue: () => options[select.selectedIndex],
      destroy: () => select.remove(),
    };
  }

  private createDateEditor(value: any): Editor {
    const input = document.createElement('input');
    input.type = 'date';
    input.value = toDateInputValue(value);
    const initialText = input.value;
    this.styleEditorInput(input);

    this.attachEditorEvents(input);

    return {
      element: input,
      getValue: () => (input.value === initialText ? value : this.toDateValue(input.value, value)),
      destroy: () => input.remove(),
    };
  }

  /**
   * Store the picked day the way the cell held it: a Date or a timestamp keeps
   * its type and its time of day, anything else becomes `YYYY-MM-DD`.
   */
  private toDateValue(text: string, original: any): any {
    if (!(original instanceof Date) && typeof original !== 'number') return text;
    if (!text) return null;
    const picked = toDate(text);
    const previous = toDate(original);
    if (!isNaN(previous.getTime())) {
      picked.setHours(previous.getHours(), previous.getMinutes(), previous.getSeconds(), previous.getMilliseconds());
    }
    return typeof original === 'number' ? picked.getTime() : picked;
  }

  private createCheckboxEditor(value: any): Editor {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(value);
    input.style.cursor = 'pointer';

    input.addEventListener('change', () => this.commit());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.cancel();
    });

    return {
      element: input,
      getValue: () => input.checked,
      destroy: () => input.remove(),
    };
  }

  private styleEditorInput(input: HTMLInputElement | HTMLSelectElement): void {
    Object.assign(input.style, {
      width: '100%',
      padding: '2px 4px',
      border: '2px solid #3b82f6',
      borderRadius: '3px',
      fontSize: 'inherit',
      fontFamily: 'inherit',
      boxSizing: 'border-box',
      outline: 'none',
      color: 'var(--kdt-fg, #09090b)',
      backgroundColor: 'var(--kdt-bg, #fff)',
    });
  }

  private attachEditorEvents(input: HTMLInputElement): void {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commit();
      } else if (e.key === 'Escape') {
        this.cancel();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        this.commit();
        this.events.emit('cell:edit:tab', { shiftKey: e.shiftKey });
      }
    });

    input.addEventListener('blur', () => {
      setTimeout(() => {
        if (this.activeEditor && this.activeEditor.element === input) {
          if (this.options.saveOnBlur !== false) this.commit();
          else this.cancel();
        }
      }, 100);
    });
  }

  commit(): void {
    if (!this.activeEditor) return;

    const { column, rowIndex, row, originalValue, initialValue, td } = this.activeEditor;
    const newValue = this.activeEditor.getValue();
    const changed = !Object.is(newValue, initialValue) && !Object.is(newValue, originalValue);

    if (changed && column.validator) {
      const result = column.validator(newValue, row);
      if (result !== true) {
        const msg = typeof result === 'string' ? result : 'Validation failed';
        this.showValidationError(td, msg);
        return;
      }
    }

    this.close();
    if (!changed) return;

    this.events.emit('cell:edit:commit', {
      row,
      column: column.field,
      oldValue: originalValue,
      newValue,
      rowIndex,
    });
  }

  cancel(): void {
    if (!this.activeEditor) return;

    const { column, row, originalValue } = this.activeEditor;
    this.close();

    this.events.emit('cell:edit:cancel', {
      row,
      column: column.field,
      value: originalValue,
    });
  }

  /** Close the open editor, if any: save as on blur, or cancel when the value is not valid. */
  finish(): void {
    const editor = this.activeEditor;
    if (this.options.saveOnBlur !== false) this.commit();
    if (this.activeEditor === editor) this.cancel();
  }

  /**
   * Removing the focused element fires blur, which ends up here again, so the
   * editor is forgotten before its elements go.
   */
  private close(): void {
    const editor = this.activeEditor;
    if (!editor) return;
    this.activeEditor = null;
    editor.destroy();
    editor.td.classList.remove('is-editing');
    editor.td.replaceChildren(...editor.content);
  }

  private showValidationError(td: HTMLTableCellElement, message: string): void {
    td.style.outline = '2px solid #ef4444';
    td.title = message;
    setTimeout(() => {
      td.style.outline = '';
      td.title = '';
    }, 2000);
  }

  isEditing(): boolean {
    return this.activeEditor !== null;
  }

  /** Record being edited, or null. */
  getActiveRecord(): any {
    return this.activeEditor?.row ?? null;
  }

  /** Whether an event target lies inside the open editor. */
  contains(target: EventTarget | null): boolean {
    return this.activeEditor?.td.contains(target as Node) ?? false;
  }

  setOptions(options: EditingOptions): void {
    this.options = options;
  }

  private inferEditorType(column: InternalColumnDef): string {
    switch (column.type) {
      case 'number': return 'number';
      case 'date': return 'date';
      case 'boolean': return 'checkbox';
      default: return 'text';
    }
  }

  destroy(): void {
    this.close();
  }
}
