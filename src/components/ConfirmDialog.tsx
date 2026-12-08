import { AlertTriangle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Optional third choice (e.g. "Don't Save"); resolves to 'alternate'. */
  alternateLabel?: string;
  tone?: 'default' | 'danger';
}

export type ConfirmResult = 'confirm' | 'alternate' | 'cancel';

interface PendingConfirm extends ConfirmOptions {
  resolve: (result: ConfirmResult) => void;
}

/** In-app replacement for window.confirm that matches the AlphaTurn theme and supports 3 choices. */
export function useConfirmDialog() {
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<ConfirmResult>((resolve) => {
        setPending((previous) => {
          previous?.resolve('cancel');
          return { ...options, resolve };
        });
      }),
    []
  );

  const close = useCallback((result: ConfirmResult) => {
    setPending((previous) => {
      previous?.resolve(result);
      return null;
    });
  }, []);

  const dialog = pending ? <ConfirmDialog options={pending} onClose={close} /> : null;
  return { confirm, dialog };
}

function ConfirmDialog({
  options,
  onClose,
}: {
  options: ConfirmOptions;
  onClose: (result: ConfirmResult) => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose('cancel');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const danger = options.tone === 'danger';
  return (
    <div
      className="fixed inset-0 z-[200] bg-black/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose('cancel');
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="alphaturn-confirm-title"
        aria-describedby="alphaturn-confirm-message"
        className="w-full max-w-md bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl"
      >
        <div className="flex items-start gap-3 p-4">
          <AlertTriangle
            className={`w-5 h-5 shrink-0 mt-0.5 ${danger ? 'text-tc-red' : 'text-tc-amber'}`}
          />
          <div className="space-y-1.5">
            <h2 id="alphaturn-confirm-title" className="text-sm font-semibold text-tc-fg1">
              {options.title}
            </h2>
            <p
              id="alphaturn-confirm-message"
              className="text-xs text-tc-fg3 leading-relaxed whitespace-pre-line"
            >
              {options.message}
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-tc-b2 bg-tc-s3">
          {options.alternateLabel && (
            <button
              type="button"
              onClick={() => onClose('alternate')}
              className="mr-auto px-3 py-1.5 rounded-sm text-xs border border-tc-b3 bg-tc-s5 hover:bg-tc-s7 text-tc-fg2 cursor-pointer"
            >
              {options.alternateLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => onClose('cancel')}
            className="px-3 py-1.5 rounded-sm text-xs border border-tc-b3 bg-tc-s5 hover:bg-tc-s7 text-tc-fg2 cursor-pointer"
          >
            {options.cancelLabel ?? 'Cancel'}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={() => onClose('confirm')}
            className={`px-3 py-1.5 rounded-sm text-xs font-semibold cursor-pointer ${
              danger
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517]'
            }`}
          >
            {options.confirmLabel ?? 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
