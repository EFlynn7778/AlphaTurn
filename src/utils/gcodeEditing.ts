import type { ControllerDialect } from '../types/cam';

export interface NcToken {
  text: string;
  from: number;
  to: number;
  kind: 'word' | 'comment' | 'text';
}

export function tokenizeNcLine(line: string): NcToken[] {
  const tokens: NcToken[] = [];
  const pattern = /\([^)]*(?:\)|$)|;.*$|[A-Z]\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)|[^A-Z(;]+|./gi;
  for (const match of line.matchAll(pattern)) {
    const text = match[0];
    tokens.push({
      text,
      from: match.index,
      to: match.index + text.length,
      kind: text.startsWith('(') || text.startsWith(';') ? 'comment'
        : /^[A-Z]\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/i.test(text) ? 'word' : 'text',
    });
  }
  return tokens;
}

export function normalizeNcWord(word: string): string {
  const match = /^([A-Z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/i.exec(word);
  return match ? `${match[1].toUpperCase()}${Number(match[2])}` : word.toUpperCase();
}

export function ncTokenClass(token: NcToken, active = false): string {
  if (token.kind === 'comment') return active
    ? 'text-amber-800/90 dark:text-amber-200/80' : 'text-tc-fg5 italic';
  const letter = token.kind === 'word' ? token.text[0].toUpperCase() : '';
  if (letter === 'N') return active ? 'text-amber-800/85 dark:text-amber-300/80' : 'text-tc-fg5';
  if (letter === 'G') return 'text-tc-sky font-semibold';
  if (letter === 'M') return 'text-tc-purple font-semibold';
  if (['X', 'U', 'I'].includes(letter)) return 'text-tc-sky-hi';
  if (['Z', 'W', 'K'].includes(letter)) return 'text-tc-amber-hi';
  if (['F', 'S', 'T'].includes(letter)) return 'text-tc-emerald-hi font-semibold';
  if (['R', 'P', 'Q'].includes(letter)) return 'text-tc-fg2';
  return active ? 'text-tc-fg1' : 'text-tc-fg3';
}

const gCodes: Record<string, string> = {
  G0: 'Rapid positioning. Verify clearance along the entire move.',
  G1: 'Linear cutting move at the programmed feed.',
  G2: 'Clockwise circular interpolation in the selected plane.',
  G3: 'Counterclockwise circular interpolation in the selected plane.',
  G4: 'Dwell. P/X units and interpretation depend on the controller.',
  G5: 'Spline interpolation, where supported; parameters depend on controller.',
  'G5.1': 'Quadratic spline interpolation in LinuxCNC; control-dependent elsewhere.',
  'G5.2': 'NURBS spline control points in LinuxCNC; control-dependent elsewhere.',
  'G5.3': 'End NURBS spline definition in LinuxCNC; control-dependent elsewhere.',
  G7: 'LinuxCNC lathe diameter programming for X.',
  G8: 'LinuxCNC lathe radius programming for X.',
  G9: 'Exact stop for this block, where supported.',
  G10: 'Programmable offset/data setting. Format is controller-specific.',
  G17: 'Select XY plane.',
  G18: 'Select ZX plane for lathe arcs.',
  G19: 'Select YZ plane.',
  G20: 'Program dimensions in inches.',
  G21: 'Program dimensions in millimeters.',
  G28: 'Return to machine reference via an intermediate point. Check the programmed axes.',
  'G28.1': 'Store the current position as the G28 predefined position in LinuxCNC.',
  G30: 'Return to an additional machine reference point; machine-specific.',
  'G30.1': 'Store the current position as the G30 predefined position in LinuxCNC.',
  G31: 'Skip/probe move; requires configured probing hardware.',
  G32: 'Synchronized single-pass threading on FANUC/Haas.',
  G33: 'Spindle-synchronized motion/threading; control-dependent.',
  'G33.1': 'LinuxCNC rigid tapping with synchronized spindle reversal.',
  'G38.2': 'Probe toward the workpiece; signal an error if no contact is detected (LinuxCNC).',
  'G38.3': 'Probe toward the workpiece without an error on no contact (LinuxCNC).',
  'G38.4': 'Probe away from the workpiece; error if contact is not released (LinuxCNC).',
  'G38.5': 'Probe away from the workpiece without an error on no release (LinuxCNC).',
  G40: 'Cancel tool nose/cutter radius compensation.',
  G41: 'Tool nose/cutter radius compensation left of travel.',
  G42: 'Tool nose/cutter radius compensation right of travel.',
  'G41.1': 'Dynamic cutter compensation left (LinuxCNC); controller-specific.',
  'G42.1': 'Dynamic cutter compensation right (LinuxCNC); controller-specific.',
  G43: 'Tool length compensation; format depends on controller.',
  'G43.1': 'Dynamic tool length offset (LinuxCNC); controller-specific.',
  'G43.2': 'Add a tool length offset (LinuxCNC); controller-specific.',
  G49: 'Cancel tool length compensation, where supported.',
  G50: 'FANUC/Haas lathe spindle-speed clamp with S; other forms can set coordinates.',
  G52: 'Local coordinate system offset; verify offset state.',
  G53: 'Non-modal machine-coordinate positioning.',
  G54: 'Select work coordinate system 1.',
  G55: 'Select work coordinate system 2.',
  G56: 'Select work coordinate system 3.',
  G57: 'Select work coordinate system 4.',
  G58: 'Select work coordinate system 5.',
  G59: 'Select work coordinate system 6.',
  'G59.1': 'Select work coordinate system 7 in LinuxCNC.',
  'G59.2': 'Select work coordinate system 8 in LinuxCNC.',
  'G59.3': 'Select work coordinate system 9 in LinuxCNC.',
  G61: 'Exact-stop path control, where supported.',
  'G61.1': 'LinuxCNC exact-stop path control.',
  G64: 'Continuous/blended path control, where supported.',
  G65: 'Macro call with arguments; requires controller-specific macro support.',
  G66: 'Modal macro call; controller-specific.',
  G67: 'Cancel modal macro call; controller-specific.',
  G68: 'Coordinate rotation or other controller-specific function.',
  G69: 'Cancel coordinate rotation, where supported.',
  G70: 'FANUC/Haas lathe finish cycle using contour sequence numbers P and Q.',
  G71: 'FANUC/Haas lathe longitudinal roughing cycle. One/two-block formats vary.',
  G72: 'FANUC/Haas lathe facing roughing cycle. One/two-block formats vary.',
  G73: 'FANUC lathe pattern-repeat roughing; on other controls may be chip-break drilling.',
  G74: 'FANUC lathe face peck/grooving; on other controls may be left-hand tapping.',
  G75: 'FANUC/Haas lathe radial grooving/peck cycle.',
  G76: 'Lathe multipass threading. FANUC two-block, Haas one-block, and LinuxCNC formats differ.',
  G80: 'Cancel the active drilling/tapping canned cycle.',
  G81: 'Simple drilling canned cycle.',
  G82: 'Drilling cycle with bottom dwell.',
  G83: 'Peck drilling canned cycle.',
  G84: 'Tapping canned cycle; spindle synchronization requirements vary.',
  G85: 'Boring cycle with feed in and feed out, where supported.',
  G86: 'Boring cycle with spindle stop, where supported.',
  G87: 'Back-boring or other control-specific boring cycle.',
  G88: 'Boring cycle with manual intervention, where supported.',
  G89: 'Boring cycle with dwell and feed out, where supported.',
  G90: 'Absolute distance programming.',
  'G90.1': 'Absolute arc-center coordinates, where supported.',
  G91: 'Incremental distance programming.',
  'G91.1': 'Incremental arc-center coordinates, where supported.',
  G92: 'Coordinate setting/offset; interpretation depends on controller.',
  'G92.1': 'Clear G92 coordinate offsets (LinuxCNC); controller-specific elsewhere.',
  'G92.2': 'Suspend G92 coordinate offsets (LinuxCNC); controller-specific elsewhere.',
  'G92.3': 'Restore saved G92 coordinate offsets (LinuxCNC); controller-specific elsewhere.',
  G93: 'Inverse-time feed mode.',
  G94: 'Feed per minute.',
  G95: 'Feed per spindle revolution.',
  G96: 'Constant surface speed. Set a safe maximum RPM clamp.',
  G97: 'Cancel constant surface speed; S specifies RPM.',
  G98: 'Canned cycle returns to the initial plane.',
  G99: 'Canned cycle returns to the R plane.',
  G184: 'Haas left-hand tapping cycle, where configured.',
};

const mCodes: Record<string, string> = {
  M0: 'Program stop. Operator restart is required.',
  M1: 'Optional stop, honored when optional stop is enabled.',
  M2: 'End program; reset/rewind behavior depends on controller.',
  M3: 'Spindle clockwise/forward. Check turret and tool orientation.',
  M4: 'Spindle counterclockwise/reverse. Check turret and tool orientation.',
  M5: 'Stop spindle.',
  M6: 'Tool change, where supported. Lathes commonly use a T word instead.',
  M7: 'Mist/secondary coolant on, where configured.',
  M8: 'Flood coolant on.',
  M9: 'Coolant off.',
  M10: 'Commonly chuck/fixture clamp; verify the machine builder definition.',
  M11: 'Commonly chuck/fixture unclamp; verify the machine builder definition.',
  M13: 'Commonly spindle forward and coolant on; machine-specific.',
  M14: 'Commonly spindle reverse and coolant on; machine-specific.',
  M19: 'Spindle orientation, where supported.',
  M21: 'Machine-builder auxiliary function; often tailstock-related on lathes.',
  M22: 'Machine-builder auxiliary function; often tailstock-related on lathes.',
  M29: 'FANUC rigid tapping synchronization; usually paired with spindle speed S.',
  M30: 'Program end and rewind/reset. Modal reset behavior depends on controller.',
  M48: 'Enable feed/spindle overrides, where supported.',
  M49: 'Disable feed/spindle overrides, where supported.',
  M60: 'Pallet/auxiliary change function; machine-specific.',
  M88: 'Through-tool coolant on, where configured.',
  M89: 'Through-tool coolant off, where configured.',
  M97: 'Haas local subprogram call using P and optional repeat count L.',
  M98: 'Subprogram call; P/L interpretation depends on controller.',
  M99: 'Return from subprogram or loop; context-dependent.',
};

export function ncCodeDescription(word: string, dialect: ControllerDialect): string | undefined {
  const code = normalizeNcWord(word);
  if (!/^[GM]\d+(?:\.\d+)?$/.test(code)) return undefined;
  const fanucLathe = dialect === 'FANUC_0I' || dialect === 'FANUC_0T' || dialect === 'HAAS_NGC';
  if (fanucLathe) {
    const overrides: Record<string, string> = {
      G90: 'FANUC/Haas lathe G-code system A: single-pass OD/ID turning cycle, not absolute mode.',
      G92: 'FANUC/Haas lathe G-code system A: single-pass threading cycle; F is thread lead.',
      G94: 'FANUC/Haas lathe G-code system A: facing cycle, not feed-per-minute selection.',
      G98: 'FANUC/Haas lathe feed per minute.',
      G99: 'FANUC/Haas lathe feed per spindle revolution.',
    };
    if (overrides[code]) return overrides[code];
  }
  if (dialect === 'LINUXCNC') {
    const overrides: Record<string, string> = {
      G50: 'Not a standard LinuxCNC spindle clamp. LinuxCNC CSS maximum speed is set with G96 D.',
      G61: 'LinuxCNC exact-path control; G61.1 selects exact-stop mode.',
      G70: 'LinuxCNC lathe finishing cycle, where available; Q references the contour subprogram, not a FANUC P/Q sequence range.',
      G71: 'LinuxCNC longitudinal lathe roughing, where available; Q references the contour subprogram. Format differs from FANUC.',
      G72: 'LinuxCNC facing roughing, where available; Q references the contour subprogram. Format differs from FANUC.',
      G73: 'LinuxCNC chip-breaking peck drilling cycle.',
      G74: 'LinuxCNC left-hand tapping cycle; verify synchronization and parameters.',
      G76: 'LinuxCNC multipass threading: P pitch, I peak offset, J first cut, K depth.',
      M98: 'LinuxCNC numbered subprogram call in FANUC-style syntax; do not mix subprogram styles.',
      M99: 'LinuxCNC numbered subprogram return in FANUC-style syntax; do not mix subprogram styles.',
    };
    if (overrides[code]) return overrides[code];
  }
  return (code[0] === 'G' ? gCodes : mCodes)[code] ??
    'Controller/machine-specific or undocumented here. Consult the exact controller and machine-builder manuals; simulation support is not implied.';
}

export function ncWordDescription(word: string, dialect: ControllerDialect): string | undefined {
  const code = ncCodeDescription(word, dialect);
  if (code) return `${word}: ${code}`;
  const descriptions: Record<string, string> = {
    X: 'X-axis target; diameter/radius depends on the active programming mode.',
    Z: 'Z-axis target along the spindle.',
    U: 'Incremental X move on FANUC/Haas lathes, or a cycle-specific parameter.',
    W: 'Incremental Z move on FANUC/Haas lathes, or a cycle-specific parameter.',
    I: 'Arc-center X offset, or a cycle-specific parameter.',
    J: 'Arc-center Y offset, or a cycle-specific parameter.',
    K: 'Arc-center Z offset, or a cycle-specific parameter.',
    R: 'Arc radius, retract plane, or cycle parameter; block-dependent.',
    F: 'Feed rate or thread lead; interpretation follows the feed/cycle mode.',
    S: 'Spindle RPM or surface speed, according to G96/G97.',
    T: 'Tool/turret station and offset selection; format follows the machine setup.',
    N: 'Block sequence number; may be referenced by canned cycles or subprograms.',
    O: 'Program/subprogram number.',
    P: 'Dwell, sequence reference, or cycle parameter; controller/block-dependent.',
    Q: 'Peck, sequence reference, or cycle parameter; controller/block-dependent.',
    L: 'Repeat count or cycle-specific parameter.',
    D: 'Offset number, cut depth, or cycle-specific parameter.',
    H: 'Offset number or cycle-specific parameter.',
  };
  const description = descriptions[word[0]?.toUpperCase()];
  return description ? `${word}: ${description}` : undefined;
}

export function ncCompletionCodes(dialect: ControllerDialect): Array<{ label: string; detail: string }> {
  return [...Object.keys(gCodes), ...Object.keys(mCodes)].map((code) => {
    const label = /^[GM]\d$/.test(code) ? `${code[0]}0${code[1]}` : code;
    return { label, detail: ncCodeDescription(code, dialect) ?? '' };
  });
}

export interface CycleWord {
  letter: string;
  value: string;
  from: number;
  to: number;
}

export function cycleWords(line: string): CycleWord[] {
  return tokenizeNcLine(line).filter((token) =>
    token.kind === 'word' && !['N', 'G', 'M'].includes(token.text[0].toUpperCase())
  ).map((token) => ({
    letter: token.text[0].toUpperCase(),
    value: token.text.slice(1).trim(),
    from: token.from,
    to: token.to,
  }));
}

export function ncCycleCode(line: string, dialect: ControllerDialect): string | undefined {
  const cycles = new Set(['G70', 'G71', 'G72', 'G73', 'G74', 'G75', 'G76', 'G81', 'G82', 'G83', 'G84', 'G90', 'G92', 'G94']);
  return tokenizeNcLine(line).filter((token) => token.kind === 'word')
    .map((token) => normalizeNcWord(token.text))
    .find((code) => cycles.has(code) &&
      (!['G90', 'G92', 'G94'].includes(code) || ['FANUC_0T', 'FANUC_0I', 'HAAS_NGC'].includes(dialect)));
}

export function replaceCycleWord(line: string, word: CycleWord, value: string): string {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) {
    throw new Error('Enter a numeric NC value (preserve controller-specific units).');
  }
  return line.slice(0, word.from) + word.letter + value + line.slice(word.to);
}
