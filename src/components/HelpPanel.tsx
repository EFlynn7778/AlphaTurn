import { BookOpen, Search, X } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getHelpTopics, topicText, type HelpBlock } from '../app/helpContent';

/** Renders the README inline subset: **bold**, `code` and [label](url). */
function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(
        <strong key={key++} className="font-semibold text-tc-fg1">
          {m[1]}
        </strong>
      );
    } else if (m[2] !== undefined) {
      out.push(
        <code key={key++} className="px-1 py-px bg-tc-s5 border border-tc-b2 rounded-xs font-mono text-[11px] text-tc-amber">
          {m[2]}
        </code>
      );
    } else {
      out.push(
        <a
          key={key++}
          href={m[4]}
          target="_blank"
          rel="noreferrer"
          className="text-tc-sky hover:text-tc-sky-hi underline"
        >
          {m[3]}
        </a>
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function HelpBlockView({ block }: { block: HelpBlock }) {
  if (block.kind === 'h') {
    return <h3 className="text-[13px] font-semibold text-tc-fg1 pt-2">{block.text}</h3>;
  }
  if (block.kind === 'ul') {
    return (
      <ul className="list-disc pl-5 space-y-1">
        {block.items.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </ul>
    );
  }
  return <p>{renderInline(block.text)}</p>;
}

export function HelpPanel({
  initialTopicId,
  onClose,
}: {
  initialTopicId?: string | null;
  onClose: () => void;
}) {
  const topics = useMemo(() => getHelpTopics(), []);
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string>(
    () => topics.find((t) => t.id === initialTopicId)?.id ?? topics[0].id
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const next = topics.find((t) => t.id === initialTopicId);
    if (next) setActiveId(next.id);
  }, [initialTopicId, topics]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [activeId]);

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return topics;
    return topics.filter((t) => {
      const hay = topicText(t).toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [query, topics]);

  const active = topics.find((t) => t.id === activeId) ?? topics[0];
  const groups = [...new Set(filtered.map((t) => t.group))];

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/50 flex items-center justify-center p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AlphaTurn Help"
        className="w-full max-w-5xl h-full max-h-[760px] bg-tc-s1 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden select-text"
      >
        <div className="h-10 shrink-0 px-3 border-b border-tc-b2 bg-tc-s4 flex items-center justify-between gap-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-tc-amber flex items-center gap-1.5">
            <BookOpen className="w-4 h-4" /> AlphaTurn Help
          </span>
          <div className="flex-1 max-w-sm relative">
            <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-tc-fg5" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filtered[0]) setActiveId(filtered[0].id);
              }}
              placeholder="Search help…"
              aria-label="Search help"
              className="w-full bg-tc-s1 border border-tc-b2 focus:border-tc-amber focus:outline-none rounded-sm pl-7 pr-2 py-1 text-xs text-tc-fg1"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
            aria-label="Close help"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 flex min-h-0">
          <nav aria-label="Help topics" className="w-64 shrink-0 border-r border-tc-b2 bg-tc-s2 overflow-y-auto py-2">
            {groups.map((group) => (
              <Fragment key={group}>
                <div className="px-3 pt-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-tc-fg5">
                  {group}
                </div>
                {filtered
                  .filter((t) => t.group === group)
                  .map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveId(t.id)}
                      aria-current={t.id === active.id ? 'page' : undefined}
                      className={`w-full text-left px-3 py-1 text-xs cursor-pointer truncate ${
                        t.id === active.id
                          ? 'bg-tc-s6b text-tc-amber border-l-2 border-l-tc-amber'
                          : 'text-tc-fg3 hover:bg-tc-s5 hover:text-tc-fg1'
                      }`}
                    >
                      {t.title}
                    </button>
                  ))}
              </Fragment>
            ))}
            {filtered.length === 0 && (
              <div className="px-3 py-2 text-xs text-tc-fg5">No topics match “{query}”.</div>
            )}
          </nav>
          <div ref={contentRef} className="flex-1 overflow-y-auto px-6 py-4">
            <div className="text-[10px] font-mono uppercase tracking-wider text-tc-fg5">{active.group}</div>
            <h2 className="text-lg font-semibold text-tc-fg1 mb-3">{active.title}</h2>
            <div className="space-y-2.5 text-[12.5px] leading-relaxed text-tc-fg3 max-w-3xl">
              {active.blocks.map((block, i) => (
                <HelpBlockView key={i} block={block} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default HelpPanel;
