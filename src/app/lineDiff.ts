export type DiffOp = 'same' | 'add' | 'del';

export interface DiffLine {
  op: DiffOp;
  text: string;
  /** 1-based line number in the old text (same/del). */
  oldNo?: number;
  /** 1-based line number in the new text (same/add). */
  newNo?: number;
}

export interface LineDiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
}

export interface LineDiffOptions {
  /** Lines matching this predicate compare as equal regardless of content (e.g. a DATE comment). */
  ignore?: (line: string) => boolean;
}

/**
 * Myers O(ND) line diff. Common prefix/suffix are trimmed first so the typical
 * "one parameter changed" regeneration diff stays cheap even for long programs.
 */
export function diffLines(
  oldLines: readonly string[],
  newLines: readonly string[],
  options: LineDiffOptions = {}
): LineDiffResult {
  const ignore = options.ignore;
  const eq = (a: string, b: string) => a === b || (!!ignore && ignore(a) && ignore(b));

  let start = 0;
  while (start < oldLines.length && start < newLines.length && eq(oldLines[start], newLines[start])) {
    start++;
  }
  let endOld = oldLines.length;
  let endNew = newLines.length;
  while (endOld > start && endNew > start && eq(oldLines[endOld - 1], newLines[endNew - 1])) {
    endOld--;
    endNew--;
  }

  const a = oldLines.slice(start, endOld);
  const b = newLines.slice(start, endNew);
  const middle = myers(a, b, eq);

  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) {
    out.push({ op: 'same', text: newLines[i], oldNo: i + 1, newNo: i + 1 });
  }
  let oi = start;
  let ni = start;
  let added = 0;
  let removed = 0;
  for (const op of middle) {
    if (op === 'same') {
      out.push({ op, text: newLines[ni], oldNo: ++oi, newNo: ++ni });
    } else if (op === 'del') {
      out.push({ op, text: oldLines[oi], oldNo: ++oi });
      removed++;
    } else {
      out.push({ op, text: newLines[ni], newNo: ++ni });
      added++;
    }
  }
  for (let k = 0; oi + k < oldLines.length; k++) {
    out.push({ op: 'same', text: newLines[ni + k], oldNo: oi + k + 1, newNo: ni + k + 1 });
  }
  return { lines: out, added, removed };
}

/** Beyond this many line edits the programs are effectively unrelated; report a full replace. */
const MAX_EDIT_DISTANCE = 4000;

function myers(
  a: readonly string[],
  b: readonly string[],
  eq: (x: string, y: string) => boolean
): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return new Array<DiffOp>(m).fill('add');
  if (m === 0) return new Array<DiffOp>(n).fill('del');

  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // Each trace entry keeps only the diagonals reachable at that depth (k in [-d-1, d+1]),
  // so memory is O(D^2) instead of O(D * (N + M)).
  const trace: Int32Array[] = [];
  let solved = false;

  outer: for (let d = 0; d <= max; d++) {
    if (d > MAX_EDIT_DISTANCE) break;
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && eq(a[x], b[y])) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        solved = true;
        break outer;
      }
    }
  }
  if (!solved) {
    return [...new Array<DiffOp>(n).fill('del'), ...new Array<DiffOp>(m).fill('add')];
  }

  const ops: DiffOp[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const vPrev = trace[d];
    const at = (kk: number) => vPrev[kk + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push('same');
      x--;
      y--;
    }
    if (x === prevX) {
      ops.push('add');
      y--;
    } else {
      ops.push('del');
      x--;
    }
  }
  while (x > 0 && y > 0) {
    ops.push('same');
    x--;
    y--;
  }
  return ops.reverse();
}
