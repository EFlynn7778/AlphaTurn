import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Sparkles, Disc } from 'lucide-react';
import { CamOperation, IsoTool } from '../types/cam';
import { useTheme } from '../context/ThemeContext';

export interface TurretPocketOccupancy {
  station: number;
  ops: Array<{
    opId: string;
    opIndex: number;
    opName: string;
    toolId: string;
    toolName: string;
    toolCategory: string;
    tCode: string;
  }>;
  uniqueToolIds: string[];
  hasConflict: boolean;
}

export function formatStationTCode(
  station: number,
  offset: number,
  tDigits: '4' | '5' = '4'
): string {
  const st = Math.max(1, Math.min(99, Math.round(station || 1)));
  const effOff = offset > 0 ? Math.min(99, Math.round(offset)) : st;
  const stStr = String(st).padStart(2, '0');
  const offStr = String(effOff).padStart(tDigits === '5' ? 3 : 2, '0');
  return `T${stStr}${offStr}`;
}

export function computeTurretOccupancy(
  ops: CamOperation[],
  tools: IsoTool[],
  tDigits: '4' | '5' = '4',
  pocketCount = 8
): {
  pockets: TurretPocketOccupancy[];
  conflicts: TurretPocketOccupancy[];
  conflictByOpId: Record<string, TurretPocketOccupancy>;
} {
  const map = new Map<number, TurretPocketOccupancy>();
  const maxStationUsed = ops.reduce((maxSt, op) => {
    if (!op.enabled || op.type === 'MACHINE_FN') return maxSt;
    const tool = tools.find((t) => t.id === op.toolId);
    const st = op.toolStation ?? tool?.station ?? 1;
    return Math.max(maxSt, st);
  }, pocketCount);

  const totalPockets = Math.max(pocketCount, maxStationUsed);
  for (let s = 1; s <= totalPockets; s++) {
    map.set(s, {
      station: s,
      ops: [],
      uniqueToolIds: [],
      hasConflict: false,
    });
  }

  ops.forEach((op, idx) => {
    if (!op.enabled || op.type === 'MACHINE_FN') return;
    const tool = tools.find((t) => t.id === op.toolId) || tools[0];
    if (!tool) return;
    const st = Math.max(1, Math.round(op.toolStation ?? tool.station ?? 1));
    const off =
      op.toolOffset !== undefined
        ? op.toolOffset
        : op.toolStation !== undefined
        ? 0
        : tool.offsetNumber ?? 0;
    const tCode = formatStationTCode(st, off, tDigits);

    if (!map.has(st)) {
      map.set(st, {
        station: st,
        ops: [],
        uniqueToolIds: [],
        hasConflict: false,
      });
    }
    const entry = map.get(st)!;
    entry.ops.push({
      opId: op.id,
      opIndex: idx,
      opName: op.name,
      toolId: tool.id,
      toolName: tool.name,
      toolCategory: tool.category,
      tCode,
    });
    if (!entry.uniqueToolIds.includes(tool.id)) {
      entry.uniqueToolIds.push(tool.id);
    }
    entry.hasConflict = entry.uniqueToolIds.length > 1;
  });

  const pockets = Array.from(map.values()).sort((a, b) => a.station - b.station);
  const conflicts = pockets.filter((p) => p.hasConflict);
  const conflictByOpId: Record<string, TurretPocketOccupancy> = {};
  conflicts.forEach((c) => {
    c.ops.forEach((o) => {
      conflictByOpId[o.opId] = c;
    });
  });

  return { pockets, conflicts, conflictByOpId };
}

interface TurretDiskWidgetProps {
  mode: 'FULL' | 'POPOVER';
  ops: CamOperation[];
  tools: IsoTool[];
  tDigits: '4' | '5';
  activeStation?: number;
  selectedToolId?: string;
  turretSize?: 8 | 12;
  onTurretSizeChange?: (size: 8 | 12) => void;
  onSelectStation?: (station: number) => void;
  onSelectToolId?: (toolId: string) => void;
  onSelectOpId?: (opId: string) => void;
  onAutoResolveConflicts?: () => void;
}

