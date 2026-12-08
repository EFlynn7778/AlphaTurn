import { ChevronDown, Download, FileSpreadsheet, Link2, RefreshCw, Unlink, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  mergeToolLibraries,
  parseToolLibraryJson,
  parseToolsCsv,
  serializeToolLibraryJson,
  toolsToCsv,
} from '../app/toolLibraryIO';
import type { SharedToolLibraryInfo } from '../types/desktop';
import type { IsoTool } from '../types/cam';
import type { ConfirmOptions, ConfirmResult } from './ConfirmDialog';

interface ToolLibraryMenuProps {
  tools: IsoTool[];
  onToolsChange: (tools: IsoTool[]) => void;
  confirm: (options: ConfirmOptions) => Promise<ConfirmResult>;
  notify: (message: string) => void;
}

function downloadText(fileName: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function MenuItem({
  icon,
  children,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="w-full text-left px-2.5 py-1.5 text-xs text-tc-fg2 hover:bg-tc-s6b hover:text-tc-amber disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-tc-fg2 rounded-xs flex items-center gap-2 cursor-pointer"
    >
      <span className="w-3.5 h-3.5 shrink-0 text-tc-fg4">{icon}</span>
      {children}
    </button>
  );
}

export function ToolLibraryMenu({ tools, onToolsChange, confirm, notify }: ToolLibraryMenuProps) {
  const desktop = window.alphaTurnDesktop;
  const [open, setOpen] = useState(false);
  const [shared, setShared] = useState<SharedToolLibraryInfo | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !desktop) return;
    let cancelled = false;
    void desktop.getSharedToolLibrary().then((info) => {
      if (!cancelled) setShared(info);
    });
    return () => {
      cancelled = true;
    };
  }, [open, desktop]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const applyIncoming = async (incoming: IsoTool[], source: string) => {
    const choice = await confirm({
      title: `Import ${incoming.length} tool${incoming.length === 1 ? '' : 's'}`,
      message: `Merge the tools from ${source} into the library (tools with the same id are replaced, others are added), or replace the whole library? Ctrl+Z undoes either.`,
      confirmLabel: 'Merge',
      alternateLabel: 'Replace Library',
    });
    if (choice === 'cancel') return;
    if (choice === 'alternate') {
      onToolsChange(incoming);
      notify(`Replaced the tool library with ${incoming.length} tools from ${source}`);
      return;
    }
    const merged = mergeToolLibraries(tools, incoming);
    onToolsChange(merged.tools);
    notify(`Imported from ${source}: ${merged.added} added, ${merged.updated} updated`);
  };

  const importText = async (fileName: string, content: string) => {
    const parsed = fileName.toLowerCase().endsWith('.csv')
      ? parseToolsCsv(content, tools)
      : parseToolLibraryJson(content);
    if (!parsed.ok) {
      notify(`Could not import "${fileName}": ${parsed.error}`);
      return;
    }
    if (parsed.partial) {
      notify('CSV rows without a matching tool id become new tools with default holder geometry');
    }
    await applyIncoming(parsed.tools, `"${fileName}"`);
  };

  const handleImport = async () => {
    setOpen(false);
    if (!desktop) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const result = await desktop.importToolFile();
      if (result.canceled || !result.content || !result.fileName) return;
      await importText(result.fileName, result.content);
    } catch (error) {
      notify(`Could not import tools: ${errorText(error)}`);
    }
  };

  const handleExport = async (kind: 'json' | 'csv') => {
    setOpen(false);
    const content = kind === 'csv' ? toolsToCsv(tools) : serializeToolLibraryJson(tools);
    const name = kind === 'csv' ? 'tool-list' : 'tool-library';
    if (!desktop) {
      downloadText(`${name}.${kind}`, content, kind === 'csv' ? 'text/csv' : 'application/json');
      return;
    }
    try {
      const result = await desktop.exportToolFile(content, name, kind);
      if (!result.canceled) notify(`Exported ${tools.length} tools to ${result.filePath}`);
    } catch (error) {
      notify(`Could not export tools: ${errorText(error)}`);
    }
  };

  const handleLink = async (mode: 'open' | 'create') => {
    if (!desktop) return;
    setOpen(false);
    try {
      const info = await desktop.linkSharedToolLibrary(
        mode,
        mode === 'create' ? serializeToolLibraryJson(tools) : undefined
      );
      if (info.canceled) return;
      setShared(info);
      if (mode === 'create') {
        notify(`Created shared tool library ${info.path}`);
      } else if (info.content) {
        const parsed = parseToolLibraryJson(info.content);
        if (!parsed.ok) notify(`Linked, but the shared library is invalid: ${parsed.error}`);
        else await applyIncoming(parsed.tools, 'the shared library');
      }
    } catch (error) {
      notify(`Could not link the shared library: ${errorText(error)}`);
    }
  };

  const handleLoadShared = async () => {
    if (!desktop) return;
    setOpen(false);
    const info = await desktop.getSharedToolLibrary();
    setShared(info);
    if (!info.content) {
      notify(`Could not read the shared tool library${info.error ? `: ${info.error}` : ''}`);
      return;
    }
    const parsed = parseToolLibraryJson(info.content);
    if (!parsed.ok) {
      notify(`The shared tool library is invalid: ${parsed.error}`);
      return;
    }
    await applyIncoming(parsed.tools, 'the shared library');
  };

  const handlePublish = async () => {
    if (!desktop || !shared?.path) return;
    setOpen(false);
    try {
      const content = serializeToolLibraryJson(tools);
      let result = await desktop.writeSharedToolLibrary(content, shared.mtimeMs);
      if (result.conflict) {
        const choice = await confirm({
          title: 'Shared library changed',
          message:
            'Someone else saved the shared tool library since you last loaded it. Overwrite their changes with your library, or cancel and use "Load from shared library" to merge first?',
          confirmLabel: 'Overwrite',
          tone: 'danger',
        });
        if (choice !== 'confirm') return;
        result = await desktop.writeSharedToolLibrary(content, undefined, true);
      }
      setShared({ ...shared, mtimeMs: result.mtimeMs, exists: true });
      notify(`Published ${tools.length} tools to the shared library`);
    } catch (error) {
      notify(`Could not write the shared library: ${errorText(error)}`);
    }
  };

  const handleUnlink = async () => {
    if (!desktop) return;
    setOpen(false);
    setShared(await desktop.unlinkSharedToolLibrary());
    notify('Unlinked the shared tool library (your local library is unchanged)');
  };

  return (
    <div ref={rootRef} className="relative">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void file.text().then((text) => importText(file.name, text));
        }}
      />
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="h-7 w-[92px] px-2.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-tc-fg2 font-semibold rounded-sm text-xs flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
        title="Import, export and share the tool library"
      >
        Library <ChevronDown className="w-3 h-3" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Tool library import and export"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
          className="absolute right-0 top-full mt-1 z-40 w-72 bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl p-1.5 space-y-0.5"
        >
          <MenuItem icon={<Upload className="w-3.5 h-3.5" />} onClick={() => void handleImport()}>
            Import tools (JSON or CSV)…
          </MenuItem>
          <MenuItem icon={<Download className="w-3.5 h-3.5" />} onClick={() => void handleExport('json')}>
            Export library (JSON)…
          </MenuItem>
          <MenuItem
            icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
            onClick={() => void handleExport('csv')}
          >
            Export tool list (CSV)…
          </MenuItem>
          {desktop && (
            <>
              <div className="border-t border-tc-b2 my-1" />
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-tc-fg5">
                Shop-wide shared library
              </div>
              <div
                className="px-2.5 pb-1 text-[10.5px] font-mono text-tc-fg4 break-all"
                title={shared?.path ?? undefined}
              >
                {shared === null
                  ? 'Checking…'
                  : shared.path
                    ? `${shared.path}${shared.exists === false ? ' (unreachable)' : ''}`
                    : 'Not linked. Link a JSON file on a shared drive to share tools between seats.'}
              </div>
              {shared?.path ? (
                <>
                  <MenuItem icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => void handleLoadShared()}>
                    Load from shared library…
                  </MenuItem>
                  <MenuItem icon={<Upload className="w-3.5 h-3.5" />} onClick={() => void handlePublish()}>
                    Publish my library to shared file
                  </MenuItem>
                  <MenuItem icon={<Unlink className="w-3.5 h-3.5" />} onClick={() => void handleUnlink()}>
                    Unlink shared library
                  </MenuItem>
                </>
              ) : (
                <>
                  <MenuItem icon={<Link2 className="w-3.5 h-3.5" />} onClick={() => void handleLink('open')}>
                    Link existing shared library…
                  </MenuItem>
                  <MenuItem icon={<Link2 className="w-3.5 h-3.5" />} onClick={() => void handleLink('create')}>
                    Create shared library from my tools…
                  </MenuItem>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default ToolLibraryMenu;
