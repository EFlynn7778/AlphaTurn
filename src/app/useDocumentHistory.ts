import { useCallback, useEffect, useRef, useState } from 'react';

export interface HistoryEntry<T> {
  /** Document state on the far side of this step (before it for undo, after it for redo). */
  doc: T;
  label: string;
  at: number;
}

export interface DocumentHistory<T> {
  past: HistoryEntry<T>[];
  future: HistoryEntry<T>[];
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  /** Undo (negative) or redo (positive) several steps at once. */
  step: (count: number) => void;
  /** Forget all history, e.g. after opening a different project. */
  reset: () => void;
  /** Force the next change to start a new history entry instead of merging. */
  markBoundary: () => void;
}

export interface DocumentHistoryOptions<T> {
  /** Returns a short description of the change from `prev` to `next`. */
  describe: (prev: T, next: T) => string;
  /** Applies a document from history to the live state. */
  apply: (doc: T) => void;
  /** Consecutive changes with the same label within this window merge into one entry. */
  mergeWindowMs?: number;
  /** When true, changes with the same label always merge (e.g. while sketching). */
  mergeAll?: boolean;
  limit?: number;
  /** Changes during this initial period (state normalisation on load) are not recorded. */
  settleMs?: number;
}

export function docsEqual<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as Array<keyof T>;
  return keys.every((key) => Object.is(a[key], b[key]));
}

/** Pure history operations, exported for tests. */
export function pushHistory<T>(
  past: HistoryEntry<T>[],
  previousDoc: T,
  label: string,
  at: number,
  merge: boolean,
  limit: number
): HistoryEntry<T>[] {
  if (merge && past.length > 0) return past;
  const next = [...past, { doc: previousDoc, label, at }];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function stepHistory<T>(
  past: HistoryEntry<T>[],
  future: HistoryEntry<T>[],
  current: T,
  count: number
): { past: HistoryEntry<T>[]; future: HistoryEntry<T>[]; doc: T } | null {
  let nextPast = past;
  let nextFuture = future;
  let doc = current;
  if (count < 0) {
    const steps = Math.min(-count, past.length);
    if (steps === 0) return null;
    for (let i = 0; i < steps; i += 1) {
      const top = nextPast[nextPast.length - 1];
      nextPast = nextPast.slice(0, -1);
      nextFuture = [{ doc, label: top.label, at: top.at }, ...nextFuture];
      doc = top.doc;
    }
  } else {
    const steps = Math.min(count, future.length);
    if (steps === 0) return null;
    for (let i = 0; i < steps; i += 1) {
      const head = nextFuture[0];
      nextFuture = nextFuture.slice(1);
      nextPast = [...nextPast, { doc, label: head.label, at: head.at }];
      doc = head.doc;
    }
  }
  return { past: nextPast, future: nextFuture, doc };
}

/**
 * Snapshot-based undo history for the whole project document. Every change to `doc` is
 * recorded automatically; rapid edits of the same kind (typing in a field, dragging) merge into
 * a single entry. State objects are treated as immutable, so snapshots are shared references.
 */
export function useDocumentHistory<T extends object>(
  doc: T,
  options: DocumentHistoryOptions<T>
): DocumentHistory<T> {
  const { mergeWindowMs = 800, limit = 100, settleMs = 1500 } = options;
  const [past, setPast] = useState<HistoryEntry<T>[]>([]);
  const [future, setFuture] = useState<HistoryEntry<T>[]>([]);
  const committedRef = useRef(doc);
  const applyingRef = useRef<T | null>(null);
  const lastChangeRef = useRef({ label: '', at: 0 });
  const boundaryRef = useRef(false);
  const settleUntilRef = useRef(Number.POSITIVE_INFINITY);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const stateRef = useRef({ past, future });
  stateRef.current = { past, future };

  // Ignore the burst of state changes while the app restores its draft on mount.
  useEffect(() => {
    settleUntilRef.current = Date.now() + settleMs;
  }, [settleMs]);

  useEffect(() => {
    const committed = committedRef.current;
    if (docsEqual(committed, doc)) return;
    committedRef.current = doc;

    const applying = applyingRef.current;
    if (applying) {
      if (docsEqual(applying, doc)) applyingRef.current = null;
      return;
    }
    const now = Date.now();
    if (now < settleUntilRef.current) return;

    const label = optionsRef.current.describe(committed, doc);
    const last = lastChangeRef.current;
    const merge =
      !boundaryRef.current &&
      label === last.label &&
      (Boolean(optionsRef.current.mergeAll) || now - last.at < mergeWindowMs);
    boundaryRef.current = false;
    lastChangeRef.current = { label, at: now };
    setPast((prev) => pushHistory(prev, committed, label, now, merge, limit));
    if (!merge || stateRef.current.future.length > 0) setFuture([]);
  }, [doc, limit, mergeWindowMs]);

  const step = useCallback((count: number) => {
    const { past: currentPast, future: currentFuture } = stateRef.current;
    const result = stepHistory(currentPast, currentFuture, committedRef.current, count);
    if (!result) return;
    setPast(result.past);
    setFuture(result.future);
    applyingRef.current = result.doc;
    boundaryRef.current = true;
    lastChangeRef.current = { label: '', at: 0 };
    optionsRef.current.apply(result.doc);
  }, []);

  const reset = useCallback(() => {
    applyingRef.current = null;
    setPast([]);
    setFuture([]);
    boundaryRef.current = true;
    // The next render carries the newly loaded document; adopt it without recording.
    settleUntilRef.current = Date.now() + 300;
  }, []);

  const markBoundary = useCallback(() => {
    boundaryRef.current = true;
  }, []);

  return {
    past,
    future,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo: () => step(-1),
    redo: () => step(1),
    step,
    reset,
    markBoundary,
  };
}
