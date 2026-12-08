import React, { forwardRef, useRef, useState } from 'react';

export interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'
  > {
  value: number;
  onChangeValue: (val: number) => void;
  /** Optional display multiplier (e.g. 1/25.4 to display mm values in inches). */
  scale?: number;
  /** Optional rounding decimals for displaying scaled values. */
  displayDecimals?: number;
}

const PLAIN_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const ALLOWED_EXPR_DRAFT_RE = /^[0-9+\-*/().\s]*$/;

/**
 * Safe recursive-descent evaluator for desktop shop-math expressions
 * (e.g. "50/2", "1.25*25.4", "(48 - 3.5) / 2") without using eval/Function.
 */
function evaluateMathExpression(expr: string): number | null {
  const s = expr.replace(/\s+/g, '');
  if (!s || !/^[0-9+\-*/().]+$/.test(s)) return null;
  let pos = 0;

  const parseExpression = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
      const op = s[pos++];
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/' && Math.abs(right) < 1e-12) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parseFactor = (): number | null => {
    if (pos >= s.length) return null;
    if (s[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (s[pos] === '-') {
      pos++;
      const inner = parseFactor();
      return inner === null ? null : -inner;
    }
    if (s[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (val === null || s[pos] !== ')') return null;
      pos++;
      return val;
    }
    const start = pos;
    let hasDot = false;
    while (pos < s.length && ((s[pos] >= '0' && s[pos] <= '9') || s[pos] === '.')) {
      if (s[pos] === '.') {
        if (hasDot) return null;
        hasDot = true;
      }
      pos++;
    }
    if (pos === start) return null;
    const numStr = s.slice(start, pos);
    if (numStr === '.') return null;
    const n = Number(numStr);
    return Number.isFinite(n) ? n : null;
  };

  const result = parseExpression();
  if (result === null || pos !== s.length || !Number.isFinite(result)) return null;
  return result;
}

export const NumericInput = forwardRef<HTMLInputElement, NumericInputProps>(
  function NumericInput(
    {
      value,
      onChangeValue,
      scale = 1,
      displayDecimals,
      onFocus,
      onBlur,
      onKeyDown,
      title,
      ...rest
    },
    forwardedRef
  ) {
    const innerRef = useRef<HTMLInputElement | null>(null);
    const setRefs = (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    };

    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const formatValue = (v: number) => {
      if (!Number.isFinite(v)) return '';
      const scaled = v * safeScale;
      const decimals =
        displayDecimals !== undefined ? displayDecimals : safeScale !== 1 ? 4 : 4;
      const rounded = Number(scaled.toFixed(decimals));
      return String(Object.is(rounded, -0) ? 0 : rounded);
    };

    const [isFocused, setIsFocused] = useState(false);
    const [draft, setDraft] = useState(() => formatValue(value));

    const toCanonical = (displayVal: number) => {
      const raw = displayVal / safeScale;
      const rounded = Number(raw.toFixed(6));
      return Object.is(rounded, -0) ? 0 : rounded;
    };

    const commitDraftExpression = (rawStr: string): boolean => {
      const trimmed = rawStr.trim();
      if (!trimmed) return false;
      const evaluated = evaluateMathExpression(trimmed);
      if (evaluated !== null && Number.isFinite(evaluated)) {
        const canonical = toCanonical(evaluated);
        onChangeValue(canonical);
        const decimals =
          displayDecimals !== undefined ? displayDecimals : safeScale !== 1 ? 4 : 4;
        const cleanDisp = Number(evaluated.toFixed(decimals));
        setDraft(String(Object.is(cleanDisp, -0) ? 0 : cleanDisp));
        return true;
      }
      return false;
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      if (!ALLOWED_EXPR_DRAFT_RE.test(raw)) return;
      setDraft(raw);

      const trimmed = raw.trim();
      if (PLAIN_NUMBER_RE.test(trimmed)) {
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) {
          onChangeValue(toCanonical(parsed));
        }
      }
    };

    const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      setIsFocused(true);
      const formatted = formatValue(value);
      setDraft(formatted);
      requestAnimationFrame(() => {
        innerRef.current?.select();
      });
      onFocus?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      setIsFocused(false);
      if (!commitDraftExpression(draft)) {
        setDraft(formatValue(value));
      }
      onBlur?.(e);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        if (commitDraftExpression(draft)) {
          requestAnimationFrame(() => {
            innerRef.current?.select();
          });
        }
      } else if (e.key === 'Escape') {
        setDraft(formatValue(value));
        innerRef.current?.blur();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const evaluated = evaluateMathExpression(draft);
        const fallbackDisplay = Number.isFinite(value) ? value * safeScale : 0;
        const base = evaluated !== null ? evaluated : fallbackDisplay;
        const stepSize =
          safeScale !== 1
            ? e.altKey
              ? 0.001
              : e.shiftKey
              ? 0.01
              : 0.05
            : e.altKey
            ? 0.01
            : e.shiftKey
            ? 0.1
            : 1;
        const delta = (e.key === 'ArrowUp' ? 1 : -1) * stepSize;
        const nextDisplay = Number((base + delta).toFixed(safeScale !== 1 ? 4 : 6));
        setDraft(String(nextDisplay));
        onChangeValue(toCanonical(nextDisplay));
      }
      onKeyDown?.(e);
    };

    const resolvedTitle =
      title || 'Supports inline math (e.g. 50/2, 25.4*1.5) · ↑/↓ step (Shift=0.1, Alt=0.01)';

    return (
      <input
        {...rest}
        ref={setRefs}
        type="text"
        title={resolvedTitle}
        value={isFocused ? draft : formatValue(value)}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
    );
  }
);
