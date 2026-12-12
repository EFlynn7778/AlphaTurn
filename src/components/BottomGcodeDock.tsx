import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cable,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileUp,
  GitCompare,
  Pin,
  PinOff,
  Play,
  RotateCcw,
} from 'lucide-react';
import { CamWarning, CompiledLine, ControllerDialect } from '../types/cam';
import { diffLines } from '../app/lineDiff';
import { ncCodeDescription, ncTokenClass, ncWordDescription, normalizeNcWord, tokenizeNcLine } from '../utils/gcodeEditing';

const isVolatileHeaderLine = (line: string) => /^\(DATE \d{4}-\d{2}-\d{2}\)$/.test(line.trim());

export type BottomDockTab = 'GCODE' | 'FINDINGS' | 'BACKPLOT';

export interface DockTurretConflict {
  station: number;
  uniqueToolIds: string[];
  ops: Array<{ opId: string; opName: string; opIndex: number; toolId: string; toolName: string }>;
}

export interface BottomGcodeDockProps {
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  bottomDockHeight: number;
  isResizingBottom: boolean;
  onStartResizeBottom: (e: React.PointerEvent<HTMLDivElement>) => void;
  onResetBottomHeight: () => void;
  bottomTab: BottomDockTab;
  onSelectTab: (tab: BottomDockTab) => void;
  lines: CompiledLine[];
  controllerDialect: ControllerDialect;
  activeGcodeIdx: number;
  selectedOpId: string | null;
  followSimGcode: boolean;
  onToggleFollowSimGcode: (val: boolean) => void;
  onJumpToOpGcode: (opId: string) => void;
  onJumpToGcodeLine: (lineIdx: number) => void;
  useCanned: boolean;
  onToggleUseCanned: () => void;
  onCopyNc: () => void;
  onEditNc: () => void;
  onOpenDnc: () => void;
  dncMachineCount: number;
  copyBanner: string | null;
  hookError?: string | null;
  onOpenPostHookEditor?: () => void;
  // Verification Findings
  visibleWarnings: CamWarning[];
  approvedWarnings: CamWarning[];
  visibleTurretConflicts: DockTurretConflict[];
  approvedTurretConflicts: DockTurretConflict[];
  totalUnapprovedCount: number;
  totalApprovedCount: number;
  showApprovedFindings: boolean;
  onToggleShowApprovedFindings: () => void;
  onApproveAllVisibleFindings: (onlyCautions: boolean) => void;
  onRestoreAllApprovedFindings: () => void;
  onAutoResolveTurretConflicts: () => void;
  onApproveWarningKey: (sig: string, toastMsg?: string) => void;
  onUnapproveWarningKey: (sig: string) => void;
  onSelectOpBlock: (opId: string) => void;
  getWarningSignature: (w: CamWarning) => string;
  getTurretConflictSignature: (station: number, uniqueToolIds: string[]) => string;
  // External NC Backplotter
  backplotActive: boolean;
  backplotText: string;
  backplotLines: CompiledLine[];
  backplotSegmentCount: number;
  backplotWarningCount: number;
  onChangeBackplotText: (text: string) => void;
  onImportBackplotText: (text: string) => void;
  onToggleBackplotActive: (active: boolean) => void;
  onLoadCamIntoBackplot: () => void;
}

