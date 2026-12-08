import { ChevronDown, ChevronRight } from 'lucide-react';
import { TurretDiskWidget } from '../../components/TurretDiskWidget';
import { useWorkbench } from '../WorkbenchContext';
import { ToolStationList } from './ToolStationList';
import { ToolContextMenu } from './ToolContextMenu';
import { ToolDetailPanel } from './ToolDetailPanel';

/** Tool Library workspace: turret station list and the selected tool editor. */
export function ToolLibraryWorkspace() {
  const {
    activeResizeTarget,
    handleAutoResolveTurretConflicts,
    ops,
    postConfig,
    selectedToolId,
    setSelectedToolId,
    setTools,
    setToolsLeftWidth,
    setTurretMapOpenInTools,
    showNotification,
    startSplitterDrag,
    tools,
    toolsLeftWidth,
    turretMapOpenInTools,
    turretOccupancy,
  } = useWorkbench();
  return (
    <div className="flex-1 min-w-[1100px] flex overflow-hidden bg-tc-s1 relative">
      {/* Left: Turret Tool Stations List (Resizable) */}
      <ToolStationList />

      {/* Tool Library Drag Resize Splitter */}
      <div
        onPointerDown={(e) => startSplitterDrag(e, 'TOOLS_LEFT', e.clientX, toolsLeftWidth)}
        onDoubleClick={() => setToolsLeftWidth(380)}
        title="Drag to resize Tool Library sidebar (double-click to reset)"
        className={`relative z-20 w-1 shrink-0 cursor-col-resize select-none transition-colors after:content-[''] after:absolute after:-inset-x-1.5 after:inset-y-0 ${
          activeResizeTarget === 'TOOLS_LEFT' ? 'bg-[#f59e0b]' : 'bg-tc-s7 hover:bg-[#f59e0b]'
        }`}
      />

      {/* Desktop Right-Click Context Menu for Tool Library Rows */}
      <ToolContextMenu />

      {/* Right: Selected Tool Parametric Editor & ISO Parser + Active Turret Map */}
      <div className="flex-1 min-w-0 p-6 overflow-y-auto space-y-5">
        {/* Collapsible Active Program Turret Setup & Conflict Map */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setTurretMapOpenInTools((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-tc-amber cursor-pointer hover:text-tc-amber-hi"
            >
              {turretMapOpenInTools ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              Active Program Turret Station Map
              {turretOccupancy.conflicts.length > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 bg-red-500/15 dark:bg-red-950/70 border border-red-500/50 rounded-xs text-[10px] font-mono text-red-800 dark:text-red-200">
                  {turretOccupancy.conflicts.length} Conflict
                  {turretOccupancy.conflicts.length > 1 ? 's' : ''}
                </span>
              )}
            </button>
            <span className="text-[11px] font-mono text-tc-fg5">
              Click any pocket to inspect or set active tool&apos;s default station
            </span>
          </div>
          {turretMapOpenInTools && (
            <TurretDiskWidget
              mode="FULL"
              ops={ops}
              tools={tools}
              tDigits={postConfig.tDigits}
              selectedToolId={selectedToolId}
              activeStation={(tools.find((t) => t.id === selectedToolId) || tools[0])?.station}
              onSelectStation={(st) => {
                const occupied = turretOccupancy.pockets.find((p) => p.station === st);
                if (occupied && occupied.uniqueToolIds.length === 1) {
                  setSelectedToolId(occupied.uniqueToolIds[0]);
                } else {
                  setTools((prev) =>
                    prev.map((t) => (t.id === selectedToolId ? { ...t, station: st } : t))
                  );
                  showNotification(
                    `Set default library station to T${String(st).padStart(2, '0')}`
                  );
                }
              }}
              onSelectToolId={setSelectedToolId}
              onAutoResolveConflicts={handleAutoResolveTurretConflicts}
            />
          )}
        </div>

        <ToolDetailPanel />
      </div>
    </div>
  );
}
