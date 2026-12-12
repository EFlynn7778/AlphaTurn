import { useEffect, useRef, useState } from 'react';
import { EditorState, type Range } from '@codemirror/state';
import {
  Decoration, EditorView, ViewPlugin, drawSelection, highlightActiveLine,
  highlightActiveLineGutter, hoverTooltip, keymap, lineNumbers,
  type DecorationSet, type ViewUpdate,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands';
import {
  acceptCompletion, autocompletion, completionKeymap, startCompletion,
  type CompletionContext,
} from '@codemirror/autocomplete';
import { openSearchPanel, searchKeymap } from '@codemirror/search';
import type { ControllerDialect } from '../types/cam';
import {
  cycleWords, ncCompletionCodes, ncCycleCode, ncTokenClass,
  replaceCycleWord, tokenizeNcLine,
} from '../utils/gcodeEditing';
import { getGcodeWordTooltip, renderSyntaxHighlightedGcode } from './BottomGcodeDock';

function highlightedRanges(view: EditorView): DecorationSet {
  const marks: Range<Decoration>[] = [];
  let lastLine = 0;
  for (const range of view.visibleRanges) {
    for (let pos = range.from; pos <= range.to;) {
      const line = view.state.doc.lineAt(pos);
      if (line.number === lastLine) { pos = line.to + 1; continue; }
      lastLine = line.number;
      for (const token of tokenizeNcLine(line.text)) {
        marks.push(Decoration.mark({
          class: ncTokenClass(token),
        }).range(line.from + token.from, line.from + token.to));
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(marks, true);
}

function ncCompletions(dialect: ControllerDialect) {
  const codes = ncCompletionCodes(dialect).map((code) => ({
    label: code.label, info: code.detail, type: 'keyword',
  }));
  return (context: CompletionContext) => {
    const line = context.state.doc.lineAt(context.pos);
    const offset = context.pos - line.from;
    if (tokenizeNcLine(line.text).some((token) =>
      token.kind === 'comment' && token.from < offset && token.to >= offset
    )) return null;
    const prefix = context.matchBefore(/[A-Za-z][\d.]*$/);
    if (!prefix && !context.explicit) return null;
    const cycle = ncCycleCode(line.text, dialect);
    const parameters = cycle ? 'XZUWRPQFIKJDHL'.split('').map((letter) => ({
      label: letter,
      info: getGcodeWordTooltip(line.text, `${letter}0`, dialect)?.replace(`${letter}0: `, ''),
      type: 'variable',
    })) : [];
    return {
      from: prefix?.from ?? context.pos,
      options: [...codes, ...parameters],
      validFor: /^[A-Za-z][\d.]*$/,
    };
  };
}

const editorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--tc-fg3)', backgroundColor: 'var(--tc-s0)', fontSize: '12px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)', lineHeight: '1.8' },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--tc-fg1)' },
  '.cm-line': { padding: '0 12px' },
  '.cm-gutters': { backgroundColor: 'var(--tc-s1)', color: 'var(--tc-fg5)', borderColor: 'var(--tc-b2)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '44px', padding: '0 8px' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--tc-amber) 12%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--tc-s5)', color: 'var(--tc-amber)' },
  '.cm-cursor': { borderLeftColor: 'var(--tc-fg1)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--tc-sky) 30%, transparent)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--tc-s3)', color: 'var(--tc-fg1)', border: '1px solid var(--tc-b3)',
    borderRadius: '3px', maxWidth: '460px',
  },
  '.cm-tooltip-hover': { padding: '8px 10px', fontFamily: 'var(--font-sans)', fontSize: '12px', lineHeight: '1.5' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--tc-s6)', color: 'var(--tc-sky)' },
  '.cm-completionInfo': { padding: '8px', whiteSpace: 'normal', fontFamily: 'var(--font-sans)' },
  '.cm-panels': { backgroundColor: 'var(--tc-s3)', color: 'var(--tc-fg1)' },
  '.cm-textfield': { backgroundColor: 'var(--tc-s0)', color: 'var(--tc-fg1)', border: '1px solid var(--tc-b3)' },
  '.cm-button': { background: 'var(--tc-s5)', color: 'var(--tc-fg1)', border: '1px solid var(--tc-b3)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--tc-amber) 25%, transparent)' },
});

interface Props {
  value: string;
  dialect: ControllerDialect;
  onChange: (value: string) => void;
}