export function getCannedCycleWordTooltip(
  text: string,
  token: string,
  dialect: ControllerDialect
): string | undefined {
  const words = tokenizeNcLine(text).filter((token) => token.kind === 'word')
    .map((token) => normalizeNcWord(token.text));
  const normalizedToken = normalizeNcWord(token);
  const cycleCodes = new Set([
    'G70', 'G71', 'G72', 'G73', 'G74', 'G75', 'G76',
    'G81', 'G82', 'G83', 'G84', 'G90', 'G92', 'G94',
  ]);
  const cycleCode = words
    .map((word) => word.toUpperCase())
    .find((word) => cycleCodes.has(word));
  if (!cycleCode) return undefined;

  const wordMatch = normalizedToken.match(/^([A-Z])([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/i);
  if (!wordMatch) return undefined;
  const letter = wordMatch[1].toUpperCase();
  if (dialect === 'LINUXCNC' && ['G70', 'G71', 'G72'].includes(cycleCode)) {
    return letter === 'Q' ? `${token}: Contour subprogram number in the LinuxCNC cycle format, not a FANUC end sequence number.` : undefined;
  }
  const hasWord = (target: string) =>
    words.some((word) => word.toUpperCase().startsWith(target));
  const hasContourRange = hasWord('P') && hasWord('Q');
  const isFanuc = dialect === 'FANUC_0T' || dialect === 'FANUC_0I';
  const isG76SecondBlock = hasWord('X') || hasWord('Z');
  const isG74Tap = cycleCode === 'G74' && (dialect === 'LINUXCNC' || words.includes('M29'));
  if (
    (cycleCode === 'G90' || cycleCode === 'G92' || cycleCode === 'G94') &&
    !isFanuc &&
    dialect !== 'HAAS_NGC'
  ) {
    return undefined;
  }
  let meaning: string | undefined;

  if (letter === 'G') {
    if (normalizedToken === cycleCode) {
      const descriptions: Record<string, string> = {
        G70: 'Finish the contour identified by P and Q.',
        G71: 'Rough turning cycle that removes stock parallel to Z.',
        G72: 'Rough facing cycle that removes stock parallel to X.',
        G73: 'Repeat-pattern roughing or chip-breaking cycle; details vary by control.',
        G74: 'Face grooving / peck drilling on FANUC; may be left-hand tapping with M29.',
        G75: 'Outer/inner-diameter grooving or peck drilling cycle.',
        G76: 'Multiple-pass threading cycle; parameter format depends on controller.',
        G81: 'Simple drilling cycle.',
        G82: 'Drilling cycle with dwell at the bottom.',
        G83: 'Peck drilling cycle.',
        G84: 'Rigid tapping cycle.',
        G90: 'Turning canned cycle (FANUC/Haas).',
        G92: 'Threading canned cycle (FANUC/Haas).',
        G94: 'Facing canned cycle (FANUC/Haas).',
      };
      meaning = descriptions[cycleCode];
    } else if (normalizedToken === 'G98' || normalizedToken === 'G99') {
      meaning =
        dialect === 'FANUC_0T' || dialect === 'FANUC_0I' || dialect === 'HAAS_NGC'
          ? normalizedToken === 'G98'
            ? 'Select feed per minute in the FANUC lathe G-code system A.'
            : 'Select feed per revolution in the FANUC lathe G-code system A.'
          : 'Select a canned-cycle return mode; exact behavior depends on the controller.';
    }
  } else if (cycleCode === 'G71') {
    if (letter === 'U') meaning = hasContourRange
      ? 'X-direction finishing allowance; diameter/radius interpretation depends on the machine.'
      : 'Depth of cut per roughing pass, specified as a radius amount.';
    if (letter === 'R') meaning = hasContourRange
      ? 'Controller-specific roughing parameter; verify the exact cycle format.'
      : 'Tool escape / retract amount between roughing passes.';
    if (letter === 'D') meaning = 'Depth of cut in the one-block roughing format; units depend on controller.';
    if (letter === 'P') meaning = 'N sequence number of the first contour block.';
    if (letter === 'Q') meaning = 'N sequence number of the last contour block.';
    if (letter === 'W') meaning = 'Z-direction finishing allowance.';
    if (letter === 'F') meaning = 'Feed rate used by the roughing cycle.';
    if (letter === 'S') meaning = 'Spindle speed used by the roughing cycle.';
    if (letter === 'T') meaning = 'Tool selection used by the roughing cycle.';
  } else if (cycleCode === 'G72') {
    if (letter === 'W') meaning = hasContourRange
      ? 'Z-direction finishing allowance.'
      : 'Depth of cut per facing pass.';
    if (letter === 'R') meaning = 'Tool escape / retract amount; verify the exact cycle format.';
    if (letter === 'D') meaning = 'Depth of cut in the one-block roughing format; units depend on controller.';
    if (letter === 'P') meaning = 'N sequence number of the first contour block.';
    if (letter === 'Q') meaning = 'N sequence number of the last contour block.';
    if (letter === 'U') meaning = 'X-direction finishing allowance; diameter/radius interpretation depends on the machine.';
    if (letter === 'F') meaning = 'Feed rate used by the facing cycle.';
    if (letter === 'S') meaning = 'Spindle speed used by the facing cycle.';
    if (letter === 'T') meaning = 'Tool selection used by the facing cycle.';
  } else if (cycleCode === 'G73') {
    if (dialect === 'LINUXCNC') {
      if (letter === 'Z') meaning = 'Final drilling depth.';
      if (letter === 'R') meaning = 'Retract-plane position.';
      if (letter === 'Q') meaning = 'Peck increment for chip-breaking drilling.';
      if (letter === 'F') meaning = 'Cutting feed rate in the selected feed mode.';
    } else {
      if (letter === 'U') meaning = hasContourRange ? 'X finishing allowance.' : 'X roughing relief amount; verify radius/diameter convention.';
      if (letter === 'W') meaning = hasContourRange ? 'Z finishing allowance.' : 'Z roughing relief amount.';
      if (letter === 'R') meaning = 'Number of roughing divisions/repetitions in the FANUC two-block format.';
      if (letter === 'P') meaning = 'N sequence number of the first contour block.';
      if (letter === 'Q') meaning = 'N sequence number of the last contour block.';
      if (letter === 'F') meaning = 'Roughing feed rate.';
    }
  } else if (cycleCode === 'G76' && dialect === 'LINUXCNC') {
    const linuxMeanings: Record<string, string> = {
      P: 'Thread pitch / lead.',
      Z: 'Thread end position.',
      I: 'Peak thread depth offset from the drive line.',
      J: 'First-pass depth.',
      K: 'Full thread depth.',
      Q: 'Compound infeed angle.',
      H: 'Number of spring passes.',
    };
    meaning = linuxMeanings[letter];
  } else if (cycleCode === 'G76' && dialect === 'HAAS_NGC') {
    const haasMeanings: Record<string, string> = {
      X: 'Final thread diameter.',
      Z: 'Thread end position.',
      I: 'Thread taper amount.',
      K: 'Full thread depth.',
      D: 'First-pass depth.',
      A: 'Thread-tool angle.',
      F: 'Thread pitch / lead.',
    };
    meaning = haasMeanings[letter];
  } else if (cycleCode === 'G76') {
    if (letter === 'P') meaning = isG76SecondBlock
      ? 'Full thread height, specified as a radius amount in integer units.'
      : 'First-block packed value: finishing repetitions (first 2 digits), chamfer amount (middle 2), and tool-tip angle (last 2).';
    if (letter === 'Q') meaning = isG76SecondBlock
      ? 'Depth of the first thread cut, specified as a radius amount in integer units.'
      : 'Minimum thread-cut depth, specified as a radius amount in integer units.';
    if (letter === 'R') meaning = isG76SecondBlock
      ? 'Thread taper amount, specified as a radius.'
      : 'Thread finishing allowance, specified as a radius.';
    if (letter === 'X') meaning = 'Final thread diameter (or radius when the machine is configured for radius X).';
    if (letter === 'Z') meaning = 'Thread end position.';
    if (letter === 'F') meaning = 'Thread lead / pitch per spindle revolution.';
  } else if (cycleCode === 'G74' || cycleCode === 'G75') {
    const isFirstBlock = !hasWord('X') && !hasWord('Z') && !hasWord('P') && !hasWord('Q');
    if (letter === 'R') {
      meaning = isG74Tap
        ? 'R-plane / clearance position for the rigid tapping cycle.'
        : isFirstBlock
          ? 'Initial retract / relief amount for the cycle.'
          : 'Relief amount at the bottom of the peck cycle.';
    }
    if (letter === 'P') meaning = isG74Tap
      ? 'Bottom dwell time for rigid tapping, in milliseconds.'
      : cycleCode === 'G74'
        ? 'Incremental X-axis step for the face-peck cycle.'
        : 'Radial peck depth for the OD/ID grooving cycle.';
    if (letter === 'Q') meaning = isG74Tap
      ? 'Controller-specific tapping parameter; verify support and units.'
      : cycleCode === 'G74'
        ? 'Incremental Z-axis step / peck depth; integer units depend on controller and G20/G21.'
        : 'Axial stepover for the OD/ID grooving cycle; integer units depend on controller and G20/G21.';
    if (letter === 'X') meaning = 'Final X position for the cycle.';
    if (letter === 'Z') meaning = 'Final Z position / peck depth.';
    if (letter === 'F') meaning = 'Feed rate used during cutting.';
  } else if (cycleCode === 'G81' || cycleCode === 'G82' || cycleCode === 'G83' || cycleCode === 'G84') {
    if (letter === 'X') meaning = 'Drill / tap centerline position.';
    if (letter === 'Z') meaning = 'Drilling or tapping depth.';
    if (letter === 'R') meaning = 'Retract-plane position.';
    if (letter === 'P' && cycleCode === 'G82') meaning = 'Dwell time at the bottom of the hole.';
    if (letter === 'Q' && cycleCode === 'G83') meaning = 'Peck depth.';
    if (letter === 'F') meaning = cycleCode === 'G84' ? 'Tap pitch / lead.' : 'Cutting feed rate.';
  } else if (cycleCode === 'G90' || cycleCode === 'G92' || cycleCode === 'G94') {
    if (letter === 'X') meaning = 'Target X diameter (or radius, per machine configuration).';
    if (letter === 'Z') meaning = cycleCode === 'G92' ? 'Thread end position.' : 'Target Z position.';
    if (letter === 'R') meaning = 'Taper amount for the cycle.';
    if (letter === 'F') meaning = cycleCode === 'G92' ? 'Thread lead / pitch.' : 'Cutting feed rate.';
  } else if (cycleCode === 'G70') {
    if (letter === 'P') meaning = 'N sequence number of the first contour block.';
    if (letter === 'Q') meaning = 'N sequence number of the last contour block.';
    if (letter === 'F') meaning = 'Feed rate used for the finishing cycle.';
  }

  return meaning ? `${token}: ${meaning}` : undefined;
}

export function getGcodeWordTooltip(
  text: string,
  token: string,
  dialect: ControllerDialect
): string | undefined {
  if (ncCodeDescription(token, dialect)) return ncWordDescription(token, dialect);
  return getCannedCycleWordTooltip(text, token, dialect) ?? ncWordDescription(token, dialect);
}

export function renderSyntaxHighlightedGcode(
  text: string,
  isActive: boolean,
  dialect: ControllerDialect
): React.ReactNode {
  return (
    <>
      {tokenizeNcLine(text).map((token) => {
        const cls = ncTokenClass(token, isActive);
        const tooltip = token.kind === 'word' ? getGcodeWordTooltip(text, token.text, dialect) : undefined;
        return (
          <span key={token.from} className={tooltip ? `${cls} cursor-help` : cls} title={tooltip}>
            {token.text}
          </span>
        );
      })}
    </>
  );
}

export const BottomGcodeDock = React.memo(function BottomGcodeDock(
  props: BottomGcodeDockProps
) {
  const {
    collapsed = false,
    onToggleCollapsed,
    bottomDockHeight,
    isResizingBottom,
    onStartResizeBottom,
    onResetBottomHeight,
    bottomTab,
    onSelectTab,
    lines,
    controllerDialect,
    activeGcodeIdx,
    selectedOpId,
    followSimGcode,
    onToggleFollowSimGcode,
    onJumpToOpGcode,
    onJumpToGcodeLine,
    useCanned,
    onToggleUseCanned,
    onCopyNc,
    onEditNc,
    onOpenDnc,
    dncMachineCount,
    copyBanner,
    hookError = null,
    onOpenPostHookEditor,
    visibleWarnings,
    approvedWarnings,
    visibleTurretConflicts,
    approvedTurretConflicts,
    totalUnapprovedCount,
    totalApprovedCount,
    showApprovedFindings,
    onToggleShowApprovedFindings,
    onApproveAllVisibleFindings,
    onRestoreAllApprovedFindings,
    onAutoResolveTurretConflicts,
    onApproveWarningKey,
    onUnapproveWarningKey,
    onSelectOpBlock,
    getWarningSignature,
    getTurretConflictSignature,
    backplotActive,
    backplotText,
    backplotLines,
    backplotSegmentCount,
    backplotWarningCount,
    onChangeBackplotText,
    onImportBackplotText,
    onToggleBackplotActive,
    onLoadCamIntoBackplot,
  } = props;

  // G-code diff: compare the current program against the previous regeneration,
  // or against a pinned baseline the user chose to keep.
  const [diffView, setDiffView] = useState(false);
  const [baselinePinned, setBaselinePinned] = useState(false);
  const [baselineText, setBaselineText] = useState<string[] | null>(null);
  const currentText = useMemo(() => lines.map((l) => l.text), [lines]);
  const lastTextRef = useRef<string[]>(currentText);
  useEffect(() => {
    const prev = lastTextRef.current;
    if (prev === currentText) return;
    lastTextRef.current = currentText;
    const same =
      prev.length === currentText.length && prev.every((l, i) => l === currentText[i]);
    if (!same && !baselinePinned) setBaselineText(prev);
  }, [currentText, baselinePinned]);
  const diff = useMemo(
    () =>
      diffView && baselineText
        ? diffLines(baselineText, currentText, { ignore: isVolatileHeaderLine })
        : null,
    [diffView, baselineText, currentText]
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const backplotScrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [gcodeContextMenu, setGcodeContextMenu] = useState<{
    x: number;
    y: number;
    idx: number;
    text: string;
    opId?: string;
    mode: 'CAM' | 'BACKPLOT';
  } | null>(null);

  useEffect(() => {
    if (!gcodeContextMenu) return;
    const dismiss = () => setGcodeContextMenu(null);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setGcodeContextMenu(null);
    };
    window.addEventListener('click', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [gcodeContextMenu]);

  useEffect(() => {
    if (!followSimGcode) return;
    if (bottomTab === 'GCODE') {
      const container = scrollRef.current;
      if (!container) return;
      const el = container.querySelector<HTMLElement>(`[data-gcode-idx="${activeGcodeIdx}"]`);
      if (el) el.scrollIntoView({ block: 'nearest' });
    } else if (bottomTab === 'BACKPLOT' && backplotActive) {
      const container = backplotScrollRef.current;
      if (!container) return;
      const el = container.querySelector<HTMLElement>(`[data-bp-idx="${activeGcodeIdx}"]`);
      if (el) el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeGcodeIdx, followSimGcode, bottomTab, backplotActive]);

  const handleImportNcFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportBackplotText(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const activeLineObj = backplotActive ? backplotLines[activeGcodeIdx] : lines[activeGcodeIdx];
  const hasErrors =
    Boolean(hookError) ||
    visibleWarnings.some((w) => w.level === 'error') ||
    visibleTurretConflicts.length > 0;

  if (collapsed) {
    return (
      <div className="h-7 shrink-0 px-3 border-t border-tc-b2 bg-tc-s4 flex items-center justify-between gap-3 text-xs select-none">
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onSelectTab('GCODE');
              onToggleCollapsed?.();
            }}
            className="text-tc-fg3 hover:text-tc-amber font-medium cursor-pointer whitespace-nowrap tabular-nums"
            title="Expand Generated G-Code Dock"
          >
            G-Code ({lines.length})
          </button>
          <span className="text-tc-fg6" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            onClick={() => {
              onSelectTab('FINDINGS');
              onToggleCollapsed?.();
            }}
            className={`font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap tabular-nums ${
              hasErrors
                ? 'text-red-600 dark:text-red-400'
                : totalUnapprovedCount > 0
                ? 'text-tc-amber'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
            title="Expand Verification Findings"
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 ${
                hasErrors
                  ? 'text-red-600 dark:text-red-400'
                  : totalUnapprovedCount > 0
                  ? 'text-tc-amber'
                  : 'text-tc-emerald'
              }`}
            />
            Findings ({totalUnapprovedCount})
          </button>
          <span className="text-tc-fg6" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            onClick={() => {
              onSelectTab('BACKPLOT');
              onToggleCollapsed?.();
            }}
            className={`font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap tabular-nums ${
              backplotActive ? 'text-tc-sky' : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
            title="Expand External NC Backplotter"
          >
            <Code2 className="w-3.5 h-3.5 text-tc-sky" />
            Backplot{backplotActive ? ` (${backplotSegmentCount})` : ''}
          </button>
        </div>

        <div
          onClick={() => onToggleCollapsed?.()}
          className="flex-1 min-w-0 font-mono text-[11px] truncate text-center px-2 cursor-pointer text-tc-fg4 hover:text-tc-fg1"
          title="Active NC Block — Click to expand dock"
        >
          {activeLineObj ? (
            <>
              <span className="text-tc-fg6 mr-2 tabular-nums">
                {String(activeGcodeIdx + 1).padStart(3, '0')}
              </span>
              {renderSyntaxHighlightedGcode(activeLineObj.text, true, controllerDialect)}
            </>
          ) : (
            <span>Ready</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenDnc}
            className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            title="Configure serial DNC machine profiles"
          >
            <Cable className="w-3 h-3" /> DNC ({dncMachineCount})
          </button>
          <button
            type="button"
            onClick={onCopyNc}
            className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Copy className="w-3 h-3" /> Copy NC
          </button>
          <button type="button" onClick={onEditNc} className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] text-tc-fg3 cursor-pointer whitespace-nowrap">
            Edit G-code
          </button>
          {onToggleCollapsed && (
            <button
              type="button"
              onClick={onToggleCollapsed}
              className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] text-tc-fg1 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title="Expand G-Code & Verification Dock"
            >
              <ChevronUp className="w-3 h-3 text-tc-amber" /> Expand
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        onPointerDown={onStartResizeBottom}
        onDoubleClick={onResetBottomHeight}
        title="Drag to resize G-Code / Findings / Backplot dock (double-click to reset)"
        className={`relative z-20 h-1 shrink-0 cursor-row-resize select-none transition-colors after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0 ${
          isResizingBottom ? 'bg-[#f59e0b]' : 'bg-tc-s7 hover:bg-[#f59e0b]'
        }`}
      />
      <div
        style={{ height: `${bottomDockHeight}px` }}
        className="shrink-0 bg-tc-s1 flex flex-col overflow-hidden"
      >
        <div className="h-8 shrink-0 px-3 border-b border-tc-b2 flex items-center justify-between gap-3 bg-tc-s4 overflow-hidden">
          <div className="flex items-center gap-2.5 text-xs shrink-0">
            <button
              type="button"
              onClick={() => onSelectTab('GCODE')}
              className={`py-1 font-medium cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                bottomTab === 'GCODE'
                  ? 'text-tc-amber border-b-2 border-b-tc-amber'
                  : 'text-tc-fg4 hover:text-tc-fg1'
              }`}
            >
              G-Code ({lines.length})
            </button>
            <span className="text-tc-fg6">·</span>
            <button
              type="button"
              onClick={() => onSelectTab('FINDINGS')}
              className={`py-1 font-medium flex items-center gap-1.5 cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                bottomTab === 'FINDINGS'
                  ? 'text-tc-amber border-b-2 border-b-tc-amber'
                  : 'text-tc-fg4 hover:text-tc-fg1'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 ${
                  hasErrors
                    ? 'text-red-600 dark:text-red-400'
                    : totalUnapprovedCount > 0
                    ? 'text-tc-amber'
                    : 'text-tc-emerald'
                }`}
              />
              Findings ({totalUnapprovedCount})
              {totalApprovedCount > 0 && (
                <span className="text-[10px] font-mono text-tc-fg5 tabular-nums">
                  · {totalApprovedCount} approved
                </span>
              )}
            </button>
            <span className="text-tc-fg6">·</span>
            <button
              type="button"
              onClick={() => onSelectTab('BACKPLOT')}
              className={`py-1 font-medium flex items-center gap-1.5 cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                bottomTab === 'BACKPLOT'
                  ? 'text-tc-sky border-b-2 border-b-tc-sky'
                  : 'text-tc-fg4 hover:text-tc-fg1'
              }`}
              title="Paste or import external Fanuc/Haas/LinuxCNC G-Code to backplot and check collisions in 2D & 3D"
            >
              <Code2 className="w-3.5 h-3.5 text-tc-sky" />
              Backplot NC
              {backplotActive && (
                <span className="text-[10px] font-mono text-tc-sky">
                  · LIVE ({backplotSegmentCount})
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            {copyBanner && (
              <span className="inline-flex items-center px-2 py-0.5 bg-[#10b981]/15 border border-tc-emerald/40 rounded-xs text-[11px] font-mono text-tc-emerald-hi whitespace-nowrap truncate max-w-[320px]">
                {copyBanner}
              </span>
            )}

            {bottomTab === 'FINDINGS' && (
              <>
                {visibleWarnings.some((w) => w.level !== 'error') && (
                  <button
                    type="button"
                    onClick={() => onApproveAllVisibleFindings(true)}
                    className="px-2 py-0.5 bg-[#10b981]/15 hover:bg-[#10b981]/25 border border-tc-emerald/50 rounded-xs text-[11px] font-mono text-tc-emerald-hi cursor-pointer whitespace-nowrap shrink-0"
                    title="Approve and hide all active caution/info findings"
                  >
                    Approve Cautions
                  </button>
                )}
                {totalUnapprovedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onApproveAllVisibleFindings(false)}
                    className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] font-mono text-tc-fg2 cursor-pointer tabular-nums whitespace-nowrap shrink-0"
                    title="Approve and hide all currently shown verification findings"
                  >
                    Approve All ({totalUnapprovedCount})
                  </button>
                )}
                {totalApprovedCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={onToggleShowApprovedFindings}
                      className={`px-2 py-0.5 border rounded-xs text-[11px] font-mono cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                        showApprovedFindings
                          ? 'bg-tc-s6 border-tc-emerald/60 text-tc-emerald-hi'
                          : 'bg-tc-s5 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
                      }`}
                    >
                      {showApprovedFindings
                        ? `Hide Approved (${totalApprovedCount})`
                        : `Show Approved (${totalApprovedCount})`}
                    </button>
                    <button
                      type="button"
                      onClick={onRestoreAllApprovedFindings}
                      className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] font-mono text-tc-fg4 hover:text-tc-fg1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Reset
                    </button>
                  </>
                )}
              </>
            )}

            {bottomTab === 'GCODE' && (
              <>
                <label
                  className="flex items-center gap-1 text-[11px] font-mono text-tc-fg4 cursor-pointer whitespace-nowrap shrink-0"
                  title="Automatically scroll G-Code pane to follow active simulation move"
                >
                  <input
                    type="checkbox"
                    checked={followSimGcode}
                    onChange={(e) => onToggleFollowSimGcode(e.target.checked)}
                    className="accent-[#f59e0b]"
                  />
                  Follow Sim
                </label>
                <button
                  type="button"
                  onClick={() => setDiffView((v) => !v)}
                  aria-pressed={diffView}
                  className={`px-2 py-0.5 border rounded-xs text-[11px] font-mono flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                    diffView
                      ? 'bg-[#38bdf8]/15 border-tc-sky/60 text-tc-sky'
                      : 'bg-tc-s5 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
                  }`}
                  title={
                    baselinePinned
                      ? 'Show changes against the pinned baseline program'
                      : 'Show what changed in the G-code since the previous regeneration'
                  }
                >
                  <GitCompare className="w-3 h-3" />
                  Diff
                  {diff && (diff.added > 0 || diff.removed > 0) && (
                    <span className="tabular-nums">
                      <span className="text-tc-emerald">+{diff.added}</span>{' '}
                      <span className="text-red-600 dark:text-red-400">-{diff.removed}</span>
                    </span>
                  )}
                </button>
                {diffView && (
                  <button
                    type="button"
                    onClick={() => {
                      if (baselinePinned) {
                        setBaselinePinned(false);
                      } else {
                        setBaselineText(currentText);
                        setBaselinePinned(true);
                      }
                    }}
                    aria-pressed={baselinePinned}
                    className={`p-1 border rounded-xs cursor-pointer shrink-0 ${
                      baselinePinned
                        ? 'bg-[#38bdf8]/15 border-tc-sky/60 text-tc-sky'
                        : 'bg-tc-s5 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
                    }`}
                    title={
                      baselinePinned
                        ? 'Unpin baseline (compare against the previous regeneration again)'
                        : 'Pin the current program as the baseline for later comparisons'
                    }
                    aria-label={baselinePinned ? 'Unpin diff baseline' : 'Pin diff baseline'}
                  >
                    {baselinePinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                  </button>
                )}
                {selectedOpId && !backplotActive && (
                  <button
                    type="button"
                    onClick={() => onJumpToOpGcode(selectedOpId)}
                    className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] font-mono text-tc-sky cursor-pointer whitespace-nowrap shrink-0"
                    title="Scroll G-Code directly to selected operation's N-block"
                  >
                    Jump to Op
                  </button>
                )}
                <button
                  type="button"
                  onClick={onToggleUseCanned}
                  disabled={backplotActive}
                  className={`px-2 py-0.5 border rounded-xs text-[11px] font-mono cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    useCanned
                      ? 'bg-[#f59e0b]/20 border-tc-amber/60 text-tc-amber'
                      : 'bg-tc-s5 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
                  }`}
                  title={backplotActive ? 'Return to CAM to change generated cycles' : 'Switch between Fanuc Canned Cycles (G71/G70/G76) and Expanded G01/G02 Moves'}
                >
                  {useCanned ? 'Canned (G71/G76)' : 'Expanded (G01)'}
                </button>
                <button
                  type="button"
                  onClick={onCopyNc}
                  className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Copy className="w-3 h-3" /> Copy NC
                </button>
                <button type="button" onClick={onEditNc} className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] text-tc-fg3 cursor-pointer whitespace-nowrap shrink-0">
                  Edit G-code
                </button>
                <button
                  type="button"
                  onClick={onOpenDnc}
                  className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  title="Configure serial DNC machine profiles"
                >
                  <Cable className="w-3 h-3" /> DNC ({dncMachineCount})
                </button>
              </>
            )}

            {bottomTab === 'BACKPLOT' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".nc,.tap,.cnc,.gcode,.ngc,.txt"
                  onChange={handleImportNcFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={onLoadCamIntoBackplot}
                  className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] font-mono text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  title="Copy the currently compiled CAM program into the NC Backplotter editor"
                >
                  <RotateCcw className="w-3 h-3" /> Load CAM NC
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[11px] font-mono text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  title="Import external .nc / .tap / .cnc file from disk"
                >
                  <FileUp className="w-3 h-3" /> Import .NC
                </button>
                <button
                  type="button"
                  onClick={() => onToggleBackplotActive(!backplotActive)}
                  disabled={!backplotText.trim() && !backplotActive}
                  className={`px-2.5 py-0.5 border rounded-xs text-[11px] font-mono font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    backplotActive
                      ? 'bg-[#38bdf8] hover:bg-[#7dd3fc] border-tc-sky text-[#090a0c]'
                      : 'bg-tc-s5 hover:bg-tc-s7 border-tc-sky/60 text-tc-sky disabled:opacity-40'
                  }`}
                  title={
                    backplotActive
                      ? 'Exit external NC Backplot mode and return 2D/3D viewports to CAM operations'
                      : 'Activate live 2D/3D Dexel material removal & collision verification on the pasted NC code'
                  }
                >
                  <Play className="w-3 h-3" />
                  {backplotActive ? 'Exit Backplot' : 'Simulate Backplot'}
                </button>
              </>
            )}

            {onToggleCollapsed && (
              <button
                type="button"
                onClick={onToggleCollapsed}
                className="p-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg4 hover:text-tc-fg1 cursor-pointer shrink-0 ml-0.5"
                title="Minimize Dock to 28px Status Bar"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {hookError && !backplotActive && (
          <div           className="tc-status-danger px-3 py-1.5 border-x-0 border-t-0 flex items-center justify-between gap-3 text-xs shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
              <span className="font-mono truncate">
                Postprocessor JS Hook Error: {hookError}
              </span>
            </div>
            {onOpenPostHookEditor && (
              <button
                type="button"
                onClick={onOpenPostHookEditor}
                className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-red-500/40 rounded-xs text-[11px] font-mono text-red-800 dark:text-red-200 cursor-pointer whitespace-nowrap shrink-0"
              >
                Inspect Hook
              </button>
            )}
          </div>
        )}

        {/* Tab Body */}
        {bottomTab === 'BACKPLOT' ? (
          <div className="flex-1 grid grid-cols-2 min-h-0 divide-x divide-tc-b2">
            {/* Left: Editable NC Code Buffer */}
            <div className="flex flex-col min-h-0 bg-tc-s0">
              <div className="px-2.5 py-1 border-b border-tc-b1 flex items-center justify-between text-[10px] font-mono text-tc-fg4 bg-tc-s2">
                <span>EXTERNAL G-CODE BUFFER (G00–G03, G70–G76, G81–G83, G90/G92/G94)</span>
                <span className="tabular-nums text-tc-sky">
                  {backplotSegmentCount} moves
                  {backplotWarningCount > 0 ? ` · ${backplotWarningCount} alerts` : ''}
                </span>
              </div>
              <textarea
                value={backplotText}
                onChange={(e) => onChangeBackplotText(e.target.value)}
                spellCheck={false}
                placeholder={`Paste external Fanuc / Haas / LinuxCNC turning G-Code here or click "Load CAM NC"...\nExample:\nO1001\nG21 G18 G40 G99\nT0101\nG50 S3000\nG96 S200 M03\nG00 X52.0 Z2.0\nG01 X44.0 Z-35.0 F0.25\nG00 X80.0 Z50.0\nM30`}
                className="flex-1 w-full resize-none bg-transparent p-2.5 font-mono text-xs text-tc-fg2 placeholder-[#52525b] focus:outline-none leading-relaxed"
              />
            </div>

            {/* Right: Parsed Backplot Block Trace (click any block to scrub 2D/3D) */}
            <div
              ref={backplotScrollRef}
              onScroll={() => {
                if (gcodeContextMenu) setGcodeContextMenu(null);
              }}
              className="flex flex-col min-h-0 overflow-y-auto p-2 font-mono text-xs bg-tc-s1"
            >
              {backplotLines.length === 0 || !backplotText.trim() ? (
                <div className="h-full flex items-center justify-center text-tc-fg5 text-xs px-4 text-center">
                  Paste or import an NC program on the left, then click &ldquo;Simulate Backplot&rdquo; to verify Dexel material removal, chuck/jaw clearances, and spindle kW load in 2D &amp; 3D.
                </div>
              ) : (
                <div className="flex flex-col gap-y-0.5">
                  {backplotLines.map((line, idx) => {
                    const isActive = backplotActive && idx === activeGcodeIdx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        data-bp-idx={idx}
                        onClick={() => {
                          if (!backplotActive) onToggleBackplotActive(true);
                          onJumpToGcodeLine(idx);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setGcodeContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            idx,
                            text: line.text,
                            opId: line.opId,
                            mode: 'BACKPLOT',
                          });
                        }}
                        className={`w-full text-left px-2 py-0.5 rounded-xs truncate transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#38bdf8]/20 text-tc-sky border-l-2 border-l-tc-sky'
                            : 'hover:bg-tc-s5'
                        }`}
                        title="Click to scrub tool to this NC line · Right-click for block actions"
                      >
                        <span className="text-tc-fg6 mr-3 select-none inline-block w-8 tabular-nums">
                          {String(idx + 1).padStart(3, '0')}
                        </span>
                        {renderSyntaxHighlightedGcode(line.text, isActive, controllerDialect)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div
            ref={scrollRef}
            onScroll={() => {
              if (gcodeContextMenu) setGcodeContextMenu(null);
            }}
            className="flex-1 overflow-y-auto p-2 font-mono text-xs relative"
          >
            {bottomTab === 'GCODE' && diffView && (
              <div className="flex flex-col" role="table" aria-label="G-code changes">
                {!diff ? (
                  <div className="py-6 text-center text-tc-fg5 text-xs">
                    No earlier program to compare yet. Change an operation or setting and the
                    differences against the previous regeneration appear here (pin a baseline to
                    compare against a fixed version).
                  </div>
                ) : diff.added === 0 && diff.removed === 0 ? (
                  <div className="py-6 text-center text-tc-fg5 text-xs">
                    No G-code changes {baselinePinned ? 'since the pinned baseline' : 'in the last regeneration'}.
                  </div>
                ) : (
                  diff.lines.map((d, idx) => {
                    // Collapse long unchanged runs, keeping 2 lines of context around changes.
                    const near = (i: number) =>
                      i >= 0 && i < diff.lines.length && diff.lines[i].op !== 'same';
                    if (d.op === 'same' && ![-2, -1, 1, 2].some((o) => near(idx + o))) {
                      const prevKept =
                        idx > 0 &&
                        (diff.lines[idx - 1].op !== 'same' ||
                          [-2, -1, 1, 2].some((o) => near(idx - 1 + o)));
                      return prevKept ? (
                        <div key={idx} className="text-tc-fg6 text-[10px] py-0.5 pl-16 select-none">
                          ⋯
                        </div>
                      ) : null;
                    }
                    const cls =
                      d.op === 'add'
                        ? 'bg-[#10b981]/12 text-tc-emerald-hi'
                        : d.op === 'del'
                        ? 'bg-red-500/10 text-red-700 dark:text-red-300 line-through decoration-red-500/40'
                        : 'text-tc-fg3';
                    return (
                      <div
                        key={idx}
                        role="row"
                        className={`flex items-baseline gap-2 px-1.5 rounded-xs ${cls}`}
                      >
                        <span className="w-8 shrink-0 text-right text-[10px] text-tc-fg5 tabular-nums">
                          {d.oldNo ?? ''}
                        </span>
                        <span className="w-8 shrink-0 text-right text-[10px] text-tc-fg5 tabular-nums">
                          {d.newNo ?? ''}
                        </span>
                        <span className="w-3 shrink-0 select-none" aria-hidden>
                          {d.op === 'add' ? '+' : d.op === 'del' ? '-' : ' '}
                        </span>
                        {d.op === 'add' && d.newNo ? (
                          <button
                            type="button"
                            onClick={() => onJumpToGcodeLine(d.newNo! - 1)}
                            className="text-left cursor-pointer hover:underline whitespace-pre"
                            title="Jump the simulation to this line"
                          >
                            {d.text}
                          </button>
                        ) : (
                          <span className="whitespace-pre">{d.text}</span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
            {bottomTab === 'GCODE' && !diffView && (
              <div className="flex flex-col gap-y-0.5">
                {lines.map((line, idx) => {
                  const isActive = idx === activeGcodeIdx;
                  const isSelectedOpLine =
                    selectedOpId !== null && line.opId === selectedOpId;
                  return (
                    <button
                      key={idx}
                      type="button"
                      data-gcode-idx={idx}
                      onClick={() => {
                        onJumpToGcodeLine(idx);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setGcodeContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          idx,
                          text: line.text,
                          opId: line.opId,
                          mode: backplotActive ? 'BACKPLOT' : 'CAM',
                        });
                      }}
                      className={`w-full text-left px-2 py-0.5 rounded-xs truncate transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#f59e0b]/20 text-tc-amber border-l-2 border-l-tc-amber'
                          : isSelectedOpLine
                          ? 'bg-tc-s5/45 hover:bg-tc-s6b border-l-2 border-l-tc-sky/40'
                          : 'hover:bg-tc-s5'
                      }`}
                      title="Click to scrub 3D/2D tool position · Right-click for block actions"
                    >
                      <span className="text-tc-fg6 mr-3 select-none inline-block w-8 tabular-nums">
                        {String(idx + 1).padStart(3, '0')}
                      </span>
                      {renderSyntaxHighlightedGcode(line.text, isActive, controllerDialect)}
                    </button>
                  );
                })}
              </div>
            )}

            {bottomTab === 'FINDINGS' && (
              <div className="space-y-1.5 p-1">
                {totalUnapprovedCount === 0 && !showApprovedFindings ? (
                  <div className="text-tc-emerald flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckSquare className="w-4 h-4" />
                      <span>
                        {totalApprovedCount > 0
                          ? `Zero unapproved findings remaining (${totalApprovedCount} approved & hidden).`
                          : 'No critical findings detected. This is not a machine-safety verification.'}
                      </span>
                    </div>
                    {totalApprovedCount > 0 && (
                      <button
                        type="button"
                        onClick={onToggleShowApprovedFindings}
                        className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[10px] text-tc-fg4 hover:text-tc-fg1 cursor-pointer tabular-nums"
                      >
                        Review Approved ({totalApprovedCount})
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {visibleTurretConflicts.map((conf) => {
                      const confSig = getTurretConflictSignature(
                        conf.station,
                        conf.uniqueToolIds
                      );
                      return (
                        <div
                          key={`tconf-${conf.station}`}
                          className="p-2 rounded-xs border bg-red-500/12 dark:bg-red-950/45 border-red-500/50 text-red-800 dark:text-red-200 flex items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-semibold uppercase mr-2">
                              [TURRET CONFLICT · STN {String(conf.station).padStart(2, '0')}]
                            </span>
                            <span>
                              Multiple different tools assigned to Station{' '}
                              {String(conf.station).padStart(2, '0')}:{' '}
                              {conf.ops
                                .map((o) => `#${o.opIndex + 1} (${o.toolName})`)
                                .join(', ')}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={onAutoResolveTurretConflicts}
                              className="px-2 py-0.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-xs text-[10px] cursor-pointer"
                            >
                              Auto-Fix
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onApproveWarningKey(
                                  confSig,
                                  `Approved Station ${String(conf.station).padStart(2, '0')} finding`
                                )
                              }
                              className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-tc-fg3 hover:text-tc-emerald-hi rounded-xs text-[10px] cursor-pointer"
                            >
                              Approve
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {visibleWarnings.map((w, i) => {
                      const sig = getWarningSignature(w);
                      return (
                        <div
                          key={`${sig}-${i}`}
                          onClick={() => {
                            if (w.opId && !w.opId.startsWith('nc_')) onSelectOpBlock(w.opId);
                          }}
                          className={`p-2 rounded-xs border flex items-start justify-between gap-3 cursor-pointer ${
                            w.level === 'error'
                              ? 'tc-status-danger'
                              : 'tc-status-warning'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="font-semibold uppercase mr-2">[{w.level}]</span>
                            <span>{w.msg}</span>
                            {w.remedy && (
                              <div className="text-[11px] text-tc-fg4 mt-0.5">
                                Remedy: {w.remedy}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {w.z !== undefined && (
                              <span className="text-[11px] tabular-nums">
                                Z{w.z.toFixed(1)}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onApproveWarningKey(sig, 'Finding approved and hidden');
                              }}
                              className="px-2 py-0.5 bg-tc-s4/90 hover:bg-[#10b981]/25 border border-tc-b3 hover:border-tc-emerald/60 text-tc-fg2 hover:text-tc-emerald-hi rounded-xs text-[10px] font-semibold cursor-pointer transition-colors"
                            >
                              Approve
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {showApprovedFindings && totalApprovedCount > 0 && (
                      <div className="pt-2 mt-2 border-t border-tc-b2 space-y-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-tc-emerald font-semibold tabular-nums">
                          Approved &amp; Hidden Findings ({totalApprovedCount})
                        </div>
                        {approvedTurretConflicts.map((conf) => {
                          const confSig = getTurretConflictSignature(
                            conf.station,
                            conf.uniqueToolIds
                          );
                          return (
                            <div
                              key={`app-tconf-${conf.station}`}
                              className="p-2 rounded-xs border bg-tc-s3 border-tc-b2 text-tc-fg4 flex items-center justify-between gap-2 opacity-80"
                            >
                              <div>
                                <span className="text-tc-emerald font-semibold uppercase mr-2">
                                  [APPROVED · STN {String(conf.station).padStart(2, '0')}]
                                </span>
                                <span>
                                  Multiple tools on Station{' '}
                                  {String(conf.station).padStart(2, '0')}:{' '}
                                  {conf.ops
                                    .map((o) => `#${o.opIndex + 1} (${o.toolName})`)
                                    .join(', ')}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => onUnapproveWarningKey(confSig)}
                                className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-tc-fg3 rounded-xs text-[10px] shrink-0 cursor-pointer"
                              >
                                Unapprove
                              </button>
                            </div>
                          );
                        })}
                        {approvedWarnings.map((w, idx) => {
                          const sig = getWarningSignature(w);
                          return (
                            <div
                              key={`app-w-${sig}-${idx}`}
                              onClick={() => {
                                if (w.opId && !w.opId.startsWith('nc_'))
                                  onSelectOpBlock(w.opId);
                              }}
                              className="p-2 rounded-xs border bg-tc-s3 border-tc-b2 text-tc-fg4 flex items-center justify-between gap-3 cursor-pointer opacity-80"
                            >
                              <div className="min-w-0">
                                <span className="text-tc-emerald font-semibold uppercase mr-2">
                                  [APPROVED · {w.level}]
                                </span>
                                <span>{w.msg}</span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onUnapproveWarningKey(sig);
                                }}
                                className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-tc-fg3 rounded-xs text-[10px] shrink-0 cursor-pointer"
                              >
                                Unapprove
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Desktop Right-Click Context Menu for G-Code & Backplot Lines */}
      {gcodeContextMenu && (
        <div
          style={{
            left: `${Math.min(window.innerWidth - 232, gcodeContextMenu.x)}px`,
            top: `${Math.min(window.innerHeight - 175, gcodeContextMenu.y)}px`,
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 bg-tc-s3 border border-tc-b3 rounded-sm shadow-2xl py-1 text-xs font-mono"
        >
          <div className="px-3 py-1 border-b border-tc-b1 text-[10px] text-tc-fg5 truncate tabular-nums">
            Line {String(gcodeContextMenu.idx + 1).padStart(3, '0')} · {gcodeContextMenu.text.trim() || '(blank)'}
          </div>
          <button
            type="button"
            onClick={() => {
              if (gcodeContextMenu.mode === 'BACKPLOT') {
                if (!backplotActive) onToggleBackplotActive(true);
              } else if (backplotActive) {
                onToggleBackplotActive(false);
              }
              onJumpToGcodeLine(gcodeContextMenu.idx);
              setGcodeContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 text-tc-amber hover:bg-tc-s6b cursor-pointer whitespace-nowrap"
          >
            Scrub Simulation to Block
          </button>
          {gcodeContextMenu.mode === 'CAM' &&
            gcodeContextMenu.opId &&
            !gcodeContextMenu.opId.startsWith('nc_') && (
              <button
                type="button"
                onClick={() => {
                  if (gcodeContextMenu.opId) onSelectOpBlock(gcodeContextMenu.opId);
                  setGcodeContextMenu(null);
                }}
                className="w-full text-left px-3 py-1.5 text-tc-sky hover:bg-tc-s6b cursor-pointer whitespace-nowrap"
              >
                Select Generating Operation
              </button>
            )}
          <div className="my-1 border-t border-tc-b2" />
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(gcodeContextMenu.text);
              setGcodeContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 text-tc-fg2 hover:bg-tc-s6b cursor-pointer whitespace-nowrap"
          >
            Copy Block Line
          </button>
          <button
            type="button"
            onClick={() => {
              onCopyNc();
              setGcodeContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 text-tc-fg3 hover:bg-tc-s6b cursor-pointer whitespace-nowrap"
          >
            Copy Full NC Program
          </button>
        </div>
      )}
    </>
  );
});
