// Marking stretches of text by character position, shared by the formatted reader and the PDF reader.

// where a point (node, offset) falls in the box's text
export function offsetIn(box, node, off) {
  const r = document.createRange();
  r.selectNodeContents(box);
  r.setEnd(node, off);
  return r.toString().length;
}

// wrap characters start..end of the box's text in elements made by make()
export function wrapRange(box, start, end, make) {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const parts = [];
  let pos = 0;
  while (walker.nextNode() && pos < end) {
    const n = walker.currentNode, len = n.nodeValue.length;
    if (pos + len > start) parts.push([n, Math.max(0, start - pos), Math.min(len, end - pos)]);
    pos += len;
  }
  const made = [];
  for (const [n, a, b] of parts) {
    if (!n.nodeValue.slice(a, b).trim()) continue;
    if (b < n.nodeValue.length) n.splitText(b);
    const piece = a > 0 ? n.splitText(a) : n;
    const el = make();
    piece.replaceWith(el);
    el.appendChild(piece);
    made.push(el);
  }
  return made;
}

export function unwrap(box, selector) {
  const found = box.querySelectorAll(selector);
  if (!found.length) return;
  found.forEach((e) => e.replaceWith(...e.childNodes));
  box.normalize();
}
