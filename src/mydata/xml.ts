/** Minimal XML writer: escaped text, optional elements dropped, 2-space indent. */

export type Node = string | null | undefined | false;

export type Scalar = string | number | null | undefined;

// Characters XML 1.0 does not allow at all, even escaped (pasted from Excel, POS printers, …).
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function esc(value: Scalar): string {
  return String(value ?? '')
    .replace(INVALID_XML_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** `<tag>text</tag>`, or nothing when the value is null/undefined. */
export function leaf(tag: string, value: Scalar): Node {
  if (value === null || value === undefined) return null;
  return `<${tag}>${esc(value)}</${tag}>`;
}

/** `<tag>…children…</tag>`, or nothing when every child is empty. */
export function el(tag: string, children: Node[]): Node {
  const kept = children.filter((c): c is string => typeof c === 'string' && c.length > 0);
  if (kept.length === 0) return null;
  const inner = kept.map((c) => indent(c)).join('\n');
  return `<${tag}>\n${inner}\n</${tag}>`;
}

function indent(block: string): string {
  return block.split('\n').map((line) => `  ${line}`).join('\n');
}
