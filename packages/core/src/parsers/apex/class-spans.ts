function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Every `class` / `interface` / `enum` body in a comment- and string-stripped
 * Apex file, with its qualified name: the outer type keeps its own name and an
 * inner type is `Outer.Inner` (any depth). Two inner classes that share a
 * method name (`Outer1.Line.total`, `Outer2.Line.total`, or `Outer.A.go` and
 * `Outer.B.go`) therefore get distinct qualified owners.
 */
export interface ClassSpan {
  /** `Outer` or `Outer.Inner[.Deeper]`. */
  qname: string;
  /** The type's own (last) name. */
  name: string;
  kind: "class" | "interface" | "enum";
  /** Index of the opening `{` and of the matching `}` (or end of source). */
  open: number;
  close: number;
  /** Text between the name and the `{` (extends / implements clauses). */
  tail: string;
  /** Text before the keyword on the same declaration (annotations, modifiers). */
  prefix: string;
  /** Qualified name of the enclosing type, null for the outer type. */
  parent: string | null;
}

const HEAD_RE = /\b(class|interface|enum)\s+([A-Za-z_]\w*)([^;{}]*)\{/gi;

/** Spans in source order (outer type first). `outerName` names the depth-0 type. */
export function classSpans(cleaned: string, outerName: string): ClassSpan[] {
  const raw: Array<Omit<ClassSpan, "qname" | "parent"> & { start: number }> = [];
  for (const m of cleaned.matchAll(HEAD_RE)) {
    const idx = m.index ?? 0;
    // `Foo.class` is a class literal, not a declaration.
    if (cleaned[idx - 1] === ".") continue;
    const open = idx + m[0].length - 1;
    const close = findMatchingBrace(cleaned, open);
    const prefixStart = Math.max(
      cleaned.lastIndexOf("}", idx),
      cleaned.lastIndexOf(";", idx),
      cleaned.lastIndexOf("{", idx),
    );
    raw.push({
      name: m[2] ?? "",
      kind: (m[1] ?? "class").toLowerCase() as ClassSpan["kind"],
      open,
      close: close < 0 ? cleaned.length : close,
      tail: m[3] ?? "",
      prefix: cleaned.slice(prefixStart + 1, idx),
      start: idx,
    });
  }
  const out: ClassSpan[] = [];
  const stack: ClassSpan[] = [];
  for (const r of raw) {
    while (stack.length > 0 && (stack[stack.length - 1] as ClassSpan).close < r.open) stack.pop();
    const parent = stack[stack.length - 1] ?? null;
    const qname = parent ? `${parent.qname}.${r.name}` : outerName || r.name;
    const span: ClassSpan = {
      qname,
      name: r.name,
      kind: r.kind,
      open: r.open,
      close: r.close,
      tail: r.tail,
      prefix: r.prefix,
      parent: parent ? parent.qname : null,
    };
    out.push(span);
    stack.push(span);
  }
  return out;
}

/** The innermost span containing `pos`, or null. */
export function spanAt(spans: readonly ClassSpan[], pos: number): ClassSpan | null {
  let best: ClassSpan | null = null;
  for (const s of spans) {
    if (s.open < pos && pos < s.close && (!best || s.open > best.open)) best = s;
  }
  return best;
}