export function GcodeEditor({ value, dialect, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;
  const [selectedLine, setSelectedLine] = useState(1);
  const [cyclePanelOpen, setCyclePanelOpen] = useState(true);

  useEffect(() => {
    if (!host.current) return;
    const highlighting = ViewPlugin.fromClass(class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = highlightedRanges(view); }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) this.decorations = highlightedRanges(update.view);
      }
    }, { decorations: (plugin) => plugin.decorations });
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: valueRef.current,
        extensions: [
          editorTheme,
          lineNumbers({ formatNumber: (number) => String(number).padStart(3, '0') }),
          highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), history(),
          highlighting,
          hoverTooltip((view, position) => {
            const line = view.state.doc.lineAt(position);
            const token = tokenizeNcLine(line.text).find((token) =>
              token.kind === 'word' && line.from + token.from <= position && line.from + token.to > position
            );
            const help = token && getGcodeWordTooltip(line.text, token.text, dialect);
            if (!token || !help) return null;
            return {
              pos: line.from + token.from, end: line.from + token.to, above: true,
              create() {
                const dom = document.createElement('div');
                dom.textContent = help;
                return { dom };
              },
            };
          }, { hoverTime: 300 }),
          autocompletion({ override: [ncCompletions(dialect)] }),
          keymap.of([
            { key: 'Tab', run: acceptCompletion },
            ...completionKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap,
          ]),
          EditorView.contentAttributes.of({ 'aria-label': 'G-code editor', 'aria-multiline': 'true', spellcheck: 'false' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
            if (update.docChanged || update.selectionSet) {
              setSelectedLine(update.state.doc.lineAt(update.state.selection.main.head).number);
            }
          }),
        ],
      }),
    });
    editor.current = view;
    view.focus();
    return () => { editor.current = null; view.destroy(); };
  }, [dialect]);

  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [value]);

  const lines = value.split('\n');
  const lineNumber = Math.min(selectedLine, lines.length);
  const line = lines[lineNumber - 1] ?? '';
  const cycleCode = ncCycleCode(line, dialect);
  const cycleBlockLines = [lineNumber - 1, lineNumber, lineNumber + 1].filter((number) =>
    number >= 1 && number <= lines.length && ncCycleCode(lines[number - 1], dialect) === cycleCode
  );
  const focusLine = (number: number) => {
    const view = editor.current;
    if (!view) return;
    view.dispatch({ selection: { anchor: view.state.doc.line(number).from }, scrollIntoView: true });
    view.focus();
  };
  const command = (run: (view: EditorView) => boolean) => {
    if (editor.current) { editor.current.focus(); run(editor.current); }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-tc-b2 bg-tc-s3 px-3 py-2 text-xs text-tc-fg2">
        <button type="button" onClick={() => command(undo)} className="hover:text-tc-amber">Undo</button>
        <button type="button" onClick={() => command(redo)} className="hover:text-tc-amber">Redo</button>
        <button type="button" onClick={() => command(openSearchPanel)} className="hover:text-tc-amber">Find / Replace</button>
        <button type="button" onClick={() => command(startCompletion)} className="hover:text-tc-amber">Complete code</button>
        <button type="button" aria-pressed={cyclePanelOpen} onClick={() => setCyclePanelOpen((open) => !open)} className="hover:text-tc-amber">Cycle assistant</button>
        <span className="ml-auto text-tc-fg4">Ln {lineNumber} / {lines.length} · {dialect} · Ctrl+Space: complete · Tab: accept</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div ref={host} className="min-w-0 flex-1 overflow-hidden" />
        {cyclePanelOpen && (
          <aside aria-label="Canned cycle assistant" className="w-72 shrink-0 overflow-y-auto border-l border-tc-b2 bg-tc-s2 p-3 text-xs text-tc-fg2 max-md:w-56">
            <h3 className="mb-2 font-semibold text-tc-amber">Canned cycle assistant</h3>
            <p className="mb-3 text-tc-fg4">Place the cursor on a cycle block to edit its existing parameters. Values stay in the program&apos;s units and controller format; no automatic conversion.</p>
            {cycleCode ? (
              <>
                <p className="mb-2">{getGcodeWordTooltip(line, cycleCode, dialect)}</p>
                <div className="mb-3 space-y-1">
                  {cycleBlockLines.map((number) => (
                    <button key={number} type="button" onClick={() => focusLine(number)} className={`block w-full overflow-x-auto rounded-xs border p-1.5 text-left font-mono whitespace-pre ${number === lineNumber ? 'border-tc-amber/60 bg-tc-s5' : 'border-tc-b2'}`}>
                      <span className="mr-2 text-tc-fg5">{String(number).padStart(3, '0')}</span>
                      {renderSyntaxHighlightedGcode(lines[number - 1], false, dialect)}
                    </button>
                  ))}
                </div>
                <CycleParameters key={`${lineNumber}:${line}`} line={line} dialect={dialect} onApply={(updated) => {
                  const view = editor.current;
                  if (!view) return;
                  const target = view.state.doc.line(lineNumber);
                  view.dispatch({
                    changes: { from: target.from, to: target.to, insert: updated },
                    selection: { anchor: target.from },
                    userEvent: 'input',
                  });
                  view.focus();
                }} />
              </>
            ) : <p className="text-tc-fg4">Select a G70–G76, G81–G84, or supported lathe G90/G92/G94 block. Related adjacent cycle blocks appear together.</p>}
          </aside>
        )}
      </div>
    </div>
  );
}

