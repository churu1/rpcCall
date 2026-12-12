// Bound both the largest exact comparison and total work across all gaps.
// The typed LCS table is never larger than 1 MiB.
const MATRIX_LIMIT = 256 * 1024;
const LINE_LIMIT = 100_000;
const CHUNK_SIZE = 8192;

export interface DiffRow {
  left: number;
  right: number;
  changed: boolean;
}

export function formatMetadata(entries?: {key: string; value: string}[] | null) {
  return (entries ?? []).map(entry => entry.key + ": " + JSON.stringify(entry.value)).join("\n");
}

function useChunks(text: string) {
  let start = 0;
  for (let count = 1; ; count++) {
    const end = text.indexOf("\n", start);
    if (end === -1) return text.length - start > CHUNK_SIZE;
    if (end - start > CHUNK_SIZE || count >= LINE_LIMIT) return true;
    start = end + 1;
  }
}

export function splitDiffText(text: string, chunks: boolean): string[] {
  if (!text) return [];
  if (!chunks) return text.split(/\r?\n/);
  const result: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + CHUNK_SIZE, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    result.push(text.slice(start, end));
    start = end;
  }
  return result;
}

type Anchor = [number, number];

function unique(lines: string[], start: number, end: number) {
  const index = new Map<string,number>();
  for (let i=start; i<end; i++) index.set(lines[i], index.has(lines[i]) ? -1 : i);
  return index;
}

// Patience diff: retain the longest ordered set of lines unique to both ranges.
function anchors(left: string[], right: string[], start: number, endA: number, endB: number): Anchor[] {
  const a = unique(left,start,endA);
  const b = unique(right,start,endB);
  const tails: number[] = [];
  const previous = new Int32Array(endA - start);
  for (const [line, x] of a) {
    const y = b.get(line) ?? -1;
    if (x < 0 || y < 0) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const mid = (lo+hi) >>> 1;
      if (b.get(left[tails[mid]])! < y) lo = mid + 1;
      else hi = mid;
    }
    previous[x-start] = lo ? tails[lo-1] : -1;
    tails[lo] = x;
  }
  const result: Anchor[] = [];
  for (let x=tails[tails.length-1]; x>=0; x=previous[x-start]) result.push([x,b.get(left[x])!]);
  return result.reverse();
}

export function diffText(a: string, b: string) {
  const chunks = useChunks(a) || useChunks(b);
  const left = splitDiffText(a, chunks), right = splitDiffText(b, chunks);
  const rows: DiffRow[] = [];
  let added = 0, removed = 0, approximate = false;
  let budget = 4 * MATRIX_LIMIT;
  let x = 0, y = 0;
  const pair = (i: number, j: number) => {
    const changed = i < 0 || j < 0 || left[i] !== right[j];
    rows.push({left:i, right:j, changed});
    if (changed && i >= 0) removed++;
    if (changed && j >= 0) added++;
  };
  const flush = (endA: number, endB: number) => {
    while (x < endA || y < endB) pair(x < endA ? x++ : -1, y < endB ? y++ : -1);
  };

  function gap(endA: number, endB: number) {
    while (x < endA && y < endB && left[x] === right[y]) pair(x++, y++);
    let limitA = endA, limitB = endB;
    while (x < limitA && y < limitB && left[limitA-1] === right[limitB-1]) { limitA--; limitB--; }
    const n = limitA - x, m = limitB - y;
    const cells = (n+1)*(m+1);
    if (n && m && cells <= MATRIX_LIMIT && cells <= budget) {
      budget -= cells;
      const table = new Uint32Array(cells);
      const stride = m+1;
      for (let i=n-1; i>=0; i--) {
        for (let j=m-1; j>=0; j--) {
          const p = i*stride+j;
          table[p] = left[x+i] === right[y+j] ? table[p+stride+1]+1 : Math.max(table[p+stride],table[p+1]);
        }
      }
      const startA = x, startB = y;
      for (let i=0, j=0; i<n && j<m;) {
        const p=i*stride+j;
        if (left[startA+i] === right[startB+j]) {
          flush(startA+i, startB+j);
          pair(x++,y++);
          i++; j++;
        } else if (table[p+stride] >= table[p+1]) i++;
        else j++;
      }
    } else if (n && m) {
      // No reliable anchor left. Keep all content, clearly flag positional alignment.
      approximate = true;
    }
    flush(limitA,limitB);
    while (x < endA) pair(x++,y++);
  }

  while (x < left.length && y < right.length && left[x] === right[y]) pair(x++,y++);
  let endA = left.length, endB = right.length;
  while (x < endA && y < endB && left[endA-1] === right[endB-1]) { endA--; endB--; }
  if (x < endA && y < endB && (endA-x+1)*(endB-y+1) > MATRIX_LIMIT) {
    for (const [i,j] of anchors(left,right,x,endA,endB)) {
      gap(i,j);
      pair(x++,y++);
    }
  }
  gap(endA,endB);
  while (x < left.length) pair(x++,y++);
  return {left, right, rows, added, removed, approximate, chunks};
}
