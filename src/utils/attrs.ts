/**
 * In-place updates of drawn elements. Writing an attribute or a style back with
 * the value it already has still makes the browser restyle the element, so
 * these write only what changed.
 */

type AttrValue = string | number | null | undefined;

export function setAttr(el: Element, name: string, value: AttrValue): void {
  if (value === null || value === undefined) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== `${value}`) {
    el.setAttribute(name, `${value}`);
  }
}

export function setAttrs(el: Element, values: Record<string, AttrValue>): void {
  for (const name in values) setAttr(el, name, values[name]);
}

export function setStyle(el: SVGElement, name: string, value: string): void {
  if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
}
