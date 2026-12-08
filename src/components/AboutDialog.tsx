import { Copy, Download, FolderOpen, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import alphaTurnLogo from '../assets/AlphaTurn.png';
import type { DesktopAppInfo } from '../types/desktop';

const THIRD_PARTY_NOTICES: { name: string; license: string }[] = [
  { name: 'Electron', license: 'MIT' },
  { name: 'React', license: 'MIT' },
  { name: 'three.js', license: 'MIT' },
  { name: 'occt-import-js / Open CASCADE Technology', license: 'LGPL-2.1' },
  { name: 'jsPDF', license: 'MIT' },
  { name: 'serialport', license: 'MIT' },
  { name: 'Lucide icons', license: 'ISC' },
  { name: 'Tailwind CSS', license: 'MIT' },
  { name: 'Outfit, Plus Jakarta Sans, JetBrains Mono fonts', license: 'SIL OFL 1.1' },
];

export function AboutDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [info, setInfo] = useState<DesktopAppInfo | null>(null);
  const desktop = typeof window !== 'undefined' ? window.alphaTurnDesktop : undefined;

  useEffect(() => {
    if (!isOpen || !desktop) return;
    let active = true;
    desktop
      .getAppInfo()
      .then((next) => active && setInfo(next))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isOpen, desktop]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const buildDate = new Date(__BUILD_DATE__);
  const rows: [string, string][] = [
    ['Version', __APP_VERSION__],
    [
      'Build date',
      Number.isNaN(buildDate.getTime()) ? __BUILD_DATE__ : buildDate.toLocaleDateString(),
    ],
    ...(info
      ? ([
          ['Electron', info.electron],
          ['Chromium', info.chrome],
          ['Node.js', info.node],
          ['Platform', info.platform],
        ] as [string, string][])
      : ([['Runtime', 'Web browser']] as [string, string][])),
  ];

  const copyDiagnostics = () => {
    const text = [
      `AlphaTurn ${__APP_VERSION__} (built ${__BUILD_DATE__})`,
      ...rows.slice(2).map(([label, value]) => `${label}: ${value}`),
      `User agent: ${navigator.userAgent}`,
    ].join('\n');
    void navigator.clipboard?.writeText(text);
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-black/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="About AlphaTurn"
        className="w-full max-w-lg bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl flex flex-col max-h-[88vh] overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-tc-b2 bg-tc-s3">
          <span className="text-xs font-semibold uppercase tracking-wider text-tc-fg2">
            About AlphaTurn
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          <div className="flex flex-col items-center gap-2 text-center">
            <img src={alphaTurnLogo} alt="AlphaTurn" className="h-14 w-auto object-contain" />
            <p className="text-xs text-tc-fg3">2-axis CNC lathe CAM workstation</p>
          </div>

          <table className="w-full text-xs font-mono">
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label} className="border-b border-tc-b1 last:border-0">
                  <td className="py-1 pr-3 text-tc-fg4 whitespace-nowrap">{label}</td>
                  <td className="py-1 text-tc-fg1 select-text break-all">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="text-[11px] leading-relaxed text-tc-fg3 bg-tc-s2 border border-tc-amber/30 rounded-sm p-2.5">
            <strong className="text-tc-amber">Safety notice.</strong> Generated NC programs are
            provided without warranty. Always verify toolpaths, offsets, work coordinates and
            clearances, and prove out new programs with single-block and reduced rapids before
            running production.
          </div>

          <div className="space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-tc-fg5">
              Third-party software
            </div>
            <ul className="text-[11px] text-tc-fg3 space-y-0.5">
              {THIRD_PARTY_NOTICES.map((notice) => (
                <li key={notice.name} className="flex justify-between gap-3">
                  <span>{notice.name}</span>
                  <span className="font-mono text-tc-fg4">{notice.license}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-tc-b2 bg-tc-s3">
          <button
            type="button"
            onClick={copyDiagnostics}
            className="mr-auto px-3 py-1.5 rounded-sm text-xs border border-tc-b3 bg-tc-s5 hover:bg-tc-s7 text-tc-fg2 cursor-pointer flex items-center gap-1.5"
            title="Copy version information for a bug report"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy diagnostics
          </button>
          {desktop && (
            <button
              type="button"
              onClick={() => void desktop.checkForUpdates()}
              className="px-3 py-1.5 rounded-sm text-xs border border-tc-b3 bg-tc-s5 hover:bg-tc-s7 text-tc-fg2 cursor-pointer flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Check for updates
            </button>
          )}
          {desktop && (
            <button
              type="button"
              onClick={() => void desktop.openDataFolder()}
              className="px-3 py-1.5 rounded-sm text-xs border border-tc-b3 bg-tc-s5 hover:bg-tc-s7 text-tc-fg2 cursor-pointer flex items-center gap-1.5"
              title={info?.userDataPath}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Open data folder
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-sm text-xs font-semibold bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
