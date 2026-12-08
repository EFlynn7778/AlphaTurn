import { History, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { HistoryEntry } from '../app/useDocumentHistory';

interface HistoryPopoverProps<T> {
  past: HistoryEntry<T>[];
  future: HistoryEntry<T>[];
  /** Negative = undo that many steps, positive = redo. */
  onStep: (count: number) => void;
  onClose: () => void;
}

const formatTime = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Lists recorded project changes. Clicking an entry undoes or redoes everything up to it, so the
 * project returns to the state right after that change.
 */
export function HistoryPopover<T>({ past, future, onStep, onClose }: HistoryPopoverProps<T>) {
  const currentRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest' });
    currentRef.current?.focus();
  }, []);

  const rowClass =
    'w-full flex items-center justify-between gap-2 px-2 py-1 text-left rounded-xs cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-tc-amber';

  return (
    <div
      role="dialog"
      aria-label="Edit history"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
      className="absolute left-0 top-full mt-1 z-50 w-72 bg-tc-s1 border border-tc-b3 rounded-sm shadow-2xl text-xs font-mono"
    >
      <div className="flex items-center justify-between border-b border-tc-b1 px-2.5 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-tc-amber flex items-center gap-1.5">
          <History className="w-3.5 h-3.5" />
          Edit History
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
          aria-label="Close history"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <ol className="max-h-72 overflow-y-auto p-1 space-y-px">
        <li>
          <button
            type="button"
            onClick={() => onStep(-past.length)}
            disabled={past.length === 0}
            className={`${rowClass} text-tc-fg4 hover:bg-tc-s5 disabled:cursor-default disabled:hover:bg-transparent`}
          >
            <span>Opened / start of session</span>
          </button>
        </li>
        {past.map((entry, index) => {
          const isCurrent = index === past.length - 1;
          return (
            <li key={`p-${entry.at}-${index}`}>
              <button
                type="button"
                ref={isCurrent ? currentRef : undefined}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onStep(index + 1 - past.length)}
                className={`${rowClass} ${
                  isCurrent
                    ? 'bg-tc-amber/15 text-tc-amber font-semibold'
                    : 'text-tc-fg2 hover:bg-tc-s5'
                }`}
              >
                <span className="truncate">{entry.label}</span>
                <span className="text-[10px] text-tc-fg5 shrink-0">{formatTime(entry.at)}</span>
              </button>
            </li>
          );
        })}
        {future.map((entry, index) => (
          <li key={`f-${entry.at}-${index}`}>
            <button
              type="button"
              onClick={() => onStep(index + 1)}
              className={`${rowClass} text-tc-fg5 italic hover:bg-tc-s5`}
              title="Undone — click to redo up to here"
            >
              <span className="truncate">{entry.label}</span>
              <span className="text-[10px] shrink-0">{formatTime(entry.at)}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="border-t border-tc-b1 px-2.5 py-1 text-[10px] text-tc-fg5">
        Ctrl+Z undo · Ctrl+Y redo · click a step to jump to it
      </div>
    </div>
  );
}
