/**
 * Normalised Apex parameter types, for telling same-arity overloads apart
 * (`run(String)` vs `run(Id)`): case-insensitive, whitespace-free (so generic
 * spacing does not matter), without the `final` modifier, the parameter name,
 * a leading platform namespace (`System.` / `Schema.`) or the package's own
 * namespace. `Id` and `String` stay different types.
 */
export function normalizeParamType(param: string, namespace?: string | null): string {
  let t = param
    .trim()
    .replace(/^final\s+/i, "")
    .replace(/\s+[A-Za-z_]\w*$/, "");
  t = t.replace(/\s+/g, "").toLowerCase();
  const prefixes = ["system.", "schema."];
  if (namespace) prefixes.push(`${namespace.toLowerCase()}.`);
  // Also inside generics: `list<system.string>`.
  return t.replace(/(^|[<,])((?:[a-z_]\w*\.)+)/g, (all, pre: string, q: string) => {
    let rest = q;
    for (let again = true; again; ) {
      again = false;
      for (const p of prefixes) {
        if (rest.startsWith(p)) {
          rest = rest.slice(p.length);
          again = true;
        }
      }
    }
    return pre + rest;
  });
}

/** One overload's signature key: its normalised parameter types, comma-joined. */
export function signatureKey(params: readonly string[], namespace?: string | null): string {
  return params.map((p) => normalizeParamType(p, namespace)).join(",");
}
