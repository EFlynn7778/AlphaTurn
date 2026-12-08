import { Plus, Wrench } from 'lucide-react';
import { IsoTool } from '../../types/cam';
import { formatDisplayLen } from '../../utils/units';
import { ToolLibraryMenu } from '../../components/ToolLibraryMenu';
import { useWorkbench } from '../WorkbenchContext';

/** Resizable list of turret tool stations. */
export function ToolStationList() {
  const {
    confirmDialog,
    selectedToolId,
    setSelectedToolId,
    setToolCatalogOpen,
    setToolContextMenu,
    setTools,
    showNotification,
    tools,
    toolsLeftWidth,
    uLen,
    units,
  } = useWorkbench();
  return (
    <div
      style={{ width: `${toolsLeftWidth}px` }}
      className="shrink-0 bg-tc-s4 flex flex-col overflow-hidden"
    >
      <div className="p-3.5 border-b border-tc-b2 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-tc-fg1">
            TOOL LIBRARY
          </h2>
          <p className="text-[11px] text-tc-fg4 mt-0.5">
            Cutting tools, holders, insert geometry, and default station numbers (overridable per
            operation)
          </p>
        </div>
        <div className="grid grid-cols-2 gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setToolCatalogOpen(true)}
            className="h-7 w-[92px] px-2.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-tc-sky font-semibold rounded-sm text-xs flex items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5 shrink-0" /> Catalog
          </button>
          <button
            type="button"
            onClick={() => {
              const nextStation = tools.reduce((m, t) => Math.max(m, t.station), 0) + 1;
              const newTool: IsoTool = {
                id: `t_${Date.now().toString().slice(-4)}`,
                station: nextStation,
                offsetNumber: 0,
                toolbox: 'Standard Slant-Bed Turret',
                category: 'OD_TURN',
                holder: 'PCLNR 2525 M12',
                insert: 'CNMG 120408-PM',
                name: `Custom Turning Tool T${String(nextStation).padStart(2, '0')}`,
                shape: 'C',
                kr: 95,
                nr: 0.8,
                ic: 12.7,
                shank: 25,
                tip: 3,
                grade: 'GC4325',
                hand: 'R',
              };
              setTools((prev) => [...prev, newTool]);
              setSelectedToolId(newTool.id);
            }}
            className="h-7 w-[92px] px-2.5 bg-[#f59e0b] hover:bg-[#fbbf24] border border-tc-amber hover:border-tc-amber-hi text-[#141517] font-semibold rounded-sm text-xs flex items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" /> Add Tool
          </button>
          <ToolLibraryMenu
            tools={tools}
            confirm={confirmDialog}
            notify={showNotification}
            onToolsChange={(next) => {
              if (next.length === 0) return;
              setTools(next);
              if (!next.some((t) => t.id === selectedToolId)) setSelectedToolId(next[0].id);
            }}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-tc-b1">
        {tools.map((t) => {
          const st = String(t.station).padStart(2, '0');
          const off = String(t.offsetNumber > 0 ? t.offsetNumber : t.station).padStart(2, '0');
          const handTag =
            t.category === 'DRILL' ? 'AXL' : t.hand === 'L' ? 'LH' : t.hand === 'N' ? 'N' : 'RH';
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelectedToolId(t.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setSelectedToolId(t.id);
                setToolContextMenu({ x: e.clientX, y: e.clientY, toolId: t.id });
              }}
              title="Click to inspect tool · Right-click for quick actions"
              className={`w-full text-left p-3 flex items-center justify-between transition-colors cursor-pointer ${
                selectedToolId === t.id
                  ? 'bg-tc-s6b border-l-2 border-l-tc-amber'
                  : 'hover:bg-tc-s5'
              }`}
            >
              <div className="min-w-0 pr-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-tc-amber tabular-nums shrink-0">
                    T{st}
                    {off}
                  </span>
                  <span className="px-1 py-0.5 bg-tc-s1 border border-tc-b2 rounded-sm text-[9.5px] font-mono text-tc-fg4 shrink-0">
                    {handTag}
                  </span>
                  <span className="text-xs font-medium text-tc-fg1 truncate">{t.name}</span>
                </div>
                <div className="text-[11px] font-mono text-tc-fg4 mt-0.5 truncate">
                  {t.holder} · {t.insert} ·{' '}
                  {t.category === 'DRILL'
                    ? `Ø${formatDisplayLen(t.ic, units)}${uLen} · L${formatDisplayLen(
                        t.drillLength ?? Math.round(Math.max(58, (t.ic || 14) * 4.2)),
                        units
                      )}${uLen}`
                    : `R${formatDisplayLen(t.nr, units)}${uLen}`}{' '}
                  · Tip T{t.tip}
                </div>
              </div>
              <span className="text-[11px] font-mono text-tc-sky shrink-0">{t.category}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
