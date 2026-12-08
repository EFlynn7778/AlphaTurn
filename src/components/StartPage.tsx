import {
  BookOpen,
  Clock,
  FilePlus2,
  FolderOpen,
  History as HistoryIcon,
  Library,
  Play,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

export interface StartPageRecentItem {
  key: string;
  title: string;
  detail: string;
  onOpen: () => void;
}

export interface StartPageSample {
  key: string;
  name: string;
  description: string;
}

interface StartPageProps {
  logoSrc: string;
  currentTitle: string;
  recent: StartPageRecentItem[];
  recentHeading: string;
  samples: StartPageSample[];
  showAtStartup: boolean;
  onShowAtStartupChange: (value: boolean) => void;
  onClose: () => void;
  onNewBlank: () => void;
  onNewWizard: () => void;
  onOpenFile: () => void;
  onOpenLibrary: () => void;
  onOpenSample: (key: string) => void;
  onOpenHelp: () => void;
}

function ActionButton({
  icon,
  label,
  hint,
  onClick,
  accent = false,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  onClick: () => void;
  accent?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left px-3 py-2.5 rounded-sm border flex items-start gap-2.5 cursor-pointer transition-colors ${
        accent
          ? 'bg-[#f59e0b]/12 border-tc-amber/60 hover:bg-[#f59e0b]/20 hover:border-tc-amber'
          : 'bg-tc-s4 border-tc-b2 hover:bg-tc-s5 hover:border-tc-b4'
      }`}
    >
      <span className={`mt-0.5 shrink-0 ${accent ? 'text-tc-amber' : 'text-tc-fg4'}`}>{icon}</span>
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-tc-fg1">{label}</span>
        <span className="block text-[11px] text-tc-fg5 leading-snug">{hint}</span>
      </span>
    </button>
  );
}

export function StartPage(props: StartPageProps) {
  const continueRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    continueRef.current?.focus();
  }, []);

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/55 flex items-center justify-center p-6"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Start Page"
        className="w-full max-w-5xl max-h-full bg-tc-s1 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3 border-b border-tc-b2 bg-tc-s4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src={props.logoSrc} alt="AlphaTurn" className="h-10 w-auto object-contain" />
            <span className="text-xs text-tc-fg4">CNC lathe CAM workbench</span>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            className="p-1 text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
            aria-label="Close start page"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-3 gap-5 p-5">
          <section aria-labelledby="start-begin" className="space-y-2">
            <h2 id="start-begin" className="text-[11px] font-mono uppercase tracking-wider text-tc-fg5">
              Start
            </h2>
            <ActionButton
              icon={<Play className="w-4 h-4" />}
              label={`Continue “${props.currentTitle}”`}
              hint="Return to the project you were working on."
              onClick={props.onClose}
              accent
            />
            <ActionButton
              icon={<Wand2 className="w-4 h-4" />}
              label="New from Wizard…"
              hint="Answer a few questions; get stock, contours, tools and a full program."
              onClick={props.onNewWizard}
            />
            <ActionButton
              icon={<FilePlus2 className="w-4 h-4" />}
              label="New Project…"
              hint="Blank project with your stock and material."
              onClick={props.onNewBlank}
            />
            <ActionButton
              icon={<FolderOpen className="w-4 h-4" />}
              label="Open…"
              hint="Open an .atp project, DXF or STEP/IGES file."
              onClick={props.onOpenFile}
            />
            <ActionButton
              icon={<Library className="w-4 h-4" />}
              label="Project Library"
              hint="Projects saved inside AlphaTurn, plus backups."
              onClick={props.onOpenLibrary}
            />
            <ActionButton
              icon={<BookOpen className="w-4 h-4" />}
              label="Help & Getting Started"
              hint="Concepts, reference and keyboard shortcuts (F1)."
              onClick={props.onOpenHelp}
            />
          </section>

          <section aria-labelledby="start-recent" className="space-y-2 min-w-0">
            <h2 id="start-recent" className="text-[11px] font-mono uppercase tracking-wider text-tc-fg5 flex items-center gap-1.5">
              <HistoryIcon className="w-3.5 h-3.5" /> {props.recentHeading}
            </h2>
            {props.recent.length === 0 ? (
              <p className="text-xs text-tc-fg5 px-1 py-2">Nothing yet. Saved projects will appear here.</p>
            ) : (
              <ul className="space-y-1">
                {props.recent.map((item) => (
                  <li key={item.key}>
                    <button
                      type="button"
                      onClick={item.onOpen}
                      title={item.detail}
                      className="w-full text-left px-2.5 py-1.5 rounded-sm hover:bg-tc-s5 border border-transparent hover:border-tc-b2 cursor-pointer"
                    >
                      <span className="block text-xs font-medium text-tc-fg1 truncate">{item.title}</span>
                      <span className="block text-[10.5px] font-mono text-tc-fg5 truncate flex items-center gap-1">
                        <Clock className="w-3 h-3 shrink-0" /> {item.detail}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="start-samples" className="space-y-2 min-w-0">
            <h2 id="start-samples" className="text-[11px] font-mono uppercase tracking-wider text-tc-fg5">
              Sample parts
            </h2>
            <ul className="space-y-1">
              {props.samples.map((s) => (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => props.onOpenSample(s.key)}
                    title={s.description}
                    className="w-full text-left px-2.5 py-1.5 rounded-sm hover:bg-tc-s5 border border-transparent hover:border-tc-b2 cursor-pointer"
                  >
                    <span className="block text-xs font-medium text-tc-fg1 truncate">{s.name}</span>
                    <span className="block text-[10.5px] text-tc-fg5 line-clamp-2 leading-snug">{s.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="px-5 py-2 border-t border-tc-b2 bg-tc-s2 flex items-center justify-between text-xs text-tc-fg4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={props.showAtStartup}
              onChange={(e) => props.onShowAtStartupChange(e.target.checked)}
              className="accent-[#f59e0b]"
            />
            Show this page at startup
          </label>
          <span className="text-[11px] text-tc-fg5">File → Start Page reopens it.</span>
        </div>
      </div>
    </div>
  );
}

export default StartPage;
