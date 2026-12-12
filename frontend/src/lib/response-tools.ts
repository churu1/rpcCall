export function childPath(parent: string, key: string | number): string {
  if (typeof key === "number") return parent + "[" + key + "]";
  return parent + (/^[a-zA-Z_$][\w$]*$/.test(key) ? "." + key : "[" + JSON.stringify(key) + "]");
}

export function fieldText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

type Overwrite = { state: "overwrite"; key: string; previous: string };
type VariableUpdate = Overwrite | { state: "ready"; variables: Record<string, string> }
  | { state: "noEnvironment" | "environmentChanged" | "invalidKey" };

export function variableUpdate(
  env: Pick<Environment, "id" | "variables"> | null,
  targetId: number,
  name: string,
  value: string,
  confirmed?: Overwrite,
): VariableUpdate {
  const key = name.trim();
  if (!env) return { state: "noEnvironment" };
  if (targetId !== env.id) return { state: "environmentChanged" };
  if (!key || /[{}]/.test(key)) return { state: "invalidKey" };
  const vars = env.variables ?? {};
  if (Object.prototype.hasOwnProperty.call(vars, key) &&
    (confirmed?.key !== key || confirmed.previous !== vars[key])) {
    return { state: "overwrite", key, previous: vars[key] };
  }
  return { state: "ready", variables: { ...vars, [key]: value } };
}

export const rawPageSize = 64 * 1024;

export function pageBounds(text: string, page: number, match?: { start: number; end: number }) {
  // Browser string offsets, including search offsets, are UTF-16 code units.
  const boundary = (index: number) => {
    const unit = text.charCodeAt(index);
    return unit >= 0xdc00 && unit <= 0xdfff ? index - 1 : index;
  };
  const start = boundary(page * rawPageSize);
  const next = boundary(Math.min(text.length, (page + 1) * rawPageSize));
  const end = match && match.start >= start && match.start <= next ? Math.max(next, match.end) : next;
  return { start, end };
}

// Build only while tree search is open. Each container tracks child start offsets
// plus one end marker, so navigation mounts just the page holding the match.
export function treeSearchIndex(value: unknown) {
  const children = new WeakMap<object, number[]>();
  const parts: string[] = [];
  let offset = 0;
  const append = (word: string) => {
    parts.push(word);
    offset += word.length + 1;
  };
  function visit(node: unknown) {
    if (node === null || typeof node !== "object") {
      append(String(node));
      return;
    }
    const starts: number[] = [];
    children.set(node, starts);
    const keys = Array.isArray(node) ? null : Object.keys(node);
    const length = keys ? keys.length : (node as unknown[]).length;
    for (let i = 0; i < length; i++) {
      const name = keys ? keys[i] : String(i);
      starts.push(offset);
      append(name);
      visit((node as Record<string, unknown>)[name]);
    }
    starts.push(offset);
  }
  visit(value);
  return { text: parts.join("\u0000"), children };
}

export function matchingChild(starts: number[] | undefined, offset: number): number {
  if (!starts || offset < starts[0] || offset >= starts[starts.length - 1]) return -1;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid;
  }
  return lo;
}

export async function copyResponseText(text: string) {
  const runtime = window.runtime as typeof window.runtime & { ClipboardSetText?: (text: string) => Promise<boolean> };
  if (runtime?.ClipboardSetText) {
    if (await runtime.ClipboardSetText(text) === false) throw new Error("Clipboard unavailable");
  } else {
    await navigator.clipboard.writeText(text);
  }
}

// Server and bidi histories keep the wire messages separated for the text view.
export function parseResponseTree(body: string): unknown {
  try {
    return body.includes("\n---\n")
      ? body.split("\n---\n").map(item => JSON.parse(item))
      : JSON.parse(body);
  } catch {
    return undefined;
  }
}

// Keep one offset per block, not one JS object per occurrence. SearchBar can
// report the exact total and locate any match with at most 127 local lookups.
export function indexResponseMatches(text: string, query: string) {
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const stride = 128;
  const checkpoints: number[] = [];
  let length = 0;
  if (needle) {
    for (let pos = haystack.indexOf(needle); pos !== -1; pos = haystack.indexOf(needle, pos + 1)) {
      if (length % stride === 0) checkpoints.push(pos);
      length++;
    }
  }
  return {
    length,
    get(index: number) {
      if (index < 0 || index >= length) return;
      let start = checkpoints[Math.floor(index / stride)];
      for (let i = index % stride; i > 0; i--) start = haystack.indexOf(needle, start + 1);
      return { start, end: start + needle.length };
    },
  };
}