function CycleParameters({ line, dialect, onApply }: {
  line: string; dialect: ControllerDialect; onApply: (line: string) => void;
}) {
  const words = cycleWords(line);
  const [values, setValues] = useState(() => words.map((word) => word.value));
  const [error, setError] = useState<string | null>(null);
  const fanucPacked = ['FANUC_0I', 'FANUC_0T'].includes(dialect) &&
    ncCycleCode(line, dialect) === 'G76' && !words.some((word) => ['X', 'Z'].includes(word.letter));
  const packedIndex = fanucPacked ? words.findIndex((word) => word.letter === 'P') : -1;
  const packed = packedIndex >= 0 && /^\d{1,6}$/.test(values[packedIndex]) ? values[packedIndex].padStart(6, '0') : null;
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      try {
        let updated = line;
        for (let index = words.length - 1; index >= 0; index--) {
          updated = replaceCycleWord(updated, words[index], values[index]);
        }
        onApply(updated);
        setError(null);
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
      }
    }} className="space-y-3">
      {words.map((word, index) => {
        const help = getGcodeWordTooltip(line, `${word.letter}${word.value}`, dialect);
        return (
          <label key={word.from} className="block">
            <span className="mb-1 block font-mono font-semibold text-tc-sky">{word.letter}</span>
            <input aria-label={`Cycle parameter ${word.letter}`} value={values[index]} onChange={(event) => setValues((previous) => previous.map((value, i) => i === index ? event.target.value : value))} className="w-full rounded-xs border border-tc-b3 bg-tc-s0 px-2 py-1 font-mono text-tc-fg1" />
            <span className="mt-1 block text-[11px] text-tc-fg4">{help}</span>
          </label>
        );
      })}
      {packed && (
        <fieldset key={packed} className="space-y-2 border border-tc-b3 p-2">
          <legend className="text-tc-amber">G76 packed P word</legend>
          {['Finish passes (00-99)', 'Chamfer (00-99, tenths of lead)', 'Tool-tip angle (00/29/30/55/60/80)'].map((label, index) => (
            <label key={label} className="block">
              <span className="mb-1 block text-[11px]">{label}</span>
              <input aria-label={label} defaultValue={packed.slice(index * 2, index * 2 + 2)} required pattern={index === 2 ? '(00|29|30|55|60|80)' : '[0-9]{1,2}'} maxLength={2} inputMode="numeric" onBlur={(event) => {
                if (!/^\d{1,2}$/.test(event.target.value)) return;
                const replacement = event.target.value.padStart(2, '0');
                setValues((previous) => previous.map((value, i) =>
                  i === packedIndex ? packed.slice(0, index * 2) + replacement + packed.slice(index * 2 + 2) : value
                ));
              }} className="w-full border border-tc-b3 bg-tc-s0 px-2 py-1 font-mono text-tc-fg1" />
            </label>
          ))}
        </fieldset>
      )}
      {error && <p role="alert" className="text-tc-red">{error}</p>}
      <button type="submit" disabled={words.length === 0} className="w-full rounded-xs border border-tc-amber/60 bg-tc-amber/15 px-2 py-1.5 text-tc-amber disabled:opacity-40">Update cycle block</button>
      <p className="text-[11px] text-tc-fg4">Only this block is changed; contour references and adjacent blocks are not renumbered. Review the result before applying the program.</p>
    </form>
  );
}
