/**
 * Central event system for KatuCharts.
 */

type EventCallback = (...args: any[]) => void;

interface EventEntry {
  callback: EventCallback;
  once: boolean;
}

export class EventBus {
  private listeners = new Map<string, EventEntry[]>();

  on(event: string, callback: EventCallback): this {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push({ callback, once: false });
    return this;
  }

  once(event: string, callback: EventCallback): this {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push({ callback, once: true });
    return this;
  }

  off(event: string, callback?: EventCallback): this {
    if (!callback) {
      this.listeners.delete(event);
      return this;
    }
    const entries = this.listeners.get(event);
    if (entries) {
      this.listeners.set(event, entries.filter(e => e.callback !== callback));
    }
    return this;
  }

  emit(event: string, ...args: any[]): this {
    const entries = this.listeners.get(event);
    if (!entries) return this;

    const toRemove: EventEntry[] = [];
    for (const entry of entries) {
      entry.callback(...args);
      if (entry.once) toRemove.push(entry);
    }

    if (toRemove.length) {
      this.listeners.set(event, entries.filter(e => !toRemove.includes(e)));
    }
    return this;
  }

  removeAllListeners(): void {
    this.listeners.clear();
  }

  /**
   * A view of this bus for a component with a shorter life than the chart:
   * `removeAllListeners` on it drops only the listeners added through it.
   * `wrap` runs around each of those listeners.
   */
  scope(wrap?: (listener: () => void) => void): EventBus {
    return new ScopedEventBus(this, wrap);
  }

  static mapEvent(context: string, eventName: string): string {
    return `${context}:${eventName.toLowerCase()}`;
  }
}

class ScopedEventBus extends EventBus {
  private own: { event: string; callback: EventCallback; registered: EventCallback }[] = [];

  constructor(private parent: EventBus, private wrap?: (listener: () => void) => void) {
    super();
  }

  private register(event: string, callback: EventCallback): EventCallback {
    const { wrap } = this;
    const registered: EventCallback = wrap ? (...args) => wrap(() => callback(...args)) : callback;
    this.own.push({ event, callback, registered });
    return registered;
  }

  on(event: string, callback: EventCallback): this {
    this.parent.on(event, this.register(event, callback));
    return this;
  }

  once(event: string, callback: EventCallback): this {
    this.parent.once(event, this.register(event, callback));
    return this;
  }

  off(event: string, callback?: EventCallback): this {
    this.own = this.own.filter(l => {
      if (l.event !== event || (callback && l.callback !== callback)) return true;
      this.parent.off(event, l.registered);
      return false;
    });
    return this;
  }

  emit(event: string, ...args: any[]): this {
    this.parent.emit(event, ...args);
    return this;
  }

  removeAllListeners(): void {
    for (const l of this.own) this.parent.off(l.event, l.registered);
    this.own = [];
  }
}
