import React, { useMemo } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { describeRearTurretToolSetup } from '../data/presets';
import { CamWarning, IsoTool, ToolpathMoveType, ToolpathSegment } from '../types/cam';
import { collisionTimelineTicks } from '../utils/collisionTimeline';
import { lenUnitLabel, toDisplayLen } from '../utils/units';
import { TOOLPATH_LEGEND, toolpathColor, toolpathMoveColor } from '../utils/toolpathColors';
import { useTheme } from '../context/ThemeContext';

export interface SimulationTransportBarProps {
  segments: ToolpathSegment[];
  approvedWarnings: CamWarning[];
  visibleWarnings: CamWarning[];
  tools: IsoTool[];
  turret: 'REAR' | 'FRONT';
  units: 'MM' | 'INCH';
  activeLineLabel: string;
  simPlaying: boolean;
  simProgress: number;
  totalDuration: number;
  simSpeed: number;
  showDroStrip: boolean;
  onToggleDroStrip: () => void;
  onTogglePlay: () => void;
  onResetSim: () => void;
  onStepSegment: (dir: 1 | -1) => void;
  onScrub: (newProgress: number) => void;
  onSpeedChange: (speed: number) => void;
}

export const SimulationTransportBar = React.memo(function SimulationTransportBar({
  segments,
  approvedWarnings,
  visibleWarnings,
  tools,
  turret,
  units,
  activeLineLabel,
  simPlaying,
  simProgress,
  totalDuration,
  simSpeed,
  showDroStrip,
  onToggleDroStrip,
  onTogglePlay,
  onResetSim,
  onStepSegment,
  onScrub,
  onSpeedChange,
}: SimulationTransportBarProps) {
  const { isLight } = useTheme();
  const decimals = units === 'INCH' ? 4 : 3;
  const feedDecimals = units === 'INCH' ? 4 : 2;
  const uLbl = lenUnitLabel(units);

  const droState = useMemo(() => {
    const defaultTool = tools[0];
    const defaultSetup = defaultTool
      ? describeRearTurretToolSetup(defaultTool, turret)
      : { mCode: 'M03' as const, spindleDir: 'CW' as const, shortBadge: 'Inv · M03' };

    if (segments.length === 0) {
      return {
        xDisp: 0,
        zDisp: 0,
        toolCode: 'T0101',
        rpm: 0,
        spindleCode: defaultSetup.mCode,
        mountBadge: defaultSetup.shortBadge,
        feedLabel: 'RAPID',
        mode: 'G00 RAPID',
        isRapid: true,
        moveType: 'RAPID' as ToolpathMoveType,
        loadPct: 0,
        mrrCm3Min: 0,
        collisionMsg: null as string | null,
      };
    }

    let acc = 0;
    let activeIdx = segments.length - 1;
    let localT = 1;
    for (let i = 0; i < segments.length; i++) {
      if (simProgress <= acc + segments[i].duration + 1e-7 || i === segments.length - 1) {
        activeIdx = i;
        localT =
          segments[i].duration > 0
            ? Math.max(0, Math.min(1, (simProgress - acc) / segments[i].duration))
            : 1;
        break;
      }
      acc += segments[i].duration;
    }

    const seg = segments[activeIdx];
    let curXMm: number;
    let curZMm: number;
    if (seg.arc) {
      const ang = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * localT;
      curZMm = seg.arc.cz + seg.arc.r * Math.cos(ang);
      curXMm = (seg.arc.cr + seg.arc.r * Math.sin(ang)) * 2;
    } else {
      curXMm = seg.from.x + (seg.to.x - seg.from.x) * localT;
      curZMm = seg.from.z + (seg.to.z - seg.from.z) * localT;
    }

    const tool = tools.find((t) => t.id === seg.toolId) || tools[0];
    const tNum = tool ? String(seg.toolStation ?? tool.station).padStart(2, '0') : '01';
    const setupInfo = tool
      ? describeRearTurretToolSetup(tool, turret)
      : { mCode: 'M03' as const, spindleDir: 'CW' as const, shortBadge: 'Inv · M03' };
    const spindleDir: 'CW' | 'CCW' = seg.spindleDir || setupInfo.spindleDir;
    const spindleCode = spindleDir === 'CCW' ? 'M04' : 'M03';
    const dispFeed = toDisplayLen(seg.feed || 0, units);

    return {
      xDisp: toDisplayLen(curXMm, units),
      zDisp: toDisplayLen(curZMm, units),
      toolCode: seg.tCode || `T${tNum}${tNum}`,
      rpm: seg.rpm || 0,
      spindleCode,
      mountBadge: setupInfo.shortBadge,
      feedLabel: seg.type === 'RAPID' ? 'RAPID' : `F${dispFeed.toFixed(feedDecimals)}`,
      mode:
        seg.type === 'RAPID'
          ? 'G00 RAPID'
          : seg.arc
            ? seg.arc.ccw
              ? turret === 'FRONT'
                ? 'G02 CW'
                : 'G03 CCW'
              : turret === 'FRONT'
                ? 'G03 CCW'
                : 'G02 CW'
            : `G01 ${seg.type}`,
      isRapid: seg.type === 'RAPID',
      moveType: seg.type,
      loadPct: seg.spindleLoadPct ?? 0,
      mrrCm3Min: seg.mrrCm3Min ?? 0,
      collisionMsg: seg.collision ? seg.collision.message : null,
    };
  }, [segments, simProgress, tools, turret, units, feedDecimals]);

  const collisionTicks = useMemo(() => {
    return collisionTimelineTicks(segments, totalDuration, approvedWarnings, visibleWarnings);
  }, [segments, totalDuration, approvedWarnings, visibleWarnings]);

  const scrubValue = totalDuration > 0 ? Math.round((simProgress / totalDuration) * 1000) : 0;

  return (
    <div className="shrink-0 bg-tc-s3 border-t border-tc-b2 px-3 py-1.5 flex flex-col gap-1 select-none">
      {/* Collapsible Live Fanuc DRO & Kienzle Spindle Power Strip (Strictly fixed h-6 single-line height to prevent 3D viewport reflow) */}
      {showDroStrip && (
        <div className="h-6 flex items-center justify-between gap-3 pb-1 border-b border-tc-b1 font-mono tabular-nums text-xs overflow-hidden whitespace-nowrap">
          <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
            <div className="shrink-0">
              <span className="text-tc-fg4 mr-1">X (Ø)</span>
              <span className="text-tc-amber-hi font-semibold">
                {droState.xDisp.toFixed(decimals)}
              </span>
              <span className="text-[10px] text-tc-fg5 ml-0.5">{uLbl}</span>
            </div>
            <div className="shrink-0">
              <span className="text-tc-fg4 mr-1">Z</span>
              <span className="text-tc-sky font-semibold">{droState.zDisp.toFixed(decimals)}</span>
              <span className="text-[10px] text-tc-fg5 ml-0.5">{uLbl}</span>
            </div>
            <span className="text-tc-fg6 shrink-0" aria-hidden="true">
              ·
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-tc-amber font-semibold">{droState.toolCode}</span>
              <span
                className="text-[10.5px] text-tc-fg4 shrink-0"
                title="Turret Tool Mounting & Spindle Rotation"
              >
                {droState.mountBadge}
              </span>
              <span className="text-tc-fg6" aria-hidden="true">
                ·
              </span>
              <span
                className={`font-semibold ${
                  droState.spindleCode === 'M04'
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {droState.spindleCode} S{droState.rpm}
              </span>
              <span className="text-tc-fg6" aria-hidden="true">
                ·
              </span>
              <span className="text-tc-fg1 inline-block min-w-[56px]">{droState.feedLabel}</span>
            </div>
            <span className="text-tc-fg6 shrink-0" aria-hidden="true">
              ·
            </span>
            <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
              <span
                className="shrink-0"
                style={{ color: toolpathMoveColor(droState.moveType, isLight) }}
              >
                {droState.mode}
              </span>
              <span className="text-tc-fg6 shrink-0" aria-hidden="true">
                /
              </span>
              <span className="text-tc-fg4 truncate">{activeLineLabel}</span>
            </div>
          </div>

          {droState.collisionMsg && (
            <div className="h-5 flex items-center shrink-0">
              <span
                className="h-5 px-2 rounded-xs bg-red-500/20 dark:bg-red-950/80 border border-red-500 text-red-800 dark:text-red-200 text-[10.5px] font-semibold inline-flex items-center truncate max-w-[260px]"
                title={droState.collisionMsg}
              >
                COLLISION: {droState.collisionMsg}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Primary Transport Row: Play/Step/Reset + Power Load Timeline Scrubber + Speed + Cycle + DRO Toggle */}
      <div className="h-7 flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-pressed={simPlaying}
          className="px-2.5 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] rounded-sm text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          title={simPlaying ? 'Pause Simulation (Space)' : 'Play Simulation (Space)'}
        >
          {simPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          {simPlaying ? 'Pause' : 'Simulate'}
        </button>
        <button
          type="button"
          onClick={() => onStepSegment(-1)}
          aria-label="Previous toolpath move"
          className="p-1 bg-tc-s5 hover:bg-tc-s7 text-tc-fg1 rounded-sm border border-tc-b3 cursor-pointer shrink-0"
          title="Previous Toolpath Move ([)"
        >
          <SkipBack className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onStepSegment(1)}
          aria-label="Next toolpath move"
          className="p-1 bg-tc-s5 hover:bg-tc-s7 text-tc-fg1 rounded-sm border border-tc-b3 cursor-pointer shrink-0"
          title="Next Toolpath Move (])"
        >
          <SkipForward className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onResetSim}
          aria-label="Reset simulation to start"
          className="p-1 bg-tc-s5 hover:bg-tc-s7 text-tc-fg1 rounded-sm border border-tc-b3 cursor-pointer shrink-0"
          title="Reset Simulation to Start"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        {/* Timeline Scrubber + Collision Markers */}
        <div className="relative flex-1 min-w-[90px] flex items-center">
          <input
            type="range"
            min={0}
            max={1000}
            value={scrubValue}
            onChange={(e) => onScrub((Number(e.target.value) / 1000) * totalDuration)}
            className="w-full accent-[#f59e0b] cursor-pointer h-1.5 bg-tc-s5 rounded-xs"
            aria-label="Simulation timeline scrubber"
          />
          {collisionTicks.map((ct, idx) => (
            <span
              key={idx}
              style={{ left: `${ct.pct}%` }}
              title={`Collision: ${ct.msg}`}
              className="absolute -top-1 w-1.5 h-3.5 bg-red-500 rounded-xs pointer-events-none"
            />
          ))}
        </div>

        {!showDroStrip && (
          <span className="inline text-[11px] font-mono tabular-nums text-tc-fg3 whitespace-nowrap shrink-0">
            Ø{droState.xDisp.toFixed(decimals)} · Z{droState.zDisp.toFixed(decimals)} ·{' '}
            <span className="text-tc-amber">{droState.toolCode}</span>
          </span>
        )}

        <select
          value={simSpeed}
          onChange={(e) => onSpeedChange(Number(e.target.value))}
          className="bg-tc-s1 border border-tc-b2 rounded-sm px-2 py-0.5 text-xs font-mono tabular-nums text-tc-fg1 shrink-0 cursor-pointer"
          aria-label="Simulation speed multiplier"
        >
          <option value={0.5}>0.5x</option>
          <option value={1}>1.0x</option>
          <option value={2.5}>2.5x</option>
          <option value={6}>6.0x</option>
          <option value={15}>15.0x</option>
        </select>

        <span
          className="text-xs font-mono tabular-nums text-tc-fg4 whitespace-nowrap shrink-0"
          title="Raw simulation duration; calibrated job estimates are shown in Program Flow and the setup sheet"
        >
          <span className="text-[10px] mr-1">Sim</span>
          {Math.floor(Math.round(totalDuration) / 60)}m{' '}
          {String(Math.round(totalDuration) % 60).padStart(2, '0')}s
        </span>

        <div className="flex items-center gap-1.5 text-[11px] text-tc-fg4 shrink-0 pl-1 whitespace-nowrap">
          {TOOLPATH_LEGEND.map((entry, i) => (
            <React.Fragment key={entry.key}>
              {i > 0 && <span aria-hidden="true">·</span>}
              <span style={{ color: toolpathColor(entry.key, isLight) }}>{entry.label}</span>
            </React.Fragment>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleDroStrip}
          aria-pressed={showDroStrip}
          className={`px-2 py-0.5 border rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
            showDroStrip
              ? 'bg-tc-s5 border-tc-b3 text-tc-fg2 hover:text-tc-fg1'
              : 'bg-tc-s1 border-tc-b2 text-tc-fg4 hover:text-tc-fg1'
          }`}
          title="Toggle Fanuc Digital Readout Strip (H)"
        >
          {showDroStrip ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          DRO
        </button>
      </div>
    </div>
  );
});
