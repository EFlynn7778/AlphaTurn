import { SHIPPED_POSTS } from '../data/latheData';
import type { OperationType } from '../types/cam';

export type MainWorkspaceTab = 'FLOW' | 'CONTOURS' | 'TOOLS' | 'POST';
export type FlowSelection =
  | { kind: 'SETUP' }
  | { kind: 'CONTOUR_OD' }
  | { kind: 'CONTOUR_ID' }
  | { kind: 'BLOCK'; opId: string };

export const BLOCK_TYPE_LABELS: Record<OperationType, string> = {
  FACE: 'Facing',
  STRAIGHT_TURN: 'Straight Turning',
  OD_ROUGH: 'Contour Roughing (OD)',
  OD_RADIAL_ROUGH: 'G72 X-Direction Roughing (OD)',
  OD_FINISH: 'Contour Finishing (OD)',
  OD_GROOVE: 'OD Grooving (External)',
  ID_GROOVE: 'ID Grooving (Internal)',
  FACE_GROOVE: 'Face Grooving (Axial)',
  OD_THREAD: 'External Threading',
  CENTER_DRILL: 'Center Drilling',
  DRILL: 'Axial Drilling',
  TAP: 'Rigid Tapping (G84)',
  ID_ROUGH: 'Contour Boring (ID Rough)',
  ID_FINISH: 'Contour Boring (ID Finish)',
  ID_THREAD: 'Internal Threading',
  PART_OFF: 'Parting / Cutoff',
  CUSTOM_PATH: 'Custom Path (Manual G-Moves)',
  MACHINE_FN: 'Machine Function (Stop/Note)',
};

export const BLOCK_PLAIN_HELP: Record<OperationType, string> = {
  FACE: 'Cleans saw-cut excess off the front end down to Z = 0 so every length measurement starts from a true flat face.',
  STRAIGHT_TURN:
    'Reduces outer diameter cleanly between two Z positions in straight horizontal passes without needing a full contour.',
  OD_ROUGH:
    'Removes bulk outside material quickly in stepped roughing passes, leaving a thin finish allowance.',
  OD_RADIAL_ROUGH:
    'Roughs the OD with X-direction passes (a G72 cycle on FANUC 0T and 0i posts) using a grooving or turning tool. Use it for back-turning regions a turning tool cannot reach, or for a whole contour.',
  OD_FINISH:
    'Takes a single smooth contour pass to hit final outer diameters, chamfers, and radii accurately.',
  OD_GROOVE:
    'Plunges radially into the outside diameter to cut retaining-ring slots, O-ring seats, or thread relief necks.',
  ID_GROOVE: 'Cuts an internal radial groove inside a pre-bored hole.',
  FACE_GROOVE:
    'Plunges axially into the front face of the workpiece to create circular seal or relief grooves.',
  OD_THREAD:
    'Synchronizes spindle rotation with Z feed over multiple spring passes to chase an external screw thread.',
  CENTER_DRILL:
    'Spots and countersinks a concentric center hole at Z0 using standard combined center drill tip and 60° cone depth compensation.',
  DRILL:
    'Drills down the spindle centerline to create a pilot or finished center hole before boring or cutoff.',
  TAP: 'Synchronizes spindle encoder rotation and Z feed (1.000 × pitch/rev) to cut internal threads on centerline using M29/G84, G184, or G33.1.',
  ID_ROUGH:
    'Enlarges a drilled center hole using a boring bar to rough out stepped internal bore contours.',
  ID_FINISH:
    'Makes the final smooth boring pass inside the hole for exact internal diameters and corner chamfers.',
  ID_THREAD: 'Chases an internal screw thread inside a pre-bored diameter.',
  PART_OFF: 'Slices the completed part cleanly free from the bar stock at the rear face.',
  CUSTOM_PATH:
    'Executes custom point-to-point rapid, linear, or arc tool motions entered manually.',
  MACHINE_FN:
    'Inserts a spindle stop, optional pause (M01), coolant toggle, or operator setup note.',
};

export const BLOCK_CATEGORIES: Array<{
  title: string;
  accent: string;
  items: Array<{ type: OperationType; badge: string }>;
}> = [
  {
    title: 'OD Turning',
    accent: '#38bdf8',
    items: [
      { type: 'FACE', badge: 'Z0' },
      { type: 'STRAIGHT_TURN', badge: 'ØZ' },
      { type: 'OD_ROUGH', badge: 'G71' },
      { type: 'OD_RADIAL_ROUGH', badge: 'G72' },
      { type: 'OD_FINISH', badge: 'G70' },
    ],
  },
  {
    title: 'Holemaking & ID Boring',
    accent: '#fb923c',
    items: [
      { type: 'CENTER_DRILL', badge: 'CTR' },
      { type: 'DRILL', badge: 'G74' },
      { type: 'TAP', badge: 'G84' },
      { type: 'ID_ROUGH', badge: 'ID-R' },
      { type: 'ID_FINISH', badge: 'ID-F' },
    ],
  },
  {
    title: 'Grooving & Parting',
    accent: '#f59e0b',
    items: [
      { type: 'OD_GROOVE', badge: 'G75' },
      { type: 'OD_RADIAL_ROUGH', badge: 'G72' },
      { type: 'ID_GROOVE', badge: 'ID-G' },
      { type: 'FACE_GROOVE', badge: 'F-GR' },
      { type: 'PART_OFF', badge: 'CUT' },
    ],
  },
  {
    title: 'Threading',
    accent: '#10b981',
    items: [
      { type: 'OD_THREAD', badge: 'G76' },
      { type: 'ID_THREAD', badge: 'ID-T' },
      { type: 'TAP', badge: 'TAP' },
    ],
  },
  {
    title: 'Manual & Machine Control',
    accent: '#c084fc',
    items: [
      { type: 'CUSTOM_PATH', badge: 'MAN' },
      { type: 'MACHINE_FN', badge: 'M01' },
    ],
  },
];

export function formatOpSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/** True when a post hook script is empty, the identity hook, or identical to a shipped post. */
export function isTrustedShippedScript(script: string): boolean {
  const norm = (script || '').trim();
  if (!norm) return true;
  if (norm === 'function onBlock(line, ctx) { return line; }') return true;
  return Object.values(SHIPPED_POSTS).some((p) => (p.script || '').trim() === norm);
}
