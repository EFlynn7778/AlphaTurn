import { Keyboard, X } from 'lucide-react';
import { Fragment } from 'react';

type ShortcutRow = [label: string, keys: string, isMouse?: boolean];

const SHORTCUT_SECTIONS: { title: string; rows: ShortcutRow[] }[] = [
  {
    title: 'File',
    rows: [
      ['New Project', 'Ctrl+N'],
      ['Open Project…', 'Ctrl+O'],
      ['Save Project', 'Ctrl+S'],
      ['Save Project As…', 'Ctrl+Shift+S'],
    ],
  },
  {
    title: 'Workspaces',
    rows: [
      ['Program / Drawing / Tools / Posts', 'Ctrl+1…4'],
      ['Show This Panel', '?'],
      ['Help (context topic)', 'F1'],
    ],
  },
  {
    title: 'Simulation & DRO',
    rows: [
      ['Play / Pause Simulation', 'Space'],
      ['Step Previous / Next Move', '[ / ]'],
      ['Toggle Fanuc DRO Readout', 'H'],
    ],
  },
  {
    title: '3D & 2D Viewports',
    rows: [
      ['Metrology Probe & Caliper', 'M'],
      ['Orbit / Pan / Zoom (3D)', 'LMB / RMB / Wheel', true],
      ['Fit 2D Cross-Section', 'Double-Click', true],
    ],
  },
  {
    title: 'Program Editing',
    rows: [
      ['Undo / Redo (any edit)', 'Ctrl+Z / Y'],
      ['Select Block (Program Flow)', '↑ / ↓ / Home / End'],
      ['Move Block Up / Down', 'Alt+↑ / ↓'],
      ['Enable / Disable Block', 'Space'],
      ['Delete Block', 'Del'],
      ['Rename Block', 'Enter / F2'],
    ],
  },
];

export function ShortcutsPopover({ onClose }: { onClose: () => void }) {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute right-0 top-full mt-2 z-50 w-80 bg-tc-s1 border border-tc-b3 rounded-sm shadow-2xl p-3 text-xs font-mono space-y-2.5"
    >
      <div className="flex items-center justify-between border-b border-tc-b1 pb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-tc-amber flex items-center gap-1.5">
          <Keyboard className="w-3.5 h-3.5" />
          Shortcuts &amp; Navigation
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
          aria-label="Close shortcuts"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {SHORTCUT_SECTIONS.map((section, index) => (
        <div
          key={section.title}
          className={`space-y-1 text-[11px] ${index > 0 ? 'pt-1.5 border-t border-tc-b1' : ''}`}
        >
          <div className="text-[10px] uppercase tracking-wider text-tc-fg5">{section.title}</div>
          {section.rows.map(([label, keys, isMouse]) => (
            <Fragment key={label}>
              <div className="flex items-center justify-between text-tc-fg3">
                <span>{label}</span>
                {isMouse ? (
                  <span className="text-[10px] text-tc-fg4">{keys}</span>
                ) : (
                  <kbd className="px-1.5 py-0.5 bg-tc-s5 border border-tc-b3 rounded-xs text-[10px]">
                    {keys}
                  </kbd>
                )}
              </div>
            </Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}