export const TurretDiskWidget: React.FC<TurretDiskWidgetProps> = ({
  mode,
  ops,
  tools,
  tDigits,
  activeStation,
  selectedToolId,
  turretSize: controlledSize,
  onTurretSizeChange,
  onSelectStation,
  onSelectToolId,
  onSelectOpId,
  onAutoResolveConflicts,
}) => {
  const { isLight } = useTheme();
  const [internalSize, setInternalSize] = useState<8 | 12>(8);
  const turretSize = controlledSize ?? internalSize;
  const handleSetTurretSize = (sz: 8 | 12) => {
    setInternalSize(sz);
    onTurretSizeChange?.(sz);
  };
  const [hoveredStation, setHoveredStation] = useState<number | null>(null);

  const { pockets, conflicts } = useMemo(
    () => computeTurretOccupancy(ops, tools, tDigits, turretSize),
    [ops, tools, tDigits, turretSize]
  );

  const visibleDiskPockets = pockets.slice(0, turretSize);
  const inspectedStation = hoveredStation ?? activeStation ?? visibleDiskPockets[0]?.station ?? 1;
  const inspectedPocket = pockets.find((p) => p.station === inspectedStation) || pockets[0];

  const cx = 115;
  const cy = 115;
  const outerR = 96;
  const innerR = 44;

  const describeSector = (idx: number, count: number) => {
    const step = (Math.PI * 2) / count;
    const startAng = -Math.PI / 2 + idx * step - step * 0.46;
    const endAng = -Math.PI / 2 + idx * step + step * 0.46;
    const x1 = cx + outerR * Math.cos(startAng);
    const y1 = cy + outerR * Math.sin(startAng);
    const x2 = cx + outerR * Math.cos(endAng);
    const y2 = cy + outerR * Math.sin(endAng);
    const x3 = cx + innerR * Math.cos(endAng);
    const y3 = cy + innerR * Math.sin(endAng);
    const x4 = cx + innerR * Math.cos(startAng);
    const y4 = cy + innerR * Math.sin(startAng);
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${outerR} ${outerR} 0 0 1 ${x2.toFixed(
      1
    )} ${y2.toFixed(1)} L ${x3.toFixed(1)} ${y3.toFixed(1)} A ${innerR} ${innerR} 0 0 0 ${x4.toFixed(
      1
    )} ${y4.toFixed(1)} Z`;
  };

  return (
    <div className="bg-tc-s2 border border-tc-b2 rounded-sm p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Disc className="w-3.5 h-3.5 text-tc-amber shrink-0" />
          <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-tc-fg1 truncate">
            {mode === 'POPOVER' ? 'Click Pocket to Assign Station' : 'Active Program Turret Map'}
          </span>
          {conflicts.length > 0 ? (
            <span className="tc-status-label tc-status-danger px-1.5 py-0.5 text-[10px] shrink-0">
              <AlertTriangle className="w-3 h-3 text-red-600 dark:text-red-400" />
              {conflicts.length} Conflict{conflicts.length > 1 ? 's' : ''}
            </span>
          ) : (
            <span className="tc-status-label tc-status-success px-1.5 py-0.5 text-[10px] shrink-0">
              <CheckCircle2 className="w-3 h-3" /> Clear
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {conflicts.length > 0 && onAutoResolveConflicts && (
            <button
              type="button"
              onClick={onAutoResolveConflicts}
              className="px-2 py-0.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-xs text-[10px] font-mono flex items-center gap-1 cursor-pointer"
              title="Automatically assign conflicting tools onto free turret stations"
            >
              <Sparkles className="w-2.5 h-2.5" /> Auto-Fix
            </button>
          )}
          <div className="flex items-center bg-tc-s1 border border-tc-b2 rounded-xs p-0.5 text-[10px] font-mono">
            {([8, 12] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => handleSetTurretSize(sz)}
                className={`px-1.5 py-0.5 rounded-xs cursor-pointer ${
                  turretSize === sz
                    ? 'bg-tc-s6b text-tc-amber font-semibold'
                    : 'text-tc-fg5 hover:text-tc-fg3'
                }`}
              >
                {sz}-Stn
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        className={
          mode === 'FULL'
            ? 'grid grid-cols-12 gap-3 items-center'
            : 'flex flex-col gap-2.5 items-center'
        }
      >
        {/* Interactive SVG CNC Turret Disk */}
        <div
          className={
            mode === 'FULL'
              ? 'col-span-5 flex items-center justify-center'
              : 'w-full flex items-center justify-center'
          }
        >
          <svg
            viewBox="0 0 230 230"
            className={mode === 'FULL' ? 'w-[210px] h-[210px] select-none' : 'w-[196px] h-[196px] select-none'}
          >
            {/* Outer Turret Casting Ring */}
            <circle
              cx={cx}
              cy={cy}
              r={104}
              fill={isLight ? '#d1d6df' : '#141517'}
              stroke={isLight ? '#a6afbf' : '#2e3036'}
              strokeWidth="1.5"
            />
            {visibleDiskPockets.map((pkt, idx) => {
              const step = (Math.PI * 2) / turretSize;
              const midAng = -Math.PI / 2 + idx * step;
              const lblR = (outerR + innerR) * 0.52;
              const lx = cx + lblR * Math.cos(midAng);
              const ly = cy + lblR * Math.sin(midAng);
              const isSelected = activeStation === pkt.station;
              const isHover = hoveredStation === pkt.station;
              const isOccupied = pkt.ops.length > 0;
              const hasSelectedLibraryTool =
                selectedToolId && pkt.uniqueToolIds.includes(selectedToolId);

              const fill = pkt.hasConflict
                ? isLight
                  ? '#fee2e2'
                  : '#7f1d1d'
                : isSelected
                ? '#f59e0b'
                : hasSelectedLibraryTool
                ? isLight
                  ? '#bae6fd'
                  : '#1e3a5f'
                : isOccupied
                ? isLight
                  ? '#d0e6dc'
                  : '#1f2937'
                : isLight
                ? '#e3e6ed'
                : '#1b1c1f';
              const stroke = pkt.hasConflict
                ? '#ef4444'
                : isSelected || isHover
                ? isLight
                  ? '#d97706'
                  : '#f59e0b'
                : hasSelectedLibraryTool
                ? isLight
                  ? '#0284c7'
                  : '#38bdf8'
                : isOccupied
                ? '#10b981'
                : isLight
                ? '#adb5c4'
                : '#32353d';
              const textFill = isSelected
                ? '#141517'
                : pkt.hasConflict
                ? isLight
                  ? '#991b1b'
                  : '#fecaca'
                : isOccupied
                ? isLight
                  ? '#171a20'
                  : '#f4f4f5'
                : isLight
                ? '#5e6777'
                : '#71717a';

              const shortCat =
                pkt.ops[0]?.toolCategory === 'OD_TURN'
                  ? 'OD'
                  : pkt.ops[0]?.toolCategory === 'ID_BORE'
                  ? 'ID'
                  : pkt.ops[0]?.toolCategory === 'GROOVE'
                  ? 'GRV'
                  : pkt.ops[0]?.toolCategory === 'FACE_GROOVE'
                  ? 'FGR'
                  : pkt.ops[0]?.toolCategory === 'THREAD'
                  ? 'THD'
                  : pkt.ops[0]?.toolCategory === 'DRILL'
                  ? 'DRL'
                  : '';

              return (
                <g
                  key={pkt.station}
                  onMouseEnter={() => setHoveredStation(pkt.station)}
                  onMouseLeave={() => setHoveredStation(null)}
                  onClick={() => {
                    onSelectStation?.(pkt.station);
                    if (mode === 'FULL' && pkt.uniqueToolIds.length === 1) {
                      onSelectToolId?.(pkt.uniqueToolIds[0]);
                    }
                  }}
                  className="cursor-pointer"
                >
                  <path
                    d={describeSector(idx, turretSize)}
                    fill={fill}
                    fillOpacity={isSelected ? 0.92 : 0.85}
                    stroke={stroke}
                    strokeWidth={isSelected || pkt.hasConflict ? 1.8 : 1.1}
                  />
                  <text
                    x={lx}
                    y={shortCat ? ly - 2.5 : ly + 3.5}
                    textAnchor="middle"
                    fill={textFill}
                    className="text-[10px] font-mono font-bold pointer-events-none"
                  >
                    T{String(pkt.station).padStart(2, '0')}
                  </text>
                  {shortCat && (
                    <text
                      x={lx}
                      y={ly + 8.5}
                      textAnchor="middle"
                      fill={
                        isSelected
                          ? '#141517'
                          : pkt.hasConflict
                          ? isLight
                            ? '#b91c1c'
                            : '#fca5a5'
                          : isLight
                          ? '#0369a1'
                          : '#38bdf8'
                      }
                      className="text-[8px] font-mono font-semibold pointer-events-none"
                    >
                      {pkt.hasConflict ? '!!' : shortCat}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Center Turret Hub */}
            <circle
              cx={cx}
              cy={cy}
              r={innerR - 4}
              fill={isLight ? '#eaedf2' : '#18191c'}
              stroke={isLight ? '#a6afbf' : '#383b42'}
              strokeWidth="1.4"
            />
            <text
              x={cx}
              y={cy - 4}
              textAnchor="middle"
              fill={isLight ? '#b45309' : '#f59e0b'}
              className="text-[10px] font-mono font-bold"
            >
              STN {String(inspectedStation).padStart(2, '0')}
            </text>
            <text
              x={cx}
              y={cy + 9}
              textAnchor="middle"
              fill={isLight ? '#495160' : '#a1a1aa'}
              className="text-[8.5px] font-mono"
            >
              {inspectedPocket && inspectedPocket.ops.length > 0
                ? `${inspectedPocket.ops.length} op${inspectedPocket.ops.length > 1 ? 's' : ''}`
                : 'EMPTY'}
            </text>
          </svg>
        </div>

        {/* Station Occupancy Matrix / Inspected Station Detail */}
        <div className={mode === 'FULL' ? 'col-span-7 space-y-2 w-full' : 'w-full space-y-1.5'}>
          {mode === 'FULL' ? (
            <div className="grid grid-cols-2 gap-1.5 max-h-[196px] overflow-y-auto pr-0.5">
              {pockets.map((pkt) => {
                const isOccupied = pkt.ops.length > 0;
                const firstToolName = pkt.ops[0]?.toolName;
                return (
                  <button
                    key={pkt.station}
                    type="button"
                    onMouseEnter={() => setHoveredStation(pkt.station)}
                    onMouseLeave={() => setHoveredStation(null)}
                    onClick={() => {
                      onSelectStation?.(pkt.station);
                      if (pkt.uniqueToolIds[0]) {
                        onSelectToolId?.(pkt.uniqueToolIds[0]);
                      }
                    }}
                    className={`text-left px-2 py-1.5 rounded-xs border text-[11px] font-mono transition-colors cursor-pointer ${
                      pkt.hasConflict
                        ? 'bg-red-500/12 dark:bg-red-950/45 border-red-500/60 text-red-800 dark:text-red-200'
                        : activeStation === pkt.station
                        ? 'bg-tc-s6b border-tc-amber text-tc-fg1'
                        : isOccupied
                        ? 'bg-tc-s4 border-tc-b2 hover:border-tc-emerald/60 text-tc-fg2'
                        : 'bg-tc-s1 border-tc-b1 hover:border-tc-b3 text-tc-fg5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={
                          pkt.hasConflict
                            ? 'text-red-700 dark:text-red-300 font-bold'
                            : isOccupied
                            ? 'text-tc-amber font-semibold'
                            : 'text-tc-fg5'
                        }
                      >
                        Stn {String(pkt.station).padStart(2, '0')}
                      </span>
                      <span className="text-[9.5px] text-tc-fg4">
                        {pkt.hasConflict
                          ? `${pkt.uniqueToolIds.length} tools!`
                          : isOccupied
                          ? `${pkt.ops.length} op${pkt.ops.length > 1 ? 's' : ''}`
                          : 'Free'}
                      </span>
                    </div>
                    <div className="truncate text-[10px] mt-0.5">
                      {pkt.hasConflict
                        ? pkt.ops.map((o) => o.toolName).join(' vs ')
                        : firstToolName || '— Open pocket —'}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            inspectedPocket && (
              <div
                className={`p-2 rounded-xs border text-[11px] font-mono ${
                  inspectedPocket.hasConflict
                    ? 'bg-red-500/10 dark:bg-red-950/40 border-red-500/50 text-red-800 dark:text-red-200'
                    : 'bg-tc-s1 border-tc-b2 text-tc-fg3'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-tc-amber">
                    Station T{String(inspectedPocket.station).padStart(2, '0')}
                  </span>
                  <span className="text-[10px] text-tc-fg4">
                    {inspectedPocket.ops.length === 0
                      ? 'Open Pocket — Click to Assign'
                      : `${inspectedPocket.ops.length} operation(s)`}
                  </span>
                </div>
                {inspectedPocket.ops.length > 0 && (
                  <div className="mt-1 space-y-0.5">
                    {inspectedPocket.ops.map((o) => (
                      <div
                        key={o.opId}
                        onClick={() => onSelectOpId?.(o.opId)}
                        className="flex items-center justify-between text-[10px] text-tc-fg4 hover:text-tc-fg1 cursor-pointer truncate"
                      >
                        <span className="truncate">
                          #{o.opIndex + 1} {o.opName}
                        </span>
                        <span className="text-tc-sky shrink-0 ml-2">{o.toolName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
