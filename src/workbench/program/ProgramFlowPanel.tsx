import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Disc,
  FlipHorizontal2,
  Gauge,
  GripVertical,
  History,
  PanelLeftClose,
  Plus,
  Redo2,
  Settings2,
  Trash2,
  Undo2,
} from 'lucide-react';
import { BLOCK_COLORS } from '../../data/latheData';
import { resolveOpToolStation } from '../../utils/toolStation';
import { formatDisplayLen } from '../../utils/units';
import { BLOCK_CATEGORIES, BLOCK_TYPE_LABELS, formatOpSeconds } from '../../app/workspace';
import { HistoryPopover } from '../../components/HistoryPopover';
import { RearSetupDialog } from './RearSetupDialog';
import { RearGripDialog } from './RearGripDialog';
import type { RearDrawingUpdatePreview } from '../../utils/rearSetup';
import type { RearGripPreparation } from '../../utils/rearGrip';
import { useWorkbench } from '../WorkbenchContext';

/** Left column: setup, contours and the program block list. */
export function ProgramFlowPanel() {
  const [rearSetupDialogOpen, setRearSetupDialogOpen] = useState(false);
  const [rearDrawingPreview, setRearDrawingPreview] = useState<RearDrawingUpdatePreview | null>(null);
  const [rearSetupError, setRearSetupError] = useState<string | null>(null);
  const [rearGripSelection, setRearGripSelection] = useState<{
    action: 'create' | 'refresh';
    prepared: RearGripPreparation;
  } | null>(null);
  const {
    activeResizeTarget,
    activeSetup,
    activeSimInfo,
    addBlockMenuOpen,
    allBlocksChecked,
    backplotActive,
    dragOpIdx,
    dropTarget,
    flowSelection,
    handleAddBlock,
    handleDeleteSelectedBlock,
    handleDuplicateSelectedBlock,
    handleCreateRearSetup,
    handleRefreshRearStockAndJaws,
    prepareRearGripSelection,
    prepareRearDrawingUpdate,
    applyRearDrawingUpdate,
    rearDrawingStatus,
    handleMoveBlock,
    handleOpRowKeyDown,
    handleSwitchSetup,
    history,
    historyOpen,
    idContourName,
    idProfile,
    isProjectDirty,
    leftCollapsed,
    leftPanelWidth,
    odContourName,
    odProfile,
    onlyUpToSelected,
    op2Setup,
    ops,
    perOpMetrics,
    postConfig,
    pushOpsHistory,
    setAddBlockMenuOpen,
    setBottomPanelOpen,
    setBottomTab,
    setDragOpIdx,
    setDropTarget,
    setFlowContextMenu,
    setFlowSelection,
    setHistoryOpen,
    setLeftCollapsed,
    setLeftPanelWidth,
    setOnlyUpToSelected,
    setOps,
    setSketchTargetSide,
    setSoftJawModalOpen,
    setStock,
    setWorkspaceTab,
    simPlaying,
    simProgress,
    startSplitterDrag,
    stock,
    tools,
    totalDuration,
    estimatedDuration,
    cycleTimeFactor,
    setShopSettingsTab,
    totalUnapprovedCount,
    turretOccupancy,
    uLen,
    units,
    updateOp,
  } = useWorkbench();
  return (
    <>
      {!leftCollapsed && (
        <>
          <aside
            style={{ width: `${leftPanelWidth}px` }}
            className="shrink-0 bg-tc-s4 flex flex-col overflow-hidden"
          >
            {/* Flow Header Checkboxes */}
            <div className="p-3 border-b border-tc-b2 space-y-2 bg-tc-s2">
              <div
                className="flex items-center bg-tc-s1 border border-tc-b2 focus-within:border-tc-amber rounded-sm px-2 py-1"
                title={
                  isProjectDirty
                    ? 'Active Part Title (unsaved edits — press Ctrl+S or click Save)'
                    : 'Active Part Title (click to rename)'
                }
              >
                <input
                  type="text"
                  value={stock.projectTitle}
                  onChange={(e) => setStock((prev) => ({ ...prev, projectTitle: e.target.value }))}
                  onBlur={(e) => {
                    const title = e.target.value.trim();
                    if (!title) {
                      setStock((prev) => ({ ...prev, projectTitle: 'Untitled Project' }));
                    } else if (title !== e.target.value) {
                      setStock((prev) => ({ ...prev, projectTitle: title }));
                    }
                  }}
                  placeholder="Untitled Project"
                  aria-label="Active project title"
                  className="w-full bg-transparent text-xs font-medium text-tc-fg1 focus:outline-none truncate"
                />
                {isProjectDirty && (
                  <span
                    className="ml-1 text-xs font-mono font-bold text-tc-amber shrink-0"
                    title="Unsaved changes"
                  >
                    *
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-tc-fg1">
                  Program Flow
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={history.undo}
                    disabled={!history.canUndo}
                    className="p-1 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-35 border border-tc-b3 rounded-sm text-tc-fg3 cursor-pointer"
                    title={
                      history.canUndo
                        ? `Undo ${history.past[history.past.length - 1].label} (Ctrl+Z)`
                        : 'Nothing to undo'
                    }
                  >
                    <Undo2 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={history.redo}
                    disabled={!history.canRedo}
                    className="p-1 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-35 border border-tc-b3 rounded-sm text-tc-fg3 cursor-pointer"
                    title={
                      history.canRedo
                        ? `Redo ${history.future[0].label} (Ctrl+Y)`
                        : 'Nothing to redo'
                    }
                  >
                    <Redo2 className="w-3 h-3" />
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setHistoryOpen((open) => !open);
                      }}
                      disabled={!history.canUndo && !history.canRedo}
                      aria-expanded={historyOpen}
                      className="p-1 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-35 border border-tc-b3 rounded-sm text-tc-fg3 cursor-pointer"
                      title={`Edit history (${history.past.length} step${history.past.length === 1 ? '' : 's'})`}
                    >
                      <History className="w-3 h-3" />
                    </button>
                    {historyOpen && (
                      <HistoryPopover
                        past={history.past}
                        future={history.future}
                        onStep={history.step}
                        onClose={() => setHistoryOpen(false)}
                      />
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-tc-fg5 ml-0.5 tabular-nums">
                    {ops.filter((o) => o.enabled).length}/{ops.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLeftCollapsed(true)}
                    className="p-1 text-tc-fg5 hover:text-tc-fg1 cursor-pointer"
                    title="Collapse Program Flow Sidebar"
                  >
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs text-tc-fg3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allBlocksChecked}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      pushOpsHistory(ops);
                      setOps((prev) => prev.map((o) => ({ ...o, enabled: checked })));
                    }}
                    className="accent-[#f59e0b]"
                  />
                  All blocks
                </label>

                <label className="flex items-center gap-1.5 text-xs text-tc-sky cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyUpToSelected}
                    onChange={(e) => setOnlyUpToSelected(e.target.checked)}
                    className="accent-[#38bdf8]"
                  />
                  Up to selected
                </label>
              </div>

              {/* Multi-Setup (Op 10 -> Op 20 Soft Jaws) Switcher & Flip Part Generator */}
              <div className="pt-1.5 border-t border-tc-b1 space-y-1.5">
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => handleSwitchSetup(1)}
                    className={`h-7 w-full min-w-0 px-2 rounded-xs text-[11px] font-mono font-medium border flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden cursor-pointer transition-colors tabular-nums ${
                      activeSetup === 1
                        ? 'bg-[#f59e0b]/20 border-tc-amber/60 text-tc-amber'
                        : 'bg-tc-s5 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
                    }`}
                    title="Switch to Op 10 (Primary Front Setup)"
                  >
                    <span className="truncate">Front OP&apos;s</span>
                  </button>
                  <button
                    type="button"
                    disabled={!op2Setup && activeSetup !== 2}
                    onClick={() => handleSwitchSetup(2)}
                    className={`h-7 w-full min-w-0 px-2 rounded-xs text-[11px] font-mono font-medium border flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden cursor-pointer transition-colors tabular-nums disabled:opacity-35 disabled:cursor-not-allowed ${
                      activeSetup === 2
                        ? 'bg-[#38bdf8]/20 border-tc-sky/60 text-tc-sky'
                        : 'bg-tc-s5 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
                    }`}
                    title={
                      op2Setup || activeSetup === 2
                        ? 'Switch to Op 20 (Flipped Part in Precision Soft Jaws)'
                        : 'Click "Flip -> Op 20" to generate secondary soft-jaw setup from Op 10 IPW'
                    }
                  >
                    <span className="truncate">Rear OP&apos;s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!op2Setup) {
                        const prepared = prepareRearGripSelection();
                        if (prepared) setRearGripSelection({ action: 'create', prepared });
                        return;
                      }
                      setRearDrawingPreview(null);
                      setRearSetupError(null);
                      setRearSetupDialogOpen(true);
                    }}
                    className="h-7 w-full min-w-0 px-2 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/45 hover:border-tc-sky rounded-xs text-[11px] font-mono font-medium text-tc-sky flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden cursor-pointer transition-colors"
                    title={op2Setup ? 'Review rear setup refresh options' : 'Create Op 20 by mirroring the actual front drawing'}
                  >
                    <FlipHorizontal2 className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                    {op2Setup ? 'Rear setup…' : 'Create rear setup'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSoftJawModalOpen(true)}
                    className="h-7 w-full min-w-0 px-2 bg-tc-s5 hover:bg-tc-s7 border border-tc-amber/45 hover:border-tc-amber rounded-xs text-[11px] font-mono font-medium text-tc-amber flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden cursor-pointer transition-colors"
                    title="Open Soft-Jaw Boring Cycle Generator & 3D Feature Picker"
                  >
                    <Disc className="w-3 h-3 shrink-0" />
                    <span className="truncate">Jaws</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Unified Flow Tree: Setup -> Contours (Double-Click to Sketch) -> Drag-Reorderable Machining Blocks */}
            <div className="flex-1 overflow-y-auto divide-y divide-tc-b1">
              {/* 1. SETUP ITEM */}
              <button
                type="button"
                onClick={() => setFlowSelection({ kind: 'SETUP' })}
                className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer ${
                  flowSelection.kind === 'SETUP'
                    ? 'bg-tc-s6b border-l-2 border-l-tc-amber'
                    : 'hover:bg-tc-s5'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-tc-fg1 flex items-center gap-1.5">
                    <Settings2 className="w-3.5 h-3.5 text-tc-amber" />
                    Setup
                  </span>
                  <span className="text-[11px] font-mono text-tc-fg4">{stock.workOffset}</span>
                </div>
                <div className="text-[11px] font-mono text-tc-fg4 mt-0.5 truncate tabular-nums">
                  Ø{formatDisplayLen(stock.od, units)}×{formatDisplayLen(stock.length, units)}
                  {uLen} · {formatDisplayLen(stock.stickout, units)}
                  {uLen} stick-out
                </div>
              </button>

              {/* 2. CONTOUR ITEMS (Double-click jumps straight into Sketcher) */}
              <button
                type="button"
                onClick={() => setFlowSelection({ kind: 'CONTOUR_OD' })}
                onDoubleClick={() => {
                  setSketchTargetSide('OD');
                  setWorkspaceTab('CONTOURS');
                }}
                title="Click to inspect OD Contour · Double-click to open 2D CAD Sketcher"
                className={`w-full text-left px-3 py-2 transition-colors cursor-pointer group ${
                  flowSelection.kind === 'CONTOUR_OD'
                    ? 'bg-tc-s6b border-l-2 border-l-tc-cad-blue'
                    : 'hover:bg-tc-s5'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-tc-fg1 flex items-center gap-1.5 truncate">
                    <span className="w-2.5 h-0.5 bg-[#4682e6] inline-block shrink-0" />
                    <span className="truncate">Contour: {odContourName}</span>
                  </span>
                  <span className="text-[10.5px] font-mono text-tc-fg4 group-hover:text-tc-sky shrink-0">
                    {odProfile.length} pts · Sketch ↗
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFlowSelection({ kind: 'CONTOUR_ID' })}
                onDoubleClick={() => {
                  setSketchTargetSide('ID');
                  setWorkspaceTab('CONTOURS');
                }}
                title="Click to inspect ID Features · Double-click to open 2D CAD Sketcher"
                className={`w-full text-left px-3 py-2 transition-colors cursor-pointer group ${
                  flowSelection.kind === 'CONTOUR_ID'
                    ? 'bg-tc-s6b border-l-2 border-l-tc-orange'
                    : 'hover:bg-tc-s5'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-tc-fg1 flex items-center gap-1.5 truncate">
                    <span className="w-2.5 h-0.5 bg-[#fb923c] inline-block shrink-0" />
                    <span className="truncate">ID Features: {idContourName}</span>
                  </span>
                  <span className="text-[10.5px] font-mono text-tc-fg4 group-hover:text-tc-orange shrink-0">
                    {idProfile.length} pts · Sketch ↗
                  </span>
                </div>
              </button>

              {/* 3. NUMBERED MACHINING BLOCKS (Drag-and-Drop Reorder + Cycle Time + Warning & Turret Badges) */}
              <div
                role="listbox"
                aria-label="Machining blocks (Up/Down select, Alt+Up/Down move, Space enable, Delete remove)"
                className="divide-y divide-tc-b1"
              >
                {ops.map((op, idx) => {
                  const swatch = BLOCK_COLORS[idx % BLOCK_COLORS.length];
                  const tool = tools.find((t) => t.id === op.toolId);
                  const stInfo =
                    op.type === 'MACHINE_FN'
                      ? null
                      : resolveOpToolStation(op, tool, postConfig.tDigits);
                  const tCode = stInfo?.tCode ?? '—';
                  const isSelected = flowSelection.kind === 'BLOCK' && flowSelection.opId === op.id;
                  const isSimActiveOp =
                    !backplotActive &&
                    activeSimInfo.seg?.opId === op.id &&
                    (simPlaying || (simProgress > 0.001 && simProgress < totalDuration - 0.001));
                  const opDur = perOpMetrics.durationByOpId[op.id] || 0;
                  const opWarn = perOpMetrics.warningByOpId[op.id];
                  const hasStationConflict = Boolean(turretOccupancy.conflictByOpId[op.id]);
                  const isDropBefore = dropTarget?.idx === idx && dropTarget.pos === 'BEFORE';
                  const isDropAfter = dropTarget?.idx === idx && dropTarget.pos === 'AFTER';

                  return (
                    <div
                      key={op.id}
                      data-op-row={op.id}
                      role="option"
                      aria-selected={isSelected}
                      aria-label={`Block ${idx + 1}: ${op.name}, ${BLOCK_TYPE_LABELS[op.type]}${op.enabled ? '' : ', disabled'}`}
                      tabIndex={
                        isSelected || (flowSelection.kind !== 'BLOCK' && idx === 0) ? 0 : -1
                      }
                      onKeyDown={(e) => handleOpRowKeyDown(e, idx)}
                      draggable
                      onDragStart={(e) => {
                        setDragOpIdx(idx);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOpIdx === null || dragOpIdx === idx) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        const pos = e.clientY < rect.top + rect.height * 0.5 ? 'BEFORE' : 'AFTER';
                        setDropTarget({ idx, pos });
                      }}
                      onDragLeave={() => {
                        setDropTarget((prev) => (prev?.idx === idx ? null : prev));
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragOpIdx !== null && dragOpIdx !== idx) {
                          pushOpsHistory(ops);
                          const next = [...ops];
                          const [moved] = next.splice(dragOpIdx, 1);
                          let insertAt = dropTarget?.pos === 'AFTER' ? idx + 1 : idx;
                          if (dragOpIdx < insertAt) insertAt -= 1;
                          next.splice(Math.max(0, Math.min(next.length, insertAt)), 0, moved);
                          setOps(next);
                        }
                        setDragOpIdx(null);
                        setDropTarget(null);
                      }}
                      onDragEnd={() => {
                        setDragOpIdx(null);
                        setDropTarget(null);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setFlowSelection({ kind: 'BLOCK', opId: op.id });
                        setFlowContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          opId: op.id,
                        });
                      }}
                      onClick={() => setFlowSelection({ kind: 'BLOCK', opId: op.id })}
                      className={`px-2.5 py-2 flex items-start gap-2 transition-colors cursor-pointer relative ${
                        isSelected
                          ? 'bg-tc-s6b border-l-2 border-l-tc-amber'
                          : isSimActiveOp
                            ? 'bg-[#f59e0b]/10 border-l-2 border-l-tc-emerald-hi'
                            : 'hover:bg-tc-s5'
                      } ${!op.enabled ? 'opacity-50' : ''} ${
                        isDropBefore ? 'border-t-2 border-t-tc-amber' : ''
                      } ${isDropAfter ? 'border-b-2 border-b-tc-amber' : ''}`}
                    >
                      <span
                        title="Drag to reorder operation"
                        className="shrink-0 mt-0.5 cursor-grab active:cursor-grabbing"
                      >
                        <GripVertical className="w-3.5 h-3.5 text-tc-fg6 hover:text-tc-fg4" />
                      </span>
                      <input
                        type="checkbox"
                        checked={op.enabled}
                        tabIndex={-1}
                        aria-label={`Enable block ${idx + 1}`}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => updateOp(op.id, { enabled: e.target.checked })}
                        className="mt-0.5 accent-[#f59e0b] cursor-pointer shrink-0"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0 mt-1"
                        style={{ backgroundColor: swatch }}
                        title={`Block #${idx + 1} Toolpath Color`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-medium text-tc-fg1 truncate">
                            {idx + 1}. {op.name}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {opWarn && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFlowSelection({ kind: 'BLOCK', opId: op.id });
                                  setBottomPanelOpen(true);
                                  setBottomTab('FINDINGS');
                                }}
                                title={`${opWarn.count} verification ${opWarn.level}(s) — Click to inspect`}
                                className={`px-1 py-0.5 rounded-xs text-[9px] font-mono font-bold cursor-pointer ${
                                  opWarn.level === 'error'
                                    ? 'bg-red-500/20 dark:bg-red-950/80 border border-red-500/60 text-red-700 dark:text-red-300'
                                    : 'bg-amber-500/20 dark:bg-amber-950/80 border border-amber-500/60 text-amber-800 dark:text-amber-300'
                                }`}
                              >
                                !{opWarn.count}
                              </button>
                            )}
                            <span
                              className={`text-[11px] font-mono tabular-nums ${
                                hasStationConflict
                                  ? 'text-red-600 dark:text-red-400 font-bold underline decoration-dotted'
                                  : 'text-tc-amber'
                              }`}
                              title={
                                hasStationConflict
                                  ? 'Turret station conflict: multiple tools assigned to this station!'
                                  : 'Assigned Turret Station & Offset'
                              }
                            >
                              {tCode}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-mono text-tc-fg4 mt-0.5">
                          <span className="truncate">{BLOCK_TYPE_LABELS[op.type]}</span>
                          {op.enabled && opDur > 0 && (
                            <span
                              className="text-tc-fg5 tabular-nums shrink-0"
                              title="Estimated machining time for this block"
                            >
                              {formatOpSeconds(opDur)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 2-Row Action Button Grid + Categorized Add Block Menu at Bottom of Left Flow Panel */}
            <div className="p-2.5 border-t border-tc-b2 bg-tc-s2 space-y-1.5 relative">
              {addBlockMenuOpen && (
                <div className="absolute bottom-22 left-2 right-2 bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl p-2 z-30 max-h-96 overflow-y-auto space-y-2.5">
                  {BLOCK_CATEGORIES.map((cat) => (
                    <div key={cat.title} className="space-y-0.5">
                      <div
                        className="text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 pb-0.5 border-b border-tc-b1"
                        style={{ color: cat.accent }}
                      >
                        {cat.title}
                      </div>
                      {cat.items.map(({ type, badge }) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => handleAddBlock(type)}
                          className="w-full text-left px-2 py-1.5 text-xs text-tc-fg2 hover:bg-tc-s6b hover:text-tc-amber rounded-xs cursor-pointer flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="truncate">{BLOCK_TYPE_LABELS[type]}</span>
                          <span className="px-1.5 py-0.5 bg-tc-s1 border border-tc-b2 rounded-xs text-[9.5px] font-mono text-tc-fg4 shrink-0">
                            {badge}
                          </span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              {/* Row 1: Add block ▾ | Duplicate | Delete */}
              <div className="grid grid-cols-12 gap-1.5">
                <button
                  type="button"
                  onClick={() => setAddBlockMenuOpen((v) => !v)}
                  className="col-span-6 px-2 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs font-medium text-tc-fg1 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-tc-amber" />
                  Add block ▾
                </button>
                <button
                  type="button"
                  onClick={handleDuplicateSelectedBlock}
                  disabled={flowSelection.kind !== 'BLOCK'}
                  className="col-span-3 px-1.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-40 border border-tc-b3 rounded-sm text-xs font-medium text-tc-fg3 flex items-center justify-center gap-1 cursor-pointer"
                  title="Duplicate Selected Block"
                >
                  <Copy className="w-3.5 h-3.5 text-tc-sky" />
                  Dup
                </button>
                <button
                  type="button"
                  onClick={handleDeleteSelectedBlock}
                  disabled={flowSelection.kind !== 'BLOCK'}
                  className="col-span-3 px-1.5 py-1.5 bg-tc-s5 hover:bg-red-500/15 dark:bg-red-950/60 disabled:opacity-40 border border-tc-b3 rounded-sm text-xs font-medium text-tc-fg3 flex items-center justify-center gap-1 cursor-pointer"
                  title="Delete Selected Block"
                >
                  <Trash2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                  Del
                </button>
              </div>

              {/* Row 2: Up | Down | Cycle & Verification Summary */}
              <div className="grid grid-cols-12 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleMoveBlock(-1)}
                  disabled={flowSelection.kind !== 'BLOCK'}
                  className="col-span-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-40 border border-tc-b3 rounded-sm text-xs text-tc-fg3 flex items-center justify-center gap-0.5 cursor-pointer whitespace-nowrap"
                  title="Move Block Up"
                >
                  <ArrowUp className="w-3.5 h-3.5" /> Up
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveBlock(1)}
                  disabled={flowSelection.kind !== 'BLOCK'}
                  className="col-span-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-40 border border-tc-b3 rounded-sm text-xs text-tc-fg3 flex items-center justify-center gap-0.5 cursor-pointer whitespace-nowrap"
                  title="Move Block Down"
                >
                  <ArrowDown className="w-3.5 h-3.5" /> Down
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBottomPanelOpen(true);
                    setBottomTab('FINDINGS');
                  }}
                  className={`col-span-6 px-2 py-1.5 bg-tc-s1 hover:bg-tc-s5 border rounded-sm text-[11px] font-mono tabular-nums grid grid-cols-[1fr_auto_1fr] items-center gap-1 cursor-pointer transition-colors ${
                    totalUnapprovedCount > 0
                      ? 'border-amber-500/50 text-amber-900 dark:text-amber-200'
                      : 'border-tc-b2 text-tc-fg4 hover:text-tc-fg1'
                  }`}
                  title={`Estimated cycle time (${cycleTimeFactor.toFixed(3)}x raw simulation time) & Findings`}
                >
                  <span aria-hidden="true" />
                  <span className="truncate flex items-center justify-center gap-1">
                    <Gauge className="w-3 h-3 text-tc-sky shrink-0" />
                    {Math.floor(Math.round(estimatedDuration) / 60)}m{' '}
                    {String(Math.round(estimatedDuration) % 60).padStart(2, '0')}s
                  </span>
                  {totalUnapprovedCount > 0 ? (
                    <span className="justify-self-end px-1 py-0.2 bg-amber-500/20 dark:bg-amber-950/90 border border-amber-500/60 rounded-xs text-[9.5px] font-bold text-amber-800 dark:text-amber-300 shrink-0">
                      !{totalUnapprovedCount}
                    </span>
                  ) : (
                    <span className="justify-self-end text-[10px] text-tc-emerald-hi font-semibold shrink-0">
                      OK
                    </span>
                  )}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShopSettingsTab('CALIBRATION')}
                className="w-full text-[10px] text-tc-sky hover:underline cursor-pointer"
              >
                Calibrate cycle time
                {cycleTimeFactor !== 1 ? ` (${cycleTimeFactor.toFixed(3)}x)` : ''}
              </button>
            </div>
          </aside>

          {/* Left Panel Drag Resize Splitter */}
          <div
            onPointerDown={(e) => startSplitterDrag(e, 'LEFT', e.clientX, leftPanelWidth)}
            onDoubleClick={() => setLeftPanelWidth(300)}
            title="Drag to resize Program Flow sidebar (double-click to reset)"
            className={`relative z-20 w-1 shrink-0 cursor-col-resize select-none transition-colors after:content-[''] after:absolute after:-inset-x-1.5 after:inset-y-0 ${
              activeResizeTarget === 'LEFT' ? 'bg-[#f59e0b]' : 'bg-tc-s7 hover:bg-[#f59e0b]'
            }`}
          />
        </>
      )}
      {rearSetupDialogOpen && op2Setup && (
        <RearSetupDialog
          status={rearDrawingStatus}
          rearOdProfile={activeSetup === 2 ? odProfile : op2Setup.odProfile}
          rearIdProfile={activeSetup === 2 ? idProfile : op2Setup.idProfile}
          preview={rearDrawingPreview}
          error={rearSetupError}
          onRefreshStockAndJaws={() => {
            const prepared = prepareRearGripSelection();
            if (prepared) {
              setRearSetupDialogOpen(false);
              setRearDrawingPreview(null);
              setRearGripSelection({ action: 'refresh', prepared });
            }
          }}
          onPreviewDrawingUpdate={() => {
            const next = prepareRearDrawingUpdate();
            if (!next) {
              setRearSetupError('Could not prepare the drawing update. Switch to the front setup and try again.');
              return;
            }
            setRearSetupError(null);
            setRearDrawingPreview(next);
          }}
          onApplyDrawingUpdate={() => {
            if (!rearDrawingPreview) return;
            applyRearDrawingUpdate(rearDrawingPreview);
            setRearSetupDialogOpen(false);
            setRearDrawingPreview(null);
          }}
          onClose={() => {
            setRearSetupDialogOpen(false);
            setRearDrawingPreview(null);
            setRearSetupError(null);
          }}
        />
      )}
      {rearGripSelection && (
        <RearGripDialog
          stock={rearGripSelection.prepared.stock}
          units={units}
          action={rearGripSelection.action}
          onConfirm={(feature) => {
            if (rearGripSelection.action === 'create') {
              handleCreateRearSetup(rearGripSelection.prepared, feature);
            } else {
              handleRefreshRearStockAndJaws(rearGripSelection.prepared, feature);
            }
            setRearGripSelection(null);
          }}
          onClose={() => setRearGripSelection(null)}
        />
      )}
    </>
  );
}
