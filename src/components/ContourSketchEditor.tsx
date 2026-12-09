import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Hand,
  ScanSearch,
  Crosshair,
  Grid,
  Magnet,
  Ruler,
  Trash2,
  Layers,
  ArrowLeft,
  ShieldCheck,
  AlertTriangle,
  Sparkles,
  Eye,
  ArrowLeftRight,
  Check,
  X,
} from 'lucide-react';
import {
  CustomJawProfile,
  OperationType,
  ProfileVertex,
  StockConfig,
  ToolpathSegment,
} from '../types/cam';
import { computeWorkholdingGeometry } from '../data/latheData';
import { resolveProfile, reverseProfileVertices } from '../engine/camEngine';
import { NumericInput } from './NumericInput';
import { fromDisplayLen, lenUnitLabel, toDisplayLen } from '../utils/units';
import { useTheme } from '../context/ThemeContext';
import { toolpathMoveColor } from '../utils/toolpathColors';
import { cleanupRemovedSketchGeometry, removeUnusedSketchPoints, sketchGeometryPointIds } from '../utils/sketchCleanup';
import {
  DEFAULT_SKETCH_SNAPS, duplicateSketchSelection, findSketchGaps, mergeSketchGaps,
  nearestSketchSnap, parseSketchNumber, sketchConstraintIssues, sketchGridSteps,
  fixedSketchPointIds, fixedSketchPointsMoved, replaceSketchFeature, getSketchPiece,
  type SketchSnapOptions,
} from '../utils/sketchEditing';
import { LatheProfileBuilder } from './LatheProfileBuilder';
import { canRestoreSketchCorner, recordSketchCorner, restoreSketchCorner, type SketchCornerFeature } from '../utils/sketchCorners';

// ============================================================================
// SKETCH EDITOR CONSTANTS & TYPES
// ============================================================================

export type SketchToolName =
  | 'select'
  | 'pan'
  | 'zoom_box'
  | 'line'
  | 'centerline'
  | 'rect'
  | 'rect_center'
  | 'circle'
  | 'arc_centre'
  | 'arc_three'
  | 'arc_tangent'
  | 'point'
  | 'trim'
  | 'extend'
  | 'mirror'
  | 'dimension'
  | 'measure';

export type RelationKind =
  | 'horizontal'
  | 'vertical'
  | 'parallel'
  | 'perpendicular'
  | 'collinear'
  | 'angle_rel'
  | 'equal'
  | 'tangent'
  | 'fixed'
  | 'point_on'
  | 'midpoint'
  | 'join';

export type ModifyKind =
  | 'id_feature'
  | 'od_feature'
  | 'jaw_stop'
  | 'construction'
  | 'centre'
  | 'cutting'
  | 'rapid'
  | 'fillet'
  | 'chamfer'
  | 'offset';

export interface SketchPoint {
  id: number;
  x: number; // Radial X (mm, radius above spindle axis)
  z: number; // Axial Z (mm, +Z to the right)
  locked?: boolean;
  label?: string;
}

export interface SketchLine {
  id: number;
  kind: 'line';
  p1: number;
  p2: number;
  feature?: 'OD' | 'ID';
  construction?: boolean;
  centre?: boolean;
  cutting?: boolean;
  rapid?: boolean;
}

export interface SketchArc {
  id: number;
  kind: 'arc';
  centre: number;
  start: number;
  end: number; // if start === end, full circle
  ccw: boolean;
  feature?: 'OD' | 'ID';
  construction?: boolean;
  cutting?: boolean;
}

export type SketchPiece = SketchLine | SketchArc;

export type ConstraintType =
  | 'horizontal'
  | 'vertical'
  | 'parallel'
  | 'perpendicular'
  | 'collinear'
  | 'equal'
  | 'tangent'
  | 'fixed'
  | 'point_on'
  | 'midpoint'
  | 'distance'
  | 'distance_x'
  | 'distance_z'
  | 'diameter'
  | 'radius'
  | 'angle';

export interface SketchConstraint {
  id: number;
  kind: ConstraintType;
  refs: number[]; // point IDs or piece IDs (negative -1 = ORIGIN, -2 = AXIS_LINE)
  value?: number; // mm or deg for dimensions / angle relations
  offsetZ?: number; // label placement offset in world Z
  offsetX?: number; // label placement offset in world X
  userMoved?: boolean; // true once user manually drags/places the dimension label
  driven?: boolean; // true for non-driving reference dimension/angle
}

export interface SketchModel {
  points: Record<number, SketchPoint>;
  lines: Record<number, SketchLine>;
  arcs: Record<number, SketchArc>;
  constraints: Record<number, SketchConstraint>;
  nextId: number;
  cornerFeatures?: Record<number, SketchCornerFeature>;
}

export const ORIGIN_ID = -1;
export const AXIS_LINE_ID = -2;

export const PROMPTS: Record<string, string> = {
  select:
    'Click any entity to select (Shift/Ctrl multi-selects) and reveal quick Relations. Drag to move, drag empty space for Window/Crossing box, or press S for Shortcut Bar.',
  pan: 'Drag anywhere on the canvas to pan the view. Scroll the mouse wheel to zoom toward the cursor.',
  zoom_box:
    'Drag a rectangle around the area you want to magnify. Press Esc to return to Select.',
  line:
    'Click start and end points (chains continuously). Press A for Tangent Arc, Shift for 45°/Ortho lock, Tab for exact ØX/Z, or Double-click / Esc to end chain.',
  centerline:
    'Click start and end points to chain dashed construction centrelines (dimensions to centrelines create Ø diameters). Double-click or Esc ends the chain.',
  rect: 'Click the first corner, then click the opposite corner to create a 4-line Corner Rectangle with H/V relations.',
  rect_center:
    'Click the centre point, then click a corner to create a symmetric Center Rectangle with dashed construction diagonals.',
  circle: 'Click the centre point, then click a point on the circle (or press Tab to type Radius R).',
  arc_centre:
    'Click the centre, then the start point, then the end point of the arc.',
  arc_three: 'Click the start point, then the end point, then a point on the arc.',
  arc_tangent:
    'Click an existing endpoint of a line or arc, then click the end of the tangent arc (press L to switch back to Line).',
  trim:
    'Power Trim: hover to preview red sub-segment, then click or drag across segments to trim up to the nearest intersection.',
  extend:
    'Extend Entities (E): hover near the end of a line to preview ray extension to the nearest boundary, spindle axis, or Z0 datum; click to extend.',
  point: 'Click to place a point, or click an existing point to select it.',
  dimension:
    'Smart Dimension (D): click a line, arc, two lines (angle), line + spindle axis (taper angle), two points, or point + axis (Ø diameter).',
  measure:
    'Measure (M): click two snapped points to read axial distance, diameter difference, and straight-line distance without adding a constraint. Esc clears the current measurement.',
  mirror:
    'Click the line to mirror the selected pieces about: any line, construction/centre line, or the spindle axis.',
  horizontal:
    'Click a line, or two points (including the origin), to make them horizontal (level in Z).',
  vertical:
    'Click a line, or two points (including the origin), to make them vertical (aligned in Z).',
  parallel: 'Click two lines to make them parallel (∥).',
  perpendicular: 'Click two lines to make them perpendicular (⊥).',
  collinear: 'Collinear: click two lines to lock them onto the same infinite line.',
  angle_rel:
    'Angle Relation (∠, G): click a line, then click a second line or the Spindle Z-Axis (or click empty space to lock taper angle to Z-Axis).',
  equal: 'Click two lines, or two arcs/circles, to make their lengths/radii equal (=).',
  tangent: 'Click a line and an arc, or two arcs, to make them tangent.',
  fixed: 'Click a point or piece to lock it in place.',
  point_on: 'Click a point and a line or arc to constrain the point onto the curve.',
  midpoint: 'Click a point and a line to lock the point to the midpoint of the line.',
  join: 'Click two points to merge them into a single coincident vertex.',
  id_feature:
    'Click any line or arc to mark it as an ID Bore feature (orange), or select contours first and click ID Feature.',
  od_feature:
    'Click any line or arc to mark it as an OD Turning contour (blue), or select contours first and click OD Feature.',
  jaw_stop:
    'Click any point or vertical shoulder edge on the jaw (or anywhere along Z) to place the workpiece stop shoulder.',
  construction: 'Click a piece to toggle construction (helper) geometry on or off.',
  centre: 'Click a line to toggle centreline styling on or off.',
  fillet:
    'Click a corner vertex (or 2 meeting lines) to auto-apply a concave (inside) or convex (outside) fillet. Click an existing fillet arc to reverse it, or hold Alt to invert.',
  chamfer: 'Click a corner vertex where two straight lines meet to bevel it with a chamfer.',
  offset:
    'Offset Entities: set distance in Offset box, then click a contour chain on the side to offset inward or outward.',
};

export const RELATION_TAG_TEXT: Partial<Record<ConstraintType, string>> = {
  horizontal: 'H',
  vertical: 'V',
  fixed: 'F',
  parallel: '∥',
  perpendicular: '⊥',
  collinear: 'col',
  equal: '=',
  tangent: 'tan',
  point_on: 'on',
  midpoint: 'mid',
};

export const TOOLBOX_SECTIONS: Array<{
  heading: string;
  items: Array<{
    id: string;
    tip: string;
    group: 'tool' | 'relation' | 'modify' | 'general';
    onlyMode?: 'CONTOUR' | 'JAW';
    hotkey?: string;
  }>;
}> = [
  {
    heading: 'Draw',
    items: [
      {
        id: 'select',
        tip: 'Select / Move: click or drag entities (Esc) — press S for Shortcut Bar',
        group: 'tool',
        hotkey: 'Esc',
      },
      { id: 'line', tip: 'Line (L) — chains continuously; double-click to end chain', group: 'tool', hotkey: 'L' },
      { id: 'centerline', tip: 'Centerline — dashed construction axis line', group: 'tool' },
      { id: 'rect', tip: 'Corner Rectangle (R) — click two opposite corners', group: 'tool', hotkey: 'R' },
      { id: 'rect_center', tip: 'Center Rectangle — click center then corner (with diagonals)', group: 'tool' },
      { id: 'circle', tip: 'Circle (C) — centre, then point on edge', group: 'tool', hotkey: 'C' },
      { id: 'arc_centre', tip: 'Centerpoint Arc (centre, start, end)', group: 'tool' },
      { id: 'arc_three', tip: '3-Point Arc (start, end, point on arc)', group: 'tool' },
      {
        id: 'arc_tangent',
        tip: 'Tangent Arc (A) — from endpoint of line/arc to end point',
        group: 'tool',
        hotkey: 'A',
      },
      { id: 'point', tip: 'Point', group: 'tool' },
      { id: 'pan', tip: 'Pan View (or Middle-click drag / Space + drag)', group: 'tool' },
    ],
  },
  {
    heading: 'Edit',
    items: [
      { id: 'trim', tip: 'Power Trim (T) — click or swipe across pieces', group: 'tool', hotkey: 'T' },
      { id: 'extend', tip: 'Extend Entities (E) — extend line to nearest boundary', group: 'tool', hotkey: 'E' },
      { id: 'mirror', tip: 'Mirror Entities about a line or spindle axis', group: 'tool' },
      { id: 'fillet', tip: 'Sketch Fillet corner (uses Radius value)...', group: 'modify' },
      { id: 'chamfer', tip: 'Sketch Chamfer corner (uses Chamfer value)...', group: 'modify' },
      { id: 'offset', tip: 'Offset Entities (copy connected chain by Offset distance)', group: 'modify' },
    ],
  },
  {
    heading: 'Constraints',
    items: [
      {
        id: 'dimension',
        tip: 'Smart Dimension (D) — length, Z, Ø diameter, radius, angle',
        group: 'tool',
        hotkey: 'D',
      },
      {
        id: 'measure',
        tip: 'Measure (M) — read distances without creating a sketch constraint',
        group: 'tool',
        hotkey: 'M',
      },
      {
        id: 'angle_rel',
        tip: 'Angle Relation (∠, G) — lock taper angle to Z-axis or angle between 2 lines',
        group: 'relation',
        hotkey: 'G',
      },
      { id: 'horizontal', tip: 'Horizontal (H)', group: 'relation', hotkey: 'H' },
      { id: 'vertical', tip: 'Vertical (V)', group: 'relation', hotkey: 'V' },
      { id: 'parallel', tip: 'Parallel (∥)', group: 'relation' },
      { id: 'perpendicular', tip: 'Perpendicular (⊥)', group: 'relation' },
      { id: 'collinear', tip: 'Collinear — align two lines onto same infinite line', group: 'relation' },
      { id: 'equal', tip: 'Equal (length or radius)', group: 'relation' },
      { id: 'tangent', tip: 'Tangent (tan)', group: 'relation' },
      { id: 'fixed', tip: 'Fix in place (F)', group: 'relation' },
      { id: 'point_on', tip: 'Point on line / arc', group: 'relation' },
      { id: 'midpoint', tip: 'Midpoint', group: 'relation' },
      { id: 'join', tip: 'Join points (coincident)', group: 'relation' },
    ],
  },
  {
    heading: 'Mark',
    items: [
      {
        id: 'id_feature',
        tip: 'Set as ID Feature (bore / internal turning contour — orange)',
        group: 'modify',
        onlyMode: 'CONTOUR',
      },
      {
        id: 'od_feature',
        tip: 'Set as OD Contour (external turning contour — blue)',
        group: 'modify',
        onlyMode: 'CONTOUR',
      },
      {
        id: 'jaw_stop',
        tip: 'Set Workpiece Stop Shoulder Z (click vertical shoulder or vertex on jaw)',
        group: 'modify',
        onlyMode: 'JAW',
      },
      { id: 'construction', tip: 'Construction on / off (helper line)', group: 'modify' },
      {
        id: 'centre',
        tip: 'Centre line on / off (dimensions to it are diameters)',
        group: 'modify',
      },
    ],
  },
  {
    heading: 'General',
    items: [
      {
        id: 'import',
        tip: 'Import CAD: load a DXF profile or a STEP / IGES section into the sketch',
        group: 'general',
        onlyMode: 'CONTOUR',
      },
      {
        id: 'export',
        tip: 'Export DXF: download current OD/ID contour as a CAD .dxf file',
        group: 'general',
        onlyMode: 'CONTOUR',
      },
      { id: 'undo', tip: 'Undo (Ctrl+Z)', group: 'general' },
      { id: 'redo', tip: 'Redo (Ctrl+Y)', group: 'general' },
      {
        id: 'snap',
        tip: 'Object Snap (OSNAP) to endpoints, midpoints, centers, intersections & H/V',
        group: 'general',
      },
      {
        id: 'show_relations',
        tip: 'Show the relations (H, V, ||, tan ...) in the picture',
        group: 'general',
      },
      {
        id: 'show_dimensions',
        tip: 'Show the dimensions in the picture',
        group: 'general',
      },
    ],
  },
];

// ============================================================================
// SKETCH BUTTON PICTOGRAMS
// ============================================================================

const SketchIconSvg: React.FC<{ name: string }> = ({ name }) => {
  const s = 'currentColor';
  const a = '#f59e0b'; // accent dot/highlight
  switch (name) {
    case 'select':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <polygon
            points="5,3 5,18 9.2,14.2 12.2,20.5 14.5,19.4 11.5,13.2 16.8,13.2"
            fill={s}
          />
          <line x1="18" y1="4" x2="18" y2="10" stroke={a} strokeWidth="1.8" />
          <line x1="15" y1="7" x2="21" y2="7" stroke={a} strokeWidth="1.8" />
        </svg>
      );
    case 'pan':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path
            d="M12 2 L15 5 M12 2 L9 5 M12 2 L12 22 M12 22 L15 19 M12 22 L9 19 M2 12 L5 9 M2 12 L5 15 M2 12 L22 12 M22 12 L19 9 M22 12 L19 15"
            fill="none"
            stroke={s}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="2.2" fill={a} />
        </svg>
      );
    case 'line':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="5" y1="19" x2="19" y2="5" stroke={s} strokeWidth="2" />
          <circle cx="5" cy="19" r="2.3" fill={a} />
          <circle cx="19" cy="5" r="2.3" fill={a} />
        </svg>
      );
    case 'centerline':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line
            x1="4"
            y1="19"
            x2="20"
            y2="5"
            stroke={a}
            strokeWidth="2"
            strokeDasharray="5 2.2 1.5 2.2"
          />
          <circle cx="4.5" cy="18.5" r="2" fill={s} />
          <circle cx="19.5" cy="5.5" r="2" fill={s} />
        </svg>
      );
    case 'rect':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <rect
            x="4.5"
            y="6.5"
            width="15"
            height="11"
            fill="none"
            stroke={s}
            strokeWidth="2"
          />
          <circle cx="4.5" cy="6.5" r="2.2" fill={a} />
          <circle cx="19.5" cy="17.5" r="2.2" fill={a} />
        </svg>
      );
    case 'rect_center':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <rect
            x="4.5"
            y="6.5"
            width="15"
            height="11"
            fill="none"
            stroke={s}
            strokeWidth="1.9"
          />
          <line x1="4.5" y1="6.5" x2="19.5" y2="17.5" stroke={s} strokeWidth="1" strokeDasharray="2 2" opacity="0.7" />
          <line x1="19.5" y1="6.5" x2="4.5" y2="17.5" stroke={s} strokeWidth="1" strokeDasharray="2 2" opacity="0.7" />
          <circle cx="12" cy="12" r="2.3" fill={a} />
          <circle cx="19.5" cy="6.5" r="2" fill={a} />
        </svg>
      );
    case 'circle':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <circle cx="12" cy="12" r="7.5" fill="none" stroke={s} strokeWidth="2" />
          <circle cx="12" cy="12" r="2" fill={a} />
          <circle cx="19.5" cy="12" r="2" fill={a} />
        </svg>
      );
    case 'arc_centre':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path d="M 6 18 A 9 9 0 0 1 18 6" fill="none" stroke={s} strokeWidth="2" />
          <line x1="18" y1="18" x2="6" y2="18" stroke={s} strokeWidth="1" strokeDasharray="2 2" />
          <line x1="18" y1="18" x2="18" y2="6" stroke={s} strokeWidth="1" strokeDasharray="2 2" />
          <circle cx="18" cy="18" r="2.2" fill={a} />
          <circle cx="6" cy="18" r="2" fill={s} />
          <circle cx="18" cy="6" r="2" fill={s} />
        </svg>
      );
    case 'arc_three':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path d="M 4 17 Q 12 3 20 17" fill="none" stroke={s} strokeWidth="2" />
          <circle cx="4" cy="17" r="2" fill={a} />
          <circle cx="12" cy="10" r="2.2" fill={a} />
          <circle cx="20" cy="17" r="2" fill={a} />
        </svg>
      );
    case 'arc_tangent':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="3" y1="18" x2="11" y2="18" stroke={s} strokeWidth="2" />
          <path d="M 11 18 A 7 7 0 0 0 18 11 L 18 6" fill="none" stroke={a} strokeWidth="2" />
          <circle cx="11" cy="18" r="2.2" fill={a} />
          <circle cx="18" cy="6" r="2" fill={s} />
        </svg>
      );
    case 'point':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="12" y1="6" x2="12" y2="18" stroke={s} strokeWidth="1.5" />
          <line x1="6" y1="12" x2="18" y2="12" stroke={s} strokeWidth="1.5" />
          <circle cx="12" cy="12" r="3" fill={a} />
        </svg>
      );
    case 'trim':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="18" x2="13" y2="9" stroke={s} strokeWidth="2" />
          <line x1="13" y1="9" x2="20" y2="2" stroke={a} strokeWidth="2" strokeDasharray="2 2" />
          <line x1="6" y1="5" x2="18" y2="17" stroke={s} strokeWidth="1.8" />
        </svg>
      );
    case 'extend':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="19" y1="4" x2="19" y2="20" stroke={s} strokeWidth="2" />
          <line x1="4" y1="16" x2="11" y2="13" stroke={s} strokeWidth="2" />
          <line x1="11" y1="13" x2="18.5" y2="9.8" stroke={a} strokeWidth="2" strokeDasharray="2.5 1.8" />
          <circle cx="19" cy="9.6" r="2.1" fill={a} />
        </svg>
      );
    case 'mirror':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="12" y1="3" x2="12" y2="21" stroke={a} strokeWidth="1.6" strokeDasharray="3 2" />
          <polygon points="4,17 9,7 9,17" fill="none" stroke={s} strokeWidth="1.8" />
          <polygon points="20,17 15,7 15,17" fill="none" stroke={s} strokeWidth="1.8" opacity="0.65" />
        </svg>
      );
    case 'fillet':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="5" y1="19" x2="5" y2="12" stroke={s} strokeWidth="2" />
          <line x1="12" y1="5" x2="19" y2="5" stroke={s} strokeWidth="2" />
          <path d="M 5 12 A 7 7 0 0 1 12 5" fill="none" stroke={a} strokeWidth="2.2" />
        </svg>
      );
    case 'chamfer':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="5" y1="19" x2="5" y2="12" stroke={s} strokeWidth="2" />
          <line x1="12" y1="5" x2="19" y2="5" stroke={s} strokeWidth="2" />
          <line x1="5" y1="12" x2="12" y2="5" stroke={a} strokeWidth="2.2" />
        </svg>
      );
    case 'offset':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <polyline points="5,18 5,10 14,10 14,5" fill="none" stroke={s} strokeWidth="1.9" />
          <polyline points="9,20 9,14 18,14 18,8" fill="none" stroke={a} strokeWidth="1.9" strokeDasharray="3 1.5" />
          <line x1="5" y1="10" x2="9" y2="14" stroke={a} strokeWidth="1.3" />
        </svg>
      );
    case 'dimension':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="6" x2="4" y2="18" stroke={s} strokeWidth="1.4" />
          <line x1="20" y1="6" x2="20" y2="18" stroke={s} strokeWidth="1.4" />
          <line x1="5" y1="12" x2="19" y2="12" stroke={a} strokeWidth="2" />
          <polygon points="4,12 8,9.5 8,14.5" fill={a} />
          <polygon points="20,12 16,9.5 16,14.5" fill={a} />
        </svg>
      );
    case 'measure':
      return <Ruler className="w-5 h-5" />;
    case 'horizontal':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="14" x2="20" y2="14" stroke={s} strokeWidth="2.2" />
          <text x="9" y="10" fill={a} className="text-[9px] font-mono font-bold">
            H
          </text>
        </svg>
      );
    case 'vertical':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="10" y1="4" x2="10" y2="20" stroke={s} strokeWidth="2.2" />
          <text x="13" y="15" fill={a} className="text-[9px] font-mono font-bold">
            V
          </text>
        </svg>
      );
    case 'parallel':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="5" y1="17" x2="15" y2="5" stroke={s} strokeWidth="2" />
          <line x1="10" y1="19" x2="20" y2="7" stroke={a} strokeWidth="2" />
        </svg>
      );
    case 'perpendicular':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="18" x2="20" y2="18" stroke={s} strokeWidth="2" />
          <line x1="12" y1="18" x2="12" y2="5" stroke={s} strokeWidth="2" />
          <polyline points="12,13 17,13 17,18" fill="none" stroke={a} strokeWidth="1.5" />
        </svg>
      );
    case 'equal':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="5" y1="9" x2="19" y2="9" stroke={s} strokeWidth="2.2" />
          <line x1="5" y1="15" x2="19" y2="15" stroke={a} strokeWidth="2.2" />
        </svg>
      );
    case 'tangent':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <circle cx="11" cy="13" r="6" fill="none" stroke={s} strokeWidth="2" />
          <line x1="4" y1="20" x2="20" y2="4" stroke={a} strokeWidth="2" />
        </svg>
      );
    case 'fixed':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="5" y1="16" x2="19" y2="16" stroke={s} strokeWidth="2" />
          <line x1="12" y1="6" x2="12" y2="16" stroke={a} strokeWidth="2" />
          <line x1="7" y1="20" x2="10" y2="16" stroke={s} strokeWidth="1.5" />
          <line x1="11" y1="20" x2="14" y2="16" stroke={s} strokeWidth="1.5" />
          <line x1="15" y1="20" x2="18" y2="16" stroke={s} strokeWidth="1.5" />
        </svg>
      );
    case 'point_on':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="18" x2="20" y2="6" stroke={s} strokeWidth="2" />
          <circle cx="12" cy="12" r="3" fill={a} />
        </svg>
      );
    case 'midpoint':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="18" x2="20" y2="6" stroke={s} strokeWidth="2" />
          <circle cx="4" cy="18" r="2" fill={s} />
          <circle cx="20" cy="6" r="2" fill={s} />
          <circle cx="12" cy="12" r="3" fill={a} />
        </svg>
      );
    case 'angle_rel':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="18" x2="20" y2="18" stroke={s} strokeWidth="2" />
          <line x1="4" y1="18" x2="17" y2="5" stroke={a} strokeWidth="2" />
          <path d="M 13.5 18 A 9.5 9.5 0 0 0 10.7 11.3" fill="none" stroke="#10b981" strokeWidth="1.9" />
          <circle cx="4" cy="18" r="1.9" fill={a} />
        </svg>
      );
    case 'collinear':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="2.5" y1="19.5" x2="21.5" y2="4.5" stroke="#71717a" strokeWidth="1.1" strokeDasharray="2 2" />
          <line x1="3.5" y1="18.7" x2="10.5" y2="13.2" stroke={s} strokeWidth="2.3" />
          <line x1="13.5" y1="10.8" x2="20.5" y2="5.3" stroke={a} strokeWidth="2.3" />
        </svg>
      );
    case 'join':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <circle cx="9" cy="12" r="3.5" fill="none" stroke={s} strokeWidth="1.8" />
          <circle cx="15" cy="12" r="3.5" fill="none" stroke={a} strokeWidth="1.8" />
          <circle cx="12" cy="12" r="2" fill={a} />
        </svg>
      );
    case 'id_feature':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <polyline points="4,5 20,5" fill="none" stroke="#4682e6" strokeWidth="1.6" strokeOpacity="0.6" />
          <polyline points="4,12 14,12 14,16 20,16" fill="none" stroke="#fb923c" strokeWidth="2.4" />
          <text x="4" y="21" fill="#fb923c" className="text-[8px] font-mono font-bold">
            ID
          </text>
        </svg>
      );
    case 'od_feature':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <polyline points="4,13 12,13 12,7 20,7" fill="none" stroke="#4682e6" strokeWidth="2.4" />
          <text x="4" y="21" fill="#4682e6" className="text-[8px] font-mono font-bold">
            OD
          </text>
        </svg>
      );
    case 'jaw_stop':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="12" y1="3" x2="12" y2="21" stroke={a} strokeWidth="2" strokeDasharray="3 2" />
          <polygon points="12,8 16,12 12,16 8,12" fill={a} />
          <polyline points="4,17 12,17 12,13 20,13" fill="none" stroke={s} strokeWidth="1.8" />
        </svg>
      );
    case 'construction':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="4" y1="18" x2="20" y2="6" stroke="#38bdf8" strokeWidth="2.2" strokeDasharray="3 2.5" />
        </svg>
      );
    case 'centre':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <line x1="3" y1="12" x2="21" y2="12" stroke={a} strokeWidth="2" strokeDasharray="6 2 1.5 2" />
        </svg>
      );
    case 'import':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path d="M 4 15 L 4 19 L 20 19 L 20 15" fill="none" stroke={s} strokeWidth="1.8" />
          <line x1="12" y1="4" x2="12" y2="15" stroke={a} strokeWidth="2" />
          <polyline points="8,11 12,15 16,11" fill="none" stroke={a} strokeWidth="2" />
        </svg>
      );
    case 'export':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path d="M 4 15 L 4 19 L 20 19 L 20 15" fill="none" stroke={s} strokeWidth="1.8" />
          <line x1="12" y1="15" x2="12" y2="4" stroke="#38bdf8" strokeWidth="2" />
          <polyline points="8,8 12,4 16,8" fill="none" stroke="#38bdf8" strokeWidth="2" />
        </svg>
      );
    case 'undo':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path d="M 7 9 L 15 9 A 5 5 0 0 1 15 19 L 9 19" fill="none" stroke={s} strokeWidth="1.8" />
          <polyline points="10,5 6,9 10,13" fill="none" stroke={s} strokeWidth="1.8" />
        </svg>
      );
    case 'redo':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path d="M 17 9 L 9 9 A 5 5 0 0 0 9 19 L 15 19" fill="none" stroke={s} strokeWidth="1.8" />
          <polyline points="14,5 18,9 14,13" fill="none" stroke={s} strokeWidth="1.8" />
        </svg>
      );
    case 'snap':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <path d="M 7 5 L 7 13 A 5 5 0 0 0 17 13 L 17 5" fill="none" stroke={s} strokeWidth="2" />
          <line x1="5" y1="5" x2="9" y2="5" stroke={a} strokeWidth="2.5" />
          <line x1="15" y1="5" x2="19" y2="5" stroke={a} strokeWidth="2.5" />
        </svg>
      );
    case 'show_relations':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <text x="4" y="16" fill={a} className="text-[11px] font-mono font-bold">
            H⊥
          </text>
        </svg>
      );
    case 'show_dimensions':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5">
          <text x="3" y="16" fill="#38bdf8" className="text-[10px] font-mono font-bold">
            Ø25
          </text>
        </svg>
      );
    default:
      return null;
  }
};

// ============================================================================
// GEOMETRY & SOLVER HELPERS
// ============================================================================

function cloneSketch(s: SketchModel): SketchModel {
  return JSON.parse(JSON.stringify(s));
}

function hypot2(dx: number, dz: number): number {
  return Math.hypot(dx, dz);
}

/**
 * Check if angle `ang` (in radians, atan2(x - cx, z - cz)) lies on the arc from `startPt` to `endPt` around `centre`.
 */
function isAngleOnArcSweep(
  ang: number,
  startAng: number,
  endAng: number,
  ccw: boolean,
  marginRad = 0.08
): boolean {
  const norm = (a: number) => {
    let r = a % (Math.PI * 2);
    if (r < 0) r += Math.PI * 2;
    return r;
  };
  const a = norm(ang);
  const s = norm(startAng);
  const e = norm(endAng);
  if (ccw) {
    const span = norm(e - s);
    const rel = norm(a - s);
    return rel <= span + marginRad || rel >= Math.PI * 2 - marginRad;
  } else {
    const span = norm(s - e);
    const rel = norm(s - a);
    return rel <= span + marginRad || rel >= Math.PI * 2 - marginRad;
  }
}

function arcFromThreePoints(
  pStart: { x: number; z: number },
  pThrough: { x: number; z: number },
  pEnd: { x: number; z: number }
): { centre: { x: number; z: number }; ccw: boolean } | null {
  const ax = pStart.z;
  const ay = pStart.x;
  const bx = pThrough.z;
  const by = pThrough.x;
  const cx = pEnd.z;
  const cy = pEnd.x;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-6) return null;
  const ux =
    ((ax * ax + ay * ay) * (by - cy) +
      (bx * bx + by * by) * (cy - ay) +
      (cx * cx + cy * cy) * (ay - by)) /
    d;
  const uy =
    ((ax * ax + ay * ay) * (cx - bx) +
      (bx * bx + by * by) * (ax - cx) +
      (cx * cx + cy * cy) * (bx - ax)) /
    d;
  const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  return {
    centre: { z: ux, x: uy },
    ccw: cross > 0,
  };
}

function computeTangentArcFromPoint(
  model: SketchModel,
  startPtId: number | null,
  pStart: { x: number; z: number },
  pEnd: { x: number; z: number }
): { centre: { x: number; z: number }; ccw: boolean; connectedPieceId: number | null } | null {
  let tz = -1;
  let tx = 0;
  let connectedPieceId: number | null = null;

  if (startPtId !== null && startPtId > 0) {
    const connLine = Object.values(model.lines).find(
      (l) => !l.construction && (l.p1 === startPtId || l.p2 === startPtId)
    );
    if (connLine) {
      const otherId = connLine.p1 === startPtId ? connLine.p2 : connLine.p1;
      const otherPt = model.points[otherId];
      if (otherPt) {
        const dz = pStart.z - otherPt.z;
        const dx = pStart.x - otherPt.x;
        const len = Math.hypot(dz, dx);
        if (len > 1e-5) {
          tz = dz / len;
          tx = dx / len;
          connectedPieceId = connLine.id;
        }
      }
    } else {
      const connArc = Object.values(model.arcs).find(
        (a) => !a.construction && (a.start === startPtId || a.end === startPtId)
      );
      if (connArc) {
        const c = model.points[connArc.centre];
        if (c) {
          const rz = pStart.z - c.z;
          const rx = pStart.x - c.x;
          const rLen = Math.hypot(rz, rx);
          if (rLen > 1e-5) {
            const leavingFromEnd = connArc.end === startPtId;
            const ccwDir = leavingFromEnd ? connArc.ccw : !connArc.ccw;
            tz = ccwDir ? -rx / rLen : rx / rLen;
            tx = ccwDir ? rz / rLen : -rz / rLen;
            connectedPieceId = connArc.id;
          }
        }
      }
    }
  }

  const nz = -tx;
  const nx = tz;
  const dz = pEnd.z - pStart.z;
  const dx = pEnd.x - pStart.x;
  const chordSq = dz * dz + dx * dx;
  if (chordSq < 1e-4) return null;

  const denom = 2 * (dz * nz + dx * nx);
  if (Math.abs(denom) < 1e-5) return null;
  const s = chordSq / denom;
  const cz = pStart.z + s * nz;
  const cx = pStart.x + s * nx;
  return {
    centre: { z: cz, x: cx },
    ccw: s > 0,
    connectedPieceId,
  };
}

interface ComputedCornerFillet {
  ok: true;
  l1Id: number;
  l2Id: number;
  inheritedFeature: 'OD' | 'ID';
  dist: number;
  pIn: { x: number; z: number };
  pOut: { x: number; z: number };
  centre: { x: number; z: number };
  ccw: boolean;
  cornerKind: 'OUTSIDE' | 'INSIDE';
  filletShape: 'CONVEX' | 'CONCAVE';
  reversed: boolean;
}

type CornerFilletEval =
  | ComputedCornerFillet
  | { ok: false; reason: 'not_corner' | 'degenerate' | 'collinear' | 'too_big' };

function isPointInsidePolygon2D(
  pz: number,
  px: number,
  poly: Array<{ z: number; x: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const zi = poly[i].z;
    const xi = poly[i].x;
    const zj = poly[j].z;
    const xj = poly[j].x;
    const intersects =
      xi > px !== xj > px && pz < ((zj - zi) * (px - xi)) / (xj - xi + 1e-12) + zi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Computes exact G1-tangent (or chord-reversed) corner fillet geometry at `pointId`,
 * automatically classifying Inside vs Outside corners on OD contours, ID bores, and closed loops
 * so Outside corners receive Convex fillets and Inside corners receive Concave fillets.
 */
function computeCornerFilletGeometry(
  model: SketchModel,
  pointId: number,
  radiusMm: number,
  isJawMode: boolean,
  reverse = false
): CornerFilletEval {
  const connectedLines = Object.values(model.lines).filter(
    (l) => !l.construction && !l.centre && (l.p1 === pointId || l.p2 === pointId)
  );
  if (connectedLines.length !== 2) {
    return { ok: false, reason: 'not_corner' };
  }
  const l1 = connectedLines[0];
  const l2 = connectedLines[1];
  const v = model.points[pointId];
  const o1 = model.points[l1.p1 === pointId ? l1.p2 : l1.p1];
  const o2 = model.points[l2.p1 === pointId ? l2.p2 : l2.p1];
  if (!v || !o1 || !o2) {
    return { ok: false, reason: 'degenerate' };
  }

  const len1 = hypot2(o1.x - v.x, o1.z - v.z);
  const len2 = hypot2(o2.x - v.x, o2.z - v.z);
  if (len1 < 1e-4 || len2 < 1e-4 || radiusMm <= 0) {
    return { ok: false, reason: 'degenerate' };
  }

  const u1x = (o1.x - v.x) / len1;
  const u1z = (o1.z - v.z) / len1;
  const u2x = (o2.x - v.x) / len2;
  const u2z = (o2.z - v.z) / len2;

  const dot = Math.max(-1, Math.min(1, u1x * u2x + u1z * u2z));
  const halfAng = Math.acos(dot) * 0.5;
  if (halfAng < 0.04 || halfAng > Math.PI * 0.5 - 0.01) {
    return { ok: false, reason: 'collinear' };
  }

  const dist = radiusMm / Math.tan(halfAng);
  if (dist > len1 * 0.92 || dist > len2 * 0.92) {
    return { ok: false, reason: 'too_big' };
  }

  const pIn = {
    x: Number((v.x + u1x * dist).toFixed(6)),
    z: Number((v.z + u1z * dist).toFixed(6)),
  };
  const pOut = {
    x: Number((v.x + u2x * dist).toFixed(6)),
    z: Number((v.z + u2z * dist).toFixed(6)),
  };

  const bx = u1x + u2x;
  const bz = u1z + u2z;
  const bLen = hypot2(bx, bz);
  if (bLen < 1e-6) {
    return { ok: false, reason: 'collinear' };
  }
  const cDist = radiusMm / Math.sin(halfAng);
  const tanCentre = {
    x: Number((v.x + (bx / bLen) * cDist).toFixed(6)),
    z: Number((v.z + (bz / bLen) * cDist).toFixed(6)),
  };

  // Exact minor-arc sweep sense around tanCentre from pIn to pOut in (z, x) coordinates:
  // Note: (pIn - tanCentre) x (pOut - tanCentre) = -R^2 * (u1 x u2).
  const r1z = pIn.z - tanCentre.z;
  const r1x = pIn.x - tanCentre.x;
  const r2z = pOut.z - tanCentre.z;
  const r2x = pOut.x - tanCentre.x;
  const tanCcw = r1z * r2x - r1x * r2z > 0;

  const inheritedFeature: 'OD' | 'ID' =
    l1.feature === 'ID' || l2.feature === 'ID' ? 'ID' : 'OD';

  // Classify corner as OUTSIDE (material inside <180° wedge -> convex fillet) vs INSIDE (air inside wedge -> concave fillet)
  let cornerKind: 'OUTSIDE' | 'INSIDE' = 'OUTSIDE';
  const sameFeatureLines = Object.values(model.lines).filter(
    (l) =>
      !l.construction &&
      !l.centre &&
      (isJawMode || (l.feature === 'ID') === (inheritedFeature === 'ID'))
  );
  const sameFeatureArcs = Object.values(model.arcs).filter(
    (a) =>
      !a.construction &&
      a.start !== a.end &&
      (isJawMode || (a.feature === 'ID') === (inheritedFeature === 'ID'))
  );

  const adj = new Map<number, Array<{ pieceId: number; otherPt: number }>>();
  const addEdge = (a: number, b: number, pieceId: number) => {
    if (!model.points[a] || !model.points[b] || a === b) return;
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push({ pieceId, otherPt: b });
  };
  for (const ln of sameFeatureLines) {
    addEdge(ln.p1, ln.p2, ln.id);
    addEdge(ln.p2, ln.p1, ln.id);
  }
  for (const ar of sameFeatureArcs) {
    addEdge(ar.start, ar.end, ar.id);
    addEdge(ar.end, ar.start, ar.id);
  }

  // BFS connected component containing `pointId`
  const compPts: number[] = [];
  const visited = new Set<number>([pointId]);
  const queue = [pointId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    compPts.push(cur);
    for (const e of adj.get(cur) || []) {
      if (!visited.has(e.otherPt)) {
        visited.add(e.otherPt);
        queue.push(e.otherPt);
      }
    }
  }

  const deg1Pts = compPts.filter((pid) => (adj.get(pid)?.length ?? 0) === 1);
  const maxDeg = compPts.reduce((m, pid) => Math.max(m, adj.get(pid)?.length ?? 0), 0);

  if (compPts.length >= 3 && deg1Pts.length === 0 && maxDeg === 2) {
    // Closed polygon loop (e.g. Custom Jaw or closed profile): probe interior bisector with ray casting
    const loopPoly: Array<{ z: number; x: number }> = [];
    const usedPcs = new Set<number>();
    let cur = pointId;
    for (let step = 0; step < compPts.length + 2; step++) {
      const pt = model.points[cur];
      if (pt) loopPoly.push({ z: pt.z, x: pt.x });
      const nxt = (adj.get(cur) || []).find((e) => !usedPcs.has(e.pieceId));
      if (!nxt) break;
      usedPcs.add(nxt.pieceId);
      cur = nxt.otherPt;
      if (cur === pointId) break;
    }
    const eps = Math.min(0.25, dist * 0.25, cDist * 0.25);
    const probeZ = v.z + (bz / bLen) * eps;
    const probeX = v.x + (bx / bLen) * eps;
    cornerKind = isPointInsidePolygon2D(probeZ, probeX, loopPoly) ? 'OUTSIDE' : 'INSIDE';
  } else {
    // Open turning chain: orient incoming/outgoing segments along canonical front-to-back (+Z -> -Z) walk
    let l1EntersFirst: boolean | null = null;
    if (deg1Pts.length === 2 && maxDeg <= 2) {
      const epA = model.points[deg1Pts[0]];
      const epB = model.points[deg1Pts[1]];
      let startEp = deg1Pts[0];
      if (epA && epB) {
        if (Math.abs(epA.z - epB.z) > 1e-3) {
          startEp = epA.z >= epB.z ? deg1Pts[0] : deg1Pts[1];
        } else {
          startEp =
            inheritedFeature === 'OD'
              ? epA.x <= epB.x
                ? deg1Pts[0]
                : deg1Pts[1]
              : epA.x >= epB.x
              ? deg1Pts[0]
              : deg1Pts[1];
        }
      }
      const usedPcs = new Set<number>();
      let cur = startEp;
      for (let step = 0; step < compPts.length + 2; step++) {
        const nxt = (adj.get(cur) || []).find((e) => !usedPcs.has(e.pieceId));
        if (!nxt) break;
        usedPcs.add(nxt.pieceId);
        if (nxt.otherPt === pointId) {
          l1EntersFirst = nxt.pieceId === l1.id;
          break;
        }
        cur = nxt.otherPt;
      }
    }

    if (l1EntersFirst === null) {
      l1EntersFirst =
        o1.z > o2.z + 1e-3 ||
        (Math.abs(o1.z - o2.z) <= 1e-3 &&
          (inheritedFeature === 'OD' ? o1.x < o2.x : o1.x > o2.x));
    }

    const tInZ = l1EntersFirst ? -u1z : -u2z;
    const tInX = l1EntersFirst ? -u1x : -u2x;
    const tOutZ = l1EntersFirst ? u2z : u1z;
    const tOutX = l1EntersFirst ? u2x : u1x;
    const turnCross = tInZ * tOutX - tInX * tOutZ;

    // On OD contours traversed +Z -> -Z, solid metal lies on +90° CCW side (turnCross > 0 = convex outside corner).
    // On ID bores traversed +Z -> -Z, solid metal lies on -90° CW side (turnCross < 0 = convex outside corner).
    cornerKind =
      inheritedFeature === 'OD'
        ? turnCross >= 0
          ? 'OUTSIDE'
          : 'INSIDE'
        : turnCross <= 0
        ? 'OUTSIDE'
        : 'INSIDE';
  }

  const centre = reverse
    ? {
        x: Number((pIn.x + pOut.x - tanCentre.x).toFixed(6)),
        z: Number((pIn.z + pOut.z - tanCentre.z).toFixed(6)),
      }
    : tanCentre;
  const ccw = reverse ? !tanCcw : tanCcw;
  const filletShape: 'CONVEX' | 'CONCAVE' =
    (cornerKind === 'OUTSIDE') !== reverse ? 'CONVEX' : 'CONCAVE';

  return {
    ok: true,
    l1Id: l1.id,
    l2Id: l2.id,
    inheritedFeature,
    dist,
    pIn,
    pOut,
    centre,
    ccw,
    cornerKind,
    filletShape,
    reversed: reverse,
  };
}

/**
 * Reverses one or more non-circle sketch arcs/fillets across their chords (Convex <-> Concave),
 * keeping both `arc.centre` and `arc.ccw` strictly synchronized with the flipped minor arc.
 */
function reverseSketchArcs(model: SketchModel, arcIds: Iterable<number>): number {
  let count = 0;
  for (const arcId of arcIds) {
    const arc = model.arcs[arcId];
    if (!arc || arc.start === arc.end) continue;
    const p1 = model.points[arc.start];
    const p2 = model.points[arc.end];
    const c = model.points[arc.centre];
    if (!p1 || !p2 || !c) continue;

    const dz = p2.z - p1.z;
    const dx = p2.x - p1.x;
    const d = hypot2(dx, dz);
    if (d < 1e-5) continue;

    const r = Math.max(
      d * 0.5,
      (hypot2(p1.x - c.x, p1.z - c.z) + hypot2(p2.x - c.x, p2.z - c.z)) * 0.5
    );
    const nextCcw = !arc.ccw;
    const mz = (p1.z + p2.z) * 0.5;
    const mx = (p1.x + p2.x) * 0.5;
    const nz = -dx / d;
    const nx = dz / d;
    const h = Math.sqrt(Math.max(0, r * r - d * d * 0.25));
    const sign = nextCcw ? 1 : -1;
    const newCz = Number((mz + sign * h * nz).toFixed(6));
    const newCx = Number((mx + sign * h * nx).toFixed(6));

    const centreShared =
      Object.values(model.lines).some((l) => l.p1 === arc.centre || l.p2 === arc.centre) ||
      Object.values(model.arcs).some(
        (a) =>
          a.id !== arc.id &&
          (a.centre === arc.centre || a.start === arc.centre || a.end === arc.centre)
      );

    if (centreShared) {
      const nid = model.nextId++;
      model.points[nid] = { id: nid, x: newCx, z: newCz };
      arc.centre = nid;
    } else {
      c.x = newCx;
      c.z = newCz;
    }
    arc.ccw = nextCcw;

    // Detach any line-arc tangent constraint on this arc so reversing concavity won't twist adjacent lines
    for (const con of Object.values(model.constraints)) {
      if (con.kind === 'tangent' && con.refs.includes(arc.id)) {
        delete model.constraints[con.id];
      }
    }

    count++;
  }
  return count;
}

/**
 * Convert combined OD & ID ProfileVertex[] arrays into one unified SketchModel
 * with OD segments (`feature: 'OD'`) and ID bore segments (`feature: 'ID'`).
 */
export function sketchFromCombinedProfiles(
  odVertices: ProfileVertex[],
  idVertices: ProfileVertex[] = []
): SketchModel {
  const model: SketchModel = {
    points: {},
    lines: {},
    arcs: {},
    constraints: {},
    nextId: 1,
  };

  const allocId = () => model.nextId++;

  const findOrAddPoint = (r: number, z: number): number => {
    for (const pt of Object.values(model.points)) {
      if (hypot2(pt.x - r, pt.z - z) <= 1e-6) return pt.id;
    }
    const id = allocId();
    model.points[id] = { id, x: Number(r.toFixed(6)), z: Number(z.toFixed(6)) };
    return id;
  };

  const pendingRadiusSpecs: Array<{
    arcId: number;
    r: number;
    cz: number;
    cr: number;
  }> = [];
  const pendingDimPts: Array<{ pid: number; feature: 'OD' | 'ID' }> = [];

  const addChain = (verts: ProfileVertex[], feature: 'OD' | 'ID') => {
    if (verts.length < 2) return;
    const resolved = resolveProfile(verts);
    const ptIdsForDims: number[] = [];

    for (const seg of resolved.segments) {
      const p1 = findOrAddPoint(seg.r1, seg.z1);
      const p2 = findOrAddPoint(seg.r2, seg.z2);
      ptIdsForDims.push(p1, p2);
      if (p1 === p2) continue;
      if (seg.type === 'LINE' || !seg.arc) {
        const lineId = allocId();
        model.lines[lineId] = { id: lineId, kind: 'line', p1, p2, feature };
        const dx = Math.abs(seg.r2 - seg.r1);
        const dz = Math.abs(seg.z2 - seg.z1);
        if (dx <= 1e-6 && dz > 0.1) {
          const cid = allocId();
          model.constraints[cid] = { id: cid, kind: 'horizontal', refs: [lineId] };
        } else if (dz <= 1e-6 && dx > 0.1) {
          const cid = allocId();
          model.constraints[cid] = { id: cid, kind: 'vertical', refs: [lineId] };
        }
      } else {
        const cPt = findOrAddPoint(seg.arc.cr, seg.arc.cz);
        const arcId = allocId();
        model.arcs[arcId] = {
          id: arcId,
          kind: 'arc',
          centre: cPt,
          start: p1,
          end: p2,
          ccw: seg.arc.ccw,
          feature,
        };
        pendingRadiusSpecs.push({
          arcId,
          r: seg.arc.r,
          cz: seg.arc.cz,
          cr: seg.arc.cr,
        });
      }
    }

    for (const pid of new Set(ptIdsForDims)) {
      pendingDimPts.push({ pid, feature });
    }
  };

  addChain(odVertices, 'OD');
  addChain(idVertices, 'ID');

  // Compute global envelope for non-overlapping tiered default dimension placement
  const allPts = Object.values(model.points);
  const maxPartR = allPts.reduce((acc, p) => Math.max(acc, Math.abs(p.x)), 15);
  const maxPartZ = allPts.reduce((acc, p) => Math.max(acc, p.z), 0);

  // 1. Radius dimensions staggered radially by alternating quadrant angles
  const radiusAngles = [Math.PI * 0.25, -Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.75];
  pendingRadiusSpecs.forEach((spec, idx) => {
    const ang = radiusAngles[idx % radiusAngles.length];
    const dist = Math.max(spec.r + 4.5, 8);
    const cid = allocId();
    model.constraints[cid] = {
      id: cid,
      kind: 'radius',
      refs: [spec.arcId],
      value: Number(spec.r.toFixed(6)),
      offsetZ: Number((spec.cz + Math.cos(ang) * dist).toFixed(6)),
      offsetX: Number((spec.cr + Math.sin(ang) * dist).toFixed(6)),
    };
  });

  // 2. Collect unique OD & ID diameters and OD Z lengths
  const odDiaPts: SketchPoint[] = [];
  const idDiaPts: SketchPoint[] = [];
  const zDimPts: SketchPoint[] = [];
  const addedOdDias = new Set<string>();
  const addedIdDias = new Set<string>();
  const addedZs = new Set<string>();

  for (const { pid, feature } of pendingDimPts) {
    const pt = model.points[pid];
    if (!pt) continue;
    const diaKey = (pt.x * 2).toFixed(1);
    if (pt.x > 0.5) {
      if (feature === 'OD' && !addedOdDias.has(diaKey) && odDiaPts.length < 4) {
        addedOdDias.add(diaKey);
        odDiaPts.push(pt);
      } else if (feature === 'ID' && !addedIdDias.has(diaKey) && idDiaPts.length < 2) {
        addedIdDias.add(diaKey);
        idDiaPts.push(pt);
      }
    }
    if (feature === 'OD') {
      const zKey = pt.z.toFixed(1);
      if (Math.abs(pt.z) > 0.5 && !addedZs.has(zKey) && zDimPts.length < 4) {
        addedZs.add(zKey);
        zDimPts.push(pt);
      }
    }
  }

  // Sort Z dimensions ascending by length so inner shorter dimensions sit closest to part
  zDimPts.sort((a, b) => Math.abs(a.z) - Math.abs(b.z));
  const zTierStep = Math.max(6.5, maxPartR * 0.22);
  zDimPts.forEach((pt, idx) => {
    const cid = allocId();
    model.constraints[cid] = {
      id: cid,
      kind: 'distance_z',
      refs: [ORIGIN_ID, pt.id],
      value: Number(Math.abs(pt.z).toFixed(6)),
      offsetZ: Number((pt.z * 0.5).toFixed(6)),
      offsetX: Number((maxPartR + 7.5 + idx * zTierStep).toFixed(6)),
    };
  });

  // Sort diameter dimensions ascending by diameter (smallest closest to right front face, largest outermost)
  const allDiaPts = [...idDiaPts, ...odDiaPts].sort((a, b) => a.x - b.x);
  const diaLaneFracs = [0.48, -0.48, 0.22, -0.22, 0.72, -0.72];
  allDiaPts.forEach((pt, idx) => {
    const cid = allocId();
    const frac = diaLaneFracs[idx % diaLaneFracs.length];
    model.constraints[cid] = {
      id: cid,
      kind: 'diameter',
      refs: [pt.id, AXIS_LINE_ID],
      value: Number((pt.x * 2).toFixed(6)),
      offsetZ: Number((maxPartZ + 5 + idx * 5.5).toFixed(6)),
      offsetX: Number((pt.x * frac).toFixed(6)),
    };
  });

  return model;
}

export function sketchFromProfileVertices(vertices: ProfileVertex[]): SketchModel {
  return sketchFromCombinedProfiles(vertices, []);
}

export interface ResolvedAngleGeometry {
  isAxisRef: boolean;
  lineAId: number;
  lineBId: number;
  ix: number;
  iz: number;
  uAz0: number;
  uAx0: number;
  uBz0: number;
  uBx0: number;
  sA: number;
  sB: number;
  rAz: number;
  rAx: number;
  rBz: number;
  rBx: number;
  arcCcw: boolean;
  deg: number;
  pivotIsB1: boolean;
  lenB: number;
}

/**
 * Resolve angle geometry for either:
 * - A taper/chamfer line referenced to the Spindle Z-Axis (`[AXIS_LINE_ID, lineId]`, `[lineId, AXIS_LINE_ID]`, or `[lineId]`), OR
 * - Two sketch lines (`[lineAId, lineBId]`), including parallel/near-parallel fallback.
 */
export function resolveAngleGeometry(
  model: SketchModel,
  refs: number[],
  offset?: { x?: number; z?: number }
): ResolvedAngleGeometry | null {
  let lineAId = AXIS_LINE_ID;
  let lineBId = -1;
  if (refs.length === 1 && model.lines[refs[0]]) {
    lineAId = AXIS_LINE_ID;
    lineBId = refs[0];
  } else if (refs.length === 2) {
    if (refs[0] === AXIS_LINE_ID && model.lines[refs[1]]) {
      lineAId = AXIS_LINE_ID;
      lineBId = refs[1];
    } else if (refs[1] === AXIS_LINE_ID && model.lines[refs[0]]) {
      lineAId = AXIS_LINE_ID;
      lineBId = refs[0];
    } else if (model.lines[refs[0]] && model.lines[refs[1]]) {
      lineAId = refs[0];
      lineBId = refs[1];
    }
  }
  const lB = model.lines[lineBId];
  if (!lB) return null;
  const b1 = model.points[lB.p1];
  const b2 = model.points[lB.p2];
  if (!b1 || !b2) return null;
  const dBz = b2.z - b1.z;
  const dBx = b2.x - b1.x;
  const lenB = hypot2(dBx, dBz);
  if (lenB <= 1e-5) return null;
  const uBz0 = dBz / lenB;
  const uBx0 = dBx / lenB;

  const isAxisRef = lineAId === AXIS_LINE_ID;
  let uAz0 = 1;
  let uAx0 = 0;
  let ix = 0;
  let iz = 0;
  let pivotIsB1 = true;
  let sA = 1;
  let sB = 1;

  if (isAxisRef) {
    // Anchor a local horizontal Z-datum ray at the rightmost/front-most endpoint of lB
    pivotIsB1 = b1.z > b2.z + 1e-4 || (Math.abs(b1.z - b2.z) <= 1e-4 && b1.x <= b2.x);
    const piv = pivotIsB1 ? b1 : b2;
    ix = piv.x;
    iz = piv.z;
    sB = pivotIsB1 ? 1 : -1;
    sA = sB * uBz0 >= -1e-6 ? 1 : -1;
  } else {
    const lA = model.lines[lineAId];
    if (!lA) return null;
    const a1 = model.points[lA.p1];
    const a2 = model.points[lA.p2];
    if (!a1 || !a2) return null;
    const dAz = a2.z - a1.z;
    const dAx = a2.x - a1.x;
    const lenA = hypot2(dAx, dAz);
    if (lenA <= 1e-5) return null;
    uAz0 = dAz / lenA;
    uAx0 = dAx / lenA;
    const denom = dAz * dBx - dAx * dBz;
    if (Math.abs(denom) > 1e-4 * lenA * lenB) {
      const t = ((b1.z - a1.z) * dBx - (b1.x - a1.x) * dBz) / denom;
      iz = a1.z + t * dAz;
      ix = a1.x + t * dAx;
      pivotIsB1 = hypot2(b1.x - ix, b1.z - iz) <= hypot2(b2.x - ix, b2.z - iz);
      const midAz = (a1.z + a2.z) * 0.5 - iz;
      const midAx = (a1.x + a2.x) * 0.5 - ix;
      const midBz = (b1.z + b2.z) * 0.5 - iz;
      const midBx = (b1.x + b2.x) * 0.5 - ix;
      sA = midAz * dAz + midAx * dAx >= 0 ? 1 : -1;
      sB = midBz * dBz + midBx * dBx >= 0 ? 1 : -1;
    } else {
      // Parallel / near-parallel fallback: anchor at shared vertex or b1
      const sharedB1 = b1.id === lA.p1 || b1.id === lA.p2;
      const sharedB2 = b2.id === lA.p1 || b2.id === lA.p2;
      pivotIsB1 = sharedB1 || !sharedB2;
      const piv = pivotIsB1 ? b1 : b2;
      ix = piv.x;
      iz = piv.z;
      sB = pivotIsB1 ? 1 : -1;
      sA = uAz0 * (sB * uBz0) + uAx0 * (sB * uBx0) >= 0 ? 1 : -1;
    }
  }

  if (
    offset &&
    offset.x !== undefined &&
    offset.z !== undefined &&
    hypot2(offset.x - ix, offset.z - iz) > 1e-4
  ) {
    const offAng = Math.atan2(offset.x - ix, offset.z - iz);
    for (const ca of [1, -1]) {
      for (const cb of [1, -1]) {
        // For axis-referenced taper angles, keep the ray pointing along the actual segment lB from its pivot
        if (isAxisRef && cb !== (pivotIsB1 ? 1 : -1)) continue;
        const cr = ca * uAz0 * (cb * uBx0) - ca * uAx0 * (cb * uBz0);
        if (Math.abs(cr) < 1e-6) continue;
        if (
          isAngleOnArcSweep(
            offAng,
            Math.atan2(ca * uAx0, ca * uAz0),
            Math.atan2(cb * uBx0, cb * uBz0),
            cr > 0,
            0.005
          )
        ) {
          sA = ca;
          sB = cb;
        }
      }
    }
  }

  const rAz = sA * uAz0;
  const rAx = sA * uAx0;
  const rBz = sB * uBz0;
  const rBx = sB * uBx0;
  const cross = rAz * rBx - rAx * rBz;
  const arcCcw = Math.abs(cross) > 1e-6 ? cross > 0 : (offset?.x ?? ix + 1) >= ix;
  const dot = Math.max(-1, Math.min(1, rAz * rBz + rAx * rBx));
  const deg = (Math.acos(dot) * 180) / Math.PI;

  return {
    isAxisRef,
    lineAId,
    lineBId,
    ix,
    iz,
    uAz0,
    uAx0,
    uBz0,
    uBx0,
    sA,
    sB,
    rAz,
    rAx,
    rBz,
    rBx,
    arcCcw,
    deg,
    pivotIsB1,
    lenB,
  };
}

/**
 * Iterative Gauss-Seidel geometric constraint solver for SketchModel.
 */
export function solveSketchConstraints(
  model: SketchModel,
  pinnedPoints?: number | Set<number>
): void {
  const draggedPts = new Set<number>();
  if (typeof pinnedPoints === 'number') {
    draggedPts.add(pinnedPoints);
  } else if (pinnedPoints instanceof Set) {
    pinnedPoints.forEach((id) => draggedPts.add(id));
  }

  const fixedPts = new Set<number>([...draggedPts, ...fixedSketchPointIds(model)]);
  for (const c of Object.values(model.constraints)) {
    if (c.kind === 'fixed') {
      c.refs.forEach((r) => fixedPts.add(r));
    }
  }

  const ptDegree = new Map<number, number>();
  const bumpDeg = (id: number) => ptDegree.set(id, (ptDegree.get(id) ?? 0) + 1);
  for (const ln of Object.values(model.lines)) {
    bumpDeg(ln.p1);
    bumpDeg(ln.p2);
  }
  for (const arc of Object.values(model.arcs)) {
    bumpDeg(arc.start);
    if (arc.end !== arc.start) bumpDeg(arc.end);
  }

  const isDragging = draggedPts.size > 0;

  if (isDragging) {
    for (let pass = 0; pass < 4; pass++) {
      for (const c of Object.values(model.constraints)) {
        if (c.driven) continue;
        if (c.kind === 'horizontal') {
          let pA: SketchPoint | undefined;
          let pB: SketchPoint | undefined;
          if (c.refs.length === 1 && model.lines[c.refs[0]]) {
            const ln = model.lines[c.refs[0]];
            pA = model.points[ln.p1];
            pB = model.points[ln.p2];
          } else if (c.refs.length === 2) {
            pA = model.points[c.refs[0]];
            pB = model.points[c.refs[1]];
          }
          if (pA && pB) {
            if (draggedPts.has(pA.id) && !fixedPts.has(pB.id)) {
              pB.x = pA.x;
            } else if (draggedPts.has(pB.id) && !fixedPts.has(pA.id)) {
              pA.x = pB.x;
            }
          }
        } else if (c.kind === 'vertical') {
          let pA: SketchPoint | undefined;
          let pB: SketchPoint | undefined;
          if (c.refs.length === 1 && model.lines[c.refs[0]]) {
            const ln = model.lines[c.refs[0]];
            pA = model.points[ln.p1];
            pB = model.points[ln.p2];
          } else if (c.refs.length === 2) {
            pA = model.points[c.refs[0]];
            pB = model.points[c.refs[1]];
          }
          if (pA && pB) {
            if (draggedPts.has(pA.id) && !fixedPts.has(pB.id)) {
              pB.z = pA.z;
            } else if (draggedPts.has(pB.id) && !fixedPts.has(pA.id)) {
              pA.z = pB.z;
            }
          }
        }
      }
    }

    for (const c of Object.values(model.constraints)) {
      if (c.kind === 'diameter' && c.value !== undefined) {
        const pt = model.points[c.refs[0]];
        if (pt) {
          c.value = Number((pt.x * 2).toFixed(6));
        }
      } else if (c.kind === 'distance_z' && c.value !== undefined) {
        const pA =
          c.refs[0] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[0]];
        const pB =
          c.refs[1] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[1]];
        if (pA && pB) {
          c.value = Number(Math.abs(pB.z - pA.z).toFixed(6));
        }
      } else if (c.kind === 'distance_x' && c.value !== undefined) {
        const pA =
          c.refs[0] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[0]];
        const pB =
          c.refs[1] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[1]];
        if (pA && pB) {
          c.value = Number(Math.abs(pB.x - pA.x).toFixed(6));
        }
      } else if (c.kind === 'distance' && c.value !== undefined) {
        let pA: SketchPoint | undefined;
        let pB: SketchPoint | undefined;
        if (c.refs.length === 1 && model.lines[c.refs[0]]) {
          const ln = model.lines[c.refs[0]];
          pA = model.points[ln.p1];
          pB = model.points[ln.p2];
        } else if (c.refs.length === 2) {
          pA = model.points[c.refs[0]];
          pB = model.points[c.refs[1]];
        }
        if (pA && pB) {
          c.value = Number(hypot2(pB.x - pA.x, pB.z - pA.z).toFixed(6));
        }
      } else if (c.kind === 'radius' && c.value !== undefined) {
        const arc = model.arcs[c.refs[0]];
        if (arc) {
          const center = model.points[arc.centre];
          const p1 = model.points[arc.start];
          if (center && p1) {
            c.value = Number(hypot2(p1.x - center.x, p1.z - center.z).toFixed(6));
          }
        }
      } else if (c.kind === 'angle' && c.driven && c.value !== undefined) {
        // Driven reference angle updates passively during drag; driving Angle Relations stay locked!
        const geom = resolveAngleGeometry(model, c.refs, {
          x: c.offsetX,
          z: c.offsetZ,
        });
        if (geom) {
          c.value = Number(geom.deg.toFixed(2));
        }
      }
    }
  }

  for (let iter = 0; iter < 60; iter++) {
    let maxErr = 0;

    for (const arc of Object.values(model.arcs)) {
      const c = model.points[arc.centre];
      const p1 = model.points[arc.start];
      const p2 = model.points[arc.end];
      if (!c || !p1 || !p2) continue;
      const r1 = hypot2(p1.x - c.x, p1.z - c.z);
      const r2 = hypot2(p2.x - c.x, p2.z - c.z);
      const targetR = fixedPts.has(p1.id)
        ? r1
        : fixedPts.has(p2.id)
        ? r2
        : (r1 + r2) * 0.5;
      if (r1 > 1e-5 && !fixedPts.has(p1.id)) {
        p1.x = c.x + ((p1.x - c.x) / r1) * targetR;
        p1.z = c.z + ((p1.z - c.z) / r1) * targetR;
      }
      if (r2 > 1e-5 && !fixedPts.has(p2.id)) {
        p2.x = c.x + ((p2.x - c.x) / r2) * targetR;
        p2.z = c.z + ((p2.z - c.z) / r2) * targetR;
      }
    }

    for (const c of Object.values(model.constraints)) {
      if (c.driven) continue;
      if (c.kind === 'horizontal') {
        let pA: SketchPoint | undefined;
        let pB: SketchPoint | undefined;
        if (c.refs.length === 1 && model.lines[c.refs[0]]) {
          const ln = model.lines[c.refs[0]];
          pA = model.points[ln.p1];
          pB = model.points[ln.p2];
        } else if (c.refs.length === 2) {
          pA = c.refs[0] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[0]];
          pB = c.refs[1] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[1]];
        }
        if (pA && pB) {
          const err = pB.x - pA.x;
          maxErr = Math.max(maxErr, Math.abs(err));
          const aFixed = pA.id === ORIGIN_ID || fixedPts.has(pA.id);
          const bFixed = pB.id === ORIGIN_ID || fixedPts.has(pB.id);
          if (!aFixed && !bFixed) {
            const mid = (pA.x + pB.x) * 0.5;
            pA.x = mid;
            pB.x = mid;
          } else if (!aFixed) {
            pA.x = pB.x;
          } else if (!bFixed) {
            pB.x = pA.x;
          }
        }
      } else if (c.kind === 'vertical') {
        let pA: SketchPoint | undefined;
        let pB: SketchPoint | undefined;
        if (c.refs.length === 1 && model.lines[c.refs[0]]) {
          const ln = model.lines[c.refs[0]];
          pA = model.points[ln.p1];
          pB = model.points[ln.p2];
        } else if (c.refs.length === 2) {
          pA = c.refs[0] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[0]];
          pB = c.refs[1] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[1]];
        }
        if (pA && pB) {
          const err = pB.z - pA.z;
          maxErr = Math.max(maxErr, Math.abs(err));
          const aFixed = pA.id === ORIGIN_ID || fixedPts.has(pA.id);
          const bFixed = pB.id === ORIGIN_ID || fixedPts.has(pB.id);
          if (!aFixed && !bFixed) {
            const mid = (pA.z + pB.z) * 0.5;
            pA.z = mid;
            pB.z = mid;
          } else if (!aFixed) {
            pA.z = pB.z;
          } else if (!bFixed) {
            pB.z = pA.z;
          }
        }
      } else if (!isDragging && c.kind === 'diameter' && c.value !== undefined) {
        const pt = model.points[c.refs[0]];
        if (pt && !fixedPts.has(pt.id)) {
          const targetR = c.value * 0.5;
          const oldX = pt.x;
          const deltaX = targetR - oldX;
          maxErr = Math.max(maxErr, Math.abs(deltaX));
          pt.x = targetR;
          if (iter === 0 && Math.abs(deltaX) > 1e-4) {
            for (const hc of Object.values(model.constraints)) {
              if (hc.kind === 'horizontal' && hc.refs.length === 1) {
                const ln = model.lines[hc.refs[0]];
                if (ln && (ln.p1 === pt.id || ln.p2 === pt.id)) {
                  const otherId = ln.p1 === pt.id ? ln.p2 : ln.p1;
                  const otherPt = model.points[otherId];
                  if (otherPt && !fixedPts.has(otherId)) otherPt.x = targetR;
                }
              }
            }
          }
        }
      } else if (!isDragging && c.kind === 'distance_z' && c.value !== undefined) {
        const pA =
          c.refs[0] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[0]];
        const pB =
          c.refs[1] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[1]];
        if (pA && pB) {
          const sign = pB.z <= pA.z ? -1 : 1;
          const targetDz = sign * Math.abs(c.value);
          const curDz = pB.z - pA.z;
          const diff = targetDz - curDz;
          maxErr = Math.max(maxErr, Math.abs(diff));
          const aFixed = pA.id === ORIGIN_ID || fixedPts.has(pA.id);
          const bFixed = pB.id === ORIGIN_ID || fixedPts.has(pB.id);
          if (aFixed && !bFixed) {
            pB.z = pA.z + targetDz;
          } else if (!aFixed && bFixed) {
            pA.z = pB.z - targetDz;
          } else if (!aFixed && !bFixed) {
            pA.z -= diff * 0.5;
            pB.z += diff * 0.5;
          }
        }
      } else if (!isDragging && c.kind === 'distance_x' && c.value !== undefined) {
        const pA =
          c.refs[0] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[0]];
        const pB =
          c.refs[1] === ORIGIN_ID ? { id: ORIGIN_ID, x: 0, z: 0 } : model.points[c.refs[1]];
        if (pA && pB) {
          const sign = pB.x >= pA.x ? 1 : -1;
          const targetDx = sign * Math.abs(c.value);
          const diff = targetDx - (pB.x - pA.x);
          maxErr = Math.max(maxErr, Math.abs(diff));
          const aFixed = pA.id === ORIGIN_ID || fixedPts.has(pA.id);
          const bFixed = pB.id === ORIGIN_ID || fixedPts.has(pB.id);
          if (aFixed && !bFixed) pB.x = pA.x + targetDx;
          else if (!aFixed && bFixed) pA.x = pB.x - targetDx;
          else if (!aFixed && !bFixed) {
            pA.x -= diff * 0.5;
            pB.x += diff * 0.5;
          }
        }
      } else if (!isDragging && c.kind === 'distance' && c.value !== undefined) {
        let pA: SketchPoint | undefined;
        let pB: SketchPoint | undefined;
        if (c.refs.length === 1 && model.lines[c.refs[0]]) {
          const ln = model.lines[c.refs[0]];
          pA = model.points[ln.p1];
          pB = model.points[ln.p2];
        } else if (c.refs.length === 2) {
          pA = model.points[c.refs[0]];
          pB = model.points[c.refs[1]];
        }
        if (pA && pB) {
          const len = hypot2(pB.x - pA.x, pB.z - pA.z);
          if (len > 1e-5) {
            const diff = c.value - len;
            maxErr = Math.max(maxErr, Math.abs(diff));
            const ux = (pB.x - pA.x) / len;
            const uz = (pB.z - pA.z) / len;
            const aFixed = fixedPts.has(pA.id);
            const bFixed = fixedPts.has(pB.id);
            if (!aFixed && !bFixed) {
              pA.x -= ux * diff * 0.5;
              pA.z -= uz * diff * 0.5;
              pB.x += ux * diff * 0.5;
              pB.z += uz * diff * 0.5;
            } else if (!bFixed) {
              pB.x = pA.x + ux * c.value;
              pB.z = pA.z + uz * c.value;
            } else if (!aFixed) {
              pA.x = pB.x - ux * c.value;
              pA.z = pB.z - uz * c.value;
            }
          }
        }
      } else if (!isDragging && c.kind === 'radius' && c.value !== undefined) {
        const arc = model.arcs[c.refs[0]];
        if (arc) {
          const center = model.points[arc.centre];
          const p1 = model.points[arc.start];
          const p2 = model.points[arc.end];
          if (center && p1 && p2) {
            const d1 = hypot2(p1.x - center.x, p1.z - center.z);
            const d2 = hypot2(p2.x - center.x, p2.z - center.z);
            if (d1 > 1e-5 && !fixedPts.has(p1.id)) {
              p1.x = center.x + ((p1.x - center.x) / d1) * c.value;
              p1.z = center.z + ((p1.z - center.z) / d1) * c.value;
            }
            if (d2 > 1e-5 && !fixedPts.has(p2.id)) {
              p2.x = center.x + ((p2.x - center.x) / d2) * c.value;
              p2.z = center.z + ((p2.z - center.z) / d2) * c.value;
            }
          }
        }
      } else if (c.kind === 'equal' && c.refs.length === 2) {
        const l1 = model.lines[c.refs[0]];
        const l2 = model.lines[c.refs[1]];
        if (l1 && l2) {
          const p1a = model.points[l1.p1];
          const p1b = model.points[l1.p2];
          const p2a = model.points[l2.p1];
          const p2b = model.points[l2.p2];
          if (p1a && p1b && p2a && p2b) {
            const len1 = hypot2(p1b.x - p1a.x, p1b.z - p1a.z);
            const len2 = hypot2(p2b.x - p2a.x, p2b.z - p2a.z);
            const avg = (len1 + len2) * 0.5;
            if (len2 > 1e-5 && !fixedPts.has(p2b.id)) {
              p2b.x = p2a.x + ((p2b.x - p2a.x) / len2) * avg;
              p2b.z = p2a.z + ((p2b.z - p2a.z) / len2) * avg;
            }
          }
        }
      } else if (c.kind === 'midpoint' && c.refs.length === 2) {
        const pt = model.points[c.refs[0]];
        const ln = model.lines[c.refs[1]];
        if (pt && ln) {
          const pA = model.points[ln.p1];
          const pB = model.points[ln.p2];
          if (pA && pB && !fixedPts.has(pt.id)) {
            pt.x = (pA.x + pB.x) * 0.5;
            pt.z = (pA.z + pB.z) * 0.5;
          }
        }
      } else if ((c.kind === 'parallel' || c.kind === 'perpendicular') && c.refs.length === 2) {
        const l1 = model.lines[c.refs[0]];
        const l2 = model.lines[c.refs[1]];
        if (l1 && l2) {
          const a1 = model.points[l1.p1];
          const a2 = model.points[l1.p2];
          const b1 = model.points[l2.p1];
          const b2 = model.points[l2.p2];
          if (a1 && a2 && b1 && b2) {
            const len1 = hypot2(a2.x - a1.x, a2.z - a1.z);
            const len2 = hypot2(b2.x - b1.x, b2.z - b1.z);
            if (len1 > 1e-5 && len2 > 1e-5) {
              const u1z = (a2.z - a1.z) / len1;
              const u1x = (a2.x - a1.x) / len1;
              const u2z = (b2.z - b1.z) / len2;
              const u2x = (b2.x - b1.x) / len2;
              let tZ = u1z;
              let tX = u1x;
              if (c.kind === 'perpendicular') {
                tZ = -u1x;
                tX = u1z;
              }
              if (tZ * u2z + tX * u2x < 0) {
                tZ = -tZ;
                tX = -tX;
              }
              const moveB2 =
                !fixedPts.has(b2.id) && (draggedPts.has(b1.id) || !draggedPts.has(b2.id));
              const moveB1 = !moveB2 && !fixedPts.has(b1.id);
              if (moveB2) {
                const err = hypot2(b2.x - (b1.x + tX * len2), b2.z - (b1.z + tZ * len2));
                maxErr = Math.max(maxErr, err);
                b2.z = b1.z + tZ * len2;
                b2.x = b1.x + tX * len2;
              } else if (moveB1) {
                const err = hypot2(b1.x - (b2.x - tX * len2), b1.z - (b2.z - tZ * len2));
                maxErr = Math.max(maxErr, err);
                b1.z = b2.z - tZ * len2;
                b1.x = b2.x - tX * len2;
              }
            }
          }
        }
      } else if (c.kind === 'tangent' && c.refs.length === 2) {
        const ln = model.lines[c.refs[0]] || model.lines[c.refs[1]];
        const arc = model.arcs[c.refs[0]] || model.arcs[c.refs[1]];
        if (ln && arc) {
          const p1 = model.points[ln.p1];
          const p2 = model.points[ln.p2];
          const cen = model.points[arc.centre];
          const aStart = model.points[arc.start];
          if (p1 && p2 && cen && aStart) {
            const dx = p2.x - p1.x;
            const dz = p2.z - p1.z;
            const len = hypot2(dx, dz);
            const r = hypot2(aStart.x - cen.x, aStart.z - cen.z);
            if (len > 1e-5 && r > 1e-5) {
              const sharedEnd =
                ln.p1 === arc.start || ln.p1 === arc.end
                  ? p1
                  : ln.p2 === arc.start || ln.p2 === arc.end
                  ? p2
                  : null;
              if (sharedEnd) {
                const other = sharedEnd.id === p1.id ? p2 : p1;
                if (!fixedPts.has(other.id)) {
                  const rz = sharedEnd.z - cen.z;
                  const rx = sharedEnd.x - cen.x;
                  const rLen = hypot2(rx, rz);
                  if (rLen > 1e-5) {
                    let tZ = -rx / rLen;
                    let tX = rz / rLen;
                    if (tZ * (other.z - sharedEnd.z) + tX * (other.x - sharedEnd.x) < 0) {
                      tZ = -tZ;
                      tX = -tX;
                    }
                    other.z = sharedEnd.z + tZ * len;
                    other.x = sharedEnd.x + tX * len;
                  }
                }
              }
            }
          }
        }
      } else if (c.kind === 'collinear' && c.refs.length === 2) {
        const l1 = model.lines[c.refs[0]];
        const l2 = model.lines[c.refs[1]];
        if (l1 && l2) {
          const a1 = model.points[l1.p1];
          const a2 = model.points[l1.p2];
          const b1 = model.points[l2.p1];
          const b2 = model.points[l2.p2];
          if (a1 && a2 && b1 && b2) {
            const bDragged = draggedPts.has(b1.id) || draggedPts.has(b2.id);
            const ref1 = bDragged ? b1 : a1;
            const ref2 = bDragged ? b2 : a2;
            const mov1 = bDragged ? a1 : b1;
            const mov2 = bDragged ? a2 : b2;
            const lenR = hypot2(ref2.x - ref1.x, ref2.z - ref1.z);
            if (lenR > 1e-5) {
              const nZ = -(ref2.x - ref1.x) / lenR;
              const nX = (ref2.z - ref1.z) / lenR;
              if (!fixedPts.has(mov1.id)) {
                const err1 = (mov1.z - ref1.z) * nZ + (mov1.x - ref1.x) * nX;
                maxErr = Math.max(maxErr, Math.abs(err1));
                mov1.z -= err1 * nZ;
                mov1.x -= err1 * nX;
              }
              if (!fixedPts.has(mov2.id)) {
                const err2 = (mov2.z - ref1.z) * nZ + (mov2.x - ref1.x) * nX;
                maxErr = Math.max(maxErr, Math.abs(err2));
                mov2.z -= err2 * nZ;
                mov2.x -= err2 * nX;
              }
            }
          }
        }
      } else if (c.kind === 'angle' && !c.driven && c.value !== undefined) {
        const geom = resolveAngleGeometry(model, c.refs, {
          x: c.offsetX,
          z: c.offsetZ,
        });
        if (geom) {
          const lB = model.lines[geom.lineBId];
          const lA = geom.isAxisRef ? undefined : model.lines[geom.lineAId];
          const b1 = lB ? model.points[lB.p1] : undefined;
          const b2 = lB ? model.points[lB.p2] : undefined;
          if (lB && b1 && b2 && geom.lenB > 1e-5) {
            const b1Free = !fixedPts.has(b1.id);
            const b2Free = !fixedPts.has(b2.id);
            const crossVal = geom.rAz * geom.rBx - geom.rAx * geom.rBz;
            const crossSign =
              Math.abs(crossVal) > 1e-6 ? (crossVal > 0 ? 1 : -1) : geom.arcCcw ? 1 : -1;
            const targetRad = (c.value * Math.PI) / 180;

            if (b1Free || b2Free) {
              // Desired unit vector for ray rB, then convert to desired unit vector for (b2 - b1)
              const desiredBz =
                geom.rAz * Math.cos(targetRad) - crossSign * geom.rAx * Math.sin(targetRad);
              const desiredBx =
                geom.rAx * Math.cos(targetRad) + crossSign * geom.rAz * Math.sin(targetRad);
              const tZ = geom.sB * desiredBz;
              const tX = geom.sB * desiredBx;
              const nZ = -tX;
              const nX = tZ;
              const dz = b2.z - b1.z;
              const dx = b2.x - b1.x;
              const along = dz * tZ + dx * tX;
              const perpErr = dz * nZ + dx * nX;
              const degB1 = ptDegree.get(b1.id) ?? 1;
              const degB2 = ptDegree.get(b2.id) ?? 1;
              const preserveLen =
                along <= 0.1 * geom.lenB ||
                (!isDragging && iter === 0 && (degB1 <= 1 || degB2 <= 1));

              if (preserveLen) {
                const usePivotB1 =
                  !b1Free ? true : !b2Free ? false : degB2 <= 1 && degB1 > 1 ? true : degB1 <= 1 && degB2 > 1 ? false : geom.pivotIsB1;
                if (usePivotB1 && b2Free) {
                  const nz = b1.z + tZ * geom.lenB;
                  const nx = b1.x + tX * geom.lenB;
                  maxErr = Math.max(maxErr, hypot2(b2.x - nx, b2.z - nz));
                  b2.z = nz;
                  b2.x = nx;
                } else if (b1Free) {
                  const nz = b2.z - tZ * geom.lenB;
                  const nx = b2.x - tX * geom.lenB;
                  maxErr = Math.max(maxErr, hypot2(b1.x - nx, b1.z - nz));
                  b1.z = nz;
                  b1.x = nx;
                }
              } else {
                // Normal-projection preserves exact angle while letting chamfer/taper length adapt to adjacent H/V/Ø constraints
                maxErr = Math.max(maxErr, Math.abs(perpErr));
                if (!b1Free && b2Free) {
                  b2.z -= perpErr * nZ;
                  b2.x -= perpErr * nX;
                } else if (b1Free && !b2Free) {
                  b1.z += perpErr * nZ;
                  b1.x += perpErr * nX;
                } else if (b1Free && b2Free) {
                  const b1OnLA = Boolean(lA && (b1.id === lA.p1 || b1.id === lA.p2));
                  const b2OnLA = Boolean(lA && (b2.id === lA.p1 || b2.id === lA.p2));
                  const w1 =
                    degB1 <= 1 && degB2 > 1
                      ? 1
                      : degB2 <= 1 && degB1 > 1
                      ? 0
                      : b1OnLA && !b2OnLA
                      ? 0.2
                      : b2OnLA && !b1OnLA
                      ? 0.8
                      : 0.5;
                  const w2 = 1 - w1;
                  b1.z += w1 * perpErr * nZ;
                  b1.x += w1 * perpErr * nX;
                  b2.z -= w2 * perpErr * nZ;
                  b2.x -= w2 * perpErr * nX;
                }
              }
            } else if (lA) {
              // lB is fixed/dragged while lA is free: project lA relative to lB by -crossSign * targetRad
              const a1 = model.points[lA.p1];
              const a2 = model.points[lA.p2];
              if (a1 && a2) {
                const a1Free = !fixedPts.has(a1.id);
                const a2Free = !fixedPts.has(a2.id);
                if (a1Free || a2Free) {
                  const desiredAz =
                    geom.rBz * Math.cos(targetRad) + crossSign * geom.rBx * Math.sin(targetRad);
                  const desiredAx =
                    geom.rBx * Math.cos(targetRad) - crossSign * geom.rBz * Math.sin(targetRad);
                  const tAz = geom.sA * desiredAz;
                  const tAx = geom.sA * desiredAx;
                  const nAz = -tAx;
                  const nAx = tAz;
                  const lenA = hypot2(a2.x - a1.x, a2.z - a1.z);
                  const alongA = (a2.z - a1.z) * tAz + (a2.x - a1.x) * tAx;
                  const perpErrA = (a2.z - a1.z) * nAz + (a2.x - a1.x) * nAx;
                  if (alongA <= 0.1 * lenA && lenA > 1e-5) {
                    if (a2Free) {
                      a2.z = a1.z + tAz * lenA;
                      a2.x = a1.x + tAx * lenA;
                    } else if (a1Free) {
                      a1.z = a2.z - tAz * lenA;
                      a1.x = a2.x - tAx * lenA;
                    }
                  } else {
                    maxErr = Math.max(maxErr, Math.abs(perpErrA));
                    if (!a1Free && a2Free) {
                      a2.z -= perpErrA * nAz;
                      a2.x -= perpErrA * nAx;
                    } else if (a1Free && !a2Free) {
                      a1.z += perpErrA * nAz;
                      a1.x += perpErrA * nAx;
                    } else {
                      a1.z += 0.5 * perpErrA * nAz;
                      a1.x += 0.5 * perpErrA * nAx;
                      a2.z -= 0.5 * perpErrA * nAz;
                      a2.x -= 0.5 * perpErrA * nAx;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    if (maxErr < 1e-4) break;
  }

  for (const pt of Object.values(model.points)) {
    pt.x = Number(pt.x.toFixed(6));
    pt.z = Number(pt.z.toFixed(6));
  }
}

/**
 * Walk connected non-construction pieces for a specific feature ('OD' or 'ID') and extract a valid turning contour.
 */
function extractFeatureTurningChain(
  model: SketchModel,
  realLines: SketchLine[],
  realArcs: SketchArc[],
  contourSide: 'OD' | 'ID',
  allowEmpty = false
): {
  problems: string[];
  orderedVertices: ProfileVertex[];
  pieceCount: number;
  freeDoF: number;
} {
  const rawTotalPieces = realLines.length + realArcs.length;

  if (rawTotalPieces === 0) {
    return {
      problems: allowEmpty
        ? []
        : [
            contourSide === 'OD'
              ? 'Draw the OD outline (or unmark at least one contour as OD)'
              : 'No ID features marked',
          ],
      orderedVertices: [],
      pieceCount: 0,
      freeDoF: 0,
    };
  }

  interface VirtualPoint {
    id: number;
    x: number;
    z: number;
  }
  interface VirtualEdge {
    pieceId: number;
    u: number;
    v: number;
    kind: 'line' | 'arc';
    arcR?: number;
    ccw?: boolean;
  }

  const vPoints = new Map<number, VirtualPoint>();
  for (const pt of Object.values(model.points)) {
    vPoints.set(pt.id, { id: pt.id, x: pt.x, z: pt.z });
  }
  let nextVirtualPtId = -100;

  let allAbove = true;
  let anyAbove = false;
  for (const l of realLines) {
    const p1 = model.points[l.p1];
    const p2 = model.points[l.p2];
    if (!p1 || !p2) continue;
    if (p1.x < -1e-3 || p2.x < -1e-3) allAbove = false;
    if (p1.x > 1e-3 || p2.x > 1e-3) anyAbove = true;
  }
  for (const a of realArcs) {
    const p1 = model.points[a.start];
    const p2 = model.points[a.end];
    if (!p1 || !p2) continue;
    if (p1.x < -1e-3 || p2.x < -1e-3) allAbove = false;
    if (p1.x > 1e-3 || p2.x > 1e-3) anyAbove = true;
  }

  if (!anyAbove) {
    return {
      problems: [`Draw ${contourSide} contour geometry above the spindle axis (X ≥ 0)`],
      orderedVertices: [],
      pieceCount: rawTotalPieces,
      freeDoF: 0,
    };
  }

  const edges: VirtualEdge[] = [];
  const axisThreshold = 1e-3;

  for (const l of realLines) {
    const p1 = model.points[l.p1];
    const p2 = model.points[l.p2];
    if (!p1 || !p2) continue;
    if (!allAbove) {
      if (p1.x < -axisThreshold && p2.x < -axisThreshold) continue;
      if (
        (p1.x < -axisThreshold && p2.x > axisThreshold) ||
        (p2.x < -axisThreshold && p1.x > axisThreshold)
      ) {
        const t = (0 - p1.x) / (p2.x - p1.x);
        const zCross = Number((p1.z + (p2.z - p1.z) * t).toFixed(6));
        const vid = nextVirtualPtId--;
        vPoints.set(vid, { id: vid, x: 0, z: zCross });
        const upperId = p1.x >= 0 ? p1.id : p2.id;
        edges.push({ pieceId: l.id, u: vid, v: upperId, kind: 'line' });
        continue;
      }
      if (p1.x < -axisThreshold || p2.x < -axisThreshold) continue;
    }
    if (Math.abs(p1.x) <= axisThreshold && Math.abs(p2.x) <= axisThreshold) {
      continue;
    }
    edges.push({ pieceId: l.id, u: l.p1, v: l.p2, kind: 'line' });
  }

  for (const a of realArcs) {
    if (a.start === a.end) {
      if (rawTotalPieces === 1) {
        return {
          problems: [
            `A standalone ${contourSide} circle cannot be turned directly — trim or add side lines`,
          ],
          orderedVertices: [],
          pieceCount: rawTotalPieces,
          freeDoF: 0,
        };
      }
      continue;
    }
    const c = model.points[a.centre];
    const p1 = model.points[a.start];
    const p2 = model.points[a.end];
    if (!p1 || !p2) continue;
    if (!allAbove && (p1.x < -axisThreshold || p2.x < -axisThreshold)) continue;
    const r = c ? hypot2(p1.x - c.x, p1.z - c.z) : 5;
    edges.push({ pieceId: a.id, u: a.start, v: a.end, kind: 'arc', arcR: r, ccw: a.ccw });
  }

  if (edges.length === 0) {
    return {
      problems: [`Draw the ${contourSide} contour above the spindle axis first`],
      orderedVertices: [],
      pieceCount: rawTotalPieces,
      freeDoF: 0,
    };
  }

  const adj = new Map<
    number,
    Array<{ pieceId: number; otherPt: number; kind: 'line' | 'arc'; arcR?: number; ccw?: boolean }>
  >();
  const addAdj = (
    u: number,
    v: number,
    pieceId: number,
    kind: 'line' | 'arc',
    arcR?: number,
    ccw?: boolean
  ) => {
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u)!.push({ pieceId, otherPt: v, kind, arcR, ccw });
  };

  for (const e of edges) {
    addAdj(e.u, e.v, e.pieceId, e.kind, e.arcR, e.ccw);
    addAdj(e.v, e.u, e.pieceId, e.kind, e.arcR, e.ccw !== undefined ? !e.ccw : undefined);
  }

  const visitedCompPts = new Set<number>();
  const components: Array<{ pts: number[]; pieceIds: Set<number> }> = [];
  for (const ptId of adj.keys()) {
    if (visitedCompPts.has(ptId)) continue;
    const queue = [ptId];
    const compPts: number[] = [];
    const compPieces = new Set<number>();
    visitedCompPts.add(ptId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      compPts.push(cur);
      for (const edge of adj.get(cur) || []) {
        compPieces.add(edge.pieceId);
        if (!visitedCompPts.has(edge.otherPt)) {
          visitedCompPts.add(edge.otherPt);
          queue.push(edge.otherPt);
        }
      }
    }
    components.push({ pts: compPts, pieceIds: compPieces });
  }

  if (components.length > 1) {
    return {
      problems: [
        `${contourSide} contour has ${components.length} separate parts — join them or mark extra lines as construction`,
      ],
      orderedVertices: [],
      pieceCount: edges.length,
      freeDoF: 0,
    };
  }

  const endpoints: number[] = [];
  let maxDegree = 0;
  for (const [ptId, ptEdges] of adj.entries()) {
    maxDegree = Math.max(maxDegree, ptEdges.length);
    if (ptEdges.length === 1) endpoints.push(ptId);
  }

  const toVertex = (
    ptId: number,
    kind: 'line' | 'arc' = 'line',
    arcR = 0,
    ccw = false
  ): ProfileVertex | null => {
    const pt = vPoints.get(ptId);
    if (!pt) return null;
    return {
      type: kind === 'arc' ? (ccw ? 'CCW' : 'CW') : 'LINE',
      x: Number((Math.max(0, pt.x) * 2).toFixed(6)),
      z: Number(pt.z.toFixed(6)),
      arcR: arcR > 0 ? Number(arcR.toFixed(6)) : 0,
      corner: 'NONE',
      cr: 0,
    };
  };

  if (maxDegree <= 2 && endpoints.length === 2) {
    const ptA = vPoints.get(endpoints[0]);
    const ptB = vPoints.get(endpoints[1]);
    let startPtId = endpoints[0];
    if (ptA && ptB) {
      if (Math.abs(ptA.z - ptB.z) > 1e-3) {
        startPtId = ptA.z >= ptB.z ? endpoints[0] : endpoints[1];
      } else {
        startPtId = ptA.x <= ptB.x ? endpoints[0] : endpoints[1];
      }
    }

    const visitedPieces = new Set<number>();
    const orderedVertices: ProfileVertex[] = [];
    let curPtId = startPtId;
    const firstV = toVertex(curPtId);
    if (firstV) orderedVertices.push(firstV);

    while (true) {
      const ptEdges = adj.get(curPtId) || [];
      const nextEdge = ptEdges.find((e) => !visitedPieces.has(e.pieceId));
      if (!nextEdge) break;
      visitedPieces.add(nextEdge.pieceId);
      curPtId = nextEdge.otherPt;
      const v = toVertex(curPtId, nextEdge.kind, nextEdge.arcR ?? 0, Boolean(nextEdge.ccw));
      if (v) orderedVertices.push(v);
    }

    const usedPts = adj.size;
    const constraintCount = Object.values(model.constraints).reduce(
      (sum, c) =>
        sum +
        (c.driven
          ? 0
          : c.kind === 'fixed' || c.kind === 'midpoint' || c.kind === 'collinear'
          ? 2
          : 1),
      0
    );
    return {
      problems: [],
      orderedVertices,
      pieceCount: edges.length,
      freeDoF: Math.max(0, usedPts * 2 - constraintCount),
    };
  }

  if (maxDegree === 2 && endpoints.length === 0) {
    const allLoopPts = Array.from(adj.keys());
    let frontPtId = allLoopPts[0];
    let backPtId = allLoopPts[0];
    for (const id of allLoopPts) {
      const p = vPoints.get(id);
      const fp = vPoints.get(frontPtId);
      const bp = vPoints.get(backPtId);
      if (!p || !fp || !bp) continue;
      if (p.z > fp.z + 1e-3 || (Math.abs(p.z - fp.z) <= 1e-3 && p.x < fp.x)) {
        frontPtId = id;
      }
      if (p.z < bp.z - 1e-3 || (Math.abs(p.z - bp.z) <= 1e-3 && p.x < bp.x)) {
        backPtId = id;
      }
    }

    const twoNeighbors = adj.get(frontPtId) || [];
    if (twoNeighbors.length === 2 && frontPtId !== backPtId) {
      const walkBranch = (firstEdge: (typeof twoNeighbors)[0]) => {
        const verts: ProfileVertex[] = [];
        const firstV = toVertex(frontPtId);
        if (firstV) verts.push(firstV);
        const usedPcs = new Set<number>([firstEdge.pieceId]);
        let cur = firstEdge.otherPt;
        const secondV = toVertex(
          cur,
          firstEdge.kind,
          firstEdge.arcR ?? 0,
          Boolean(firstEdge.ccw)
        );
        if (secondV) verts.push(secondV);

        let sumX = (vPoints.get(frontPtId)?.x ?? 0) + (vPoints.get(cur)?.x ?? 0);
        let steps = 0;
        while (cur !== backPtId && cur !== frontPtId && steps < 500) {
          steps++;
          const next = (adj.get(cur) || []).find((e) => !usedPcs.has(e.pieceId));
          if (!next) break;
          usedPcs.add(next.pieceId);
          cur = next.otherPt;
          sumX += vPoints.get(cur)?.x ?? 0;
          const nv = toVertex(cur, next.kind, next.arcR ?? 0, Boolean(next.ccw));
          if (nv) verts.push(nv);
        }
        return { verts, avgX: sumX / Math.max(1, verts.length), reachedBack: cur === backPtId };
      };

      const b1 = walkBranch(twoNeighbors[0]);
      const b2 = walkBranch(twoNeighbors[1]);
      if (b1.reachedBack && b2.reachedBack) {
        const chosen =
          contourSide === 'OD'
            ? b1.avgX >= b2.avgX
              ? b1.verts
              : b2.verts
            : b1.avgX <= b2.avgX
            ? b1.verts
            : b2.verts;
        const usedPts = adj.size;
        const constraintCount = Object.values(model.constraints).reduce(
          (sum, c) =>
            sum +
            (c.driven
              ? 0
              : c.kind === 'fixed' || c.kind === 'midpoint' || c.kind === 'collinear'
              ? 2
              : 1),
          0
        );
        return {
          problems: [],
          orderedVertices: chosen,
          pieceCount: edges.length,
          freeDoF: Math.max(0, usedPts * 2 - constraintCount),
        };
      }
    }
  }

  if (maxDegree > 2) {
    return {
      problems: [
        `${contourSide}: 3+ lines meet at a junction — mark internal/bore segments as ID Feature or Construction`,
      ],
      orderedVertices: [],
      pieceCount: edges.length,
      freeDoF: 0,
    };
  }

  return {
    problems: [
      `${contourSide} contour has ${Math.floor(endpoints.length / 2)} separate chains — join them or mark extra lines`,
    ],
    orderedVertices: [],
    pieceCount: edges.length,
    freeDoF: 0,
  };
}

export function evaluateCombinedSketch(model: SketchModel): {
  od: { problems: string[]; orderedVertices: ProfileVertex[]; pieceCount: number };
  id: { problems: string[]; orderedVertices: ProfileVertex[]; pieceCount: number };
  freeDoF: number;
} {
  const realLines = Object.values(model.lines).filter((l) => !l.construction && !l.centre);
  const realArcs = Object.values(model.arcs).filter((a) => !a.construction);

  const odLines = realLines.filter((l) => l.feature !== 'ID');
  const odArcs = realArcs.filter((a) => a.feature !== 'ID');
  const idLines = realLines.filter((l) => l.feature === 'ID');
  const idArcs = realArcs.filter((a) => a.feature === 'ID');

  const od = extractFeatureTurningChain(model, odLines, odArcs, 'OD', false);
  const id = extractFeatureTurningChain(model, idLines, idArcs, 'ID', true);

  const usedPtIds = new Set<number>();
  for (const l of realLines) {
    usedPtIds.add(l.p1);
    usedPtIds.add(l.p2);
  }
  for (const a of realArcs) {
    usedPtIds.add(a.start);
    usedPtIds.add(a.end);
  }
  const constraintCount = Object.keys(model.constraints).length;
  const freeDoF = Math.max(0, usedPtIds.size * 2 - constraintCount);

  return { od, id, freeDoF };
}

export function evaluateSketchTurningChain(
  model: SketchModel,
  contourSide: 'OD' | 'ID' = 'OD'
): {
  problems: string[];
  orderedVertices: ProfileVertex[];
  pieceCount: number;
  freeDoF: number;
} {
  const realLines = Object.values(model.lines).filter((l) => !l.construction && !l.centre);
  const realArcs = Object.values(model.arcs).filter((a) => !a.construction);
  return extractFeatureTurningChain(model, realLines, realArcs, contourSide, false);
}

/**
 * Extracts an ordered `ProfileVertex[]` chain from an explicit set of selected sketch piece IDs
 * (lines and/or arcs), with optional machining direction reversal.
 */
export function extractChainFromPieceIds(
  model: SketchModel,
  pieceIds: Iterable<number>,
  preferredSide: 'OD' | 'ID' = 'OD',
  reversed = false
): {
  problems: string[];
  orderedVertices: ProfileVertex[];
  pieceCount: number;
} {
  const idSet = new Set(pieceIds);
  const pickedLines = Object.values(model.lines).filter(
    (l) => idSet.has(l.id) && !l.centre && !l.construction
  );
  const pickedArcs = Object.values(model.arcs).filter(
    (a) => idSet.has(a.id) && !a.construction
  );
  const totalCount = pickedLines.length + pickedArcs.length;
  if (totalCount === 0) {
    return {
      problems: ['Click sketch lines or arcs in the drawing to select the machining chain'],
      orderedVertices: [],
      pieceCount: 0,
    };
  }

  // Handle pure spindle-axis (X=0) segment selection (e.g. axial drill/tap centerline reference)
  if (
    pickedArcs.length === 0 &&
    pickedLines.every((l) => {
      const p1 = model.points[l.p1];
      const p2 = model.points[l.p2];
      return p1 && p2 && Math.abs(p1.x) <= 1e-3 && Math.abs(p2.x) <= 1e-3;
    })
  ) {
    const zs: number[] = [];
    for (const l of pickedLines) {
      const p1 = model.points[l.p1];
      const p2 = model.points[l.p2];
      if (p1 && p2) zs.push(p1.z, p2.z);
    }
    if (zs.length >= 2) {
      const maxZ = Number(Math.max(...zs).toFixed(6));
      const minZ = Number(Math.min(...zs).toFixed(6));
      const baseVerts: ProfileVertex[] = [
        { type: 'LINE', x: 0, z: maxZ, arcR: 0, corner: 'NONE', cr: 0 },
        { type: 'LINE', x: 0, z: minZ, arcR: 0, corner: 'NONE', cr: 0 },
      ];
      return {
        problems: [],
        orderedVertices: reversed ? reverseProfileVertices(baseVerts) : baseVerts,
        pieceCount: pickedLines.length,
      };
    }
  }

  const res = extractFeatureTurningChain(
    model,
    pickedLines,
    pickedArcs,
    preferredSide,
    preferredSide === 'ID'
  );
  if (res.orderedVertices.length >= 2) {
    return {
      problems: [],
      orderedVertices: reversed
        ? reverseProfileVertices(res.orderedVertices)
        : res.orderedVertices,
      pieceCount: res.pieceCount,
    };
  }
  return {
    problems: res.problems.map((p) =>
      p
        .replace(`${preferredSide} contour has`, 'Selected elements have')
        .replace(`${preferredSide}:`, 'Selected chain:')
    ),
    orderedVertices: [],
    pieceCount: totalCount,
  };
}

function getSketchPieceEndpoints(
  model: SketchModel,
  pieceId: number
): [{ id: number; x: number; z: number }, { id: number; x: number; z: number }] | null {
  const ln = model.lines[pieceId];
  if (ln && !ln.centre && !ln.construction) {
    const p1 = model.points[ln.p1];
    const p2 = model.points[ln.p2];
    if (p1 && p2) return [p1, p2];
  }
  const arc = model.arcs[pieceId];
  if (arc && !arc.construction && arc.start !== arc.end) {
    const p1 = model.points[arc.start];
    const p2 = model.points[arc.end];
    if (p1 && p2) return [p1, p2];
  }
  return null;
}

function areSketchPiecesAdjacent(
  model: SketchModel,
  pieceA: number,
  pieceB: number
): boolean {
  if (pieceA === pieceB) return false;
  const endsA = getSketchPieceEndpoints(model, pieceA);
  const endsB = getSketchPieceEndpoints(model, pieceB);
  if (!endsA || !endsB) return false;
  for (const a of endsA) {
    for (const b of endsB) {
      if (a.id === b.id || hypot2(a.x - b.x, a.z - b.z) <= 2e-3) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Finds the shortest connected path of non-construction sketch pieces from `startPieceId` to `endPieceId`.
 */
export function findConnectedSketchPath(
  model: SketchModel,
  startPieceId: number,
  endPieceId: number
): number[] | null {
  if (startPieceId === endPieceId) return [startPieceId];
  const allPieceIds = [
    ...Object.values(model.lines)
      .filter((l) => !l.centre && !l.construction)
      .map((l) => l.id),
    ...Object.values(model.arcs)
      .filter((a) => !a.construction && a.start !== a.end)
      .map((a) => a.id),
  ];
  if (!allPieceIds.includes(startPieceId) || !allPieceIds.includes(endPieceId)) return null;

  const parent = new Map<number, number | null>([[startPieceId, null]]);
  const queue: number[] = [startPieceId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === endPieceId) {
      const path: number[] = [];
      let trace: number | null = endPieceId;
      while (trace !== null) {
        path.push(trace);
        trace = parent.get(trace) ?? null;
      }
      return path.reverse();
    }
    for (const cand of allPieceIds) {
      if (parent.has(cand)) continue;
      if (areSketchPiecesAdjacent(model, cur, cand)) {
        parent.set(cand, cur);
        queue.push(cand);
      }
    }
  }
  return null;
}

/**
 * Expands from seed pieces along connected non-branching sketch elements of the same feature (`OD` / `ID`).
 */
function expandConnectedSketchPieces(
  model: SketchModel,
  seeds: Iterable<number>,
  preferredSide: 'OD' | 'ID'
): Set<number> {
  const allPieces = [
    ...Object.values(model.lines)
      .filter((l) => !l.centre && !l.construction)
      .map((l) => ({ id: l.id, feature: l.feature || 'OD' })),
    ...Object.values(model.arcs)
      .filter((a) => !a.construction && a.start !== a.end)
      .map((a) => ({ id: a.id, feature: a.feature || 'OD' })),
  ];
  const featureById = new Map(allPieces.map((p) => [p.id, p.feature]));
  const result = new Set<number>();
  for (const s of seeds) {
    if (featureById.has(s)) result.add(s);
  }
  if (result.size === 0) {
    for (const p of allPieces) {
      if ((p.feature === 'ID') === (preferredSide === 'ID')) {
        result.add(p.id);
      }
    }
    return result;
  }

  const targetFeatures = new Set(Array.from(result).map((id) => featureById.get(id) || 'OD'));
  const queue = Array.from(result);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const neighbors = allPieces.filter(
      (p) =>
        !result.has(p.id) &&
        targetFeatures.has(p.feature) &&
        areSketchPiecesAdjacent(model, cur, p.id)
    );
    // Stop at 3-way junctions so expanding doesn't accidentally grab disconnected branches
    if (neighbors.length <= 2) {
      for (const nb of neighbors) {
        result.add(nb.id);
        queue.push(nb.id);
      }
    }
  }
  return result;
}

/**
 * Matches a saved `ProfileVertex[]` chain back to piece IDs in `model` by endpoint coordinates
 * (used as a fallback when piece IDs changed after reload or DXF import).
 */
function matchChainVerticesToPieceIds(
  model: SketchModel,
  chain?: ProfileVertex[]
): number[] {
  if (!chain || chain.length < 2) return [];
  const matched: number[] = [];
  const tol = 0.06;
  const allIds = [
    ...Object.values(model.lines)
      .filter((l) => !l.centre && !l.construction)
      .map((l) => l.id),
    ...Object.values(model.arcs)
      .filter((a) => !a.construction && a.start !== a.end)
      .map((a) => a.id),
  ];
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1];
    const b = chain[i];
    const ax = a.x * 0.5;
    const az = a.z;
    const bx = b.x * 0.5;
    const bz = b.z;
    for (const pid of allIds) {
      if (matched.includes(pid)) continue;
      const ends = getSketchPieceEndpoints(model, pid);
      if (!ends) continue;
      const [e1, e2] = ends;
      const fwd = hypot2(e1.x - ax, e1.z - az) <= tol && hypot2(e2.x - bx, e2.z - bz) <= tol;
      const rev = hypot2(e1.x - bx, e1.z - bz) <= tol && hypot2(e2.x - ax, e2.z - az) <= tol;
      if (fwd || rev) {
        matched.push(pid);
        break;
      }
    }
  }
  return matched;
}

// ============================================================================
// CUSTOM CHUCK JAW <-> SKETCH MODEL CONVERTERS
// ============================================================================

function computeStockGripRadius(stock: StockConfig): number {
  const stockR = Math.max(2, stock.od * 0.5);
  const innerR = Math.max(0, Math.min(stockR - 0.5, (stock.id || 0) * 0.5));
  return stock.gripMode === 'INSIDE' && innerR > 4 ? innerR : stockR;
}

export function sketchFromCustomJaw(jaw: CustomJawProfile, stock: StockConfig): SketchModel {
  const model: SketchModel = {
    points: {},
    lines: {},
    arcs: {},
    constraints: {},
    nextId: 1,
  };
  const allocId = () => model.nextId++;

  const gripR = computeStockGripRadius(stock);
  const baseR =
    jaw.radialMode === 'RELATIVE_TO_GRIP' ? gripR + (jaw.gripRadiusOffsetOrAbsMm || 0) : 0;
  const jawLen = Math.max(10, jaw.jawLengthMm || 35);
  const jawNoseZ = -stock.stickout;
  const chuckFaceZ = jawNoseZ - jawLen;

  const deduped: Array<{ z: number; r: number }> = [];
  for (const v of jaw.vertices || []) {
    const wz = Number((chuckFaceZ + v.z).toFixed(6));
    const wx = Number((baseR + v.r).toFixed(6));
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(prev.z - wz, prev.r - wx) > 0.02) {
      deduped.push({ z: wz, r: wx });
    }
  }
  if (
    deduped.length > 2 &&
    Math.hypot(deduped[0].z - deduped[deduped.length - 1].z, deduped[0].r - deduped[deduped.length - 1].r) <= 0.02
  ) {
    deduped.pop();
  }
  if (deduped.length < 3) return model;

  const ptIds: number[] = deduped.map((v) => {
    const id = allocId();
    model.points[id] = { id, x: v.r, z: v.z };
    return id;
  });

  for (let i = 0; i < ptIds.length; i++) {
    const p1 = ptIds[i];
    const p2 = ptIds[(i + 1) % ptIds.length];
    if (p1 === p2) continue;
    const a = model.points[p1];
    const b = model.points[p2];
    const lid = allocId();
    model.lines[lid] = { id: lid, kind: 'line', p1, p2, feature: 'OD' };
    if (Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.z - b.z) > 0.1) {
      const cid = allocId();
      model.constraints[cid] = { id: cid, kind: 'horizontal', refs: [lid] };
    } else if (Math.abs(a.z - b.z) < 1e-3 && Math.abs(a.x - b.x) > 0.1) {
      const cid = allocId();
      model.constraints[cid] = { id: cid, kind: 'vertical', refs: [lid] };
    }
  }

  return model;
}

export function evaluateJawSketch(model: SketchModel): {
  problems: string[];
  polygonWorld: Array<{ z: number; x: number }>;
  pieceCount: number;
  freeDoF: number;
  openEndpoints?: [number, number];
} {
  const realLines = Object.values(model.lines).filter((l) => !l.construction && !l.centre);
  const realArcs = Object.values(model.arcs).filter((a) => !a.construction);
  const pieceCount = realLines.length + realArcs.length;

  const usedPts = new Set<number>();
  for (const l of realLines) {
    usedPts.add(l.p1);
    usedPts.add(l.p2);
  }
  for (const a of realArcs) {
    usedPts.add(a.start);
    usedPts.add(a.end);
  }
  const freeDoF = Math.max(0, usedPts.size * 2 - Object.keys(model.constraints).length);

  if (pieceCount === 0) {
    return {
      problems: ['Draw a closed chuck jaw outline using Line, Rectangle, Arc, Fillet, or Chamfer'],
      polygonWorld: [],
      pieceCount: 0,
      freeDoF,
    };
  }

  // Handle single standalone circle
  if (realLines.length === 0 && realArcs.length === 1 && realArcs[0].start === realArcs[0].end) {
    const a = realArcs[0];
    const c = model.points[a.centre];
    const s = model.points[a.start];
    if (c && s) {
      const r = Math.hypot(s.x - c.x, s.z - c.z);
      const poly: Array<{ z: number; x: number }> = [];
      for (let i = 0; i < 24; i++) {
        const ang = (i / 24) * Math.PI * 2;
        poly.push({
          z: Number((c.z + Math.cos(ang) * r).toFixed(6)),
          x: Number((c.x + Math.sin(ang) * r).toFixed(6)),
        });
      }
      return { problems: [], polygonWorld: poly, pieceCount: 1, freeDoF };
    }
  }

  const adj = new Map<
    number,
    Array<{ pieceId: number; otherPt: number; kind: 'line' | 'arc'; arcId?: number; reverse?: boolean }>
  >();
  const addAdj = (
    u: number,
    v: number,
    pieceId: number,
    kind: 'line' | 'arc',
    arcId?: number,
    reverse?: boolean
  ) => {
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u)!.push({ pieceId, otherPt: v, kind, arcId, reverse });
  };

  for (const l of realLines) {
    if (l.p1 === l.p2 || !model.points[l.p1] || !model.points[l.p2]) continue;
    addAdj(l.p1, l.p2, l.id, 'line');
    addAdj(l.p2, l.p1, l.id, 'line');
  }
  for (const a of realArcs) {
    if (a.start === a.end || !model.points[a.start] || !model.points[a.end]) continue;
    addAdj(a.start, a.end, a.id, 'arc', a.id, false);
    addAdj(a.end, a.start, a.id, 'arc', a.id, true);
  }

  if (adj.size < 3) {
    return {
      problems: ['Jaw profile needs at least 3 connected corners forming a closed loop'],
      polygonWorld: [],
      pieceCount,
      freeDoF,
    };
  }

  // Check connectivity
  const startNode = Array.from(adj.keys())[0];
  const visited = new Set<number>([startNode]);
  const q = [startNode];
  while (q.length > 0) {
    const cur = q.shift()!;
    for (const edge of adj.get(cur) || []) {
      if (!visited.has(edge.otherPt)) {
        visited.add(edge.otherPt);
        q.push(edge.otherPt);
      }
    }
  }
  if (visited.size !== adj.size) {
    return {
      problems: ['Jaw outline has disconnected pieces — join or mark helper lines as construction'],
      polygonWorld: [],
      pieceCount,
      freeDoF,
    };
  }

  const endpoints: number[] = [];
  let maxDeg = 0;
  for (const [pid, edges] of adj.entries()) {
    maxDeg = Math.max(maxDeg, edges.length);
    if (edges.length === 1) endpoints.push(pid);
  }

  if (maxDeg > 2) {
    return {
      problems: ['3+ lines meet at a corner — mark internal helper lines as construction'],
      polygonWorld: [],
      pieceCount,
      freeDoF,
    };
  }

  if (endpoints.length === 2) {
    return {
      problems: ['Jaw loop is open — connect the two open endpoints or click Close Loop'],
      polygonWorld: [],
      pieceCount,
      freeDoF,
      openEndpoints: [endpoints[0], endpoints[1]],
    };
  }

  if (endpoints.length !== 0) {
    return {
      problems: ['Jaw outline must form a single closed loop'],
      polygonWorld: [],
      pieceCount,
      freeDoF,
    };
  }

  // Walk closed loop & tessellate arcs smoothly
  const poly: Array<{ z: number; x: number }> = [];
  const usedPieces = new Set<number>();
  let cur = startNode;
  for (let step = 0; step < pieceCount + 2; step++) {
    const nextEdge = (adj.get(cur) || []).find((e) => !usedPieces.has(e.pieceId));
    if (!nextEdge) break;
    usedPieces.add(nextEdge.pieceId);

    const pCur = model.points[cur];
    const pNext = model.points[nextEdge.otherPt];
    if (!pCur || !pNext) break;

    if (nextEdge.kind === 'line') {
      poly.push({ z: Number(pCur.z.toFixed(6)), x: Number(pCur.x.toFixed(6)) });
    } else if (nextEdge.arcId !== undefined) {
      const arc = model.arcs[nextEdge.arcId];
      const c = arc ? model.points[arc.centre] : undefined;
      if (arc && c) {
        const r = Math.hypot(pCur.x - c.x, pCur.z - c.z);
        const startAng = Math.atan2(pCur.x - c.x, pCur.z - c.z);
        const endAng = Math.atan2(pNext.x - c.x, pNext.z - c.z);
        const effCcw = nextEdge.reverse ? !arc.ccw : arc.ccw;
        const norm = (a: number) => {
          let res = a % (Math.PI * 2);
          if (res < 0) res += Math.PI * 2;
          return res;
        };
        const span = effCcw
          ? norm(endAng - startAng) || Math.PI * 2
          : -(norm(startAng - endAng) || Math.PI * 2);
        const segs = Math.max(6, Math.min(20, Math.ceil((Math.abs(span) * Math.max(2, r)) / 1.5)));
        for (let k = 0; k < segs; k++) {
          const ang = startAng + (span * k) / segs;
          poly.push({
            z: Number((c.z + Math.cos(ang) * r).toFixed(6)),
            x: Number((c.x + Math.sin(ang) * r).toFixed(6)),
          });
        }
      } else {
        poly.push({ z: Number(pCur.z.toFixed(6)), x: Number(pCur.x.toFixed(6)) });
      }
    }

    cur = nextEdge.otherPt;
    if (cur === startNode) break;
  }

  // Deduplicate adjacent tiny steps & check area
  const cleaned: Array<{ z: number; x: number }> = [];
  for (const p of poly) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(p.z - prev.z, p.x - prev.x) > 0.02) {
      cleaned.push(p);
    }
  }
  if (
    cleaned.length > 2 &&
    Math.hypot(cleaned[0].z - cleaned[cleaned.length - 1].z, cleaned[0].x - cleaned[cleaned.length - 1].x) <= 0.02
  ) {
    cleaned.pop();
  }

  if (cleaned.length < 3) {
    return {
      problems: ['Jaw loop must contain at least 3 distinct vertices'],
      polygonWorld: [],
      pieceCount,
      freeDoF,
    };
  }

  let area2 = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const a = cleaned[i];
    const b = cleaned[(i + 1) % cleaned.length];
    area2 += a.z * b.x - b.z * a.x;
  }
  if (Math.abs(area2) * 0.5 < 1.0) {
    return {
      problems: ['Jaw polygon area is near zero — widen jaw geometry'],
      polygonWorld: [],
      pieceCount,
      freeDoF,
    };
  }
  if (area2 < 0) cleaned.reverse();

  return {
    problems: [],
    polygonWorld: cleaned,
    pieceCount,
    freeDoF,
  };
}

export function jawProfileFromWorldPolygon(
  polyWorld: Array<{ z: number; x: number }>,
  baseJaw: CustomJawProfile,
  stock: StockConfig
): CustomJawProfile {
  const gripR = computeStockGripRadius(stock);
  const baseR =
    baseJaw.radialMode === 'RELATIVE_TO_GRIP'
      ? gripR + (baseJaw.gripRadiusOffsetOrAbsMm || 0)
      : 0;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of polyWorld) {
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) return baseJaw;

  const jawLen = Math.max(10, Number((maxZ - minZ).toFixed(6)));
  const vertices = polyWorld.map((p) => ({
    z: Number((p.z - minZ).toFixed(6)),
    r: Number((p.x - baseR).toFixed(6)),
  }));

  return {
    ...baseJaw,
    jawLengthMm: jawLen,
    shoulderOffsetFromNoseMm: Math.max(
      0,
      Math.min(jawLen, Number((baseJaw.shoulderOffsetFromNoseMm || 0).toFixed(6)))
    ),
    vertices,
  };
}

// ============================================================================
// MAIN CONTOUR SKETCH EDITOR COMPONENT
// ============================================================================

type SnapBadgeKind = 'END' | 'MID' | 'CEN' | 'ORIGIN' | 'INT' | 'QUAD' | 'ORTHO' | 'ALIGN' | 'GRID' | null;

interface SnapResult {
  x: number;
  z: number;
  pointId: number | null;
  snapKind: SnapBadgeKind;
  alignGuideX?: number; // Horizontal guide line at world radius X
  alignGuideZ?: number; // Vertical guide line at world axial Z
  inferredRelation?: 'H' | 'V' | 'PERP' | 'TAN' | 'ANG45';
  inferredRefId?: number;
  inferredGuide?: { x1: number; z1: number; x2: number; z2: number };
}

export interface ChainPickTarget {
  opId: string;
  opName: string;
  opType: OperationType;
  preferredSide: 'OD' | 'ID';
  initialPieceIds?: number[];
  initialChain?: ProfileVertex[];
  initialReversed?: boolean;
}

interface ContourSketchEditorProps {
  sketchModel?: SketchModel;
  onSketchModelChange?: (model: SketchModel) => void;
  editorMode?: 'CONTOUR' | 'JAW';
  contourSide?: 'OD' | 'ID';
  onContourSideChange?: (side: 'OD' | 'ID') => void;
  contourName: string;
  onContourNameChange: (name: string) => void;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  stock: StockConfig;
  units?: 'MM' | 'INCH';
  onUpdateOdProfile: (next: ProfileVertex[]) => void;
  onUpdateIdProfile: (next: ProfileVertex[]) => void;
  onOpenImportDxf?: () => void;
  onExportDxf?: () => void;
  onReturnToFlow?: () => void;
  camSegments?: ToolpathSegment[];
  residualPoly?: Array<{ z: number; r: number }>;
  jawProfile?: CustomJawProfile;
  onUpdateJawProfile?: (next: CustomJawProfile) => void;
  onJawValidityChange?: (valid: boolean, problem?: string) => void;
  chainPickTarget?: ChainPickTarget | null;
  onApplyChainPick?: (
    opId: string,
    vertices: ProfileVertex[],
    pieceIds: number[],
    reversed: boolean
  ) => void;
  onCancelChainPick?: () => void;
  onSketchChangedForChains?: (sketch: SketchModel) => void;
}

export const ContourSketchEditor: React.FC<ContourSketchEditorProps> = ({
  sketchModel,
  onSketchModelChange,
  editorMode = 'CONTOUR',
  contourSide,
  onContourSideChange,
  contourName,
  onContourNameChange,
  odProfile,
  idProfile,
  stock,
  units = 'MM',
  onUpdateOdProfile,
  onUpdateIdProfile,
  onOpenImportDxf,
  onExportDxf,
  onReturnToFlow,
  camSegments,
  residualPoly,
  jawProfile,
  onUpdateJawProfile,
  onJawValidityChange,
  chainPickTarget,
  onApplyChainPick,
  onCancelChainPick,
  onSketchChangedForChains,
}) => {
  const { isLight } = useTheme();
  const isJawMode = editorMode === 'JAW';
  const lenScale = units === 'INCH' ? 1 / 25.4 : 1;
  const uLabel = lenUnitLabel(units);
  const lenDecimals = units === 'INCH' ? 4 : 3;
  const dimDecimals = units === 'INCH' ? 4 : 2;

  const [activeFeature, setActiveFeature] = useState<'OD' | 'ID'>(contourSide || 'OD');
  useEffect(() => {
    if (contourSide) setActiveFeature(contourSide);
  }, [contourSide]);

  const [sketch, setSketch] = useState<SketchModel>(() => {
    if (isJawMode && jawProfile) {
      return sketchFromCustomJaw(jawProfile, stock);
    }
    if (!isJawMode && sketchModel) return sketchModel;
    return sketchFromCombinedProfiles(odProfile, idProfile);
  });
  const [undoStack, setUndoStack] = useState<SketchModel[]>([]);
  const [redoStack, setRedoStack] = useState<SketchModel[]>([]);

  // Active Tool & Armed Relation/Modify State
  const [activeTool, setActiveTool] = useState<SketchToolName>('select');
  const [armedAction, setArmedAction] = useState<string | null>(null);
  const [snapping, setSnapping] = useState<boolean>(true);
  const [snapOptions, setSnapOptions] = useState<SketchSnapOptions>(DEFAULT_SKETCH_SNAPS);
  const [selectionFilter, setSelectionFilter] = useState<'all' | 'points' | 'edges' | 'dimensions'>('all');
  const [gapTolerance, setGapTolerance] = useState(0.01);
  const [gapPreview, setGapPreview] = useState(false);
  useEffect(() => { setGapPreview(false); }, [gapTolerance, sketch]);
  const [profileBuilderOpen, setProfileBuilderOpen] = useState(false);
  const [coordinateMode, setCoordinateMode] = useState<'absolute' | 'relative'>('absolute');
  const [inputError, setInputError] = useState('');
  const [dimensionError, setDimensionError] = useState('');
  const [dimensionPreview, setDimensionPreview] = useState<SketchModel | null>(null);
  const [dimensionDrivenOverride, setDimensionDrivenOverride] = useState<boolean | null>(null);
  const clipboardRef = useRef<SketchModel | null>(null);
  const clipboardSelectionRef = useRef<{ points: Set<number>; pieces: Set<number> }>({ points: new Set(), pieces: new Set() });
  const selectionCycleRef = useRef({ x: Infinity, z: Infinity, index: -1 });
  const [transformOpen, setTransformOpen] = useState(false);
  const [transformCopy, setTransformCopy] = useState(false);
  const [transformDx, setTransformDx] = useState(0);
  const [transformDz, setTransformDz] = useState(0);
  const [transformAngle, setTransformAngle] = useState(0);
  const [transformAnchor, setTransformAnchor] = useState<'origin' | 'selection'>('selection');
  const [editingCornerId, setEditingCornerId] = useState<number | null>(null);
  const [cornerSize, setCornerSize] = useState(1);
  const [gridSnap, setGridSnap] = useState<boolean>(false);
  const [gridSnapStepMm, setGridSnapStepMm] = useState<number>(1.0);
  useEffect(() => { setGridSnapStepMm(units === 'INCH' ? 0.01 * 25.4 : 1); }, [units]);
  const [showRelations, setShowRelations] = useState<boolean>(true);
  const [showDimensions, setShowDimensions] = useState<boolean>(true);
  const [showBlueprintView, setShowBlueprintView] = useState<boolean>(true);
  const [showWorkholdingOverlay, setShowWorkholdingOverlay] = useState<boolean>(true);
  const [showCamToolpathsOverlay, setShowCamToolpathsOverlay] = useState<boolean>(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState<boolean>(false);
  const [filletRadiusInput, setFilletRadiusInput] = useState<number>(2.0);
  const [filletReverseInput, setFilletReverseInput] = useState<boolean>(false);
  const [chamferSizeInput, setChamferSizeInput] = useState<number>(1.0);
  const [offsetDistInput, setOffsetDistInput] = useState<number>(2.0);
  const [spacePressed, setSpacePressed] = useState<boolean>(false);
  const [shiftPressed, setShiftPressed] = useState<boolean>(false);
  const [altPressed, setAltPressed] = useState<boolean>(false);

  // CAD Direct Coordinate / Length Input Box
  const [cadInputDiaX, setCadInputDiaX] = useState<string>('');
  const [cadInputZ, setCadInputZ] = useState<string>('');
  const [cadInputLenOrR, setCadInputLenOrR] = useState<string>('');
  const [cadInputAngle, setCadInputAngle] = useState<string>('180');
  const cadDiaInputRef = useRef<HTMLInputElement | null>(null);
  const cadLenInputRef = useRef<HTMLInputElement | null>(null);

  // Selection & Pending Picks
  const [selectedPoints, setSelectedPoints] = useState<Set<number>>(new Set());
  const [selectedPieces, setSelectedPieces] = useState<Set<number>>(new Set());
  const [selectedConstraint, setSelectedConstraint] = useState<number | null>(null);
  const [pendingPoints, setPendingPoints] = useState<
    Array<{ x: number; z: number; pointId: number | null }>
  >([]);
  const [dimPicks, setDimPicks] = useState<
    Array<{ kind: 'point' | 'line' | 'arc'; id: number }>
  >([]);
  const [actionPicks, setActionPicks] = useState<
    Array<{ kind: 'point' | 'line' | 'arc'; id: number }>
  >([]);
  const [measurePoints, setMeasurePoints] = useState<Array<{ x: number; z: number }>>([]);
  const [statusMessage, setStatusMessage] = useState<string>('');

  useEffect(() => {
    if (activeTool !== 'measure') setMeasurePoints([]);
  }, [activeTool]);

  // Per-Operation Sketch Chain Picker State
  const [chainPickIds, setChainPickIds] = useState<Set<number>>(new Set());
  const [chainLastClickedId, setChainLastClickedId] = useState<number | null>(null);
  const [chainReversed, setChainReversed] = useState<boolean>(false);

  useEffect(() => {
    if (!chainPickTarget) {
      setChainPickIds(new Set());
      setChainLastClickedId(null);
      setChainReversed(false);
      return;
    }
    setActiveTool('select');
    setArmedAction(null);
    const validSavedIds = (chainPickTarget.initialPieceIds || []).filter(
      (id) =>
        (sketch.lines[id] && !sketch.lines[id].centre && !sketch.lines[id].construction) ||
        (sketch.arcs[id] && !sketch.arcs[id].construction)
    );
    const resolvedIds =
      validSavedIds.length > 0
        ? validSavedIds
        : matchChainVerticesToPieceIds(sketch, chainPickTarget.initialChain);
    setChainPickIds(new Set(resolvedIds));
    setChainLastClickedId(resolvedIds.length > 0 ? resolvedIds[resolvedIds.length - 1] : null);
    setChainReversed(Boolean(chainPickTarget.initialReversed));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainPickTarget?.opId]);

  const chainPickEval = useMemo(() => {
    if (!chainPickTarget) return null;
    return extractChainFromPieceIds(
      sketch,
      chainPickIds,
      chainPickTarget.preferredSide,
      chainReversed
    );
  }, [chainPickTarget, sketch, chainPickIds, chainReversed]);

  // Dimension inline modal editor & SolidWorks auto-prompt option
  const [editingConstraintId, setEditingConstraintId] = useState<number | null>(null);
  const [editingValueStr, setEditingValueStr] = useState<string>('');
  const [autoEditNewDim, setAutoEditNewDim] = useState<boolean>(true);
  const [hoverConstraintId, setHoverConstraintId] = useState<number | null>(null);
  const [shortcutMenuPos, setShortcutMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [lastMousePx, setLastMousePx] = useState<{ x: number; y: number }>({ x: 360, y: 240 });

  // Viewport Pan & Zoom (1:1 pixel container size via ResizeObserver)
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 900,
    height: 580,
  });
  const [scale, setScale] = useState<number>(6.5); // px per mm
  const [originPx, setOriginPx] = useState<{ x: number; y: number }>({ x: 620, y: 380 });
  const sketchViewRef = useRef<{ scale: number; originX: number; originY: number }>({
    scale: 6.5,
    originX: 620,
    originY: 380,
  });
  sketchViewRef.current = { scale, originX: originPx.x, originY: originPx.y };
  const [hoverSnap, setHoverSnap] = useState<SnapResult>({
    x: 0,
    z: 0,
    pointId: null,
    snapKind: null,
  });
  const [hoverWorld, setHoverWorld] = useState<{ x: number; z: number }>({ x: 0, z: 0 });
  const [hoverPointId, setHoverPointId] = useState<number | null>(null);
  const [hoverPieceId, setHoverPieceId] = useState<number | null>(null);

  // Dragging state (pan, move points/elements, dimension drag, box select, zoom_box, or swipe-trim)
  const [dragState, setDragState] = useState<
    | { mode: 'pan'; startClientX: number; startClientY: number; origX: number; origY: number }
    | {
        mode: 'move_elements';
        startWorld: { x: number; z: number };
        movingPointIds: number[];
        initialPositions: Record<number, { x: number; z: number }>;
        snapshot: SketchModel;
      }
    | {
        mode: 'dimension';
        constraintId: number;
        snapshot: SketchModel;
        startWorld: { x: number; z: number };
        startOffsetZ: number;
        startOffsetX: number;
      }
    | { mode: 'box'; startWorld: { x: number; z: number }; curWorld: { x: number; z: number } }
    | {
        mode: 'zoom_box';
        startWorld: { x: number; z: number };
        curWorld: { x: number; z: number };
      }
    | { mode: 'swipe'; trail: Array<{ x: number; z: number }>; snapshot: SketchModel }
    | null
  >(null);

  const viewWidth = canvasSize.width;
  const viewHeight = canvasSize.height;

  // Compute optimal view fit for current sketch & stock
  const fitViewToModel = useCallback(
    (modelToFit: SketchModel, w = viewWidth, h = viewHeight) => {
      const pts = Object.values(modelToFit.points);
      let minZ = isJawMode ? -stock.stickout - (jawProfile?.jawLengthMm || 35) - 20 : -stock.stickout - 12;
      let maxZ = isJawMode ? Math.max(stock.faceAllow + 8, -stock.stickout + 24) : Math.max(stock.faceAllow + 16, 14);
      let minX = showBlueprintView ? -(stock.od * 0.5 + 16) : -6;
      let maxX = stock.od * 0.5 + 22;

      for (const p of pts) {
        minZ = Math.min(minZ, p.z - 8);
        maxZ = Math.max(maxZ, p.z + 18);
        minX = Math.min(minX, showBlueprintView ? -Math.abs(p.x) - 10 : p.x - 6);
        maxX = Math.max(maxX, Math.abs(p.x) + 22);
      }

      for (const c of Object.values(modelToFit.constraints)) {
        if (c.value === undefined) continue;
        if (c.offsetZ !== undefined) {
          minZ = Math.min(minZ, c.offsetZ - 6);
          maxZ = Math.max(maxZ, c.offsetZ + 10);
        }
        if (c.offsetX !== undefined) {
          minX = Math.min(minX, c.offsetX - 6);
          maxX = Math.max(maxX, c.offsetX + 8);
        }
      }

      const spanZ = Math.max(25, maxZ - minZ);
      const spanX = Math.max(20, maxX - minX);
      const padW = Math.max(200, w - 120);
      const padH = Math.max(160, h - 130);
      const nextScale = Math.max(
        1.0,
        Math.min(60, Number(Math.min(padW / spanZ, padH / spanX).toFixed(2)))
      );
      const midZ = (minZ + maxZ) * 0.5;
      const midX = (minX + maxX) * 0.5;

      setScale(nextScale);
      setOriginPx({
        x: Math.round(w * 0.5 - midZ * nextScale),
        y: Math.round(h * 0.52 + midX * nextScale),
      });
    },
    [isJawMode, jawProfile?.jawLengthMm, stock.stickout, stock.faceAllow, stock.od, showBlueprintView, viewWidth, viewHeight]
  );

  // Measure real SVG container size via ResizeObserver so 1 SVG unit === 1 CSS pixel
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    let firstFitDone = false;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.round(entry.contentRect.width));
        const h = Math.max(240, Math.round(entry.contentRect.height));
        setCanvasSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
        if (!firstFitDone) {
          firstFitDone = true;
          fitViewToModel(sketch, w, h);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track internal updates vs external profile changes (e.g. DXF import or preset switch)
  const lastSyncedRef = useRef<{ odJson: string; idJson: string } | null>({
    odJson: JSON.stringify(odProfile),
    idJson: JSON.stringify(idProfile),
  });
  const lastReportedSketchRef = useRef(sketchModel);

  useEffect(() => {
    if (isJawMode) return;
    const odJson = JSON.stringify(odProfile);
    const idJson = JSON.stringify(idProfile);
    const externalModel = sketchModel && sketchModel !== lastReportedSketchRef.current;
    if (
      !externalModel &&
      lastSyncedRef.current &&
      lastSyncedRef.current.odJson === odJson &&
      lastSyncedRef.current.idJson === idJson
    ) {
      return;
    }
    lastSyncedRef.current = { odJson, idJson };
    const nextModel = externalModel ? sketchModel : sketchFromCombinedProfiles(odProfile, idProfile);
    lastReportedSketchRef.current = sketchModel;
    setSketch(nextModel);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedPoints(new Set());
    setSelectedPieces(new Set());
    setSelectedConstraint(null);
    fitViewToModel(nextModel, viewWidth, viewHeight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isJawMode, odProfile, idProfile, sketchModel]);

  useEffect(() => {
    if (!isJawMode && onSketchModelChange) {
      const features = Object.entries(sketch.cornerFeatures ?? {});
      const restorable = features.filter(([id]) => canRestoreSketchCorner(sketch, Number(id)));
      const persisted = features.length === restorable.length ? sketch :
        { ...sketch, cornerFeatures: Object.fromEntries(restorable) };
      lastReportedSketchRef.current = persisted;
      onSketchModelChange(persisted);
    }
  }, [isJawMode, sketch, onSketchModelChange]);

  const jawGeomSignature = (j?: CustomJawProfile) =>
    j
      ? JSON.stringify({
          id: j.id,
          radialMode: j.radialMode,
          jawLengthMm: j.jawLengthMm,
          gripRadiusOffsetOrAbsMm: j.gripRadiusOffsetOrAbsMm,
          vertices: j.vertices,
        })
      : '';

  const lastJawSyncedRef = useRef<string>(jawGeomSignature(jawProfile));

  useEffect(() => {
    if (!isJawMode || !jawProfile) return;
    const sig = jawGeomSignature(jawProfile);
    if (lastJawSyncedRef.current === sig) return;
    lastJawSyncedRef.current = sig;
    const nextModel = sketchFromCustomJaw(jawProfile, stock);
    setSketch(nextModel);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedPoints(new Set());
    setSelectedPieces(new Set());
    setSelectedConstraint(null);
    fitViewToModel(nextModel, viewWidth, viewHeight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isJawMode, jawProfile]);

  // Evaluate combined OD & ID Turning Chains & sync valid changes back to CAM contours
  const combinedEval = useMemo(() => evaluateCombinedSketch(sketch), [sketch]);
  const jawEval = useMemo(
    () => (isJawMode ? evaluateJawSketch(sketch) : null),
    [isJawMode, sketch]
  );

  const onJawValidityChangeRef = useRef(onJawValidityChange);
  onJawValidityChangeRef.current = onJawValidityChange;
  const lastJawValidityRef = useRef<{ valid: boolean; problem?: string } | null>(null);

  useEffect(() => {
    if (!isJawMode || !jawEval) return;
    const valid = jawEval.problems.length === 0 && jawEval.polygonWorld.length >= 3;
    const problem = jawEval.problems[0];
    const prev = lastJawValidityRef.current;
    if (prev && prev.valid === valid && prev.problem === problem) return;
    lastJawValidityRef.current = { valid, problem };
    onJawValidityChangeRef.current?.(valid, problem);
  }, [isJawMode, jawEval]);

  const idPointIds = useMemo(() => {
    if (isJawMode) return new Set<number>();
    const idPts = new Set<number>();
    const odPts = new Set<number>();
    for (const ln of Object.values(sketch.lines)) {
      if (ln.construction || ln.centre) continue;
      const target = ln.feature === 'ID' ? idPts : odPts;
      target.add(ln.p1);
      target.add(ln.p2);
    }
    for (const arc of Object.values(sketch.arcs)) {
      if (arc.construction) continue;
      const target = arc.feature === 'ID' ? idPts : odPts;
      target.add(arc.start);
      target.add(arc.end);
      target.add(arc.centre);
    }
    // Points attached purely to ID features (or shared ID-only centres) get ID orange highlight
    const pureIdPts = new Set<number>();
    idPts.forEach((pid) => {
      if (!odPts.has(pid)) pureIdPts.add(pid);
    });
    return pureIdPts;
  }, [isJawMode, sketch.lines, sketch.arcs]);

  const chainEval = useMemo(() => {
    if (isJawMode && jawEval) {
      return {
        problems: jawEval.problems,
        orderedVertices: [] as ProfileVertex[],
        pieceCount: jawEval.pieceCount,
        freeDoF: jawEval.freeDoF,
      };
    }
    const allProblems = [...combinedEval.od.problems, ...combinedEval.id.problems];
    return {
      problems: allProblems,
      orderedVertices: combinedEval.od.orderedVertices,
      pieceCount: combinedEval.od.pieceCount + combinedEval.id.pieceCount,
      freeDoF: combinedEval.freeDoF,
    };
  }, [isJawMode, jawEval, combinedEval]);

  const syncSketchToParent = useCallback(
    (m: SketchModel) => {
      if (isJawMode) {
        if (!jawProfile || !onUpdateJawProfile) return;
        const jEval = evaluateJawSketch(m);
        if (jEval.problems.length === 0 && jEval.polygonWorld.length >= 3) {
          const nextJaw = jawProfileFromWorldPolygon(jEval.polygonWorld, jawProfile, stock);
          const nextSig = jawGeomSignature(nextJaw);
          if (lastJawSyncedRef.current !== nextSig) {
            lastJawSyncedRef.current = nextSig;
            onUpdateJawProfile(nextJaw);
          }
        }
        return;
      }

      const evalRes = evaluateCombinedSketch(m);
      const nextOd =
        evalRes.od.problems.length === 0 && evalRes.od.orderedVertices.length >= 2
          ? evalRes.od.orderedVertices
          : odProfile;
      const nextId =
        evalRes.id.problems.length === 0
          ? evalRes.id.pieceCount === 0
            ? []
            : evalRes.id.orderedVertices.length >= 2
            ? evalRes.id.orderedVertices
            : idProfile
          : idProfile;

      const odJson = JSON.stringify(nextOd);
      const idJson = JSON.stringify(nextId);
      lastSyncedRef.current = { odJson, idJson };

      if (odJson !== JSON.stringify(odProfile)) {
        onUpdateOdProfile(nextOd);
      }
      if (idJson !== JSON.stringify(idProfile)) {
        onUpdateIdProfile(nextId);
      }
      onSketchChangedForChains?.(m);
    },
    [
      isJawMode,
      jawProfile,
      onUpdateJawProfile,
      stock,
      odProfile,
      idProfile,
      onUpdateOdProfile,
      onUpdateIdProfile,
      onSketchChangedForChains,
    ]
  );

  const commitSketch = useCallback(
    (next: SketchModel, recordUndo = true) => {
      const requestedPoints = Object.values(next.points).filter((point) => {
        const before = sketch.points[point.id];
        return before && hypot2(before.x - point.x, before.z - point.z) > 0.000001;
      }).map((point) => ({ ...point }));
      solveSketchConstraints(next);
      if (fixedSketchPointsMoved(sketch, next)) {
        setStatusMessage('Edit rejected: unlock fixed geometry before moving it.');
        return false;
      }
      if (Object.values(next.points).some((pt) => !Number.isFinite(pt.x) || !Number.isFinite(pt.z))) {
        setStatusMessage('Edit rejected: geometry contains a non-finite coordinate.');
        return false;
      }
      const oldIssues = new Set(sketchConstraintIssues(sketch).map((issue) => issue.id));
      const newIssues = sketchConstraintIssues(next).filter((issue) => !oldIssues.has(issue.id));
      if (newIssues.length > 0) {
        setStatusMessage(`Edit rejected: ${newIssues.map((issue) => issue.msg).join('; ')}. Adjust or remove the conflicting relation.`);
        return false;
      }
      if (recordUndo) {
        setUndoStack((u) => [...u.slice(-99), cloneSketch(sketch)]);
        setRedoStack([]);
      }
      setSketch(next);
      syncSketchToParent(next);
      if (requestedPoints.some((point) => {
        const solved = next.points[point.id];
        return solved && hypot2(solved.x - point.x, solved.z - point.z) > 0.00001;
      })) setStatusMessage('Driving dimensions adjusted this edit. Edit the dimension value to change constrained geometry.');
      return true;
    },
    [sketch, syncSketchToParent]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, cloneSketch(sketch)]);
    setUndoStack((u) => u.slice(0, -1));
    setSketch(prev);
    syncSketchToParent(prev);
  }, [undoStack, sketch, syncSketchToParent]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, cloneSketch(sketch)]);
    setRedoStack((r) => r.slice(0, -1));
    setSketch(next);
    syncSketchToParent(next);
  }, [redoStack, sketch, syncSketchToParent]);

  const copySelection = () => {
    if (!selectedPoints.size && !selectedPieces.size) {
      setStatusMessage('Select geometry before copying.');
      return;
    }
    clipboardRef.current = cloneSketch(sketch);
    clipboardSelectionRef.current = { points: new Set(selectedPoints), pieces: new Set(selectedPieces) };
    setStatusMessage('Copied sketch geometry. Paste opens a positioned copy preview.');
  };
  const openTransform = (copy: boolean, paste = false) => {
    if (paste) {
      if (!clipboardRef.current) { setStatusMessage('The sketch clipboard is empty.'); return; }
    } else {
      if (!selectedPoints.size && !selectedPieces.size) { setStatusMessage('Select geometry to move or duplicate.'); return; }
      if (copy) copySelection();
    }
    setTransformCopy(copy);
    setTransformDx(0); setTransformDz(0); setTransformAngle(0);
    setTransformOpen(true);
  };

  const transformPreview = useMemo(() => {
    if (!transformOpen) return null;
    const source = transformCopy ? clipboardRef.current : sketch;
    if (!source) return null;
    const selection = transformCopy ? clipboardSelectionRef.current : { points: selectedPoints, pieces: selectedPieces };
    const next = cloneSketch(sketch);
    const ids = new Set<number>(selection.points);
    for (const id of selection.pieces) {
      const piece = getSketchPiece(source, id);
      if (piece) for (const pid of piece.kind === 'line' ? [piece.p1, piece.p2] : [piece.centre, piece.start, piece.end]) ids.add(pid);
    }
    const first = source.points[[...ids][0]];
    const anchor = transformAnchor === 'origin' ? { x: 0, z: 0 } : first;
    if (!anchor) return { model: next, points: [], pieces: [], error: 'Select at least one editable point.', anchor: { x: 0, z: 0 } };
    if (!isJawMode && transformAngle !== 0) {
      const realPiece = [...Object.values(source.lines), ...Object.values(source.arcs)].some((piece) =>
        !piece.construction && !(piece.kind === 'line' && piece.centre) &&
        (selection.pieces.has(piece.id) || (piece.kind === 'line' ? [piece.p1, piece.p2] : [piece.centre, piece.start, piece.end]).some((id) => ids.has(id))));
      if (realPiece) return { model: next, points: [], pieces: [], error: 'Rotation is limited to construction geometry or jaw sketches.', anchor };
    }
    const copied = transformCopy ? duplicateSketchSelection(next, selection.points, selection.pieces, 0, 0, source) :
      { points: [...ids], pieces: [...selection.pieces] };
    const radians = transformAngle * Math.PI / 180;
    for (const id of copied.points) {
      const point = next.points[id];
      if (!point) continue;
      const dx = point.x - anchor.x, dz = point.z - anchor.z;
      point.x = anchor.x + dx * Math.cos(radians) + dz * Math.sin(radians) + transformDx / 2;
      point.z = anchor.z + dz * Math.cos(radians) - dx * Math.sin(radians) + transformDz;
    }
    const requested = copied.points.map((id) => ({ ...next.points[id] }));
    solveSketchConstraints(next);
    const movedBySolver = requested.some((point) =>
      Math.hypot(point.x - next.points[point.id].x, point.z - next.points[point.id].z) > 1e-5);
    const error = fixedSketchPointsMoved(sketch, next) ? 'Unlock fixed geometry before moving it.' :
      movedBySolver ? 'Driving relations prevent this exact transform. Edit or remove those relations first.' :
        sketchConstraintIssues(next).map((issue) => issue.msg).join('; ');
    return { model: next, ...copied, error, anchor };
  }, [transformOpen, transformCopy, transformDx, transformDz, transformAngle, transformAnchor, sketch, selectedPoints, selectedPieces, isJawMode]);

  // Coordinate conversions (1 SVG unit === 1 CSS pixel)
  const toScreen = useCallback(
    (x: number, z: number) => ({
      sx: originPx.x + z * scale,
      sy: originPx.y - x * scale,
    }),
    [originPx, scale]
  );

  const toWorld = useCallback(
    (sx: number, sy: number) => ({
      z: (sx - originPx.x) / scale,
      x: (originPx.y - sy) / scale,
    }),
    [originPx, scale]
  );

  // Pixel-exact screen-to-SVG coordinate extraction using CTM
  const getSvgCoordsFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { sx: 0, sy: 0, world: { x: 0, z: 0 } };
      const ctm = svg.getScreenCTM();
      if (ctm) {
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const transformed = pt.matrixTransform(ctm.inverse());
        return {
          sx: transformed.x,
          sy: transformed.y,
          world: toWorld(transformed.x, transformed.y),
        };
      }
      const rect = svg.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return { sx, sy, world: toWorld(sx, sy) };
    },
    [toWorld]
  );

  const pointHitTolMm = 11 / scale; // 11 screen pixels
  const pieceHitTolMm = 9 / scale; // 9 screen pixels

  // Hit-testing points and pieces
  const pickPointAt = useCallback(
    (wx: number, wz: number, tolMm = pointHitTolMm): number | null => {
      let bestId: number | null = null;
      let bestDist = tolMm;
      for (const pt of Object.values(sketch.points)) {
        const d = hypot2(pt.x - wx, pt.z - wz);
        if (d <= bestDist) {
          bestDist = d;
          bestId = pt.id;
        }
      }
      if (bestId !== null) return bestId;
      if (hypot2(wx, wz) <= tolMm) return ORIGIN_ID;
      return null;
    },
    [sketch.points, pointHitTolMm]
  );

  const distanceToLineSeg = (
    wx: number,
    wz: number,
    p1: { x: number; z: number },
    p2: { x: number; z: number }
  ) => {
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-9) return hypot2(wx - p1.x, wz - p1.z);
    const t = Math.max(0, Math.min(1, ((wx - p1.x) * dx + (wz - p1.z) * dz) / lenSq));
    return hypot2(wx - (p1.x + t * dx), wz - (p1.z + t * dz));
  };

  const distanceToArcSeg = useCallback(
    (wx: number, wz: number, arc: SketchArc): number => {
      const c = sketch.points[arc.centre];
      const p1 = sketch.points[arc.start];
      const p2 = sketch.points[arc.end];
      if (!c || !p1 || !p2) return Infinity;
      const r = hypot2(p1.x - c.x, p1.z - c.z);
      if (r < 1e-6) return Infinity;
      const radialDist = Math.abs(hypot2(wx - c.x, wz - c.z) - r);
      if (arc.start === arc.end) {
        return radialDist; // Full circle
      }
      const ang = Math.atan2(wx - c.x, wz - c.z);
      const startAng = Math.atan2(p1.x - c.x, p1.z - c.z);
      const endAng = Math.atan2(p2.x - c.x, p2.z - c.z);
      if (isAngleOnArcSweep(ang, startAng, endAng, arc.ccw)) {
        return radialDist;
      }
      return Math.min(hypot2(wx - p1.x, wz - p1.z), hypot2(wx - p2.x, wz - p2.z));
    },
    [sketch.points]
  );

  const pickPieceAt = useCallback(
    (
      wx: number,
      wz: number,
      tolMm = pieceHitTolMm
    ): { kind: 'line' | 'arc'; id: number } | null => {
      let best: { kind: 'line' | 'arc'; id: number } | null = null;
      let bestDist = tolMm;

      for (const ln of Object.values(sketch.lines)) {
        const p1 = sketch.points[ln.p1];
        const p2 = sketch.points[ln.p2];
        if (!p1 || !p2) continue;
        const d = distanceToLineSeg(wx, wz, p1, p2);
        if (d <= bestDist) {
          bestDist = d;
          best = { kind: 'line', id: ln.id };
        }
      }

      for (const arc of Object.values(sketch.arcs)) {
        const d = distanceToArcSeg(wx, wz, arc);
        if (d <= bestDist) {
          bestDist = d;
          best = { kind: 'arc', id: arc.id };
        }
      }

      if (!best && Math.abs(wx) <= tolMm) {
        return { kind: 'line', id: AXIS_LINE_ID };
      }

      return best;
    },
    [sketch.lines, sketch.arcs, sketch.points, pieceHitTolMm, distanceToArcSeg]
  );

  // Rich CAD Object Snap (OSNAP) + SolidWorks Live Relation Inference + Grid Snap
  const snapPosition = useCallback(
    (wx: number, wz: number, shiftLock = shiftPressed): SnapResult => {
      const osnapTol = 11 / scale;
      const objectSnap = snapping ? nearestSketchSnap(sketch, { x: wx, z: wz }, osnapTol, snapOptions) : null;
      if (objectSnap) return objectSnap;

      let sx = wx;
      let sz = wz;
      let snapKind: SnapBadgeKind = null;
      let alignGuideX: number | undefined;
      let alignGuideZ: number | undefined;
      let inferredRelation: SnapResult['inferredRelation'];
      let inferredRefId: number | undefined;
      let inferredGuide: SnapResult['inferredGuide'];

      // 5. Grid Snap (if enabled)
      if (gridSnap && gridSnapStepMm > 0) {
        sx = Math.round(sx / gridSnapStepMm) * gridSnapStepMm;
        sz = Math.round(sz / gridSnapStepMm) * gridSnapStepMm;
        snapKind = 'GRID';
      }

      // 6. Shift Ortho / 45° Polar Lock when actively chaining
      if (
        shiftLock &&
        pendingPoints.length > 0 &&
        (activeTool === 'line' || activeTool === 'centerline')
      ) {
        const last = pendingPoints[pendingPoints.length - 1];
        const dx = wx - last.x;
        const dz = wz - last.z;
        const dist = hypot2(dx, dz);
        if (dist > 0.05) {
          const stepRad = Math.PI / 4;
          const snappedAng = Math.round(Math.atan2(dx, dz) / stepRad) * stepRad;
          sx = last.x + Math.sin(snappedAng) * dist;
          sz = last.z + Math.cos(snappedAng) * dist;
          snapKind = 'ORTHO';
          if (Math.abs(Math.sin(snappedAng)) < 1e-6) {
            inferredRelation = 'H';
            alignGuideX = last.x;
          } else if (Math.abs(Math.cos(snappedAng)) < 1e-6) {
            inferredRelation = 'V';
            alignGuideZ = last.z;
          } else {
            inferredRelation = 'ANG45';
            inferredGuide = { x1: last.x, z1: last.z, x2: sx, z2: sz };
          }
        }
      } else if (snapping && snapOptions.alignment) {
        // 7. Ortho, Perpendicular, Tangent & 45° Inference + Vertex Alignment
        const alignTol = 7 / scale;
        if (
          pendingPoints.length > 0 &&
          (activeTool === 'line' || activeTool === 'centerline')
        ) {
          const last = pendingPoints[pendingPoints.length - 1];
          const dx = wx - last.x;
          const dz = wz - last.z;
          const dist = hypot2(dx, dz);

          if (Math.abs(dx) <= alignTol) {
            sx = last.x;
            alignGuideX = last.x;
            snapKind = 'ORTHO';
            inferredRelation = 'H';
          } else if (Math.abs(dz) <= alignTol) {
            sz = last.z;
            alignGuideZ = last.z;
            snapKind = 'ORTHO';
            inferredRelation = 'V';
          } else if (dist > 3 / scale) {
            // Check Perpendicular / Tangent from attached line or arc at last.pointId
            if (last.pointId !== null && last.pointId > 0) {
              for (const ln of Object.values(sketch.lines)) {
                if (ln.p1 !== last.pointId && ln.p2 !== last.pointId) continue;
                const otherId = ln.p1 === last.pointId ? ln.p2 : ln.p1;
                const other = sketch.points[otherId];
                if (!other) continue;
                const lx = last.x - other.x;
                const lz = last.z - other.z;
                const lLen = hypot2(lx, lz);
                if (lLen < 1e-4) continue;
                const dotNorm = Math.abs((dx * lx + dz * lz) / (dist * lLen));
                if (dotNorm < Math.sin((4.5 * Math.PI) / 180)) {
                  const nx = -lz / lLen;
                  const nz = lx / lLen;
                  const proj = dx * nx + dz * nz;
                  sx = last.x + nx * proj;
                  sz = last.z + nz * proj;
                  inferredRelation = 'PERP';
                  inferredRefId = ln.id;
                  inferredGuide = { x1: last.x, z1: last.z, x2: sx, z2: sz };
                  snapKind = 'ALIGN';
                  break;
                }
              }
              if (!inferredRelation) {
                for (const arc of Object.values(sketch.arcs)) {
                  if (arc.start !== last.pointId && arc.end !== last.pointId) continue;
                  const cen = sketch.points[arc.centre];
                  if (!cen) continue;
                  const rx = last.x - cen.x;
                  const rz = last.z - cen.z;
                  const rLen = hypot2(rx, rz);
                  if (rLen < 1e-4) continue;
                  const tx = rz / rLen;
                  const tz = -rx / rLen;
                  const cosT = Math.abs((dx * tx + dz * tz) / dist);
                  if (cosT > Math.cos((5 * Math.PI) / 180)) {
                    const proj = dx * tx + dz * tz;
                    sx = last.x + tx * proj;
                    sz = last.z + tz * proj;
                    inferredRelation = 'TAN';
                    inferredRefId = arc.id;
                    inferredGuide = { x1: last.x, z1: last.z, x2: sx, z2: sz };
                    snapKind = 'ALIGN';
                    break;
                  }
                }
              }
            }

            // Soft 45° chamfer inference if not already H/V/PERP/TAN
            if (!inferredRelation) {
              const angDeg = (Math.atan2(dx, dz) * 180) / Math.PI;
              for (const targetDeg of [45, 135, -45, -135]) {
                if (Math.abs(angDeg - targetDeg) <= 2.2) {
                  const targetRad = (targetDeg * Math.PI) / 180;
                  sx = last.x + Math.sin(targetRad) * dist;
                  sz = last.z + Math.cos(targetRad) * dist;
                  inferredRelation = 'ANG45';
                  inferredGuide = { x1: last.x, z1: last.z, x2: sx, z2: sz };
                  snapKind = 'ORTHO';
                  break;
                }
              }
            }
          }
        } else if (pendingPoints.length > 0) {
          const last = pendingPoints[pendingPoints.length - 1];
          if (Math.abs(wx - last.x) <= alignTol) {
            sx = last.x;
            alignGuideX = last.x;
            snapKind = 'ORTHO';
          }
          if (Math.abs(wz - last.z) <= alignTol) {
            sz = last.z;
            alignGuideZ = last.z;
            snapKind = 'ORTHO';
          }
        }

        // Check alignment with existing sketch points
        for (const pt of Object.values(sketch.points)) {
          if (alignGuideX === undefined && Math.abs(wx - pt.x) <= alignTol * 0.75) {
            sx = pt.x;
            alignGuideX = pt.x;
            if (!snapKind) snapKind = 'ALIGN';
          }
          if (alignGuideZ === undefined && Math.abs(wz - pt.z) <= alignTol * 0.75) {
            sz = pt.z;
            alignGuideZ = pt.z;
            if (!snapKind) snapKind = 'ALIGN';
          }
        }

        // Snap to Spindle Axis (X = 0) or Z0 Datum (Z = 0)
        if (Math.abs(sx) <= alignTol * 0.8) {
          sx = 0;
          alignGuideX = 0;
          if (!snapKind) snapKind = 'ORTHO';
        }
        if (Math.abs(sz) <= alignTol * 0.8) {
          sz = 0;
          alignGuideZ = 0;
          if (!snapKind) snapKind = 'ORTHO';
        }
      }

      return {
        x: Number(sx.toFixed(6)),
        z: Number(sz.toFixed(6)),
        pointId: null,
        snapKind,
        alignGuideX,
        alignGuideZ,
        inferredRelation,
        inferredRefId,
        inferredGuide,
      };
    },
    [
      snapping,
      gridSnap,
      gridSnapStepMm,
      shiftPressed,
      activeTool,
      sketch,
      snapOptions,
      pendingPoints,
      scale,
    ]
  );

  // Delete selected points, pieces, or selected constraint
  const handleDeleteSelected = useCallback(() => {
    if (
      selectedConstraint !== null &&
      selectedPoints.size === 0 &&
      selectedPieces.size === 0
    ) {
      const next = cloneSketch(sketch);
      delete next.constraints[selectedConstraint];
      setSelectedConstraint(null);
      commitSketch(next);
      return;
    }
    if (selectedPoints.size === 0 && selectedPieces.size === 0) return;
    const next = cloneSketch(sketch);
    const previousGeometryPoints = sketchGeometryPointIds(next);
    for (const pid of selectedPieces) {
      delete next.lines[pid];
      delete next.arcs[pid];
    }
    for (const ln of Object.values(next.lines)) {
      if (selectedPoints.has(ln.p1) || selectedPoints.has(ln.p2)) {
        delete next.lines[ln.id];
      }
    }
    for (const arc of Object.values(next.arcs)) {
      if (
        selectedPoints.has(arc.start) ||
        selectedPoints.has(arc.end) ||
        selectedPoints.has(arc.centre)
      ) {
        delete next.arcs[arc.id];
      }
    }
    for (const ptId of selectedPoints) {
      if (ptId > 0) delete next.points[ptId];
    }
    cleanupRemovedSketchGeometry(next, previousGeometryPoints);
    setSelectedPoints(new Set());
    setSelectedPieces(new Set());
    commitSketch(next);
  }, [selectedConstraint, selectedPoints, selectedPieces, sketch, commitSketch]);

  const handleReverseArcs = useCallback(
    (arcIds: Iterable<number>): boolean => {
      const next = cloneSketch(sketch);
      const count = reverseSketchArcs(next, arcIds);
      if (count > 0) {
        commitSketch(next);
        setStatusMessage(
          count === 1
            ? 'Reversed fillet / arc direction (Convex ⇄ Concave)'
            : `Reversed ${count} fillets / arcs (Convex ⇄ Concave)`
        );
        return true;
      }
      return false;
    },
    [sketch, commitSketch]
  );

  // Apply fillet or chamfer at a corner point where 2 lines meet (returns created piece ID or null)
  const applyCornerAtPoint = useCallback(
    (
      pointId: number,
      kind: 'fillet' | 'chamfer',
      sizeMm: number,
      reverseFillet = false,
      modelTarget?: SketchModel
    ): number | null => {
      const reportCornerStatus = (message: string) => { if (!modelTarget) setStatusMessage(message); };
      if (!Number.isFinite(sizeMm) || sizeMm <= 0) {
        reportCornerStatus('Corner size must be a finite positive length.');
        return null;
      }
      const original = cloneSketch(modelTarget ?? sketch);
      const connectedLines = Object.values(original.lines).filter(
        (l) => !l.construction && !l.centre && (l.p1 === pointId || l.p2 === pointId)
      );
      if (connectedLines.length !== 2) {
        reportCornerStatus('Select a corner point where two straight lines meet');
        return null;
      }

      if (kind === 'fillet') {
        const solved = computeCornerFilletGeometry(
          original,
          pointId,
          sizeMm,
          isJawMode,
          reverseFillet
        );
        if (!solved.ok) {
          reportCornerStatus(
            solved.reason === 'too_big'
              ? 'Fillet radius is too large for the adjacent line length'
              : 'Select a non-collinear corner point where two straight lines meet'
          );
          return null;
        }
        const next = modelTarget ?? cloneSketch(sketch);
        const l1 = next.lines[solved.l1Id];
        const l2 = next.lines[solved.l2Id];
        const v = next.points[pointId];
        if (!l1 || !l2 || !v) return null;

        const pInId = next.nextId++;
        const pOutId = next.nextId++;
        const cId = next.nextId++;
        next.points[pInId] = { id: pInId, x: solved.pIn.x, z: solved.pIn.z };
        next.points[pOutId] = { id: pOutId, x: solved.pOut.x, z: solved.pOut.z };
        next.points[cId] = { id: cId, x: solved.centre.x, z: solved.centre.z };

        if (l1.p1 === pointId) l1.p1 = pInId;
        else l1.p2 = pInId;
        if (l2.p1 === pointId) l2.p1 = pOutId;
        else l2.p2 = pOutId;

        const arcId = next.nextId++;
        next.arcs[arcId] = {
          id: arcId,
          kind: 'arc',
          centre: cId,
          start: pInId,
          end: pOutId,
          ccw: solved.ccw,
          feature: solved.inheritedFeature,
        };

        // Rebind axis-aligned point dimensions where one trimmed endpoint preserves X or Z; clean up remaining dead refs
        for (const c of Object.values(next.constraints)) {
          if (!c.refs.includes(pointId)) continue;
          if (c.kind === 'diameter' || c.kind === 'distance_x') {
            if (Math.abs(solved.pIn.x - v.x) < 1e-3) {
              c.refs = c.refs.map((r) => (r === pointId ? pInId : r));
              continue;
            }
            if (Math.abs(solved.pOut.x - v.x) < 1e-3) {
              c.refs = c.refs.map((r) => (r === pointId ? pOutId : r));
              continue;
            }
          } else if (c.kind === 'distance_z') {
            if (Math.abs(solved.pIn.z - v.z) < 1e-3) {
              c.refs = c.refs.map((r) => (r === pointId ? pInId : r));
              continue;
            }
            if (Math.abs(solved.pOut.z - v.z) < 1e-3) {
              c.refs = c.refs.map((r) => (r === pointId ? pOutId : r));
              continue;
            }
          }
          delete next.constraints[c.id];
        }

        delete next.points[pointId];
        solveSketchConstraints(next);
        recordSketchCorner(original, next, arcId, pointId, kind, sizeMm, reverseFillet);
        if (!modelTarget && !commitSketch(next)) return null;
        const shapeLbl =
          solved.filletShape === 'CONVEX' ? 'Convex' : 'Concave';
        const cornerLbl =
          solved.cornerKind === 'OUTSIDE' ? 'outside corner' : 'inside corner';
        reportCornerStatus(
          `Fillet R${toDisplayLen(sizeMm, units)} ${uLabel} applied — ${shapeLbl}${
            solved.reversed ? ' (Reversed)' : ` (${cornerLbl})`
          }`
        );
        return arcId;
      }

      const next = modelTarget ?? cloneSketch(sketch);
      const l1 = next.lines[connectedLines[0].id];
      const l2 = next.lines[connectedLines[1].id];
      const v = next.points[pointId];
      const other1 = next.points[l1.p1 === pointId ? l1.p2 : l1.p1];
      const other2 = next.points[l2.p1 === pointId ? l2.p2 : l2.p1];
      if (!v || !other1 || !other2) return null;

      const len1 = hypot2(other1.x - v.x, other1.z - v.z);
      const len2 = hypot2(other2.x - v.x, other2.z - v.z);
      if (len1 < sizeMm * 1.1 || len2 < sizeMm * 1.1) {
        reportCornerStatus('Chamfer size is too large for the adjacent line length');
        return null;
      }

      const u1x = (other1.x - v.x) / len1;
      const u1z = (other1.z - v.z) / len1;
      const u2x = (other2.x - v.x) / len2;
      const u2z = (other2.z - v.z) / len2;
      const dot = Math.max(-1, Math.min(1, u1x * u2x + u1z * u2z));
      const halfAng = Math.acos(dot) * 0.5;
      if (halfAng < 0.04) return null;

      const pInId = next.nextId++;
      const pOutId = next.nextId++;
      next.points[pInId] = {
        id: pInId,
        x: Number((v.x + u1x * sizeMm).toFixed(6)),
        z: Number((v.z + u1z * sizeMm).toFixed(6)),
      };
      next.points[pOutId] = {
        id: pOutId,
        x: Number((v.x + u2x * sizeMm).toFixed(6)),
        z: Number((v.z + u2z * sizeMm).toFixed(6)),
      };

      if (l1.p1 === pointId) l1.p1 = pInId;
      else l1.p2 = pInId;
      if (l2.p1 === pointId) l2.p1 = pOutId;
      else l2.p2 = pOutId;

      const inheritedFeature: 'OD' | 'ID' =
        l1.feature === 'ID' || l2.feature === 'ID' ? 'ID' : 'OD';

      const chId = next.nextId++;
      next.lines[chId] = {
        id: chId,
        kind: 'line',
        p1: pInId,
        p2: pOutId,
        feature: inheritedFeature,
      };

      for (const c of Object.values(next.constraints)) {
        if (c.refs.includes(pointId)) delete next.constraints[c.id];
      }
      delete next.points[pointId];
      solveSketchConstraints(next);
      recordSketchCorner(original, next, chId, pointId, kind, sizeMm, reverseFillet);
      if (!modelTarget && !commitSketch(next)) return null;
      reportCornerStatus(`Chamfer C${toDisplayLen(sizeMm, units)} ${uLabel} applied`);
      return chId;
    },
    [sketch, isJawMode, units, uLabel, commitSketch]
  );

  const cornerPreview = useMemo(() => {
    if (editingCornerId === null) return null;
    const feature = sketch.cornerFeatures?.[editingCornerId];
    if (!feature || !canRestoreSketchCorner(sketch, editingCornerId)) return { error: 'Adjacent geometry changed. Undo those edits before revising this corner.' };
    if (!Number.isFinite(cornerSize) || cornerSize <= 0) return { error: 'Enter a finite positive corner size.' };
    const next = cloneSketch(sketch);
    if (!restoreSketchCorner(next, editingCornerId)) return { error: 'Could not restore the original corner.' };
    const pieceId = applyCornerAtPoint(feature.point.id, feature.kind, cornerSize, feature.reversed, next);
    if (pieceId === null) return { error: 'This size does not fit the adjacent edges.' };
    const error = sketchConstraintIssues(next).map((issue) => issue.msg).join('; ');
    return { model: next, pieceId, error };
  }, [editingCornerId, cornerSize, sketch, applyCornerAtPoint]);

  // Trim a piece at world click position
  const trimPieceAt = useCallback(
    (pieceId: number, clickWorld: { x: number; z: number }, modelTarget?: SketchModel): boolean => {
      const m = modelTarget || cloneSketch(sketch);
      const previousGeometryPoints = sketchGeometryPointIds(m);
      const ln = m.lines[pieceId];
      if (ln) {
        const originalLine = { ...ln };
        const p1 = m.points[ln.p1];
        const p2 = m.points[ln.p2];
        if (!p1 || !p2) return false;

        const ts: number[] = [0, 1];
        for (const other of Object.values(m.lines)) {
          if (other.id === ln.id) continue;
          const q1 = m.points[other.p1];
          const q2 = m.points[other.p2];
          if (!q1 || !q2) continue;
          const rZ = p2.z - p1.z;
          const rX = p2.x - p1.x;
          const sZ = q2.z - q1.z;
          const sX = q2.x - q1.x;
          const denom = rZ * sX - rX * sZ;
          if (Math.abs(denom) > 1e-7) {
            const t = ((q1.z - p1.z) * sX - (q1.x - p1.x) * sZ) / denom;
            const u = ((q1.z - p1.z) * rX - (q1.x - p1.x) * rZ) / denom;
            if (t > 0.01 && t < 0.99 && u >= -0.01 && u <= 1.01) {
              ts.push(t);
            }
          }
        }
        ts.sort((a, b) => a - b);
        if (ts.length === 2) {
          delete m.lines[pieceId];
        } else {
          const dx = p2.x - p1.x;
          const dz = p2.z - p1.z;
          const lenSq = dx * dx + dz * dz;
          const tClick = Math.max(
            0,
            Math.min(1, ((clickWorld.x - p1.x) * dx + (clickWorld.z - p1.z) * dz) / lenSq)
          );
          let segIdx = 0;
          for (let i = 0; i < ts.length - 1; i++) {
            if (tClick >= ts[i] && tClick <= ts[i + 1]) {
              segIdx = i;
              break;
            }
          }
          const tA = ts[segIdx];
          const tB = ts[segIdx + 1];
          if (segIdx === 0) {
            const newPtId = m.nextId++;
            m.points[newPtId] = {
              id: newPtId,
              x: Number((p1.x + dx * tB).toFixed(6)),
              z: Number((p1.z + dz * tB).toFixed(6)),
            };
            ln.p1 = newPtId;
          } else if (segIdx === ts.length - 2) {
            const newPtId = m.nextId++;
            m.points[newPtId] = {
              id: newPtId,
              x: Number((p1.x + dx * tA).toFixed(6)),
              z: Number((p1.z + dz * tA).toFixed(6)),
            };
            ln.p2 = newPtId;
          } else {
            const ptAId = m.nextId++;
            const ptBId = m.nextId++;
            m.points[ptAId] = {
              id: ptAId,
              x: Number((p1.x + dx * tA).toFixed(6)),
              z: Number((p1.z + dz * tA).toFixed(6)),
            };
            m.points[ptBId] = {
              id: ptBId,
              x: Number((p1.x + dx * tB).toFixed(6)),
              z: Number((p1.z + dz * tB).toFixed(6)),
            };
            const oldP2 = ln.p2;
            ln.p2 = ptAId;
            const secondLineId = m.nextId++;
            m.lines[secondLineId] = {
              ...ln,
              id: secondLineId,
              p1: ptBId,
              p2: oldP2,
            };
          }
        }
        cleanupRemovedSketchGeometry(m, previousGeometryPoints, originalLine);
        if (!modelTarget) commitSketch(m);
        return true;
      }

      if (m.arcs[pieceId]) {
        delete m.arcs[pieceId];
        cleanupRemovedSketchGeometry(m, previousGeometryPoints);
        if (!modelTarget) commitSketch(m);
        return true;
      }
      return false;
    },
    [sketch, commitSketch]
  );

  // Compute exact sub-segment of a line that Power Trim will cut at hoverWorld
  const computeTrimSegmentPreview = useCallback(
    (
      pieceId: number,
      hoverW: { x: number; z: number }
    ): { x1: number; z1: number; x2: number; z2: number } | null => {
      const ln = sketch.lines[pieceId];
      if (!ln) return null;
      const p1 = sketch.points[ln.p1];
      const p2 = sketch.points[ln.p2];
      if (!p1 || !p2) return null;
      const ts: number[] = [0, 1];
      for (const other of Object.values(sketch.lines)) {
        if (other.id === ln.id) continue;
        const q1 = sketch.points[other.p1];
        const q2 = sketch.points[other.p2];
        if (!q1 || !q2) continue;
        const rZ = p2.z - p1.z;
        const rX = p2.x - p1.x;
        const sZ = q2.z - q1.z;
        const sX = q2.x - q1.x;
        const denom = rZ * sX - rX * sZ;
        if (Math.abs(denom) > 1e-7) {
          const t = ((q1.z - p1.z) * sX - (q1.x - p1.x) * sZ) / denom;
          const u = ((q1.z - p1.z) * rX - (q1.x - p1.x) * rZ) / denom;
          if (t > 0.01 && t < 0.99 && u >= -0.01 && u <= 1.01) {
            ts.push(t);
          }
        }
      }
      ts.sort((a, b) => a - b);
      const dx = p2.x - p1.x;
      const dz = p2.z - p1.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-8) return null;
      const tHover = Math.max(
        0,
        Math.min(1, ((hoverW.x - p1.x) * dx + (hoverW.z - p1.z) * dz) / lenSq)
      );
      let segIdx = 0;
      for (let i = 0; i < ts.length - 1; i++) {
        if (tHover >= ts[i] && tHover <= ts[i + 1]) {
          segIdx = i;
          break;
        }
      }
      const tA = ts[segIdx];
      const tB = ts[segIdx + 1];
      return {
        x1: p1.x + dx * tA,
        z1: p1.z + dz * tA,
        x2: p1.x + dx * tB,
        z2: p1.z + dz * tB,
      };
    },
    [sketch.lines, sketch.points]
  );

  // SolidWorks Extend Entities: raycast from the nearer endpoint of a line to the closest boundary
  const computeExtendTarget = useCallback(
    (
      pieceId: number,
      clickW: { x: number; z: number }
    ): {
      endKey: 'p1' | 'p2';
      fromPt: { x: number; z: number };
      hitPt: { x: number; z: number };
    } | null => {
      const ln = sketch.lines[pieceId];
      if (!ln) return null;
      const p1 = sketch.points[ln.p1];
      const p2 = sketch.points[ln.p2];
      if (!p1 || !p2) return null;
      const d1 = hypot2(clickW.x - p1.x, clickW.z - p1.z);
      const d2 = hypot2(clickW.x - p2.x, clickW.z - p2.z);
      const endKey: 'p1' | 'p2' = d1 <= d2 ? 'p1' : 'p2';
      const anchor = endKey === 'p2' ? p1 : p2;
      const tip = endKey === 'p2' ? p2 : p1;
      const rX = tip.x - anchor.x;
      const rZ = tip.z - anchor.z;
      const segLen = hypot2(rX, rZ);
      if (segLen < 1e-5) return null;

      let bestT = Infinity;
      let bestHit: { x: number; z: number } | null = null;

      const considerT = (t: number) => {
        if (t > 1.002 && t < 50 && t < bestT) {
          bestT = t;
          bestHit = {
            x: Number((anchor.x + rX * t).toFixed(6)),
            z: Number((anchor.z + rZ * t).toFixed(6)),
          };
        }
      };

      // 1. Intersect with all other sketch lines (first pass: actual segment bounds)
      for (const other of Object.values(sketch.lines)) {
        if (other.id === ln.id) continue;
        const q1 = sketch.points[other.p1];
        const q2 = sketch.points[other.p2];
        if (!q1 || !q2) continue;
        const sX = q2.x - q1.x;
        const sZ = q2.z - q1.z;
        const denom = rZ * sX - rX * sZ;
        if (Math.abs(denom) > 1e-7) {
          const t = ((q1.z - anchor.z) * sX - (q1.x - anchor.x) * sZ) / denom;
          const u = ((q1.z - anchor.z) * rX - (q1.x - anchor.x) * rZ) / denom;
          if (u >= -0.02 && u <= 1.02) {
            considerT(t);
          }
        }
      }

      // 2. Intersect with arcs / circles
      for (const arc of Object.values(sketch.arcs)) {
        const cen = sketch.points[arc.centre];
        const sPt = sketch.points[arc.start];
        const ePt = sketch.points[arc.end];
        if (!cen || !sPt || !ePt) continue;
        const rad = hypot2(sPt.x - cen.x, sPt.z - cen.z);
        const fX = anchor.x - cen.x;
        const fZ = anchor.z - cen.z;
        const A = rX * rX + rZ * rZ;
        const B = 2 * (fX * rX + fZ * rZ);
        const C = fX * fX + fZ * fZ - rad * rad;
        const disc = B * B - 4 * A * C;
        if (disc >= 0) {
          const sq = Math.sqrt(disc);
          const sAng = Math.atan2(sPt.x - cen.x, sPt.z - cen.z);
          const eAng = Math.atan2(ePt.x - cen.x, ePt.z - cen.z);
          for (const root of [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) {
            if (root <= 1.002) continue;
            const hx = anchor.x + rX * root;
            const hz = anchor.z + rZ * root;
            const hAng = Math.atan2(hx - cen.x, hz - cen.z);
            if (arc.start === arc.end || isAngleOnArcSweep(hAng, sAng, eAng, arc.ccw, 0.02)) {
              considerT(root);
            }
          }
        }
      }

      // 3. Intersect with Spindle Axis (X = 0) and Part Zero Datum (Z = 0)
      if (Math.abs(rX) > 1e-6) {
        considerT(-anchor.x / rX);
      }
      if (Math.abs(rZ) > 1e-6) {
        considerT(-anchor.z / rZ);
      }

      if (!bestHit) return null;
      return { endKey, fromPt: { x: tip.x, z: tip.z }, hitPt: bestHit };
    },
    [sketch.lines, sketch.arcs, sketch.points]
  );

  const extendPieceAt = useCallback(
    (pieceId: number, clickW: { x: number; z: number }): boolean => {
      const target = computeExtendTarget(pieceId, clickW);
      if (!target) {
        setStatusMessage('No boundary found in that direction to extend to');
        return false;
      }
      const next = cloneSketch(sketch);
      const ln = next.lines[pieceId];
      if (!ln) return false;
      const oldPtId = ln[target.endKey];
      // Check if an existing point already lies at hitPt
      let existingHitId: number | null = null;
      for (const pt of Object.values(next.points)) {
        if (hypot2(pt.x - target.hitPt.x, pt.z - target.hitPt.z) < 0.008) {
          existingHitId = pt.id;
          break;
        }
      }
      const isShared =
        Object.values(next.lines).some(
          (o) => o.id !== ln.id && (o.p1 === oldPtId || o.p2 === oldPtId)
        ) ||
        Object.values(next.arcs).some(
          (a) => a.start === oldPtId || a.end === oldPtId || a.centre === oldPtId
        );
      if (existingHitId !== null) {
        ln[target.endKey] = existingHitId;
        if (!isShared && existingHitId !== oldPtId) {
          delete next.points[oldPtId];
        }
      } else if (isShared) {
        const nid = next.nextId++;
        next.points[nid] = { id: nid, x: target.hitPt.x, z: target.hitPt.z };
        ln[target.endKey] = nid;
      } else if (next.points[oldPtId]) {
        next.points[oldPtId].x = target.hitPt.x;
        next.points[oldPtId].z = target.hitPt.z;
      }
      commitSketch(next);
      setStatusMessage('Extended line to boundary');
      return true;
    },
    [computeExtendTarget, sketch, commitSketch]
  );

  // Offset a single piece or connected chain outward/inward toward clickWorld
  const applyOffsetEntities = useCallback(
    (seedPieceIds: number[], sideWorld: { x: number; z: number }, offsetMm: number): boolean => {
      if (offsetMm <= 0.01) {
        setStatusMessage('Set R/C offset distance > 0 before using Offset Entities');
        return false;
      }
      const next = cloneSketch(sketch);
      const chainSet = new Set<number>(seedPieceIds.filter((id) => id > 0));
      if (chainSet.size === 1) {
        const seedId = Array.from(chainSet)[0];
        const queue: number[] = [];
        const addEndPts = (pid: number) => {
          const ln = next.lines[pid];
          if (ln) queue.push(ln.p1, ln.p2);
          const arc = next.arcs[pid];
          if (arc) queue.push(arc.start, arc.end);
        };
        addEndPts(seedId);
        const visitedPts = new Set<number>();
        while (queue.length > 0) {
          const ptId = queue.pop()!;
          if (visitedPts.has(ptId)) continue;
          visitedPts.add(ptId);
          for (const ln of Object.values(next.lines)) {
            if (!ln.construction && (ln.p1 === ptId || ln.p2 === ptId) && !chainSet.has(ln.id)) {
              chainSet.add(ln.id);
              queue.push(ln.p1, ln.p2);
            }
          }
          for (const arc of Object.values(next.arcs)) {
            if (!arc.construction && (arc.start === ptId || arc.end === ptId) && !chainSet.has(arc.id)) {
              chainSet.add(arc.id);
              queue.push(arc.start, arc.end);
            }
          }
        }
      }

      if (chainSet.size === 0) return false;

      // Determine global offset side (+1 or -1) from the nearest piece to sideWorld
      let bestDist = Infinity;
      let globalSign = 1;
      for (const pid of chainSet) {
        const ln = next.lines[pid];
        if (ln) {
          const p1 = next.points[ln.p1];
          const p2 = next.points[ln.p2];
          if (!p1 || !p2) continue;
          const d = distanceToLineSeg(sideWorld.x, sideWorld.z, p1, p2);
          if (d < bestDist) {
            bestDist = d;
            const dx = p2.x - p1.x;
            const dz = p2.z - p1.z;
            const len = hypot2(dx, dz) || 1;
            const nx = dz / len;
            const nz = -dx / len;
            const midX = (p1.x + p2.x) * 0.5;
            const midZ = (p1.z + p2.z) * 0.5;
            globalSign = (sideWorld.x - midX) * nx + (sideWorld.z - midZ) * nz >= 0 ? 1 : -1;
          }
        }
        const arc = next.arcs[pid];
        if (arc) {
          const c = next.points[arc.centre];
          const p1 = next.points[arc.start];
          if (!c || !p1) continue;
          const d = distanceToArcSeg(sideWorld.x, sideWorld.z, arc);
          if (d < bestDist) {
            bestDist = d;
            const r = hypot2(p1.x - c.x, p1.z - c.z);
            const rClick = hypot2(sideWorld.x - c.x, sideWorld.z - c.z);
            globalSign = rClick >= r ? 1 : -1;
          }
        }
      }

      const newSelected = new Set<number>();
      const offsetLines: Array<{
        origId: number;
        p1: number;
        p2: number;
        ax: number;
        az: number;
        bx: number;
        bz: number;
        feature?: 'OD' | 'ID';
      }> = [];

      for (const pid of chainSet) {
        const ln = next.lines[pid];
        if (ln) {
          const p1 = next.points[ln.p1];
          const p2 = next.points[ln.p2];
          if (!p1 || !p2) continue;
          const dx = p2.x - p1.x;
          const dz = p2.z - p1.z;
          const len = hypot2(dx, dz);
          if (len < 1e-4) continue;
          const nx = (dz / len) * globalSign * offsetMm;
          const nz = (-dx / len) * globalSign * offsetMm;
          offsetLines.push({
            origId: ln.id,
            p1: ln.p1,
            p2: ln.p2,
            ax: p1.x + nx,
            az: p1.z + nz,
            bx: p2.x + nx,
            bz: p2.z + nz,
            feature: ln.feature,
          });
        }
      }

      // Compute mitered corner intersections at shared original points between offset lines
      const ptAdjusted = new Map<string, { x: number; z: number }>();
      for (let i = 0; i < offsetLines.length; i++) {
        for (let j = i + 1; j < offsetLines.length; j++) {
          const A = offsetLines[i];
          const B = offsetLines[j];
          const sharedPts = [A.p1, A.p2].filter((p) => p === B.p1 || p === B.p2);
          for (const sp of sharedPts) {
            const dAx = A.bx - A.ax;
            const dAz = A.bz - A.az;
            const dBx = B.bx - B.ax;
            const dBz = B.bz - B.az;
            const denom = dAz * dBx - dAx * dBz;
            if (Math.abs(denom) > 1e-5) {
              const t = ((B.az - A.az) * dBx - (B.ax - A.ax) * dBz) / denom;
              const ix = A.ax + t * dAx;
              const iz = A.az + t * dAz;
              ptAdjusted.set(`${A.origId}:${sp}`, { x: ix, z: iz });
              ptAdjusted.set(`${B.origId}:${sp}`, { x: ix, z: iz });
            }
          }
        }
      }

      const addPtDedupe = (x: number, z: number): number => {
        const rx = Number(x.toFixed(6));
        const rz = Number(z.toFixed(6));
        for (const p of Object.values(next.points)) {
          if (hypot2(p.x - rx, p.z - rz) <= 1e-6) return p.id;
        }
        const nid = next.nextId++;
        next.points[nid] = { id: nid, x: rx, z: rz };
        return nid;
      };

      for (const ol of offsetLines) {
        const sPos = ptAdjusted.get(`${ol.origId}:${ol.p1}`) || { x: ol.ax, z: ol.az };
        const ePos = ptAdjusted.get(`${ol.origId}:${ol.p2}`) || { x: ol.bx, z: ol.bz };
        const p1Id = addPtDedupe(sPos.x, sPos.z);
        const p2Id = addPtDedupe(ePos.x, ePos.z);
        if (p1Id === p2Id) continue;
        const lid = next.nextId++;
        next.lines[lid] = {
          id: lid,
          kind: 'line',
          p1: p1Id,
          p2: p2Id,
          feature: ol.feature,
        };
        newSelected.add(lid);
      }

      for (const pid of chainSet) {
        const arc = next.arcs[pid];
        if (!arc) continue;
        const cen = next.points[arc.centre];
        const p1 = next.points[arc.start];
        const p2 = next.points[arc.end];
        if (!cen || !p1 || !p2) continue;
        const r = hypot2(p1.x - cen.x, p1.z - cen.z);
        const newR = Math.max(0.2, r + globalSign * offsetMm);
        const r1 = hypot2(p1.x - cen.x, p1.z - cen.z) || 1;
        const r2 = hypot2(p2.x - cen.x, p2.z - cen.z) || 1;
        const nsId = addPtDedupe(
          cen.x + ((p1.x - cen.x) / r1) * newR,
          cen.z + ((p1.z - cen.z) / r1) * newR
        );
        const neId =
          arc.start === arc.end
            ? nsId
            : addPtDedupe(
                cen.x + ((p2.x - cen.x) / r2) * newR,
                cen.z + ((p2.z - cen.z) / r2) * newR
              );
        const aid = next.nextId++;
        next.arcs[aid] = {
          id: aid,
          kind: 'arc',
          centre: arc.centre,
          start: nsId,
          end: neId,
          ccw: arc.ccw,
          feature: arc.feature,
        };
        newSelected.add(aid);
      }

      if (newSelected.size === 0) return false;
      setSelectedPieces(newSelected);
      setSelectedPoints(new Set());
      commitSketch(next);
      setStatusMessage(
        `Offset ${newSelected.size} entity(s) by ${toDisplayLen(offsetMm, units).toFixed(dimDecimals)} ${uLabel}`
      );
      return true;
    },
    [sketch, commitSketch, distanceToArcSeg, units, dimDecimals, uLabel]
  );

  // Place a point/click into the active drawing tool (shared between mouse click and CAD coordinate input bar)
  const submitDrawPoint = useCallback(
    (snapped: {
      x: number;
      z: number;
      pointId: number | null;
      inferredRelation?: SnapResult['inferredRelation'];
      inferredRefId?: number;
    }) => {
      const nextPending = [...pendingPoints, snapped];

      const ensurePointId = (
        m: SketchModel,
        entry: { x: number; z: number; pointId: number | null }
      ) => {
        if (entry.pointId !== null && m.points[entry.pointId]) return entry.pointId;
        // Numeric entry only merges coincident points; proximity snaps carry an explicit pointId.
        for (const pt of Object.values(m.points)) {
          if (hypot2(pt.x - entry.x, pt.z - entry.z) <= 1e-6) return pt.id;
        }
        const id = m.nextId++;
        m.points[id] = { id, x: entry.x, z: entry.z };
        return id;
      };

      if (activeTool === 'point') {
        const next = cloneSketch(sketch);
        const pid = ensurePointId(next, snapped);
        setSelectedPoints(new Set([pid]));
        commitSketch(next);
        setPendingPoints([]);
        return;
      }

      if (activeTool === 'line' || activeTool === 'centerline') {
        if (nextPending.length === 2) {
          const [p1, p2] = nextPending;
          if (hypot2(p2.x - p1.x, p2.z - p1.z) <= 1e-6) {
            setStatusMessage('A line needs two distinct endpoints.');
            return;
          }
          const next = cloneSketch(sketch);
          const id1 = ensurePointId(next, p1);
          const existedAlready =
            (p2.pointId !== null && Boolean(sketch.points[p2.pointId]) && p2.pointId !== id1) ||
            Object.values(sketch.points).some(
              (pt) => pt.id !== id1 && hypot2(pt.x - p2.x, pt.z - p2.z) <= 1e-6
            );
          const id2 = ensurePointId(next, p2);
          if (id1 === id2) {
            setStatusMessage('A line needs two distinct endpoints.');
            return;
          }
          const lineId = next.nextId++;
          if (activeTool === 'centerline') {
            next.lines[lineId] = {
              id: lineId,
              kind: 'line',
              p1: id1,
              p2: id2,
              construction: true,
              centre: true,
            };
          } else {
            next.lines[lineId] = {
              id: lineId,
              kind: 'line',
              p1: id1,
              p2: id2,
              feature: activeFeature,
            };
          }
          if (snapping) {
            if (Math.abs(p2.x - p1.x) <= 1e-6) {
              const cid = next.nextId++;
              next.constraints[cid] = { id: cid, kind: 'horizontal', refs: [lineId] };
            } else if (Math.abs(p2.z - p1.z) <= 1e-6) {
              const cid = next.nextId++;
              next.constraints[cid] = { id: cid, kind: 'vertical', refs: [lineId] };
            } else if (snapped.inferredRelation === 'PERP' && snapped.inferredRefId) {
              const cid = next.nextId++;
              next.constraints[cid] = {
                id: cid,
                kind: 'perpendicular',
                refs: [snapped.inferredRefId, lineId],
              };
            } else if (snapped.inferredRelation === 'TAN' && snapped.inferredRefId) {
              const cid = next.nextId++;
              next.constraints[cid] = {
                id: cid,
                kind: 'tangent',
                refs: [snapped.inferredRefId, lineId],
              };
            }
          }
          if (!commitSketch(next)) return;
          // SolidWorks behavior: snapping onto an existing contour vertex cleanly closes/finishes the chain
          if (existedAlready && activeTool === 'line') {
            setPendingPoints([]);
          } else {
            setPendingPoints([
              { x: next.points[id2].x, z: next.points[id2].z, pointId: id2 },
            ]);
          }
        } else {
          setPendingPoints(nextPending);
        }
        return;
      }

      if (activeTool === 'rect' || activeTool === 'rect_center') {
        if (nextPending.length === 2) {
          const [raw1, raw2] = nextPending;
          const p1 =
            activeTool === 'rect_center'
              ? {
                  x: Number((2 * raw1.x - raw2.x).toFixed(6)),
                  z: Number((2 * raw1.z - raw2.z).toFixed(6)),
                  pointId: null,
                }
              : raw1;
          const p2 = raw2;
          if (Math.abs(p2.x - p1.x) <= 1e-6 || Math.abs(p2.z - p1.z) <= 1e-6) {
            setStatusMessage('A rectangle needs nonzero width and height.');
            return;
          }
          const next = cloneSketch(sketch);
          const id1 = ensurePointId(next, p1);
          const id2 = ensurePointId(next, { x: p1.x, z: p2.z, pointId: null });
          const id3 = ensurePointId(next, p2);
          const id4 = ensurePointId(next, { x: p2.x, z: p1.z, pointId: null });
          const lTop = next.nextId++;
          const lRight = next.nextId++;
          const lBot = next.nextId++;
          const lLeft = next.nextId++;
          next.lines[lTop] = { id: lTop, kind: 'line', p1: id1, p2: id2, feature: activeFeature };
          next.lines[lRight] = { id: lRight, kind: 'line', p1: id2, p2: id3, feature: activeFeature };
          next.lines[lBot] = { id: lBot, kind: 'line', p1: id3, p2: id4, feature: activeFeature };
          next.lines[lLeft] = { id: lLeft, kind: 'line', p1: id4, p2: id1, feature: activeFeature };
          next.constraints[next.nextId++] = {
            id: next.nextId - 1,
            kind: 'horizontal',
            refs: [lTop],
          };
          next.constraints[next.nextId++] = {
            id: next.nextId - 1,
            kind: 'vertical',
            refs: [lRight],
          };
          next.constraints[next.nextId++] = {
            id: next.nextId - 1,
            kind: 'horizontal',
            refs: [lBot],
          };
          next.constraints[next.nextId++] = {
            id: next.nextId - 1,
            kind: 'vertical',
            refs: [lLeft],
          };
          if (activeTool === 'rect_center') {
            const cId = ensurePointId(next, raw1);
            const d1 = next.nextId++;
            const d2 = next.nextId++;
            next.lines[d1] = { id: d1, kind: 'line', p1: id1, p2: id3, construction: true };
            next.lines[d2] = { id: d2, kind: 'line', p1: id2, p2: id4, construction: true };
            const midC1 = next.nextId++;
            const midC2 = next.nextId++;
            next.constraints[midC1] = { id: midC1, kind: 'midpoint', refs: [cId, d1] };
            next.constraints[midC2] = { id: midC2, kind: 'midpoint', refs: [cId, d2] };
          }
          commitSketch(next);
          setPendingPoints([]);
        } else {
          setPendingPoints(nextPending);
        }
        return;
      }

      if (activeTool === 'circle') {
        if (nextPending.length === 2) {
          const [c, edge] = nextPending;
          if (hypot2(edge.x - c.x, edge.z - c.z) < 0.1) return;
          const next = cloneSketch(sketch);
          const cId = ensurePointId(next, c);
          const eId = ensurePointId(next, edge);
          const arcId = next.nextId++;
          next.arcs[arcId] = {
            id: arcId,
            kind: 'arc',
            centre: cId,
            start: eId,
            end: eId,
            ccw: true,
            feature: activeFeature,
          };
          commitSketch(next);
          setPendingPoints([]);
        } else {
          setPendingPoints(nextPending);
        }
        return;
      }

      if (activeTool === 'arc_centre') {
        if (nextPending.length === 3) {
          const [c, s, ePt] = nextPending;
          const r = hypot2(s.x - c.x, s.z - c.z);
          const reach = hypot2(ePt.x - c.x, ePt.z - c.z);
          if (r < 0.1 || reach < 0.1) return;
          const projEnd = {
            x: Number((c.x + ((ePt.x - c.x) / reach) * r).toFixed(6)),
            z: Number((c.z + ((ePt.z - c.z) / reach) * r).toFixed(6)),
            pointId: null,
          };
          const cross =
            (s.z - c.z) * (projEnd.x - c.x) - (s.x - c.x) * (projEnd.z - c.z);
          const next = cloneSketch(sketch);
          const cId = ensurePointId(next, c);
          const sId = ensurePointId(next, s);
          const eId = ensurePointId(next, projEnd);
          const arcId = next.nextId++;
          next.arcs[arcId] = {
            id: arcId,
            kind: 'arc',
            centre: cId,
            start: sId,
            end: eId,
            ccw: cross >= 0,
            feature: activeFeature,
          };
          commitSketch(next);
          setPendingPoints([]);
        } else {
          setPendingPoints(nextPending);
        }
        return;
      }

      if (activeTool === 'arc_three') {
        if (nextPending.length === 3) {
          const [s, ePt, through] = nextPending;
          const solved = arcFromThreePoints(s, through, ePt);
          if (!solved) {
            setStatusMessage('The three points are collinear — cannot form an arc');
            setPendingPoints(nextPending.slice(0, 2));
            return;
          }
          const next = cloneSketch(sketch);
          const sId = ensurePointId(next, s);
          const eId = ensurePointId(next, ePt);
          const cId = ensurePointId(next, {
            x: Number(solved.centre.x.toFixed(6)),
            z: Number(solved.centre.z.toFixed(6)),
            pointId: null,
          });
          const arcId = next.nextId++;
          next.arcs[arcId] = {
            id: arcId,
            kind: 'arc',
            centre: cId,
            start: sId,
            end: eId,
            ccw: solved.ccw,
            feature: activeFeature,
          };
          commitSketch(next);
          setPendingPoints([]);
        } else {
          setPendingPoints(nextPending);
        }
        return;
      }

      if (activeTool === 'arc_tangent') {
        if (nextPending.length === 2) {
          const [s, ePt] = nextPending;
          const solved = computeTangentArcFromPoint(sketch, s.pointId, s, ePt);
          if (!solved) {
            setStatusMessage(
              'Move cursor out from the tangent direction to form a tangent arc'
            );
            setPendingPoints([s]);
            return;
          }
          const next = cloneSketch(sketch);
          const sId = ensurePointId(next, s);
          const eId = ensurePointId(next, ePt);
          const cId = ensurePointId(next, {
            x: Number(solved.centre.x.toFixed(6)),
            z: Number(solved.centre.z.toFixed(6)),
            pointId: null,
          });
          const arcId = next.nextId++;
          next.arcs[arcId] = {
            id: arcId,
            kind: 'arc',
            centre: cId,
            start: sId,
            end: eId,
            ccw: solved.ccw,
            feature: activeFeature,
          };
          if (solved.connectedPieceId !== null) {
            const cid = next.nextId++;
            next.constraints[cid] = {
              id: cid,
              kind: 'tangent',
              refs: [solved.connectedPieceId, arcId],
            };
          }
          commitSketch(next);
          setPendingPoints([
            { x: next.points[eId].x, z: next.points[eId].z, pointId: eId },
          ]);
        } else {
          setPendingPoints(nextPending);
        }
      }
    },
    [activeTool, activeFeature, pendingPoints, sketch, snapping, commitSketch]
  );

  // Helper to create or update a driving Angle Relation (either Z-axis taper angle or 2-line included angle)
  const createAngleRelation = (
    lineAId: number,
    lineBId: number,
    placeWorld?: { x: number; z: number },
    presetDeg?: number
  ) => {
    const refs: [number, number] =
      lineAId === AXIS_LINE_ID
        ? [AXIS_LINE_ID, lineBId]
        : lineBId === AXIS_LINE_ID
        ? [AXIS_LINE_ID, lineAId]
        : [lineAId, lineBId];

    const openAngleModal = (c: SketchConstraint) => {
      if (c.value === undefined) return;
      setEditingConstraintId(c.id);
      setEditingValueStr(String(c.value));
    };

    const next = cloneSketch(sketch);
    const existing = Object.values(next.constraints).find(
      (c) =>
        c.kind === 'angle' &&
        c.refs.length === 2 &&
        ((c.refs[0] === refs[0] && c.refs[1] === refs[1]) ||
          (c.refs[0] === refs[1] && c.refs[1] === refs[0]))
    );

    if (existing) {
      if (placeWorld) {
        existing.offsetZ = Number(placeWorld.z.toFixed(6));
        existing.offsetX = Number(placeWorld.x.toFixed(6));
        existing.userMoved = true;
      }
      if (presetDeg !== undefined) {
        existing.value = Number(presetDeg.toFixed(2));
        existing.driven = false;
        commitSketch(next);
        setStatusMessage(`Updated Angle Relation to ${presetDeg}°`);
      } else {
        commitSketch(next);
        openAngleModal(existing);
      }
      return;
    }

    const geom = resolveAngleGeometry(next, refs, placeWorld);
    if (!geom) {
      setStatusMessage('Select non-zero length line(s) to add an Angle Relation');
      return;
    }

    let bisZ = geom.rAz + geom.rBz;
    let bisX = geom.rAx + geom.rBx;
    const bisLen = hypot2(bisX, bisZ);
    if (bisLen > 1e-4) {
      bisZ /= bisLen;
      bisX /= bisLen;
    } else {
      bisZ = -geom.rAx;
      bisX = geom.rAz;
    }
    const defaultDist = Math.max(5.5, Math.min(13, geom.lenB * 0.55));
    const oz = placeWorld ? placeWorld.z : geom.iz + bisZ * defaultDist;
    const ox = placeWorld ? placeWorld.x : geom.ix + bisX * defaultDist;
    const targetVal = presetDeg !== undefined ? presetDeg : geom.deg;

    const cid = next.nextId++;
    next.constraints[cid] = {
      id: cid,
      kind: 'angle',
      refs,
      value: Number(targetVal.toFixed(2)),
      offsetZ: Number(oz.toFixed(6)),
      offsetX: Number(ox.toFixed(6)),
      userMoved: Boolean(placeWorld),
      driven: false,
    };
    commitSketch(next);
    setStatusMessage(
      refs[0] === AXIS_LINE_ID
        ? `Added Taper Angle Relation (∠${targetVal.toFixed(1)}° to Z-axis)`
        : `Added 2-Line Angle Relation (∠${targetVal.toFixed(1)}°)`
    );
    if (presetDeg === undefined && autoEditNewDim) {
      openAngleModal(next.constraints[cid]);
    }
  };

  // Handle Toolbox Button Clicks
  const handleToolboxClick = (
    id: string,
    group: 'tool' | 'relation' | 'modify' | 'general'
  ) => {
    setStatusMessage('');
    if (group === 'general') {
      if (id === 'import') onOpenImportDxf?.();
      else if (id === 'export') onExportDxf?.();
      else if (id === 'undo') handleUndo();
      else if (id === 'redo') handleRedo();
      else if (id === 'snap') setSnapping((v) => !v);
      else if (id === 'show_relations') setShowRelations((v) => !v);
      else if (id === 'show_dimensions') setShowDimensions((v) => !v);
      return;
    }

    if (group === 'tool') {
      const nextTool = activeTool === id ? 'select' : (id as SketchToolName);
      setActiveTool(nextTool);
      setArmedAction(null);
      setPendingPoints([]);
      setDimPicks([]);
      setActionPicks([]);
      setMeasurePoints([]);
      return;
    }

    if (group === 'modify') {
      if ((id === 'id_feature' || id === 'od_feature') && selectedPieces.size > 0) {
        const targetFeature: 'OD' | 'ID' = id === 'id_feature' ? 'ID' : 'OD';
        const next = cloneSketch(sketch);
        for (const pid of selectedPieces) {
          if (next.lines[pid]) {
            next.lines[pid].feature = targetFeature;
          } else if (next.arcs[pid]) {
            next.arcs[pid].feature = targetFeature;
          }
        }
        commitSketch(next);
        setStatusMessage(
          `Marked ${selectedPieces.size} contour segment(s) as ${targetFeature === 'ID' ? 'ID Bore Feature' : 'OD Contour'}`
        );
        return;
      }
      if ((id === 'construction' || id === 'centre') && selectedPieces.size > 0) {
        const next = cloneSketch(sketch);
        for (const pid of selectedPieces) {
          if (next.lines[pid]) {
            if (id === 'construction') {
              next.lines[pid].construction = !next.lines[pid].construction;
            } else {
              next.lines[pid].centre = !next.lines[pid].centre;
            }
          } else if (next.arcs[pid] && id === 'construction') {
            next.arcs[pid].construction = !next.arcs[pid].construction;
          }
        }
        commitSketch(next);
        return;
      }
      if (id === 'fillet' || id === 'chamfer') {
        const cornerVal = id === 'fillet' ? filletRadiusInput : chamferSizeInput;
        if (selectedPoints.size === 1) {
          const ptId = Array.from(selectedPoints)[0];
          const createdId = applyCornerAtPoint(
            ptId,
            id,
            cornerVal,
            id === 'fillet' && filletReverseInput
          );
          if (createdId !== null) {
            setSelectedPoints(new Set());
            setSelectedPieces(new Set([createdId]));
            return;
          }
        }
        if (selectedPieces.size === 2 && selectedPoints.size === 0) {
          const [idA, idB] = Array.from(selectedPieces);
          const lA = sketch.lines[idA];
          const lB = sketch.lines[idB];
          if (lA && lB) {
            const sharedPt =
              lA.p1 === lB.p1 || lA.p1 === lB.p2
                ? lA.p1
                : lA.p2 === lB.p1 || lA.p2 === lB.p2
                ? lA.p2
                : null;
            if (sharedPt !== null) {
              const createdId = applyCornerAtPoint(
                sharedPt,
                id,
                cornerVal,
                id === 'fillet' && filletReverseInput
              );
              if (createdId !== null) {
                setSelectedPieces(new Set([createdId]));
                return;
              }
            }
          }
        }
      }
    }

    if (group === 'relation') {
      if (id === 'angle_rel') {
        if (selectedPieces.size === 1 && selectedPoints.size === 0) {
          const pid = Array.from(selectedPieces)[0];
          if (sketch.lines[pid]) {
            createAngleRelation(AXIS_LINE_ID, pid);
            return;
          }
        }
        if (selectedPieces.size === 2 && selectedPoints.size === 0) {
          const [pA, pB] = Array.from(selectedPieces);
          if (sketch.lines[pA] && sketch.lines[pB]) {
            createAngleRelation(pA, pB);
            return;
          }
        }
      }
      if ((id === 'horizontal' || id === 'vertical') && selectedPieces.size === 1) {
        const pid = Array.from(selectedPieces)[0];
        if (sketch.lines[pid]) {
          const next = cloneSketch(sketch);
          const cid = next.nextId++;
          next.constraints[cid] = {
            id: cid,
            kind: id as ConstraintType,
            refs: [pid],
          };
          commitSketch(next);
          return;
        }
      }
      if ((id === 'horizontal' || id === 'vertical') && selectedPoints.size === 2) {
        const pts = Array.from(selectedPoints);
        const next = cloneSketch(sketch);
        const cid = next.nextId++;
        next.constraints[cid] = {
          id: cid,
          kind: id as ConstraintType,
          refs: pts,
        };
        commitSketch(next);
        return;
      }
      if (id === 'fixed' && selectedPoints.size > 0) {
        const next = cloneSketch(sketch);
        for (const ptId of selectedPoints) {
          const cid = next.nextId++;
          next.constraints[cid] = { id: cid, kind: 'fixed', refs: [ptId] };
        }
        commitSketch(next);
        return;
      }
      if (id === 'join' && selectedPoints.size === 2) {
        const [keepId, dropId] = Array.from(selectedPoints);
        if (keepId > 0 && dropId > 0) {
          const next = cloneSketch(sketch);
          for (const ln of Object.values(next.lines)) {
            if (ln.p1 === dropId) ln.p1 = keepId;
            if (ln.p2 === dropId) ln.p2 = keepId;
          }
          for (const arc of Object.values(next.arcs)) {
            if (arc.start === dropId) arc.start = keepId;
            if (arc.end === dropId) arc.end = keepId;
            if (arc.centre === dropId) arc.centre = keepId;
          }
          delete next.points[dropId];
          setSelectedPoints(new Set([keepId]));
          commitSketch(next);
          return;
        }
      }
      if (
        (id === 'parallel' ||
          id === 'perpendicular' ||
          id === 'collinear' ||
          id === 'equal' ||
          id === 'tangent') &&
        selectedPieces.size === 2 &&
        selectedPoints.size === 0
      ) {
        const [pA, pB] = Array.from(selectedPieces);
        const next = cloneSketch(sketch);
        const cid = next.nextId++;
        next.constraints[cid] = {
          id: cid,
          kind: id as ConstraintType,
          refs: [pA, pB],
        };
        commitSketch(next);
        setStatusMessage(`Added ${id} relation`);
        return;
      }
      if (
        (id === 'midpoint' || id === 'point_on') &&
        selectedPoints.size === 1 &&
        selectedPieces.size === 1
      ) {
        const ptId = Array.from(selectedPoints)[0];
        const pcId = Array.from(selectedPieces)[0];
        const next = cloneSketch(sketch);
        const cid = next.nextId++;
        next.constraints[cid] = {
          id: cid,
          kind: id as ConstraintType,
          refs: [ptId, pcId],
        };
        commitSketch(next);
        setStatusMessage(`Added ${id === 'midpoint' ? 'Midpoint' : 'Coincident on curve'} relation`);
        return;
      }
    }

    if (armedAction === id) {
      setArmedAction(null);
      setActionPicks([]);
    } else {
      setActiveTool('select');
      setArmedAction(id);
      setActionPicks([]);
      setPendingPoints([]);
      setDimPicks([]);
    }
  };

  // Keyboard shortcuts (Esc, Delete, S Shortcut Bar, Shift Ortho/45°, Spacebar Pan, SolidWorks L/A/R/C/D/T/E/F, Tab CAD Input, Ctrl+Z, Ctrl+Y)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        setShiftPressed(true);
      }
      if (e.key === 'Alt') {
        setAltPressed(true);
      }
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA' ||
        document.activeElement?.tagName === 'SELECT'
      ) {
        if (e.key === 'Escape') {
          (document.activeElement as HTMLElement).blur();
        }
        return;
      }
      if (e.code === 'Space') {
        setSpacePressed(true);
        return;
      }
      if (e.key === 'Tab' && (cadDiaInputRef.current || cadLenInputRef.current)) {
        e.preventDefault();
        if (pendingPoints.length > 0 && cadLenInputRef.current) {
          cadLenInputRef.current.focus();
          cadLenInputRef.current.select();
        } else if (cadDiaInputRef.current) {
          cadDiaInputRef.current.focus();
          cadDiaInputRef.current.select();
        }
        return;
      }
      const lower = e.key.toLowerCase();
      if (transformOpen || editingConstraintId !== null || editingCornerId !== null || profileBuilderOpen) return;
      if (e.key === 'Escape') {
        if (dragState) {
          if ('snapshot' in dragState) setSketch(dragState.snapshot);
          setDragState(null);
        } else if (shortcutMenuPos) {
          setShortcutMenuPos(null);
        } else if (
          pendingPoints.length > 0 ||
          dimPicks.length > 0 ||
          actionPicks.length > 0 ||
          measurePoints.length > 0
        ) {
          setPendingPoints([]);
          setDimPicks([]);
          setActionPicks([]);
          setMeasurePoints([]);
        } else if (activeTool !== 'select' || armedAction) {
          setActiveTool('select');
          setArmedAction(null);
        } else if (chainPickTarget && onCancelChainPick) {
          onCancelChainPick();
        }
      } else if (
        e.key === 'Enter' &&
        chainPickTarget &&
        onApplyChainPick &&
        chainPickEval &&
        chainPickEval.orderedVertices.length >= 2 &&
        activeTool === 'select' &&
        !armedAction
      ) {
        e.preventDefault();
        onApplyChainPick(
          chainPickTarget.opId,
          chainPickEval.orderedVertices,
          Array.from(chainPickIds),
          chainReversed
        );
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!chainPickTarget || activeTool !== 'select') {
          handleDeleteSelected();
        }
      } else if (lower === 's' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setShortcutMenuPos((prev) =>
          prev
            ? null
            : {
                x: Math.max(14, Math.min(viewWidth - 206, lastMousePx.x - 24)),
                y: Math.max(14, Math.min(viewHeight - 178, lastMousePx.y - 24)),
              }
        );
      } else if (lower === 'f' && !e.ctrlKey && !e.metaKey) {
        fitViewToModel(sketch, viewWidth, viewHeight);
      } else if (lower === 'a' && !e.ctrlKey && !e.metaKey) {
        // SolidWorks: pressing 'A' while sketching a line transitions seamlessly to Tangent Arc!
        setShortcutMenuPos(null);
        setArmedAction(null);
        setDimPicks([]);
        if ((activeTool === 'line' || activeTool === 'centerline') && pendingPoints.length > 0) {
          const tip = pendingPoints[pendingPoints.length - 1];
          setActiveTool('arc_tangent');
          setPendingPoints([tip]);
        } else {
          setActiveTool('arc_tangent');
          setPendingPoints([]);
        }
      } else if (lower === 'l' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        setArmedAction(null);
        setDimPicks([]);
        if (activeTool === 'arc_tangent' && pendingPoints.length > 0) {
          const tip = pendingPoints[pendingPoints.length - 1];
          setActiveTool('line');
          setPendingPoints([tip]);
        } else {
          setActiveTool('line');
          setPendingPoints([]);
        }
      } else if (lower === 'd' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        setActiveTool('dimension');
        setArmedAction(null);
        setPendingPoints([]);
        setDimPicks([]);
        setActionPicks([]);
      } else if (lower === 'm' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        setActiveTool('measure');
        setArmedAction(null);
        setPendingPoints([]);
        setDimPicks([]);
        setActionPicks([]);
        setMeasurePoints([]);
      } else if (lower === 'r' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        setActiveTool('rect');
        setArmedAction(null);
        setPendingPoints([]);
      } else if (lower === 'c' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        setActiveTool('circle');
        setArmedAction(null);
        setPendingPoints([]);
      } else if (lower === 't' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        setActiveTool('trim');
        setArmedAction(null);
        setPendingPoints([]);
      } else if (lower === 'e' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        setActiveTool('extend');
        setArmedAction(null);
        setPendingPoints([]);
      } else if (lower === 'g' && !e.ctrlKey && !e.metaKey) {
        setShortcutMenuPos(null);
        handleToolboxClick('angle_rel', 'relation');
      } else if ((e.ctrlKey || e.metaKey) && lower === 'c') {
        e.preventDefault(); copySelection();
      } else if ((e.ctrlKey || e.metaKey) && lower === 'v') {
        e.preventDefault(); openTransform(true, true);
      } else if ((e.ctrlKey || e.metaKey) && lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (lower === 'y' || (lower === 'z' && e.shiftKey))) {
        e.preventDefault();
        handleRedo();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
      if (e.key === 'Shift') setShiftPressed(false);
      if (e.key === 'Alt') setAltPressed(false);
    };
    const onBlur = () => {
      setSpacePressed(false);
      setShiftPressed(false);
      setAltPressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  });

  // Non-passive Wheel listener for true CAD Zoom-toward-cursor
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { sx, sy } = getSvgCoordsFromClient(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      const { scale: prevScale, originX: prevOrigX, originY: prevOrigY } = sketchViewRef.current;
      const nextScale = Math.max(
        0.5,
        Math.min(2000, Number((prevScale * factor).toFixed(6)))
      );
      const wz = (sx - prevOrigX) / prevScale;
      const wx = (prevOrigY - sy) / prevScale;
      const nextOrig = {
        x: sx - wz * nextScale,
        y: sy + wx * nextScale,
      };
      sketchViewRef.current = { scale: nextScale, originX: nextOrig.x, originY: nextOrig.y };
      setScale(nextScale);
      setOriginPx(nextOrig);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [getSvgCoordsFromClient]);

  // Zoom helpers for buttons
  const zoomAtCenter = (factor: number) => {
    const cx = viewWidth * 0.5;
    const cy = viewHeight * 0.5;
    const wz = (cx - originPx.x) / scale;
    const wx = (originPx.y - cy) / scale;
    const nextScale = Math.max(0.5, Math.min(2000, Number((scale * factor).toFixed(6))));
    setScale(nextScale);
    setOriginPx({
      x: cx - wz * nextScale,
      y: cy + wx * nextScale,
    });
  };

  const zoomToSelection = () => {
    const pts: Array<{ x: number; z: number }> = [];
    selectedPoints.forEach((pid) => {
      if (sketch.points[pid]) pts.push(sketch.points[pid]);
    });
    selectedPieces.forEach((id) => {
      const ln = sketch.lines[id];
      if (ln) {
        if (sketch.points[ln.p1]) pts.push(sketch.points[ln.p1]);
        if (sketch.points[ln.p2]) pts.push(sketch.points[ln.p2]);
      }
      const arc = sketch.arcs[id];
      if (arc) {
        if (sketch.points[arc.start]) pts.push(sketch.points[arc.start]);
        if (sketch.points[arc.end]) pts.push(sketch.points[arc.end]);
        if (sketch.points[arc.centre]) pts.push(sketch.points[arc.centre]);
      }
    });
    if (pts.length === 0) {
      fitViewToModel(sketch, viewWidth, viewHeight);
      return;
    }
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const p of pts) {
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
    }
    const spanZ = Math.max(12, (maxZ - minZ) * 1.6);
    const spanX = Math.max(10, (maxX - minX) * 1.6);
    const nextScale = Math.max(
      1.0,
      Math.min(80, Number(Math.min((viewWidth * 0.75) / spanZ, (viewHeight * 0.75) / spanX).toFixed(2)))
    );
    const midZ = (minZ + maxZ) * 0.5;
    const midX = (minX + maxX) * 0.5;
    setScale(nextScale);
    setOriginPx({
      x: Math.round(viewWidth * 0.5 - midZ * nextScale),
      y: Math.round(viewHeight * 0.5 + midX * nextScale),
    });
  };

  // Helper to collect points for moving selection
  const collectMoveablePoints = useCallback(
    (pts: Set<number>, pcs: Set<number>): number[] => {
      const fixedIds = new Set<number>();
      for (const c of Object.values(sketch.constraints)) {
        if (c.kind === 'fixed') {
          c.refs.forEach((r) => fixedIds.add(r));
        }
      }
      const out = new Set<number>();
      pts.forEach((id) => {
        if (id > 0 && sketch.points[id] && !fixedIds.has(id)) out.add(id);
      });
      pcs.forEach((pid) => {
        const ln = sketch.lines[pid];
        if (ln) {
          if (!fixedIds.has(ln.p1) && sketch.points[ln.p1]) out.add(ln.p1);
          if (!fixedIds.has(ln.p2) && sketch.points[ln.p2]) out.add(ln.p2);
        }
        const arc = sketch.arcs[pid];
        if (arc) {
          if (!fixedIds.has(arc.centre) && sketch.points[arc.centre]) out.add(arc.centre);
          if (!fixedIds.has(arc.start) && sketch.points[arc.start]) out.add(arc.start);
          if (!fixedIds.has(arc.end) && sketch.points[arc.end]) out.add(arc.end);
        }
      });
      return Array.from(out);
    },
    [sketch.constraints, sketch.points, sketch.lines, sketch.arcs]
  );

  // Canvas Mouse Down
  const handleCanvasMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    if (shortcutMenuPos) {
      setShortcutMenuPos(null);
    }
    const { world } = getSvgCoordsFromClient(e.clientX, e.clientY);

    // Middle button, Alt+Left, Space+Left, or Pan tool -> Pan View
    if (
      e.button === 1 ||
      (e.button === 0 && (e.altKey || spacePressed || activeTool === 'pan'))
    ) {
      e.preventDefault();
      setDragState({
        mode: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: originPx.x,
        origY: originPx.y,
      });
      return;
    }

    // Right click -> Cancel current chain or clear picks, or pan if idle
    if (e.button === 2) {
      e.preventDefault();
      if (
        pendingPoints.length > 0 ||
        dimPicks.length > 0 ||
        actionPicks.length > 0 ||
        measurePoints.length > 0
      ) {
        setPendingPoints([]);
        setDimPicks([]);
        setActionPicks([]);
        setMeasurePoints([]);
      } else if (activeTool !== 'select' || armedAction) {
        setActiveTool('select');
        setArmedAction(null);
      } else {
        setDragState({
          mode: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          origX: originPx.x,
          origY: originPx.y,
        });
      }
      return;
    }

    if (e.button !== 0) return;

    // 0. Zoom Window (Box Zoom) Tool
    if (activeTool === 'zoom_box') {
      setDragState({
        mode: 'zoom_box',
        startWorld: world,
        curWorld: world,
      });
      return;
    }

    // 1. Armed Action Tool (Relations & Modify)
    if (armedAction) {
      const hitPt = pickPointAt(world.x, world.z);
      const hitPc = pickPieceAt(world.x, world.z);

      if (armedAction === 'fillet' || armedAction === 'chamfer') {
        const cornerVal = armedAction === 'fillet' ? filletRadiusInput : chamferSizeInput;
        const effectiveRev =
          armedAction === 'fillet' ? filletReverseInput !== Boolean(e.altKey) : false;
        if (hitPt !== null && hitPt > 0) {
          setActionPicks([]);
          applyCornerAtPoint(hitPt, armedAction, cornerVal, effectiveRev);
        } else if (
          armedAction === 'fillet' &&
          hitPc &&
          hitPc.kind === 'arc' &&
          sketch.arcs[hitPc.id] &&
          sketch.arcs[hitPc.id].start !== sketch.arcs[hitPc.id].end
        ) {
          setActionPicks([]);
          handleReverseArcs([hitPc.id]);
        } else if (hitPc && hitPc.kind === 'line' && hitPc.id > 0 && sketch.lines[hitPc.id]) {
          if (actionPicks.length === 1 && actionPicks[0].kind === 'line' && actionPicks[0].id !== hitPc.id) {
            const lA = sketch.lines[actionPicks[0].id];
            const lB = sketch.lines[hitPc.id];
            const sharedPt =
              lA && lB
                ? lA.p1 === lB.p1 || lA.p1 === lB.p2
                  ? lA.p1
                  : lA.p2 === lB.p1 || lA.p2 === lB.p2
                  ? lA.p2
                  : null
                : null;
            setActionPicks([]);
            if (sharedPt !== null) {
              applyCornerAtPoint(sharedPt, armedAction, cornerVal, effectiveRev);
            } else {
              setStatusMessage('Those two lines do not share a corner vertex');
            }
          } else {
            setActionPicks([hitPc]);
            setStatusMessage(
              `Line #${hitPc.id} picked — click the meeting line to apply ${
                armedAction === 'fillet' ? 'fillet' : 'chamfer'
              }`
            );
          }
        } else {
          setActionPicks([]);
          setStatusMessage(
            armedAction === 'fillet'
              ? 'Click a corner vertex (or 2 meeting lines) to fillet, or click an existing fillet arc to reverse it'
              : 'Click a corner point where two straight lines meet'
          );
        }
        return;
      }

      if (armedAction === 'offset') {
        if (selectedPieces.size > 0) {
          if (applyOffsetEntities(Array.from(selectedPieces), world, offsetDistInput)) {
            setArmedAction(null);
          }
        } else if (hitPc && hitPc.id > 0) {
          applyOffsetEntities([hitPc.id], world, offsetDistInput);
        } else {
          setStatusMessage('Click a contour line/arc on the side to offset inward or outward');
        }
        return;
      }

      if (armedAction === 'jaw_stop' && isJawMode && jawProfile && onUpdateJawProfile) {
        let stopZ = world.z;
        if (hitPt !== null && hitPt > 0 && sketch.points[hitPt]) {
          stopZ = sketch.points[hitPt].z;
        } else if (hitPc && hitPc.kind === 'line' && sketch.lines[hitPc.id]) {
          const ln = sketch.lines[hitPc.id];
          const p1 = sketch.points[ln.p1];
          const p2 = sketch.points[ln.p2];
          if (p1 && p2) {
            stopZ = Math.abs(p1.z - p2.z) < 0.25 ? p1.z : world.z;
          }
        }
        const pts = Object.values(sketch.points);
        const maxZ =
          pts.length > 0 ? pts.reduce((m, p) => Math.max(m, p.z), -Infinity) : -stock.stickout;
        const jawLen = jawProfile.jawLengthMm || 35;
        const nextOffset = Math.max(0, Math.min(jawLen, Number((maxZ - stopZ).toFixed(6))));
        onUpdateJawProfile({
          ...jawProfile,
          shoulderOffsetFromNoseMm: nextOffset,
        });
        setArmedAction(null);
        setStatusMessage(
          `Workpiece stop shoulder set to -${toDisplayLen(nextOffset, units).toFixed(dimDecimals)} ${uLabel} from jaw nose`
        );
        return;
      }

      if (armedAction === 'id_feature' || armedAction === 'od_feature') {
        if (hitPc && hitPc.id > 0) {
          const targetFeature: 'OD' | 'ID' = armedAction === 'id_feature' ? 'ID' : 'OD';
          const next = cloneSketch(sketch);
          if (next.lines[hitPc.id]) {
            next.lines[hitPc.id].feature = targetFeature;
          } else if (next.arcs[hitPc.id]) {
            next.arcs[hitPc.id].feature = targetFeature;
          }
          commitSketch(next);
          setStatusMessage(
            `Marked segment as ${targetFeature === 'ID' ? 'ID Bore Feature' : 'OD Contour'}`
          );
        }
        return;
      }

      if (armedAction === 'construction' || armedAction === 'centre') {
        if (hitPc && hitPc.id > 0) {
          const next = cloneSketch(sketch);
          if (next.lines[hitPc.id]) {
            if (armedAction === 'construction') {
              next.lines[hitPc.id].construction = !next.lines[hitPc.id].construction;
            } else {
              next.lines[hitPc.id].centre = !next.lines[hitPc.id].centre;
            }
          } else if (next.arcs[hitPc.id] && armedAction === 'construction') {
            next.arcs[hitPc.id].construction = !next.arcs[hitPc.id].construction;
          }
          commitSketch(next);
        }
        return;
      }

      if (armedAction === 'fixed') {
        if (hitPt !== null && hitPt > 0) {
          const next = cloneSketch(sketch);
          const cid = next.nextId++;
          next.constraints[cid] = { id: cid, kind: 'fixed', refs: [hitPt] };
          commitSketch(next);
        }
        return;
      }

      if (armedAction === 'horizontal' || armedAction === 'vertical') {
        if (hitPt !== null) {
          const nextPicks = [...actionPicks, { kind: 'point' as const, id: hitPt }];
          if (nextPicks.length === 2) {
            const next = cloneSketch(sketch);
            const cid = next.nextId++;
            next.constraints[cid] = {
              id: cid,
              kind: armedAction as ConstraintType,
              refs: [nextPicks[0].id, nextPicks[1].id],
            };
            commitSketch(next);
            setActionPicks([]);
          } else {
            setActionPicks(nextPicks);
          }
        } else if (hitPc && hitPc.kind === 'line' && hitPc.id > 0) {
          const next = cloneSketch(sketch);
          const cid = next.nextId++;
          next.constraints[cid] = {
            id: cid,
            kind: armedAction as ConstraintType,
            refs: [hitPc.id],
          };
          commitSketch(next);
          setActionPicks([]);
        }
        return;
      }

      if (armedAction === 'join') {
        if (hitPt !== null && hitPt > 0) {
          const nextPicks = [...actionPicks, { kind: 'point' as const, id: hitPt }];
          if (nextPicks.length === 2 && nextPicks[0].id !== nextPicks[1].id) {
            const keepId = nextPicks[0].id;
            const dropId = nextPicks[1].id;
            const next = cloneSketch(sketch);
            for (const ln of Object.values(next.lines)) {
              if (ln.p1 === dropId) ln.p1 = keepId;
              if (ln.p2 === dropId) ln.p2 = keepId;
            }
            for (const arc of Object.values(next.arcs)) {
              if (arc.start === dropId) arc.start = keepId;
              if (arc.end === dropId) arc.end = keepId;
              if (arc.centre === dropId) arc.centre = keepId;
            }
            delete next.points[dropId];
            commitSketch(next);
            setActionPicks([]);
          } else {
            setActionPicks(nextPicks);
          }
        }
        return;
      }

      if (armedAction === 'angle_rel') {
        if (actionPicks.length === 0) {
          if (hitPc && hitPc.kind === 'line') {
            setActionPicks([hitPc]);
            setStatusMessage(
              hitPc.id === AXIS_LINE_ID
                ? 'Angle Relation: now click a sketch line to lock its taper angle to the Spindle Z-Axis'
                : 'Angle Relation: click a 2nd line, click the Spindle Z-Axis, or click empty space to lock taper angle to Z-Axis'
            );
          } else {
            setStatusMessage('Angle Relation: click a line first');
          }
          return;
        }
        const p0 = actionPicks[0];
        if (p0.kind === 'line') {
          if (hitPc && hitPc.kind === 'line' && hitPc.id !== p0.id) {
            createAngleRelation(p0.id, hitPc.id, world);
            setActionPicks([]);
            return;
          }
          if (p0.id > 0 && ((!hitPc && hitPt === null) || (hitPc && hitPc.id === p0.id))) {
            createAngleRelation(AXIS_LINE_ID, p0.id, world);
            setActionPicks([]);
            return;
          }
        }
        setActionPicks([]);
        return;
      }

      if (
        armedAction === 'parallel' ||
        armedAction === 'perpendicular' ||
        armedAction === 'collinear' ||
        armedAction === 'equal' ||
        armedAction === 'tangent'
      ) {
        if (hitPc && hitPc.id > 0) {
          const nextPicks = [...actionPicks, hitPc];
          if (nextPicks.length === 2 && nextPicks[0].id !== nextPicks[1].id) {
            const next = cloneSketch(sketch);
            const cid = next.nextId++;
            next.constraints[cid] = {
              id: cid,
              kind: armedAction as ConstraintType,
              refs: [nextPicks[0].id, nextPicks[1].id],
            };
            commitSketch(next);
            setActionPicks([]);
          } else {
            setActionPicks(nextPicks);
          }
        }
        return;
      }

      if (armedAction === 'midpoint' || armedAction === 'point_on') {
        const picked =
          hitPt !== null
            ? { kind: 'point' as const, id: hitPt }
            : hitPc && hitPc.id > 0
            ? hitPc
            : null;
        if (picked) {
          const nextPicks = [...actionPicks, picked];
          if (nextPicks.length === 2) {
            const ptPick = nextPicks.find((p) => p.kind === 'point');
            const pcPick = nextPicks.find((p) => p.kind !== 'point');
            if (ptPick && pcPick) {
              const next = cloneSketch(sketch);
              const cid = next.nextId++;
              next.constraints[cid] = {
                id: cid,
                kind: armedAction as ConstraintType,
                refs: [ptPick.id, pcPick.id],
              };
              commitSketch(next);
            }
            setActionPicks([]);
          } else {
            setActionPicks(nextPicks);
          }
        }
        return;
      }
    }

    // 2. Trim Tool (Click or Swipe-Trim)
    if (activeTool === 'trim') {
      const snapCopy = cloneSketch(sketch);
      const hitPc = pickPieceAt(world.x, world.z);
      if (hitPc && hitPc.id > 0) {
        trimPieceAt(hitPc.id, world);
      }
      setDragState({
        mode: 'swipe',
        trail: [world],
        snapshot: snapCopy,
      });
      return;
    }

    // 2b. Extend Entities Tool
    if (activeTool === 'extend') {
      const hitPc = pickPieceAt(world.x, world.z);
      if (hitPc && hitPc.kind === 'line' && hitPc.id > 0) {
        extendPieceAt(hitPc.id, world);
      } else {
        setStatusMessage('Click near the end of a line to extend it to the nearest boundary');
      }
      return;
    }

    // 3. Mirror Tool
    if (activeTool === 'mirror') {
      const hitPc = pickPieceAt(world.x, world.z);
      if (!hitPc || hitPc.kind !== 'line') {
        setStatusMessage(
          'Click a line or the spindle axis to mirror the selected pieces about'
        );
        return;
      }
      if (selectedPieces.size === 0) {
        setStatusMessage('Select one or more pieces first, then use Mirror');
        return;
      }
      const next = cloneSketch(sketch);
      const newSelected = new Set<number>();

      const mirrorPt = (pt: SketchPoint): number => {
        let mx = pt.x;
        let mz = pt.z;
        if (hitPc.id === AXIS_LINE_ID) {
          mx = -pt.x;
        } else {
          const axisLn = next.lines[hitPc.id];
          const a1 = next.points[axisLn.p1];
          const a2 = next.points[axisLn.p2];
          if (a1 && a2) {
            const dx = a2.x - a1.x;
            const dz = a2.z - a1.z;
            const lenSq = dx * dx + dz * dz;
            if (lenSq > 1e-6) {
              const t = ((pt.x - a1.x) * dx + (pt.z - a1.z) * dz) / lenSq;
              const projX = a1.x + t * dx;
              const projZ = a1.z + t * dz;
              mx = 2 * projX - pt.x;
              mz = 2 * projZ - pt.z;
            }
          }
        }
        const nid = next.nextId++;
        next.points[nid] = {
          id: nid,
          x: Number(mx.toFixed(6)),
          z: Number(mz.toFixed(6)),
        };
        return nid;
      };

      const ptMap = new Map<number, number>();
      const getMirroredPt = (id: number) => {
        if (!ptMap.has(id)) ptMap.set(id, mirrorPt(next.points[id]));
        return ptMap.get(id)!;
      };

      for (const pid of selectedPieces) {
        if (pid === hitPc.id) continue;
        if (next.lines[pid]) {
          const ln = next.lines[pid];
          const nid = next.nextId++;
          next.lines[nid] = {
            ...ln,
            id: nid,
            p1: getMirroredPt(ln.p1),
            p2: getMirroredPt(ln.p2),
          };
          newSelected.add(nid);
        } else if (next.arcs[pid]) {
          const arc = next.arcs[pid];
          const nid = next.nextId++;
          next.arcs[nid] = {
            ...arc,
            id: nid,
            centre: getMirroredPt(arc.centre),
            start: getMirroredPt(arc.start),
            end: getMirroredPt(arc.end),
            ccw: !arc.ccw,
          };
          newSelected.add(nid);
        }
      }
      setSelectedPieces(newSelected);
      setActiveTool('select');
      commitSketch(next);
      return;
    }

    // 4. Dimension Tool
    if (activeTool === 'dimension') {
      const hitPt = pickPointAt(world.x, world.z);
      const hitPc = pickPieceAt(world.x, world.z);

      if (dimPicks.length === 1 && hitPt === null && hitPc === null) {
        const p0 = dimPicks[0];
        if (p0.kind === 'line' && sketch.lines[p0.id]) {
          const ln = sketch.lines[p0.id];
          const pA = sketch.points[ln.p1];
          const pB = sketch.points[ln.p2];
          if (pA && pB) {
            const next = cloneSketch(sketch);
            const cid = next.nextId++;
            const minX = Math.min(pA.x, pB.x);
            const maxX = Math.max(pA.x, pB.x);
            const minZ = Math.min(pA.z, pB.z);
            const maxZ = Math.max(pA.z, pB.z);
            let kind: ConstraintType = 'distance';
            let val = hypot2(pB.x - pA.x, pB.z - pA.z);
            if (world.x > maxX + 2 || world.x < minX - 2) {
              kind = 'distance_z';
              val = Math.abs(pB.z - pA.z);
            } else if (world.z > maxZ + 2 || world.z < minZ - 2) {
              kind = 'distance_x';
              val = Math.abs(pB.x - pA.x);
            }
            next.constraints[cid] = {
              id: cid,
              kind,
              refs: [ln.p1, ln.p2],
              value: Number(val.toFixed(6)),
              offsetZ: world.z,
              offsetX: world.x,
              userMoved: true,
            };
            commitSketch(next);
            setDimPicks([]);
            if (autoEditNewDim) openConstraintValueEditor(next.constraints[cid]);
            return;
          }
        } else if (p0.kind === 'arc' && sketch.arcs[p0.id]) {
          const arc = sketch.arcs[p0.id];
          const c = sketch.points[arc.centre];
          const p1 = sketch.points[arc.start];
          if (c && p1) {
            const next = cloneSketch(sketch);
            const cid = next.nextId++;
            const r = hypot2(p1.x - c.x, p1.z - c.z);
            next.constraints[cid] = {
              id: cid,
              kind: 'radius',
              refs: [arc.id],
              value: Number(r.toFixed(6)),
              offsetZ: world.z,
              offsetX: world.x,
              userMoved: true,
            };
            commitSketch(next);
            setDimPicks([]);
            if (autoEditNewDim) openConstraintValueEditor(next.constraints[cid]);
            return;
          }
        }
      }

      if (hitPt !== null) {
        const nextPicks = [...dimPicks, { kind: 'point' as const, id: hitPt }];
        if (nextPicks.length === 2 && nextPicks[0].kind === 'point') {
          const idA = nextPicks[0].id;
          const idB = nextPicks[1].id;
          const pA = idA === ORIGIN_ID ? { x: 0, z: 0 } : sketch.points[idA];
          const pB = idB === ORIGIN_ID ? { x: 0, z: 0 } : sketch.points[idB];
          if (pA && pB) {
            const next = cloneSketch(sketch);
            const cid = next.nextId++;
            const dz = Math.abs(pB.z - pA.z);
            const dx = Math.abs(pB.x - pA.x);
            const kind: ConstraintType = dz >= dx ? 'distance_z' : 'distance_x';
            const val = kind === 'distance_z' ? dz : dx;
            next.constraints[cid] = {
              id: cid,
              kind,
              refs: [idA, idB],
              value: Number(val.toFixed(6)),
              offsetZ: (pA.z + pB.z) * 0.5,
              offsetX: Math.max(pA.x, pB.x) + 6,
            };
            commitSketch(next);
            if (autoEditNewDim) openConstraintValueEditor(next.constraints[cid]);
          }
          setDimPicks([]);
        } else {
          setDimPicks(nextPicks);
        }
        return;
      }

      if (hitPc !== null) {
        if (
          dimPicks.length === 1 &&
          dimPicks[0].kind === 'point' &&
          hitPc.kind === 'line' &&
          (hitPc.id === AXIS_LINE_ID || sketch.lines[hitPc.id]?.centre)
        ) {
          const ptId = dimPicks[0].id;
          const pt = sketch.points[ptId];
          if (pt) {
            const next = cloneSketch(sketch);
            const cid = next.nextId++;
            next.constraints[cid] = {
              id: cid,
              kind: 'diameter',
              refs: [ptId, AXIS_LINE_ID],
              value: Number((pt.x * 2).toFixed(6)),
              offsetZ: pt.z + 4,
              offsetX: pt.x * 0.5,
            };
            commitSketch(next);
            if (autoEditNewDim) openConstraintValueEditor(next.constraints[cid]);
          }
          setDimPicks([]);
          return;
        }
        // SolidWorks 2-Line or Line-to-Spindle-Axis Smart Angle Dimension / Relation
        if (
          dimPicks.length === 1 &&
          dimPicks[0].kind === 'line' &&
          hitPc.kind === 'line' &&
          hitPc.id !== dimPicks[0].id &&
          (hitPc.id > 0 || dimPicks[0].id > 0)
        ) {
          createAngleRelation(dimPicks[0].id, hitPc.id, world);
          setDimPicks([]);
          return;
        }
        setDimPicks([hitPc]);
        return;
      }
      return;
    }

    if (activeTool === 'measure') {
      const snapped = snapPosition(world.x, world.z, e.shiftKey || shiftPressed);
      setMeasurePoints((current) =>
        current.length >= 2
          ? [{ x: snapped.x, z: snapped.z }]
          : [...current, { x: snapped.x, z: snapped.z }]
      );
      return;
    }

    // 5. Draw Tools (Line, Rect, Circle, Arc Centre, Arc Three, Arc Tangent, Point)
    if (activeTool !== 'select') {
      const snapped = snapPosition(world.x, world.z, e.shiftKey || shiftPressed);
      submitDrawPoint(snapped);
      return;
    }

    // 5b. Operation Sketch Chain Selection Mode (Click to toggle element, Shift+Click to select connected path)
    if (chainPickTarget) {
      const hitPc = pickPieceAt(world.x, world.z, 13 / scale);
      if (hitPc && hitPc.id > 0) {
        const isCenterOrConst =
          (sketch.lines[hitPc.id] &&
            (sketch.lines[hitPc.id].centre || sketch.lines[hitPc.id].construction)) ||
          (sketch.arcs[hitPc.id] && sketch.arcs[hitPc.id].construction);
        if (isCenterOrConst) {
          setStatusMessage('Construction and centerline elements cannot be added to a machining chain');
          return;
        }
        if (e.shiftKey && chainLastClickedId !== null && chainLastClickedId !== hitPc.id) {
          const spanPath = findConnectedSketchPath(sketch, chainLastClickedId, hitPc.id);
          if (spanPath && spanPath.length > 0) {
            setChainPickIds((prev) => {
              const next = new Set(prev);
              for (const pid of spanPath) next.add(pid);
              return next;
            });
            setChainLastClickedId(hitPc.id);
            return;
          }
        }
        setChainPickIds((prev) => {
          const next = new Set(prev);
          if (next.has(hitPc.id)) {
            next.delete(hitPc.id);
          } else {
            next.add(hitPc.id);
          }
          return next;
        });
        setChainLastClickedId(hitPc.id);
      }
      return;
    }

    // 6. Select / Move Tool
    const startMoveDrag = (movingIds: number[]) => {
      if (movingIds.length === 0) return;
      const initialPositions: Record<number, { x: number; z: number }> = {};
      for (const id of movingIds) {
        const pt = sketch.points[id];
        if (pt) initialPositions[id] = { x: pt.x, z: pt.z };
      }
      setDragState({
        mode: 'move_elements',
        startWorld: world,
        movingPointIds: movingIds,
        initialPositions,
        snapshot: cloneSketch(sketch),
      });
    };

      if (e.altKey) {
        const candidates: Array<{ kind: 'point' | 'line' | 'arc'; id: number; distance: number }> = [];
        if (selectionFilter === 'all' || selectionFilter === 'points') {
          for (const p of Object.values(sketch.points)) {
            const d = hypot2(p.x - world.x, p.z - world.z);
            if (d <= pointHitTolMm) candidates.push({ kind: 'point', id: p.id, distance: d });
          }
        }
        if (selectionFilter === 'all' || selectionFilter === 'edges') {
          for (const line of Object.values(sketch.lines)) {
            const d = distanceToLineSeg(world.x, world.z, sketch.points[line.p1], sketch.points[line.p2]);
            if (d <= pieceHitTolMm) candidates.push({ kind: 'line', id: line.id, distance: d });
          }
          for (const arc of Object.values(sketch.arcs)) {
            const d = distanceToArcSeg(world.x, world.z, arc);
            if (d <= pieceHitTolMm) candidates.push({ kind: 'arc', id: arc.id, distance: d });
          }
        }
        candidates.sort((a, b) => a.distance - b.distance || a.id - b.id);
        if (candidates.length) {
          const previous = selectionCycleRef.current;
          const index = hypot2(world.x - previous.x, world.z - previous.z) * scale < 5 ? (previous.index + 1) % candidates.length : 0;
          selectionCycleRef.current = { ...world, index };
          const picked = candidates[index];
          setSelectedPoints(new Set(picked.kind === 'point' ? [picked.id] : []));
          setSelectedPieces(new Set(picked.kind !== 'point' ? [picked.id] : []));
          setSelectedConstraint(null);
          setStatusMessage(`Selected ${picked.kind} #${picked.id} (${index + 1}/${candidates.length}). Alt-click again to cycle.`);
        }
        return;
      }

    const isMultiMod = e.ctrlKey || e.metaKey || e.shiftKey;

    const hitPt = selectionFilter === 'all' || selectionFilter === 'points' ? pickPointAt(world.x, world.z) : null;
    if (hitPt !== null) {
      setSelectedConstraint(null);
      let nextPts: Set<number>;
      let nextPcs = selectedPieces;
      if (isMultiMod) {
        nextPts = new Set(selectedPoints);
        if (nextPts.has(hitPt)) nextPts.delete(hitPt);
        else nextPts.add(hitPt);
        setSelectedPoints(nextPts);
      } else if (selectedPoints.has(hitPt)) {
        nextPts = selectedPoints;
      } else {
        nextPts = new Set([hitPt]);
        nextPcs = new Set();
        setSelectedPoints(nextPts);
        setSelectedPieces(nextPcs);
      }
      if (hitPt > 0 && nextPts.has(hitPt)) {
        const movingIds = collectMoveablePoints(nextPts, nextPcs);
        startMoveDrag(movingIds);
      }
      return;
    }

    const hitPc = selectionFilter === 'all' || selectionFilter === 'edges' ? pickPieceAt(world.x, world.z) : null;
    if (hitPc !== null && hitPc.id > 0) {
      setSelectedConstraint(null);
      let nextPcs: Set<number>;
      let nextPts = selectedPoints;
      if (isMultiMod) {
        nextPcs = new Set(selectedPieces);
        if (nextPcs.has(hitPc.id)) nextPcs.delete(hitPc.id);
        else nextPcs.add(hitPc.id);
        setSelectedPieces(nextPcs);
      } else if (selectedPieces.has(hitPc.id)) {
        nextPcs = selectedPieces;
      } else {
        nextPcs = new Set([hitPc.id]);
        nextPts = new Set();
        setSelectedPieces(nextPcs);
        setSelectedPoints(nextPts);
      }
      if (nextPcs.has(hitPc.id)) {
        const movingIds = collectMoveablePoints(nextPts, nextPcs);
        startMoveDrag(movingIds);
      }
      return;
    }

    // Empty space -> start Box / Crossing Selection
    if (!isMultiMod) {
      setSelectedPoints(new Set());
      setSelectedPieces(new Set());
      setSelectedConstraint(null);
    }
    setDragState({
      mode: 'box',
      startWorld: world,
      curWorld: world,
    });
  };

  // SolidWorks Double-Click to end active Line / Centerline / Tangent Arc chain while keeping tool active
  const handleCanvasDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (
      pendingPoints.length > 0 &&
      (activeTool === 'line' || activeTool === 'centerline' || activeTool === 'arc_tangent')
    ) {
      e.preventDefault();
      e.stopPropagation();
      setPendingPoints([]);
      setStatusMessage('Chain ended — click to start a new segment or press Esc');
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const { sx, sy, world } = getSvgCoordsFromClient(e.clientX, e.clientY);
    setLastMousePx({ x: sx, y: sy });
    setHoverWorld(world);
    if (e.altKey !== altPressed) setAltPressed(e.altKey);
    const snapped = snapPosition(world.x, world.z, e.shiftKey || shiftPressed);
    setHoverSnap(snapped);

    if (!dragState) {
      const hp = pickPointAt(world.x, world.z);
      setHoverPointId(hp);
      if (hp === null) {
        const hpc = pickPieceAt(world.x, world.z);
        setHoverPieceId(hpc ? hpc.id : null);
      } else {
        setHoverPieceId(null);
      }
      return;
    }

    if (dragState.mode === 'pan') {
      setOriginPx({
        x: dragState.origX + (e.clientX - dragState.startClientX),
        y: dragState.origY + (e.clientY - dragState.startClientY),
      });
      return;
    }

    if (dragState.mode === 'move_elements') {
      const next = cloneSketch(sketch);
      const dx = world.x - dragState.startWorld.x;
      const dz = world.z - dragState.startWorld.z;

      for (const pid of dragState.movingPointIds) {
        const pt = next.points[pid];
        const init = dragState.initialPositions[pid];
        if (pt && init) {
          let targetX = init.x + dx;
          let targetZ = init.z + dz;
          if (gridSnap && gridSnapStepMm > 0) {
            targetX = Math.round(targetX / gridSnapStepMm) * gridSnapStepMm;
            targetZ = Math.round(targetZ / gridSnapStepMm) * gridSnapStepMm;
          } else if (snapping && dragState.movingPointIds.length === 1) {
            const alignTol = 6 / scale;
            if (Math.abs(targetX) < alignTol) targetX = 0;
            if (Math.abs(targetZ) < alignTol) targetZ = 0;
            // Snap to other points' X or Z during single-point drag
            for (const other of Object.values(sketch.points)) {
              if (other.id === pid) continue;
              if (Math.abs(targetX - other.x) < alignTol * 0.7) targetX = other.x;
              if (Math.abs(targetZ - other.z) < alignTol * 0.7) targetZ = other.z;
            }
          }
          pt.x = Number(targetX.toFixed(6));
          pt.z = Number(targetZ.toFixed(6));
        }
      }

      solveSketchConstraints(next, new Set(dragState.movingPointIds));
      setSketch(next);
      return;
    }

    if (dragState.mode === 'dimension') {
      const next = cloneSketch(sketch);
      const c = next.constraints[dragState.constraintId];
      if (c) {
        const dz = world.z - dragState.startWorld.z;
        const dx = world.x - dragState.startWorld.x;
        c.offsetZ = Number((dragState.startOffsetZ + dz).toFixed(6));
        c.offsetX = Number((dragState.startOffsetX + dx).toFixed(6));
        c.userMoved = true;
        if (c.kind === 'angle' && c.driven) {
          const geom = resolveAngleGeometry(next, c.refs, {
            x: c.offsetX,
            z: c.offsetZ,
          });
          if (geom) {
            c.value = Number(geom.deg.toFixed(2));
          }
        }
        setSketch(next);
      }
      return;
    }

    if (dragState.mode === 'box' || dragState.mode === 'zoom_box') {
      setDragState({ ...dragState, curWorld: world });
      return;
    }

    if (dragState.mode === 'swipe') {
      const nextTrail = [...dragState.trail, world];
      const hitPc = pickPieceAt(world.x, world.z);
      if (hitPc && hitPc.id > 0) {
        trimPieceAt(hitPc.id, world);
      }
      setDragState({ ...dragState, trail: nextTrail });
    }
  };

  const handleCanvasMouseUp = () => {
    if (!dragState) return;
    if (dragState.mode === 'dimension') {
      const curC = sketch.constraints[dragState.constraintId];
      const origC = dragState.snapshot.constraints[dragState.constraintId];
      if (
        curC &&
        origC &&
        (Math.abs((curC.offsetZ ?? 0) - (origC.offsetZ ?? 0)) > 1e-3 ||
          Math.abs((curC.offsetX ?? 0) - (origC.offsetX ?? 0)) > 1e-3 ||
          curC.userMoved !== origC.userMoved)
      ) {
        setUndoStack((u) => [...u.slice(-99), dragState.snapshot]);
        setRedoStack([]);
      }
    } else if (dragState.mode === 'move_elements') {
      const moved = dragState.movingPointIds.some((pid) => {
        const cur = sketch.points[pid];
        const init = dragState.initialPositions[pid];
        return cur && init && hypot2(cur.x - init.x, cur.z - init.z) > 1e-6;
      });
      if (moved) {
        const settled = cloneSketch(sketch);
        solveSketchConstraints(settled);
        if (fixedSketchPointsMoved(dragState.snapshot, settled) || sketchConstraintIssues(settled).length) {
          setSketch(dragState.snapshot);
          setStatusMessage('Move cancelled: fixed geometry or driving dimensions prevent this edit.');
        } else {
          setUndoStack((u) => [...u.slice(-99), dragState.snapshot]);
          setRedoStack([]);
          setSketch(settled);
          syncSketchToParent(settled);
          if (dragState.movingPointIds.some((id) => hypot2(settled.points[id].x - sketch.points[id].x, settled.points[id].z - sketch.points[id].z) > 0.00001)) {
            setStatusMessage('Driving dimensions limited this move. Edit the dimension value to change constrained geometry.');
          }
        }
      }
    } else if (dragState.mode === 'zoom_box') {
      const minX = Math.min(dragState.startWorld.x, dragState.curWorld.x);
      const maxX = Math.max(dragState.startWorld.x, dragState.curWorld.x);
      const minZ = Math.min(dragState.startWorld.z, dragState.curWorld.z);
      const maxZ = Math.max(dragState.startWorld.z, dragState.curWorld.z);
      if (maxX - minX > 1.0 && maxZ - minZ > 1.0) {
        const nextScale = Math.max(
          0.5,
          Math.min(
            120,
            Number(
              Math.min(
                (viewWidth * 0.85) / (maxZ - minZ),
                (viewHeight * 0.85) / (maxX - minX)
              ).toFixed(2)
            )
          )
        );
        const midZ = (minZ + maxZ) * 0.5;
        const midX = (minX + maxX) * 0.5;
        setScale(nextScale);
        setOriginPx({
          x: Math.round(viewWidth * 0.5 - midZ * nextScale),
          y: Math.round(viewHeight * 0.5 + midX * nextScale),
        });
      }
      setActiveTool('select');
    } else if (dragState.mode === 'box') {
      const minX = Math.min(dragState.startWorld.x, dragState.curWorld.x);
      const maxX = Math.max(dragState.startWorld.x, dragState.curWorld.x);
      const minZ = Math.min(dragState.startWorld.z, dragState.curWorld.z);
      const maxZ = Math.max(dragState.startWorld.z, dragState.curWorld.z);
      // Right-to-left drag (curWorld.z < startWorld.z) = Crossing Selection!
      const isCrossing = dragState.curWorld.z < dragState.startWorld.z;

      if (maxX - minX > 0.3 || maxZ - minZ > 0.3) {
        const insidePts = new Set<number>(selectedPoints);
        for (const pt of Object.values(sketch.points)) {
          if (pt.x >= minX && pt.x <= maxX && pt.z >= minZ && pt.z <= maxZ) {
            insidePts.add(pt.id);
          }
        }
        const insidePcs = new Set<number>(selectedPieces);
        for (const ln of Object.values(sketch.lines)) {
          const p1 = sketch.points[ln.p1];
          const p2 = sketch.points[ln.p2];
          if (!p1 || !p2) continue;
          if (insidePts.has(ln.p1) && insidePts.has(ln.p2)) {
            insidePcs.add(ln.id);
          } else if (isCrossing) {
            // Check if segment crosses or touches the selection box
            const steps = 12;
            for (let s = 0; s <= steps; s++) {
              const t = s / steps;
              const px = p1.x + (p2.x - p1.x) * t;
              const pz = p1.z + (p2.z - p1.z) * t;
              if (px >= minX && px <= maxX && pz >= minZ && pz <= maxZ) {
                insidePcs.add(ln.id);
                break;
              }
            }
          }
        }
        for (const arc of Object.values(sketch.arcs)) {
          if (insidePts.has(arc.start) && insidePts.has(arc.end)) {
            insidePcs.add(arc.id);
          } else if (isCrossing) {
            const p1 = sketch.points[arc.start];
            const p2 = sketch.points[arc.end];
            if (
              (p1 && p1.x >= minX && p1.x <= maxX && p1.z >= minZ && p1.z <= maxZ) ||
              (p2 && p2.x >= minX && p2.x <= maxX && p2.z >= minZ && p2.z <= maxZ)
            ) {
              insidePcs.add(arc.id);
            }
          }
        }
        setSelectedPoints(selectionFilter === 'all' || selectionFilter === 'points' ? insidePts : new Set());
        setSelectedPieces(selectionFilter === 'all' || selectionFilter === 'edges' ? insidePcs : new Set());
      }
    }
    setDragState(null);
  };

  useEffect(() => {
    if (!dragState) return;
    window.addEventListener('mouseup', handleCanvasMouseUp);
    return () => window.removeEventListener('mouseup', handleCanvasMouseUp);
    // Keep the latest drag document when the pointer leaves the SVG.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragState, sketch]);

  // Handle CAD Direct Coordinate / Length Input Submission
  const handleCadCoordinateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInputError('');
    const fail = (message: string) => { setInputError(message); setStatusMessage(message); };
    const lenRaw = parseSketchNumber(cadInputLenOrR);
    const angVal = parseSketchNumber(cadInputAngle);
    if (cadInputLenOrR.trim()) {
      if (lenRaw === null || lenRaw <= 0 || !pendingPoints.length || !['line', 'centerline', 'circle'].includes(activeTool)) {
        fail('Length/radius must be positive. Pick a start point with Line, Centreline, or Circle first.');
        return;
      }
      if (activeTool !== 'circle' && angVal === null) { fail('Enter a finite angle in degrees.'); return; }
      const lenMm = fromDisplayLen(lenRaw, units);
      const startPt = pendingPoints[pendingPoints.length - 1];
      if (activeTool === 'circle') {
        submitDrawPoint({
          x: startPt.x,
          z: Number((startPt.z + lenMm).toFixed(6)),
          pointId: null,
        });
        setCadInputLenOrR('');
        return;
      }
      const rad = ((angVal ?? 180) * Math.PI) / 180;
      const targetZ = Number((startPt.z + lenMm * Math.cos(rad)).toFixed(6));
      const targetX = Number((startPt.x + lenMm * Math.sin(rad)).toFixed(6));
      if (!isJawMode && targetX < 0) { fail('This endpoint crosses the spindle axis. Adjust the length or angle.'); return; }
      submitDrawPoint({ x: targetX, z: targetZ, pointId: null });
      setCadInputLenOrR('');
      return;
    }

    const diaRaw = parseSketchNumber(cadInputDiaX);
    const zRaw = parseSketchNumber(cadInputZ);
    if ((!cadInputDiaX.trim() && !cadInputZ.trim()) ||
        (cadInputDiaX.trim() && diaRaw === null) || (cadInputZ.trim() && zRaw === null)) {
      fail('Enter a finite diameter and/or Z coordinate. Leave an axis blank to keep it unchanged.');
      return;
    }
    const selected = selectedPoints.size === 1 ? sketch.points[[...selectedPoints][0]] : undefined;
    const base = activeTool === 'select' ? selected : pendingPoints[pendingPoints.length - 1];
    if (coordinateMode === 'relative' && !base) { fail('Relative input needs a selected point or a drawing start point.'); return; }
    if (activeTool === 'select' && !selected) { fail('Select one point to edit, or choose a drawing tool.'); return; }
    {
      const diaMm = diaRaw === null ? (base?.x ?? 0) * 2 :
        fromDisplayLen(diaRaw, units) + (coordinateMode === 'relative' ? (base?.x ?? 0) * 2 : 0);
      const zMm = zRaw === null ? base?.z ?? 0 :
        fromDisplayLen(zRaw, units) + (coordinateMode === 'relative' ? base?.z ?? 0 : 0);
      if (!isJawMode && diaMm < 0) { fail('Diameter cannot be negative.'); return; }
      const targetPt = {
        x: Number((diaMm * 0.5).toFixed(6)),
        z: Number(zMm.toFixed(6)),
        pointId: null,
      };
      if (activeTool === 'select') {
        // In select mode, if a single point is selected, move it to (ØX, Z); otherwise switch to line and start/chain!
        if (selectedPoints.size === 1) {
          const pid = Array.from(selectedPoints)[0];
          if (pid > 0 && sketch.points[pid]) {
            const next = cloneSketch(sketch);
            next.points[pid].x = targetPt.x;
            next.points[pid].z = targetPt.z;
            solveSketchConstraints(next);
            if (hypot2(next.points[pid].x - targetPt.x, next.points[pid].z - targetPt.z) > 0.00001) {
              fail('Driving dimensions prevent that coordinate. Edit or remove the dimension first.');
              return;
            }
            commitSketch(next);
            return;
          }
        }
      }
      submitDrawPoint(targetPt);
    }
  };

  // Format constraint text for right-hand ConstraintPanel list
  const formatConstraintLabel = (c: SketchConstraint): string => {
    const valDisp = toDisplayLen(c.value ?? 0, units).toFixed(lenDecimals);
    switch (c.kind) {
      case 'horizontal':
        return 'Horizontal (H)';
      case 'vertical':
        return 'Vertical (V)';
      case 'parallel':
        return 'Parallel (∥)';
      case 'perpendicular':
        return 'Perpendicular (⊥)';
      case 'collinear':
        return 'Collinear (col)';
      case 'equal':
        return 'Equal (=)';
      case 'tangent':
        return 'Tangent (tan)';
      case 'fixed':
        return 'Fixed in place (F)';
      case 'point_on':
        return 'Point on curve (on)';
      case 'midpoint':
        return 'Midpoint (mid)';
      case 'diameter':
        return `Diameter  Ø${valDisp} ${uLabel}`;
      case 'distance_z':
        return `Distance Z  ${valDisp} ${uLabel}`;
      case 'distance_x':
        return `Distance X  ${valDisp} ${uLabel}`;
      case 'distance':
        return `Length  ${valDisp} ${uLabel}`;
      case 'radius':
        return `Radius  R${valDisp} ${uLabel}`;
      case 'angle': {
        const isAxis = c.refs.includes(AXIS_LINE_ID) || c.refs.length === 1;
        return `${isAxis ? 'Taper Angle (∠Z)' : 'Angle (∠)'}  ${(c.value ?? 0).toFixed(1)}°${
          c.driven ? ' (ref)' : ''
        }`;
      }
    }
  };

  const openConstraintValueEditor = (c: SketchConstraint) => {
    if (c.value === undefined) return;
    setEditingConstraintId(c.id);
    setDimensionError('');
    setDimensionDrivenOverride(null);
    const disp = c.kind === 'angle' ? c.value : toDisplayLen(c.value, units);
    setEditingValueStr(String(disp));
  };

  const buildDimensionPreview = () => {
    const num = parseSketchNumber(editingValueStr);
    if (editingConstraintId === null) return { error: 'Select a dimension to edit.' };
    const editTarget = sketch.constraints[editingConstraintId];
    const validNum =
      num !== null && (editTarget?.kind === 'angle' ? num >= 0 && num <= 180 : num > 0);
    if (!validNum || num === null) return { error: 'Enter a finite positive dimension, or an angle from 0 to 180 degrees.' };
    const next = cloneSketch(sketch);
    const targetC = next.constraints[editingConstraintId];
    if (!targetC) return { error: 'This dimension no longer exists.' };
    if (dimensionDrivenOverride !== null) targetC.driven = dimensionDrivenOverride;
    targetC.value = targetC.kind === 'angle' ? num : fromDisplayLen(num, units);
    solveSketchConstraints(next);
    const problems = sketchConstraintIssues(next);
    if (problems.length) return { model: next, error: `Cannot satisfy: ${problems.map((p) => p.msg).join('; ')}. Cancel or remove the conflicting relation.` };
    return { model: next, error: '' };
  };

  useEffect(() => {
    if (editingConstraintId === null) { setDimensionPreview(null); setDimensionDrivenOverride(null); return; }
    const result = buildDimensionPreview();
    setDimensionPreview(result.model ?? null);
    setDimensionError(result.error ?? '');
    // The preview is detached from the document until Apply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingConstraintId, editingValueStr, sketch, units, dimensionDrivenOverride]);

  const commitEditedDimension = () => {
    const result = buildDimensionPreview();
    if (!result.model || result.error) {
      setDimensionError(result.error ?? 'Could not preview this dimension.');
      return;
    }
    if (commitSketch(result.model)) setEditingConstraintId(null);
  };

  // Compute zoom-aware, non-overlapping screen layout for dimensions (while preserving userMoved positions)
  const resolvedDimLayout = useMemo(() => {
    interface DimLayoutEntry {
      displayOffsetZ: number;
      displayOffsetX: number;
      labelSx: number;
      labelSy: number;
      w: number;
      h: number;
      labelText: string;
    }
    const result = new Map<number, DimLayoutEntry>();
    if (!showDimensions) return result;

    interface BoxRect {
      x: number;
      y: number;
      w: number;
      h: number;
    }
    const occupiedBoxes: BoxRect[] = [];
    const usedHorizRows: Array<{ y: number; minX: number; maxX: number }> = [];
    const usedVertCols: Array<{ x: number; minY: number; maxY: number }> = [];

    const boxesOverlap = (a: BoxRect, b: BoxRect, pad = 5) =>
      Math.abs(a.x - b.x) < (a.w + b.w) * 0.5 + pad &&
      Math.abs(a.y - b.y) < (a.h + b.h) * 0.5 + pad;

    const hasBoxCollision = (box: BoxRect, pad = 5) =>
      occupiedBoxes.some((ob) => boxesOverlap(box, ob, pad));

    // Part screen bounds across all real sketch points
    let partMinSx = Infinity;
    let partMaxSx = -Infinity;
    let partMinSy = Infinity;
    let partMaxSy = -Infinity;
    for (const pt of Object.values(sketch.points)) {
      const sTop = toScreen(pt.x, pt.z);
      partMinSx = Math.min(partMinSx, sTop.sx);
      partMaxSx = Math.max(partMaxSx, sTop.sx);
      partMinSy = Math.min(partMinSy, sTop.sy);
      partMaxSy = Math.max(partMaxSy, sTop.sy);
      if (showBlueprintView) {
        const sBot = toScreen(-pt.x, pt.z);
        partMinSy = Math.min(partMinSy, sBot.sy);
        partMaxSy = Math.max(partMaxSy, sBot.sy);
      }
    }
    if (!Number.isFinite(partMinSx)) {
      const o = toScreen(0, 0);
      partMinSx = o.sx - 20;
      partMaxSx = o.sx + 20;
      partMinSy = o.sy - 20;
      partMaxSy = o.sy + 20;
    }

    const getPoint = (refId: number) =>
      refId === ORIGIN_ID ? { x: 0, z: 0 } : sketch.points[refId];

    const getLabelMeta = (c: SketchConstraint) => {
      if (c.kind === 'angle') {
        const labelText = `${(c.value ?? 0).toFixed(1)}°`;
        const w = Math.max(44, Math.ceil(labelText.length * 6.5 + 12));
        return { labelText, w, h: 16 };
      }
      const val = toDisplayLen(c.value ?? 0, units).toFixed(dimDecimals);
      const labelText =
        c.kind === 'diameter' ? `Ø${val}` : c.kind === 'radius' ? `R${val}` : val;
      const w = Math.max(44, Math.ceil(labelText.length * 6.5 + 12));
      const h = 16;
      return { labelText, w, h };
    };

    const dimConstraints = Object.values(sketch.constraints).filter(
      (c) => c.value !== undefined
    );

    // 1. Place userMoved dimensions strictly at their custom coordinates first
    for (const c of dimConstraints) {
      if (!c.userMoved) continue;
      const { labelText, w, h } = getLabelMeta(c);
      if (c.kind === 'diameter') {
        const pt = sketch.points[c.refs[0]];
        if (!pt) continue;
        const oz = c.offsetZ ?? pt.z + 3.5;
        const ox = c.offsetX ?? pt.x * 0.48;
        const s = toScreen(ox, oz);
        const topS = toScreen(pt.x, oz);
        const botS = toScreen(-pt.x, oz);
        result.set(c.id, {
          displayOffsetZ: oz,
          displayOffsetX: ox,
          labelSx: s.sx,
          labelSy: s.sy,
          w,
          h,
          labelText,
        });
        occupiedBoxes.push({ x: s.sx, y: s.sy, w, h });
        usedVertCols.push({
          x: s.sx,
          minY: Math.min(topS.sy, botS.sy),
          maxY: Math.max(topS.sy, botS.sy),
        });
      } else if (
        c.kind === 'distance_z' ||
        c.kind === 'distance_x' ||
        c.kind === 'distance'
      ) {
        const pA = getPoint(c.refs[0]);
        const pB = getPoint(c.refs[1]);
        if (!pA || !pB) continue;
        const oz = c.offsetZ ?? (pA.z + pB.z) * 0.5;
        const ox = c.offsetX ?? Math.max(pA.x, pB.x) + 6;
        const s = toScreen(ox, oz);
        const sA = toScreen(pA.x, pA.z);
        const sB = toScreen(pB.x, pB.z);
        result.set(c.id, {
          displayOffsetZ: oz,
          displayOffsetX: ox,
          labelSx: s.sx,
          labelSy: s.sy,
          w,
          h,
          labelText,
        });
        occupiedBoxes.push({ x: s.sx, y: s.sy, w, h });
        if (c.kind === 'distance_z') {
          usedHorizRows.push({
            y: s.sy,
            minX: Math.min(sA.sx, sB.sx),
            maxX: Math.max(sA.sx, sB.sx),
          });
        } else if (c.kind === 'distance_x') {
          usedVertCols.push({
            x: s.sx,
            minY: Math.min(sA.sy, sB.sy),
            maxY: Math.max(sA.sy, sB.sy),
          });
        }
      } else if (c.kind === 'radius') {
        const arc = sketch.arcs[c.refs[0]];
        const center = arc ? sketch.points[arc.centre] : undefined;
        if (!arc || !center) continue;
        const oz = c.offsetZ ?? center.z + (c.value ?? 5) * 0.7;
        const ox = c.offsetX ?? center.x + (c.value ?? 5) * 0.7;
        const s = toScreen(ox, oz);
        result.set(c.id, {
          displayOffsetZ: oz,
          displayOffsetX: ox,
          labelSx: s.sx,
          labelSy: s.sy,
          w,
          h,
          labelText,
        });
        occupiedBoxes.push({ x: s.sx, y: s.sy, w, h });
      } else if (c.kind === 'angle') {
        const geom = resolveAngleGeometry(sketch, c.refs, {
          x: c.offsetX,
          z: c.offsetZ,
        });
        if (!geom) continue;
        const oz = c.offsetZ ?? geom.iz + (geom.rAz + geom.rBz) * 4;
        const ox = c.offsetX ?? geom.ix + (geom.rAx + geom.rBx) * 4;
        const s = toScreen(ox, oz);
        result.set(c.id, {
          displayOffsetZ: oz,
          displayOffsetX: ox,
          labelSx: s.sx,
          labelSy: s.sy,
          w,
          h,
          labelText,
        });
        occupiedBoxes.push({ x: s.sx, y: s.sy, w, h });
      }
    }

    // 2. Auto-place non-userMoved distance_z in clean stepped horizontal tiers above part
    const autoDistZ = dimConstraints
      .filter((c) => !c.userMoved && c.kind === 'distance_z')
      .map((c) => {
        const pA = getPoint(c.refs[0]);
        const pB = getPoint(c.refs[1]);
        const span = pA && pB ? Math.abs(pB.z - pA.z) : 0;
        return { c, pA, pB, span };
      })
      .filter((item): item is { c: SketchConstraint; pA: { x: number; z: number }; pB: { x: number; z: number }; span: number } => Boolean(item.pA && item.pB))
      .sort((a, b) => a.span - b.span || b.pB.z - a.pB.z);

    for (const { c, pA, pB } of autoDistZ) {
      const { labelText, w, h } = getLabelMeta(c);
      const sA = toScreen(pA.x, pA.z);
      const sB = toScreen(pB.x, pB.z);
      const spanMinX = Math.min(sA.sx, sB.sx);
      const spanMaxX = Math.max(sA.sx, sB.sx);
      const midSx = (sA.sx + sB.sx) * 0.5;
      const localTopSy = Math.min(partMinSy, sA.sy, sB.sy);

      let chosenSx = midSx;
      let chosenSy = localTopSy - 24;
      let placed = false;

      for (let tier = 0; tier < 24; tier++) {
        const candY = localTopSy - 24 - tier * 22;
        const rowBlocked = usedHorizRows.some(
          (row) =>
            Math.abs(row.y - candY) < 20 &&
            Math.max(row.minX, spanMinX) - 8 <= Math.min(row.maxX, spanMaxX) + 8
        );
        if (rowBlocked) continue;

        const candXList = [
          midSx,
          spanMaxX + w * 0.5 + 10,
          spanMinX - w * 0.5 - 10,
        ];
        for (const cx of candXList) {
          if (!hasBoxCollision({ x: cx, y: candY, w, h })) {
            chosenSx = cx;
            chosenSy = candY;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }

      const wPos = toWorld(chosenSx, chosenSy);
      result.set(c.id, {
        displayOffsetZ: Number(wPos.z.toFixed(6)),
        displayOffsetX: Number(wPos.x.toFixed(6)),
        labelSx: chosenSx,
        labelSy: chosenSy,
        w,
        h,
        labelText,
      });
      occupiedBoxes.push({ x: chosenSx, y: chosenSy, w, h });
      usedHorizRows.push({
        y: chosenSy,
        minX: Math.min(spanMinX, chosenSx - w * 0.5),
        maxX: Math.max(spanMaxX, chosenSx + w * 0.5),
      });
    }

    // 3. Auto-place non-userMoved diameter dimensions in staggered right-side columns (smallest innermost)
    const autoDiameters = dimConstraints
      .filter((c) => !c.userMoved && c.kind === 'diameter')
      .map((c) => ({ c, pt: sketch.points[c.refs[0]] }))
      .filter((item): item is { c: SketchConstraint; pt: SketchPoint } => Boolean(item.pt))
      .sort((a, b) => a.pt.x - b.pt.x || b.pt.z - a.pt.z);

    autoDiameters.forEach(({ c, pt }, dIdx) => {
      const { labelText, w, h } = getLabelMeta(c);
      const topS = toScreen(pt.x, pt.z);
      const botS = toScreen(-pt.x, pt.z);
      const minLineY = Math.min(topS.sy, botS.sy);
      const maxLineY = Math.max(topS.sy, botS.sy);
      const lineSpanPx = maxLineY - minLineY;

      const baseFracs = [0.48, -0.48, 0.22, -0.22, 0.74, -0.74];
      const rotatedFracs = [
        ...baseFracs.slice(dIdx % baseFracs.length),
        ...baseFracs.slice(0, dIdx % baseFracs.length),
      ];

      let chosenSx = Math.max(partMaxSx + 26, partMaxSx + w * 0.5 + 8);
      let chosenSy = (minLineY + maxLineY) * 0.5;
      let found = false;
      const baseColSx = chosenSx;

      for (let col = 0; col < 24 && !found; col++) {
        const candSx = baseColSx + col * 24;
        const colBlocked = usedVertCols.some(
          (vc) =>
            Math.abs(vc.x - candSx) < 18 &&
            Math.max(vc.minY, minLineY) - 6 <= Math.min(vc.maxY, maxLineY) + 6
        );
        if (colBlocked) continue;

        // Avoid crossing through an existing label box with the vertical dimension line
        const lineCutsBox = occupiedBoxes.some(
          (ob) =>
            Math.abs(candSx - ob.x) < ob.w * 0.5 + 4 &&
            ob.y + ob.h * 0.5 > minLineY - 2 &&
            ob.y - ob.h * 0.5 < maxLineY + 2
        );
        if (lineCutsBox) continue;

        const candYs: number[] = [];
        if (lineSpanPx >= 26) {
          for (const f of rotatedFracs) {
            const py = toScreen(pt.x * f, pt.z).sy;
            if (py >= minLineY + 11 && py <= maxLineY - 11) {
              candYs.push(py);
            }
          }
        }
        // Fallback Y positions below or above the vertical arrow span
        for (let step = 0; step < 8; step++) {
          candYs.push(maxLineY + 18 + step * 20);
          candYs.push(minLineY - 18 - step * 20);
        }

        for (const cy of candYs) {
          const box = { x: candSx, y: cy, w, h };
          if (!hasBoxCollision(box)) {
            const insidePart =
              candSx - w * 0.5 < partMaxSx + 2 &&
              candSx + w * 0.5 > partMinSx - 2 &&
              cy - h * 0.5 < partMaxSy + 2 &&
              cy + h * 0.5 > partMinSy - 2;
            if (!insidePart) {
              chosenSx = candSx;
              chosenSy = cy;
              found = true;
              break;
            }
          }
        }
      }

      const wPos = toWorld(chosenSx, chosenSy);
      result.set(c.id, {
        displayOffsetZ: Number(wPos.z.toFixed(6)),
        displayOffsetX: Number(wPos.x.toFixed(6)),
        labelSx: chosenSx,
        labelSy: chosenSy,
        w,
        h,
        labelText,
      });
      occupiedBoxes.push({ x: chosenSx, y: chosenSy, w, h });
      usedVertCols.push({
        x: chosenSx,
        minY: Math.min(minLineY, chosenSy - h * 0.5),
        maxY: Math.max(maxLineY, chosenSy + h * 0.5),
      });
    });

    // 4. Auto-place non-userMoved distance_x and aligned distance
    for (const c of dimConstraints) {
      if (c.userMoved || (c.kind !== 'distance_x' && c.kind !== 'distance')) continue;
      const pA = getPoint(c.refs[0]);
      const pB = getPoint(c.refs[1]);
      if (!pA || !pB) continue;
      const { labelText, w, h } = getLabelMeta(c);
      const sA = toScreen(pA.x, pA.z);
      const sB = toScreen(pB.x, pB.z);

      let chosenSx = toScreen(c.offsetX ?? (pA.x + pB.x) * 0.5, c.offsetZ ?? Math.max(pA.z, pB.z) + 6).sx;
      let chosenSy = (sA.sy + sB.sy) * 0.5;

      if (c.kind === 'distance_x') {
        const minY = Math.min(sA.sy, sB.sy);
        const maxY = Math.max(sA.sy, sB.sy);
        let placed = false;
        const baseDxSx = Math.max(partMaxSx + w * 0.5 + 8, chosenSx);
        for (let col = 0; col < 20 && !placed; col++) {
          const cx = baseDxSx + col * 24;
          const colBlocked = usedVertCols.some(
            (vc) =>
              Math.abs(vc.x - cx) < 18 &&
              Math.max(vc.minY, minY) - 6 <= Math.min(vc.maxY, maxY) + 6
          );
          if (colBlocked) continue;
          const cyCandidates = [
            (minY + maxY) * 0.5,
            minY - 18,
            maxY + 18,
            minY - 38,
            maxY + 38,
          ];
          for (const cy of cyCandidates) {
            if (!hasBoxCollision({ x: cx, y: cy, w, h })) {
              chosenSx = cx;
              chosenSy = cy;
              placed = true;
              break;
            }
          }
        }
        usedVertCols.push({ x: chosenSx, minY, maxY });
      } else {
        const dx = sB.sx - sA.sx;
        const dy = sB.sy - sA.sy;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const base = toScreen(
          c.offsetX ?? (pA.x + pB.x) * 0.5,
          c.offsetZ ?? (pA.z + pB.z) * 0.5
        );
        chosenSx = base.sx;
        chosenSy = base.sy;
        if (hasBoxCollision({ x: chosenSx, y: chosenSy, w, h })) {
          for (let step = 1; step <= 10; step++) {
            let hit = false;
            for (const dir of [1, -1]) {
              const cx = base.sx + nx * dir * step * 22;
              const cy = base.sy + ny * dir * step * 22;
              if (!hasBoxCollision({ x: cx, y: cy, w, h })) {
                chosenSx = cx;
                chosenSy = cy;
                hit = true;
                break;
              }
            }
            if (hit) break;
          }
        }
      }

      const wPos = toWorld(chosenSx, chosenSy);
      result.set(c.id, {
        displayOffsetZ: Number(wPos.z.toFixed(6)),
        displayOffsetX: Number(wPos.x.toFixed(6)),
        labelSx: chosenSx,
        labelSy: chosenSy,
        w,
        h,
        labelText,
      });
      occupiedBoxes.push({ x: chosenSx, y: chosenSy, w, h });
    }

    // 5. Auto-place non-userMoved radius dimensions
    const radAnglesDeg = [-45, -135, 45, 135, -25, -65, 25, 65, -115, -155, 115, 155];
    for (const c of dimConstraints) {
      if (c.userMoved || c.kind !== 'radius') continue;
      const arc = sketch.arcs[c.refs[0]];
      const center = arc ? sketch.points[arc.centre] : undefined;
      if (!arc || !center) continue;
      const { labelText, w, h } = getLabelMeta(c);
      const sc = toScreen(center.x, center.z);
      const rPx = (c.value ?? 2) * scale;
      const pref = toScreen(
        c.offsetX ?? center.x + (c.value ?? 5) * 0.7,
        c.offsetZ ?? center.z + (c.value ?? 5) * 0.7
      );

      const isRadiusSpotClear = (cx: number, cy: number) => {
        if (hasBoxCollision({ x: cx, y: cy, w, h })) return false;
        const hitsHorizRow = usedHorizRows.some(
          (row) =>
            Math.abs(row.y - cy) < h * 0.5 + 4 &&
            cx + w * 0.5 + 4 >= row.minX &&
            cx - w * 0.5 - 4 <= row.maxX
        );
        if (hitsHorizRow) return false;
        const hitsVertCol = usedVertCols.some(
          (vc) =>
            Math.abs(vc.x - cx) < w * 0.5 + 4 &&
            cy + h * 0.5 + 4 >= vc.minY &&
            cy - h * 0.5 - 4 <= vc.maxY
        );
        return !hitsVertCol;
      };

      let chosenSx = pref.sx;
      let chosenSy = pref.sy;
      if (!isRadiusSpotClear(chosenSx, chosenSy)) {
        let placed = false;
        const radii = [
          Math.max(rPx + 24, 30),
          Math.max(rPx + 48, 54),
          Math.max(rPx + 72, 78),
          Math.max(rPx + 96, 102),
        ];
        for (const rad of radii) {
          for (const deg of radAnglesDeg) {
            const radAng = (deg * Math.PI) / 180;
            const cx = sc.sx + Math.cos(radAng) * rad;
            const cy = sc.sy - Math.sin(radAng) * rad;
            if (isRadiusSpotClear(cx, cy)) {
              chosenSx = cx;
              chosenSy = cy;
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
      }

      const wPos = toWorld(chosenSx, chosenSy);
      result.set(c.id, {
        displayOffsetZ: Number(wPos.z.toFixed(6)),
        displayOffsetX: Number(wPos.x.toFixed(6)),
        labelSx: chosenSx,
        labelSy: chosenSy,
        w,
        h,
        labelText,
      });
      occupiedBoxes.push({ x: chosenSx, y: chosenSy, w, h });
    }

    // 6. Auto-place non-userMoved angle dimensions along bisector without collision
    for (const c of dimConstraints) {
      if (c.userMoved || c.kind !== 'angle') continue;
      const geom = resolveAngleGeometry(sketch, c.refs, {
        x: c.offsetX,
        z: c.offsetZ,
      });
      if (!geom) continue;
      const { labelText, w, h } = getLabelMeta(c);
      const sI = toScreen(geom.ix, geom.iz);
      let bisZ = geom.rAz + geom.rBz;
      let bisX = geom.rAx + geom.rBx;
      const bisLen = hypot2(bisX, bisZ);
      if (bisLen > 1e-4) {
        bisZ /= bisLen;
        bisX /= bisLen;
      } else {
        bisZ = -geom.rAx;
        bisX = geom.rAz;
      }
      const baseAngScreen = Math.atan2(-bisX, bisZ);
      let chosenSx = sI.sx + Math.cos(baseAngScreen) * 38;
      let chosenSy = sI.sy + Math.sin(baseAngScreen) * 38;
      let placed = false;
      for (const radPx of [34, 52, 70, 88]) {
        for (const dDeg of [0, -14, 14, -26, 26]) {
          const a = baseAngScreen + (dDeg * Math.PI) / 180;
          const cx = sI.sx + Math.cos(a) * radPx;
          const cy = sI.sy + Math.sin(a) * radPx;
          if (!hasBoxCollision({ x: cx, y: cy, w, h })) {
            chosenSx = cx;
            chosenSy = cy;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      const wPos = toWorld(chosenSx, chosenSy);
      result.set(c.id, {
        displayOffsetZ: Number(wPos.z.toFixed(6)),
        displayOffsetX: Number(wPos.x.toFixed(6)),
        labelSx: chosenSx,
        labelSy: chosenSy,
        w,
        h,
        labelText,
      });
      occupiedBoxes.push({ x: chosenSx, y: chosenSy, w, h });
    }

    return result;
  }, [
    showDimensions,
    sketch,
    units,
    dimDecimals,
    scale,
    showBlueprintView,
    toScreen,
    toWorld,
  ]);

  // Compute grid step in mm based on current scale
  const gridStepMm = useMemo(() => {
    const steps = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
    return steps.find((st) => st * scale >= 24) || 50;
  }, [scale]);

  const activePrompt =
    statusMessage ||
    (armedAction ? PROMPTS[armedAction] : PROMPTS[activeTool]) ||
    PROMPTS.select;

  // Sketch Diagnostics (Conflicting constraints, open micro-gaps, degenerate zero-length segments)
  const sketchDiagnostics = useMemo(() => {
    const nearGaps = findSketchGaps(sketch, gapTolerance);
    const degeneratePieceIds: number[] = [];
    const conflictingConstraintIds = sketchConstraintIssues(sketch);

    Object.values(sketch.lines).forEach((ln) => {
      const p1 = sketch.points[ln.p1];
      const p2 = sketch.points[ln.p2];
      if (p1 && p2 && hypot2(p2.x - p1.x, p2.z - p1.z) < 0.000001) {
        degeneratePieceIds.push(ln.id);
      }
    });

    Object.values(sketch.arcs).forEach((arc) => {
      const c = sketch.points[arc.centre];
      const s = sketch.points[arc.start];
      if (c && s && hypot2(s.x - c.x, s.z - c.z) < 0.000001) {
        degeneratePieceIds.push(arc.id);
      }
    });

    const totalIssues =
      nearGaps.length +
      degeneratePieceIds.length +
      conflictingConstraintIds.length +
      chainEval.problems.length;

    return {
      nearGaps,
      degeneratePieceIds,
      conflictingConstraintIds,
      conflictIdSet: new Set(conflictingConstraintIds.map((item) => item.id)),
      totalIssues,
    };
  }, [sketch, chainEval.problems, gapTolerance]);

  const handleHealMicroGaps = () => {
    if (sketchDiagnostics.nearGaps.length === 0) return;
    if (!gapPreview) {
      setGapPreview(true);
      setStatusMessage('Review highlighted endpoint pairs, then confirm the merge.');
      return;
    }
    const next = cloneSketch(sketch);
    const merged = mergeSketchGaps(next, sketchDiagnostics.nearGaps);
    commitSketch(next);
    setGapPreview(false);
    setStatusMessage(`Merged ${merged} endpoint gap(s). Undo restores the original geometry.`);
  };

  const handlePurgeDegenerate = () => {
    if (sketchDiagnostics.degeneratePieceIds.length === 0) return;
    const next = cloneSketch(sketch);
    const previousPoints = sketchGeometryPointIds(next);
    sketchDiagnostics.degeneratePieceIds.forEach((pid) => {
      delete next.lines[pid];
      delete next.arcs[pid];
    });
    cleanupRemovedSketchGeometry(next, previousPoints);
    commitSketch(next);
    setStatusMessage(
      `Removed ${sketchDiagnostics.degeneratePieceIds.length} zero-length entity(s).`
    );
  };

  const handleAutoDimensionUnderDefined = () => {
    const arcCentres = new Set<number>(Object.values(sketch.arcs).map((a) => a.centre));
    const contourPts = Object.values(sketch.points).filter((p) => !arcCentres.has(p.id));
    if (contourPts.length === 0) return;

    const next = cloneSketch(sketch);
    let added = 0;

    contourPts.forEach((pt, idx) => {
      const hasDiaOrFixed =
        pt.locked ||
        Object.values(next.constraints).some(
          (c) =>
            (c.kind === 'fixed' && c.refs.includes(pt.id)) ||
            (c.kind === 'diameter' && c.refs[0] === pt.id) ||
            (c.kind === 'distance_x' && c.refs.includes(pt.id))
        );
      if (!hasDiaOrFixed && Math.abs(pt.x) > 0.05) {
        const cid = next.nextId++;
        next.constraints[cid] = {
          id: cid,
          kind: 'diameter',
          refs: [pt.id, AXIS_LINE_ID],
          value: Number((Math.abs(pt.x) * 2).toFixed(6)),
          offsetZ: pt.z + 4 + (idx % 3) * 3,
          offsetX: pt.x * 0.55,
        };
        added++;
      }

      const hasZOrFixed =
        pt.locked ||
        Object.values(next.constraints).some(
          (c) =>
            (c.kind === 'fixed' && c.refs.includes(pt.id)) ||
            (c.kind === 'distance_z' && c.refs.includes(pt.id)) ||
            (c.kind === 'vertical' &&
              c.refs.some((r) => {
                const ln = next.lines[r];
                return ln && (ln.p1 === pt.id || ln.p2 === pt.id);
              }))
        );
      if (!hasZOrFixed && Math.abs(pt.z) > 0.05) {
        const cid = next.nextId++;
        next.constraints[cid] = {
          id: cid,
          kind: 'distance_z',
          refs: [ORIGIN_ID, pt.id],
          value: Number(Math.abs(pt.z).toFixed(6)),
          offsetZ: pt.z * 0.5,
          offsetX: Math.max(pt.x, stock.od * 0.5) + 6 + (idx % 4) * 4,
        };
        added++;
      }
    });

    if (added > 0) {
      solveSketchConstraints(next);
      commitSketch(next);
      setStatusMessage(`Auto-added ${added} baseline Ø/Z dimension(s) to under-defined vertices.`);
    } else {
      setStatusMessage('All primary vertices already have baseline Ø/Z constraints.');
    }
  };

  return (
    <div className={`flex-1 ${isJawMode ? '' : 'min-w-[1100px] '}flex flex-col overflow-hidden bg-tc-s1 select-none`}>
      {/* Top Sketch Bar: Contour Selector (OD / ID) OR Jaw Header, CAD Quick Input, Zoom & DXF */}
      <div className="h-10 shrink-0 bg-tc-s4 border-b border-tc-b2 px-3.5 flex items-center justify-between gap-3 relative">
        <div className="flex items-center gap-2">
          {!isJawMode && onReturnToFlow && (
            <button
              type="button"
              onClick={onReturnToFlow}
              className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 hover:border-tc-amber/60 rounded-sm text-xs font-medium text-tc-fg2 hover:text-tc-amber flex items-center gap-1 cursor-pointer transition-colors"
              title="Return to 3D/2D Machining Flow Workbench"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-tc-amber" />
              Flow
            </button>
          )}
          {isJawMode && (
            <span className="text-xs font-semibold uppercase tracking-wider text-tc-amber whitespace-nowrap">
              CAD Jaw Sketcher
            </span>
          )}

          {isJawMode && jawProfile && onUpdateJawProfile ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={contourName}
                onChange={(e) => onContourNameChange(e.target.value)}
                placeholder="Custom Jaw Name"
                className="bg-tc-s1 border border-tc-b2 rounded-sm px-2 py-0.5 text-xs text-tc-fg1 w-40 focus:border-tc-amber focus:outline-none"
              />
              <div
                className="flex items-center gap-0.5 bg-tc-s1 p-0.5 rounded-sm border border-tc-b2"
                title="Choose whether jaw profile radii automatically track the raw stock OD or stay at fixed radial coordinates"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (jawProfile.radialMode === 'RELATIVE_TO_GRIP') return;
                    const updatedBase = { ...jawProfile, radialMode: 'RELATIVE_TO_GRIP' as const };
                    const remapped =
                      jawEval && jawEval.polygonWorld.length >= 3
                        ? jawProfileFromWorldPolygon(jawEval.polygonWorld, updatedBase, stock)
                        : updatedBase;
                    lastJawSyncedRef.current = jawGeomSignature(remapped);
                    onUpdateJawProfile(remapped);
                  }}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded-xs cursor-pointer whitespace-nowrap ${
                    jawProfile.radialMode === 'RELATIVE_TO_GRIP'
                      ? 'bg-[#38bdf8]/20 text-tc-sky border border-tc-sky/50'
                      : 'text-tc-fg4 hover:text-tc-fg1'
                  }`}
                >
                  Track Stock OD
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (jawProfile.radialMode === 'ABSOLUTE_RADIUS') return;
                    const updatedBase = { ...jawProfile, radialMode: 'ABSOLUTE_RADIUS' as const };
                    const remapped =
                      jawEval && jawEval.polygonWorld.length >= 3
                        ? jawProfileFromWorldPolygon(jawEval.polygonWorld, updatedBase, stock)
                        : updatedBase;
                    lastJawSyncedRef.current = jawGeomSignature(remapped);
                    onUpdateJawProfile(remapped);
                  }}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded-xs cursor-pointer whitespace-nowrap ${
                    jawProfile.radialMode === 'ABSOLUTE_RADIUS'
                      ? 'bg-[#f59e0b]/20 text-tc-amber border border-tc-amber/50'
                      : 'text-tc-fg4 hover:text-tc-fg1'
                  }`}
                >
                  Fixed Radius
                </button>
              </div>
            </div>
          ) : (
            <>
              <div
                className="flex items-center gap-1 bg-tc-s1 p-0.5 rounded-sm border border-tc-b2"
                title="Select whether newly drawn segments are tagged as OD Contour (blue) or ID Feature (orange) in this unified drawing"
              >
                <span className="text-[10px] font-mono text-tc-fg5 pl-1.5 pr-0.5">
                  Draw:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFeature('OD');
                    onContourSideChange?.('OD');
                  }}
                  className={`px-2 py-1 text-xs font-medium rounded-xs cursor-pointer flex items-center gap-1.5 ${
                    activeFeature === 'OD'
                      ? 'bg-[#4682e6]/25 text-tc-sky-hi border border-tc-cad-blue/60'
                      : 'text-tc-fg4 hover:text-tc-fg1'
                  }`}
                >
                  <span className="w-2 h-2 rounded-xs bg-[#4682e6] inline-block" />
                  OD Contour
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFeature('ID');
                    onContourSideChange?.('ID');
                  }}
                  className={`px-2 py-1 text-xs font-medium rounded-xs cursor-pointer flex items-center gap-1.5 ${
                    activeFeature === 'ID'
                      ? 'bg-[#fb923c]/25 text-tc-amber-hi border border-tc-orange/60'
                      : 'text-tc-fg4 hover:text-tc-fg1'
                  }`}
                >
                  <span className="w-2 h-2 rounded-xs bg-[#fb923c] inline-block" />
                  ID Feature
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] font-mono text-tc-fg4">Sketch:</span>
                <input
                  type="text"
                  value={contourName}
                  onChange={(e) => onContourNameChange(e.target.value)}
                  className="bg-tc-s1 border border-tc-b2 rounded-sm px-2 py-0.5 text-xs text-tc-fg1 w-32 focus:border-tc-amber focus:outline-none"
                />
              </div>
            </>
          )}
        </div>

        {/* Center CAD Direct Coordinate / Polar Input Bar + Grid / R/C Settings */}
        <div className="flex items-center gap-1.5 text-xs">
          <div className="flex items-center bg-tc-s1 rounded-sm border border-tc-b2 p-0.5">
            <button
              type="button"
              onClick={() => setGridSnap((v) => !v)}
              className={`px-1.5 py-0.5 rounded-xs text-[11px] font-mono flex items-center gap-1 cursor-pointer ${
                gridSnap
                  ? 'bg-[#38bdf8]/20 text-tc-sky'
                  : 'text-tc-fg5 hover:text-tc-fg3'
              }`}
              title="Toggle Grid Snap to round coordinates to clean increments"
            >
              <Grid className="w-3 h-3" />
              Grid
            </button>
            <select
              value={gridSnapStepMm}
              onChange={(e) => {
                setGridSnapStepMm(Number(e.target.value));
                setGridSnap(true);
              }}
              className="bg-transparent text-[10px] font-mono text-tc-fg4 px-1 focus:outline-none cursor-pointer"
              title={`Grid Snap Increment (${uLabel})`}
            >
              {sketchGridSteps(units).map((step) => (
                <option key={step} value={step} className="bg-tc-s4">
                  {Number(toDisplayLen(step, units).toFixed(4))} {uLabel}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          {!isJawMode && (
            <button
              type="button"
              onClick={() => setShowWorkholdingOverlay((v) => !v)}
              className={`px-2 py-1 rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer border ${
                showWorkholdingOverlay
                  ? 'bg-[#28a05a]/20 border-tc-cad-green/60 text-tc-emerald-hi'
                  : 'bg-tc-s5 border-tc-b3 text-tc-fg5'
              }`}
              title="Toggle Raw Stock Bar & Stepped Chuck Jaws Reference Silhouette"
            >
              <Eye className="w-3 h-3" />
              Stock/Jaws
            </button>
          )}

          {!isJawMode && camSegments && camSegments.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCamToolpathsOverlay((v) => !v)}
              className={`px-2 py-1 rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer border ${
                showCamToolpathsOverlay
                  ? 'bg-[#f59e0b]/20 border-tc-amber/60 text-tc-amber'
                  : 'bg-tc-s5 border-tc-b3 text-tc-fg5 hover:text-tc-fg3'
              }`}
              title="Overlay Live CAM Toolpaths & Residual Stock Envelope directly inside the 2D Sketcher"
            >
              CAM Paths
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !showBlueprintView;
              setShowBlueprintView(next);
            }}
            className={`px-2 py-1 rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer border ${
              showBlueprintView
                ? 'bg-[#38bdf8]/20 border-tc-sky/60 text-tc-sky'
                : 'bg-tc-s5 border-tc-b3 text-tc-fg5'
            }`}
            title="Toggle 2D Shop Blueprint View (Full Symmetric Silhouette + 45° Cross-Section Hatching)"
          >
            <Layers className="w-3 h-3" />
            Blueprint
          </button>

          {/* Snap Controls (OSNAP & Grid Snap) */}
          <button
            type="button"
            onClick={() => setSnapping((v) => !v)}
            className={`px-2 py-1 rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer border ${
              snapping
                ? 'bg-[#f59e0b]/20 border-tc-amber/60 text-tc-amber'
                : 'bg-tc-s5 border-tc-b3 text-tc-fg5'
            }`}
            title="Toggle Object Snap (Endpoints, Midpoints, Intersections, Ortho H/V)"
          >
            <Magnet className="w-3 h-3" />
            OSNAP
          </button>

          {/* Check Sketch & Auto-Dimension Diagnostics */}
          <button
            type="button"
            onClick={() => setDiagnosticsOpen((v) => !v)}
            className={`px-2 py-1 rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer border ${
              sketchDiagnostics.totalIssues > 0
                ? 'bg-amber-500/15 dark:bg-amber-950/60 border-amber-500/60 text-amber-900 dark:text-amber-200'
                : diagnosticsOpen
                ? 'bg-[#10b981]/20 border-tc-emerald/60 text-tc-emerald'
                : 'bg-tc-s5 border-tc-b3 text-tc-emerald'
            }`}
            title="Inspect sketch for open gaps, conflicting relations, or auto-dimension under-defined vertices"
          >
            {sketchDiagnostics.totalIssues > 0 ? (
              <AlertTriangle className="w-3 h-3 text-tc-amber" />
            ) : (
              <ShieldCheck className="w-3 h-3 text-tc-emerald" />
            )}
            Check{sketchDiagnostics.totalIssues > 0 ? ` (${sketchDiagnostics.totalIssues})` : ''}
          </button>

          {!isJawMode && onOpenImportDxf && (
            <button
              type="button"
              onClick={onOpenImportDxf}
              className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-amber cursor-pointer"
              title="Import a DXF profile or STEP / IGES section"
            >
              CAD In
            </button>
          )}

          {!isJawMode && onExportDxf && (
            <button
              type="button"
              onClick={onExportDxf}
              className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-sky cursor-pointer"
              title="Export current OD & ID profiles as CAD .dxf"
            >
              DXF Out
            </button>
          )}
        </div>

        {/* Floating Check Sketch & Auto-Define Diagnostics Popover */}
        {diagnosticsOpen && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute top-10 right-3 z-40 w-80 bg-tc-s3 border border-tc-b3 rounded-sm shadow-2xl p-3 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between border-b border-tc-b2 pb-1.5">
              <span className="font-mono uppercase tracking-wider text-[11px] font-semibold text-tc-amber">
                Sketch Diagnostics &amp; Auto-Define
              </span>
              <button
                type="button"
                onClick={() => setDiagnosticsOpen(false)}
                className="text-tc-fg5 hover:text-tc-fg1 cursor-pointer font-mono"
              >
                ×
              </button>
            </div>

            <div className="bg-tc-s1 border border-tc-b2 rounded-xs p-2 font-mono text-[11px] space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-tc-fg4">Definition State:</span>
                <span
                  className={
                    chainEval.freeDoF === 0 ? 'text-tc-emerald font-semibold' : 'text-tc-sky'
                  }
                >
                  {chainEval.freeDoF === 0
                    ? 'Definition estimate: 0 freedoms'
                    : `Definition estimate: ${chainEval.freeDoF} freedoms`}
                </span>
              </div>
              {chainEval.freeDoF > 0 && (
                <button
                  type="button"
                  onClick={handleAutoDimensionUnderDefined}
                  className="w-full mt-1 py-1 px-2 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/50 rounded-xs text-[10px] font-mono text-tc-sky flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" /> Auto-Dimension Baseline ØX &amp; Z
                </button>
              )}
            </div>

            <label className="flex items-center justify-between gap-2 text-[11px]">
              Endpoint repair tolerance ({uLabel})
              <NumericInput aria-label="Gap repair tolerance" value={gapTolerance} scale={lenScale} onChangeValue={(value) => {
                if (!Number.isFinite(value) || value <= 0) { setStatusMessage('Gap tolerance must be positive.'); return; }
                setGapTolerance(value);
              }} className="w-24 bg-tc-s1 border border-tc-b3 p-1" />
            </label>
            <p className="text-[10px] text-tc-fg4">Only free, same-role endpoints from different edges are eligible. Review highlighted pairs before merging.</p>
            {sketchDiagnostics.totalIssues === 0 ? (
              <div className="text-tc-emerald font-mono text-[11px] flex items-center gap-1.5 py-1">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>No issues detected by the available sketch checks.</span>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {chainEval.problems.map((prob, idx) => (
                  <div
                    key={`prob-${idx}`}
                    className="p-1.5 bg-amber-500/12 dark:bg-amber-950/40 border border-amber-500/40 rounded-xs text-[11px] text-amber-900 dark:text-amber-200"
                  >
                    {prob}
                  </div>
                ))}

                {sketchDiagnostics.nearGaps.length > 0 && (
                  <div className="p-1.5 bg-amber-500/12 dark:bg-amber-950/40 border border-amber-500/40 rounded-xs space-y-1">
                    <div className="text-[11px] text-amber-900 dark:text-amber-200 font-mono">
                      {sketchDiagnostics.nearGaps.length} endpoint pair(s) (≤{toDisplayLen(gapTolerance, units)}{lenUnitLabel(units)})
                    </div>
                    <button
                      type="button"
                      onClick={handleHealMicroGaps}
                      className="w-full py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-xs text-[10px] font-mono cursor-pointer"
                    >
                      {gapPreview ? 'Confirm Merge Highlighted Pairs' : 'Preview Endpoint Repairs'}
                    </button>
                    {gapPreview && <button type="button" onClick={() => setGapPreview(false)} className="w-full py-1 underline">Cancel repair preview</button>}
                  </div>
                )}

                {sketchDiagnostics.degeneratePieceIds.length > 0 && (
                  <div className="p-1.5 bg-amber-500/12 dark:bg-amber-950/40 border border-amber-500/40 rounded-xs space-y-1">
                    <div className="text-[11px] text-amber-900 dark:text-amber-200 font-mono">
                      {sketchDiagnostics.degeneratePieceIds.length} zero-length micro-segment(s)
                    </div>
                    <button
                      type="button"
                      onClick={handlePurgeDegenerate}
                      className="w-full py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-amber/50 text-tc-amber rounded-xs text-[10px] font-mono cursor-pointer"
                    >
                      Remove Degenerate Entities
                    </button>
                  </div>
                )}

                {sketchDiagnostics.conflictingConstraintIds.map((item) => (
                  <div
                    key={`conf-${item.id}`}
                    className="p-1.5 bg-red-500/12 dark:bg-red-950/50 border border-red-500/50 rounded-xs flex items-center justify-between gap-2 text-[10px] font-mono text-red-800 dark:text-red-200"
                  >
                    <span
                      onClick={() => setSelectedConstraint(item.id)}
                      className="truncate cursor-pointer hover:underline"
                      title={item.msg}
                    >
                      {item.msg}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = cloneSketch(sketch);
                        delete next.constraints[item.id];
                        solveSketchConstraints(next);
                        commitSketch(next);
                      }}
                      className="px-1.5 py-0.5 bg-red-500/20 dark:bg-red-900/70 hover:bg-red-800 border border-red-400/50 rounded-xs text-red-900 dark:text-red-100 shrink-0 cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-tc-b2 bg-tc-s4 text-[11px]">
        <form onSubmit={handleCadCoordinateSubmit} className="flex flex-wrap items-center gap-1.5">
          <select aria-label="Coordinate mode" value={coordinateMode} onChange={(e) => setCoordinateMode(e.target.value === 'relative' ? 'relative' : 'absolute')} className="bg-tc-s1 border border-tc-b3 rounded-sm p-1">
            <option value="absolute">Absolute</option><option value="relative">Relative</option>
          </select>
          <label>{coordinateMode === 'relative' ? 'ΔØX' : 'ØX'} <input ref={cadDiaInputRef} aria-label="Exact diameter" value={cadInputDiaX} onChange={(e) => setCadInputDiaX(e.target.value)} placeholder={uLabel} className="w-20 bg-tc-s1 border border-tc-b3 rounded-sm p-1 font-mono" /></label>
          <label>{coordinateMode === 'relative' ? 'ΔZ' : 'Z'} <input aria-label="Exact axial Z" value={cadInputZ} onChange={(e) => setCadInputZ(e.target.value)} placeholder={uLabel} className="w-20 bg-tc-s1 border border-tc-b3 rounded-sm p-1 font-mono" /></label>
          <label>L/R <input ref={cadLenInputRef} aria-label="Exact length or radius" value={cadInputLenOrR} onChange={(e) => setCadInputLenOrR(e.target.value)} placeholder={uLabel} className="w-20 bg-tc-s1 border border-tc-b3 rounded-sm p-1 font-mono" /></label>
          <label>Angle <input aria-label="Exact angle" value={cadInputAngle} onChange={(e) => setCadInputAngle(e.target.value)} className="w-14 bg-tc-s1 border border-tc-b3 rounded-sm p-1 font-mono" /></label>
          <button type="submit" className="px-2 py-1 bg-tc-s5 border border-tc-b3 rounded-sm">Enter point</button>
        </form>
        <label>Select <select aria-label="Selection filter" value={selectionFilter} onChange={(e) => {
          setSelectionFilter(e.target.value as typeof selectionFilter);
          setSelectedPoints(new Set()); setSelectedPieces(new Set()); setSelectedConstraint(null);
        }} className="bg-tc-s1 border border-tc-b3 rounded-sm p-1">
          <option value="all">All entities</option><option value="points">Points only</option><option value="edges">Edges only</option><option value="dimensions">Dimensions only</option>
        </select></label>
        <details className="relative">
          <summary className="cursor-pointer px-2 py-1 border border-tc-b3 rounded-sm">Snap options</summary>
          <div className="absolute top-8 right-0 z-30 bg-tc-s3 border border-tc-b3 shadow-xl p-3 w-48 space-y-1">
            {(Object.keys(snapOptions) as Array<keyof SketchSnapOptions>).map((name) => <label key={name} className="flex gap-2 capitalize">
              <input type="checkbox" checked={snapOptions[name]} onChange={(e) => setSnapOptions((prev) => ({ ...prev, [name]: e.target.checked }))} />{name}
            </label>)}
            <p className="text-tc-fg4">Snap markers position the cursor; relation badges may add persistent relations.</p>
          </div>
        </details>
        {!isJawMode && <button type="button" onClick={() => setProfileBuilderOpen(true)} className="px-2 py-1 bg-tc-s5 border border-tc-b3 rounded-sm text-tc-amber">Profile table ({activeFeature})</button>}
        <button type="button" onClick={() => openTransform(false)} className="px-2 py-1 border border-tc-b3 rounded-sm">Move</button>
        <button type="button" onClick={() => openTransform(true)} className="px-2 py-1 border border-tc-b3 rounded-sm">Duplicate</button>
        <button type="button" onClick={copySelection} className="px-2 py-1 border border-tc-b3 rounded-sm">Copy</button>
        <button type="button" onClick={() => openTransform(true, true)} className="px-2 py-1 border border-tc-b3 rounded-sm">Paste</button>
        <button type="button" onClick={() => {
          setSelectedPieces(expandConnectedSketchPieces(sketch, selectedPieces, activeFeature));
          setStatusMessage('Selected connected contour. Alt-click cycles overlapping entities.');
        }} disabled={!selectedPieces.size} className="px-2 py-1 border border-tc-b3 rounded-sm disabled:opacity-40">Select connected</button>
        {inputError && <span role="alert" className="text-red-600 dark:text-red-400">{inputError}</span>}
      </div>
      {transformOpen && transformPreview && (
        <div role="dialog" aria-label="Move or copy geometry" className="absolute top-36 right-80 z-30 bg-tc-s3 border border-tc-b3 shadow-xl p-4 w-80 space-y-3 text-xs" onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); setTransformOpen(false); }
        }}>
          <h3 className="font-semibold text-tc-amber">{transformCopy ? 'Copy' : 'Move'} geometry preview</h3>
          <label className="block">Anchor <select aria-label="Transform anchor" value={transformAnchor} onChange={(e) => setTransformAnchor(e.target.value === 'origin' ? 'origin' : 'selection')} className="bg-tc-s1 border border-tc-b3 p-1">
            <option value="selection">First selected point</option><option value="origin">Origin</option>
          </select></label>
          <p>Anchor Ø{toDisplayLen(transformPreview.anchor.x * 2, units).toFixed(lenDecimals)} Z{toDisplayLen(transformPreview.anchor.z, units).toFixed(lenDecimals)} {uLabel}</p>
          <label className="flex items-center justify-between">Diameter shift ΔØX ({uLabel}) <NumericInput aria-label="Transform diameter shift" value={transformDx} scale={lenScale} onChangeValue={setTransformDx} className="w-24 bg-tc-s1 border border-tc-b3 p-1" /></label>
          <label className="flex items-center justify-between">Axial shift ΔZ ({uLabel}) <NumericInput aria-label="Transform axial shift" value={transformDz} scale={lenScale} onChangeValue={setTransformDz} className="w-24 bg-tc-s1 border border-tc-b3 p-1" /></label>
          <label className="flex items-center justify-between">Rotation (degrees) <NumericInput aria-label="Transform rotation" value={transformAngle} onChangeValue={setTransformAngle} className="w-24 bg-tc-s1 border border-tc-b3 p-1" /></label>
          <p className="text-tc-fg4">Cyan geometry previews the solved result. Datum dimensions are not copied; fully internal relations are retained.</p>
          {transformPreview.error && <p role="alert" className="text-red-600 dark:text-red-400">{transformPreview.error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTransformOpen(false)} className="p-1 border border-tc-b3">Cancel</button>
            <button type="button" disabled={Boolean(transformPreview.error)} onClick={() => {
              if (commitSketch(transformPreview.model)) {
                setSelectedPoints(new Set(transformPreview.pieces.length ? [] : transformPreview.points));
                setSelectedPieces(new Set(transformPreview.pieces));
                setTransformOpen(false);
              }
            }} className="p-1 border border-tc-b3 text-tc-amber disabled:opacity-40">Apply transform</button>
          </div>
        </div>
      )}
      {editingCornerId !== null && cornerPreview && (
        <div role="dialog" aria-label="Edit corner treatment" className="absolute top-36 right-80 z-30 bg-tc-s3 border border-tc-b3 shadow-xl p-4 w-80 space-y-3 text-xs" onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); setEditingCornerId(null); }
        }}>
          <h3 className="font-semibold text-tc-amber">Edit {sketch.cornerFeatures?.[editingCornerId]?.kind}</h3>
          <label>Size ({uLabel}) <NumericInput aria-label="Corner treatment size" value={cornerSize} scale={lenScale} onChangeValue={setCornerSize} className="w-24 bg-tc-s1 border border-tc-b3 p-1" /></label>
          <p>Preview only. The original drawing is unchanged until Apply.</p>
          {cornerPreview.error && <p role="alert" className="text-red-600 dark:text-red-400">{cornerPreview.error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditingCornerId(null)} className="p-1 border border-tc-b3">Cancel</button>
            <button type="button" disabled={!cornerPreview.model || Boolean(cornerPreview.error)} onClick={() => {
              if (cornerPreview.model && commitSketch(cornerPreview.model)) {
                setSelectedPieces(new Set([cornerPreview.pieceId]));
                setEditingCornerId(null);
              }
            }} className="p-1 border border-tc-b3 text-tc-amber disabled:opacity-40">Apply corner</button>
          </div>
        </div>
      )}
      {!isJawMode && chainEval.problems.length > 0 && (
        <div role="status" className="shrink-0 border-b border-amber-500/60 bg-amber-500/15 text-tc-amber px-3 py-2 text-xs">
          Drawing incomplete — CAM is using the last valid contour for the affected side. {chainEval.problems.join(' · ')}
          <button type="button" onClick={() => setDiagnosticsOpen(true)} className="ml-2 underline">Show problems</button>
        </div>
      )}
      {!isJawMode && profileBuilderOpen && (
        <LatheProfileBuilder profile={activeFeature === 'OD' ? odProfile : idProfile} units={units} onClose={() => setProfileBuilderOpen(false)} onApply={(vertices) => {
          const next = cloneSketch(sketch);
          const replacement = sketchFromCombinedProfiles(activeFeature === 'OD' ? vertices : [], activeFeature === 'ID' ? vertices : []);
          replaceSketchFeature(next, replacement, activeFeature);
          if (commitSketch(next)) { setProfileBuilderOpen(false); fitViewToModel(next, viewWidth, viewHeight); }
        }} />
      )}

      {/* Contextual Operation Chain Selection Bar */}
      {!isJawMode && chainPickTarget && (
        <div className="shrink-0 bg-tc-well-em border-b border-tc-emerald/40 px-3.5 py-2 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crosshair className="w-3.5 h-3.5 text-tc-emerald shrink-0" />
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="font-semibold text-tc-fg1 whitespace-nowrap shrink-0">
                Select Chain for {chainPickTarget.opName}
              </span>
              <span className="text-tc-fg6" aria-hidden="true">
                ·
              </span>
              {chainPickEval && chainPickEval.orderedVertices.length >= 2 ? (
                <span className="font-mono tabular-nums text-[11px] text-tc-emerald-soft truncate">
                  {chainPickEval.orderedVertices.length - 1}{' '}
                  {chainPickEval.orderedVertices.length - 1 === 1 ? 'segment' : 'segments'} · Start Z
                  {toDisplayLen(chainPickEval.orderedVertices[0].z, units).toFixed(dimDecimals)} Ø
                  {toDisplayLen(chainPickEval.orderedVertices[0].x, units).toFixed(dimDecimals)} → End Z
                  {toDisplayLen(
                    chainPickEval.orderedVertices[chainPickEval.orderedVertices.length - 1].z,
                    units
                  ).toFixed(dimDecimals)}{' '}
                  Ø
                  {toDisplayLen(
                    chainPickEval.orderedVertices[chainPickEval.orderedVertices.length - 1].x,
                    units
                  ).toFixed(dimDecimals)}{' '}
                  {uLabel}
                </span>
              ) : (
                <span className="font-mono text-[11px] text-tc-amber-hi truncate">
                  {chainPickEval?.problems[0] ||
                    'Click sketch lines/arcs to toggle · Shift+Click to select connected span'}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const expanded = expandConnectedSketchPieces(
                  sketch,
                  chainPickIds,
                  chainPickTarget.preferredSide
                );
                setChainPickIds(expanded);
              }}
              className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-medium text-tc-fg2 cursor-pointer whitespace-nowrap shrink-0"
              title="Expand selection to connected sketch segments"
            >
              Select Connected
            </button>
            <button
              type="button"
              onClick={() => setChainReversed((v) => !v)}
              disabled={!chainPickEval || chainPickEval.orderedVertices.length < 2}
              className={`px-2.5 py-1 rounded-sm border text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 ${
                chainReversed
                  ? 'bg-[#38bdf8]/20 border-tc-sky/60 text-tc-sky'
                  : 'bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg2'
              }`}
              title="Reverse chain start/end machining direction"
            >
              <ArrowLeftRight className="w-3 h-3" />
              Reverse
            </button>
            <button
              type="button"
              onClick={() => {
                setChainPickIds(new Set());
                setChainLastClickedId(null);
              }}
              disabled={chainPickIds.size === 0}
              className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-40 border border-tc-b3 rounded-sm text-[11px] font-medium text-tc-fg4 hover:text-tc-fg1 cursor-pointer whitespace-nowrap shrink-0"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => onCancelChainPick?.()}
              className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-medium text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <X className="w-3 h-3" />
              Cancel
            </button>
            <button
              type="button"
              disabled={!chainPickEval || chainPickEval.orderedVertices.length < 2}
              onClick={() => {
                if (!chainPickEval || chainPickEval.orderedVertices.length < 2) return;
                onApplyChainPick?.(
                  chainPickTarget.opId,
                  chainPickEval.orderedVertices,
                  Array.from(chainPickIds),
                  chainReversed
                );
              }}
              className="px-3 py-1 bg-[#10b981] hover:bg-[#34d399] disabled:opacity-40 disabled:hover:bg-[#10b981] rounded-sm text-[11px] font-semibold text-[#09130e] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              title="Save selected chain to this operation and return to Program Flow (Enter)"
            >
              <Check className="w-3.5 h-3.5" />
              Apply Chain
            </button>
          </div>
        </div>
      )}

      {/* Main 3-Pane Sketch Area: Left SketchToolbox | Center SketchCanvas | Right ConstraintPanel */}
      <div className="flex-1 flex overflow-hidden">
        {/* 1. LEFT SKETCH TOOLBOX (Compact 4-Column Square Grid with Shortcut Badges — Zero Vertical Overflow) */}
        <aside className="w-[146px] shrink-0 border-r border-tc-b2 bg-tc-s4 p-1.5 overflow-y-auto space-y-2">
          <div className="pb-2 border-b border-tc-b2 space-y-1">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[9.5px] font-bold uppercase tracking-wider text-tc-fg5">
                Edit Sizes
              </span>
              <span className="text-[9.5px] font-mono text-tc-fg6 uppercase">{uLabel}</span>
            </div>
            <div className="space-y-1">
              <label
                className={`flex items-center justify-between gap-1.5 px-0.5 text-[11px] font-medium ${
                  armedAction === 'fillet' ? 'text-tc-amber' : 'text-tc-fg3'
                }`}
                title={`Corner Fillet Radius (${uLabel})`}
              >
                <span>Radius</span>
                <NumericInput
                  value={filletRadiusInput}
                  scale={lenScale}
                  onChangeValue={setFilletRadiusInput}
                  className={`w-16 bg-tc-s1 border rounded-xs px-1.5 py-0.5 text-xs font-mono text-tc-amber text-right tabular-nums focus:border-tc-amber focus:outline-none ${
                    armedAction === 'fillet' ? 'border-tc-amber' : 'border-tc-b2'
                  }`}
                  title={`Corner Fillet Radius (${uLabel})`}
                />
              </label>
              {armedAction === 'fillet' && (
                <div className="grid grid-cols-2 gap-1 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setFilletReverseInput(false)}
                    title="Auto-detect inside/outside corner and apply tangent concave/convex fillet"
                    className={`py-0.5 text-[10px] font-mono rounded-xs border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      !filletReverseInput
                        ? 'bg-[#f59e0b]/20 border-tc-amber text-tc-amber font-semibold'
                        : 'bg-tc-s1 border-tc-b2 text-tc-fg4 hover:text-tc-fg2'
                    }`}
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilletReverseInput(true)}
                    title="Apply inverted (reversed) fillet across the corner chord (or hold Alt while clicking)"
                    className={`py-0.5 text-[10px] font-mono rounded-xs border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      filletReverseInput
                        ? 'bg-[#f59e0b]/20 border-tc-amber text-tc-amber font-semibold'
                        : 'bg-tc-s1 border-tc-b2 text-tc-fg4 hover:text-tc-fg2'
                    }`}
                  >
                    ⇄ Reverse
                  </button>
                </div>
              )}
              <label
                className={`flex items-center justify-between gap-1.5 px-0.5 text-[11px] font-medium ${
                  armedAction === 'chamfer' ? 'text-tc-amber' : 'text-tc-fg3'
                }`}
                title={`Corner Chamfer Size (${uLabel})`}
              >
                <span>Chamfer</span>
                <NumericInput
                  value={chamferSizeInput}
                  scale={lenScale}
                  onChangeValue={setChamferSizeInput}
                  className={`w-16 bg-tc-s1 border rounded-xs px-1.5 py-0.5 text-xs font-mono text-tc-amber text-right tabular-nums focus:border-tc-amber focus:outline-none ${
                    armedAction === 'chamfer' ? 'border-tc-amber' : 'border-tc-b2'
                  }`}
                  title={`Corner Chamfer Size (${uLabel})`}
                />
              </label>
              <label
                className={`flex items-center justify-between gap-1.5 px-0.5 text-[11px] font-medium ${
                  armedAction === 'offset' ? 'text-tc-amber' : 'text-tc-fg3'
                }`}
                title={`Contour Offset Distance (${uLabel})`}
              >
                <span>Offset</span>
                <NumericInput
                  value={offsetDistInput}
                  scale={lenScale}
                  onChangeValue={setOffsetDistInput}
                  className={`w-16 bg-tc-s1 border rounded-xs px-1.5 py-0.5 text-xs font-mono text-tc-amber text-right tabular-nums focus:border-tc-amber focus:outline-none ${
                    armedAction === 'offset' ? 'border-tc-amber' : 'border-tc-b2'
                  }`}
                  title={`Contour Offset Distance (${uLabel})`}
                />
              </label>
            </div>
          </div>

          {TOOLBOX_SECTIONS.map((sec) => {
            const visibleItems = sec.items.filter(
              (item) => !item.onlyMode || item.onlyMode === (isJawMode ? 'JAW' : 'CONTOUR')
            );
            if (visibleItems.length === 0) return null;
            return (
              <div key={sec.heading} className="space-y-0.5">
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-tc-fg5 px-0.5">
                  {sec.heading}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {visibleItems.map((item) => {
                    const isChecked =
                      (item.group === 'tool' && activeTool === item.id && !armedAction) ||
                      ((item.group === 'relation' || item.group === 'modify') &&
                        armedAction === item.id) ||
                      (item.id === 'snap' && snapping) ||
                      (item.id === 'show_relations' && showRelations) ||
                      (item.id === 'show_dimensions' && showDimensions);

                    const isDisabled =
                      (item.id === 'undo' && undoStack.length === 0) ||
                      (item.id === 'redo' && redoStack.length === 0);

                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => handleToolboxClick(item.id, item.group)}
                        title={item.tip}
                        className={`relative w-[31px] h-[30px] flex items-center justify-center rounded-xs border transition-colors cursor-pointer disabled:opacity-30 ${
                          isChecked
                            ? 'bg-[#f59e0b]/25 border-tc-amber text-tc-fg1'
                            : 'bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg3'
                        }`}
                      >
                        <SketchIconSvg name={item.id} />
                        {item.hotkey && (
                          <span className="absolute bottom-0 right-0.5 text-[7px] leading-none font-mono text-tc-fg4 pointer-events-none">
                            {item.hotkey}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Sketch cleanup actions */}
          <div className="pt-1.5 border-t border-tc-b2 space-y-1">
            <button
              type="button"
              onClick={() => {
                const next = cloneSketch(sketch);
                const removed = removeUnusedSketchPoints(next);
                if (removed === 0) {
                  setStatusMessage('No unused sketch points to remove');
                  return;
                }
                setSelectedPoints(new Set());
                setSelectedPieces(new Set());
                setSelectedConstraint(null);
                setPendingPoints([]);
                setActionPicks([]);
                commitSketch(next);
                setStatusMessage(`Removed ${removed} unused point${removed === 1 ? '' : 's'} and associated relations/dimensions`);
              }}
              className="w-full py-1 px-2 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[10px] font-mono text-tc-fg4 flex items-center justify-center gap-1 cursor-pointer"
              title="Remove all points unused by lines or arcs, including standalone points and their relations/dimensions (Undoable)"
            >
              <Trash2 className="w-3 h-3" /> Remove Unused Points
            </button>
            <button
              type="button"
              onClick={() => {
                if (
                  Object.keys(sketch.lines).length === 0 &&
                  Object.keys(sketch.arcs).length === 0 &&
                  Object.keys(sketch.points).length === 0
                ) {
                  return;
                }
                const emptyModel: SketchModel = {
                  points: {},
                  lines: {},
                  arcs: {},
                  constraints: {},
                  nextId: 1,
                };
                setSelectedPoints(new Set());
                setSelectedPieces(new Set());
                setSelectedConstraint(null);
                setPendingPoints([]);
                commitSketch(emptyModel);
                setActiveTool('line');
              }}
              className="w-full py-1 px-2 bg-tc-s5 hover:bg-red-500/12 dark:bg-red-950/50 border border-tc-b3 hover:border-red-500/40 rounded-xs text-[10px] font-mono text-tc-fg4 hover:text-red-900 dark:hover:text-red-200 flex items-center justify-center gap-1 cursor-pointer"
              title="Clear all sketch lines/points to draw a new contour from scratch (Undoable)"
            >
              <Trash2 className="w-3 h-3" /> Clear All
            </button>
          </div>
        </aside>

        {/* 2. CENTER SKETCH CANVAS */}
        <div
          ref={canvasWrapRef}
          className="flex-1 flex flex-col overflow-hidden relative bg-tc-s2"
        >
          {/* Top-Left & Top-Right Coordinate & Mode Readout */}
          <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between pointer-events-none z-10">
            <div className="bg-tc-s4/95 border border-tc-b2 px-2.5 py-1 rounded-sm text-[11px] font-mono text-tc-fg3 flex items-center gap-2.5">
              <span className="text-tc-amber font-semibold">
                Tool: {armedAction ? armedAction.toUpperCase() : activeTool.toUpperCase()}
              </span>
              <span className="text-tc-fg6">·</span>
              <span className="tabular-nums">
                Z {toDisplayLen(hoverSnap.z, units).toFixed(dimDecimals)} {uLabel} · X(R){' '}
                {toDisplayLen(hoverSnap.x, units).toFixed(dimDecimals)} {uLabel} · ØX{' '}
                {toDisplayLen(hoverSnap.x * 2, units).toFixed(dimDecimals)} {uLabel}
              </span>
              {measurePoints.length === 2 &&
                (() => {
                  const [start, end] = measurePoints;
                  const deltaZ = Math.abs(end.z - start.z);
                  const deltaDiameter = Math.abs(end.x - start.x) * 2;
                  const distance = Math.hypot(end.z - start.z, end.x - start.x);
                  return (
                    <>
                      <span className="text-tc-fg6">·</span>
                      <span className="text-cyan-500 tabular-nums">
                        ΔZ {toDisplayLen(deltaZ, units).toFixed(dimDecimals)} {uLabel} · ΔØ{' '}
                        {toDisplayLen(deltaDiameter, units).toFixed(dimDecimals)} {uLabel} · L{' '}
                        {toDisplayLen(distance, units).toFixed(dimDecimals)} {uLabel}
                      </span>
                    </>
                  );
                })()}
              {hoverSnap.snapKind && (
                <>
                  <span className="text-tc-fg6">·</span>
                  <span className="px-1.5 py-0.2 bg-[#10b981]/20 border border-tc-emerald/50 text-tc-emerald text-[10px] rounded-xs">
                    SNAP: {hoverSnap.snapKind}
                  </span>
                </>
              )}
            </div>

            <div className="bg-tc-s4/95 border border-tc-b2 px-2.5 py-1 rounded-sm text-[11px] font-mono flex items-center gap-3">
              {isJawMode ? (
                <>
                  <span className="flex items-center gap-1 text-tc-cad-blue">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#4682e6] inline-block" /> Jaw Outline
                  </span>
                  <span className="flex items-center gap-1 text-tc-amber">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#f59e0b] inline-block" /> Workpiece Stop
                  </span>
                  <span className="flex items-center gap-1 text-tc-cad-mag">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#e628c8] inline-block" /> Selected
                  </span>
                  <span className="flex items-center gap-1 text-tc-cad-green">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#28a05a] inline-block" /> Stock / Chuck
                  </span>
                </>
              ) : (
                <>
                  <span className="flex items-center gap-1 text-tc-cad-blue">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#4682e6] inline-block" /> OD Contour
                  </span>
                  <span className="flex items-center gap-1 text-tc-orange">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#fb923c] inline-block" /> ID Feature
                  </span>
                  <span className="flex items-center gap-1 text-tc-cad-mag">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#e628c8] inline-block" /> Selected
                  </span>
                  <span className="flex items-center gap-1 text-tc-cad-green">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#28a05a] inline-block" /> Stock/Axis
                  </span>
                </>
              )}
              <span className="text-tc-fg6">·</span>
              <span className="text-tc-fg4">
                Grid {toDisplayLen(gridStepMm, units)} {uLabel}
              </span>
            </div>
          </div>

          {pendingPoints.length > 0 && ['line', 'centerline', 'circle'].includes(activeTool) && (
            <form aria-label="Cursor exact input" onSubmit={handleCadCoordinateSubmit} onMouseDown={(e) => e.stopPropagation()}
              className="absolute z-20 flex items-center gap-1 bg-tc-s3 border border-tc-b3 rounded-sm p-1 shadow-lg text-[10px]"
              style={{ left: Math.max(4, Math.min(viewWidth - 235, lastMousePx.x + 18)), top: Math.max(30, Math.min(viewHeight - 85, lastMousePx.y + 18)) }}>
              <label>{activeTool === 'circle' ? 'R' : 'L'} <input aria-label="Cursor length or radius" value={cadInputLenOrR} onChange={(e) => setCadInputLenOrR(e.target.value)} placeholder={uLabel} className="w-16 bg-tc-s1 border border-tc-b3 p-1 font-mono" /></label>
              {activeTool !== 'circle' && <label>° <input aria-label="Cursor angle" value={cadInputAngle} onChange={(e) => setCadInputAngle(e.target.value)} className="w-12 bg-tc-s1 border border-tc-b3 p-1 font-mono" /></label>}
              <button type="submit" className="px-1 text-tc-amber">Enter</button>
            </form>
          )}
          {/* Floating Bottom-Right CAD Zoom & Navigation Toolbar */}
          <div className="absolute bottom-11 right-3 z-10 flex items-center gap-1 bg-tc-s4/95 border border-tc-b2 p-1 rounded-sm shadow-lg">
            <button
              type="button"
              onClick={() => {
                setActiveTool((t) => (t === 'pan' ? 'select' : 'pan'));
                setArmedAction(null);
              }}
              className={`p-1.5 rounded-xs cursor-pointer ${
                activeTool === 'pan' || spacePressed
                  ? 'bg-[#f59e0b] text-[#141517]'
                  : 'text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5'
              }`}
              title="Pan View Tool (or hold Spacebar / Middle-Mouse button)"
            >
              <Hand className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTool((t) => (t === 'zoom_box' ? 'select' : 'zoom_box'));
                setArmedAction(null);
              }}
              className={`p-1.5 rounded-xs cursor-pointer ${
                activeTool === 'zoom_box'
                  ? 'bg-[#f59e0b] text-[#141517]'
                  : 'text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5'
              }`}
              title="Zoom Window: drag a box to magnify a specific area"
            >
              <ScanSearch className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-tc-s7 mx-0.5" />
            <button
              type="button"
              onClick={() => zoomAtCenter(1 / 1.25)}
              className="p-1.5 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5 rounded-xs cursor-pointer"
              title="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitViewToModel(sketch, viewWidth, viewHeight)}
              className="px-2 py-0.5 text-[11px] font-mono text-tc-fg2 hover:text-tc-amber tabular-nums cursor-pointer"
              title="Current Zoom Scale — Click to Fit View (F)"
            >
              {Math.round((scale / 6.5) * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomAtCenter(1.25)}
              className="p-1.5 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5 rounded-xs cursor-pointer"
              title="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-tc-s7 mx-0.5" />
            <button
              type="button"
              onClick={zoomToSelection}
              disabled={selectedPoints.size === 0 && selectedPieces.size === 0}
              className="p-1.5 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5 disabled:opacity-35 rounded-xs cursor-pointer"
              title="Zoom to Selected Entities"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitViewToModel(sketch, viewWidth, viewHeight)}
              className="px-2 py-1 text-[11px] font-mono text-tc-fg3 hover:text-tc-fg1 hover:bg-tc-s5 rounded-xs flex items-center gap-1 cursor-pointer"
              title="Zoom to Fit Entire Part & Stock (Shortcut: F)"
            >
              <Maximize2 className="w-3.5 h-3.5 text-tc-amber" />
              Fit
            </button>
          </div>

          <svg
            ref={svgRef}
            aria-label="Part drawing canvas"
            viewBox={`0 0 ${viewWidth} ${viewHeight}`}
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleCanvasMouseMove}
            onDoubleClick={handleCanvasDoubleClick}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-full h-full flex-1 ${
              dragState?.mode === 'pan' || activeTool === 'pan' || spacePressed
                ? dragState?.mode === 'pan'
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : dragState?.mode === 'move_elements'
                ? 'cursor-grabbing'
                : activeTool === 'zoom_box'
                ? 'cursor-zoom-in'
                : activeTool === 'select' && !armedAction
                ? (hoverPointId !== null && hoverPointId > 0) ||
                  (hoverPieceId !== null && hoverPieceId > 0)
                  ? 'cursor-move'
                  : 'cursor-default'
                : 'cursor-crosshair'
            }`}
          >
            <defs>
              <pattern
                id="sketchSectionHatch"
                width="8"
                height="8"
                patternTransform="rotate(45 0 0)"
                patternUnits="userSpaceOnUse"
              >
                <line x1="0" y1="0" x2="0" y2="8" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.22" />
              </pattern>
              <pattern
                id="sketchSectionHatchLower"
                width="8"
                height="8"
                patternTransform="rotate(-45 0 0)"
                patternUnits="userSpaceOnUse"
              >
                <line x1="0" y1="0" x2="0" y2="8" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.16" />
              </pattern>
              <marker
                id="cadArrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={isLight ? '#495160' : '#d4d4d8'} />
              </marker>
              <marker
                id="cadArrowSel"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#e628c8" />
              </marker>
            </defs>

            {/* Dynamic Millimeter Grid */}
            {(() => {
              const zStart = Math.floor(toWorld(0, 0).z / gridStepMm) * gridStepMm;
              const zEnd = Math.ceil(toWorld(viewWidth, 0).z / gridStepMm) * gridStepMm;
              const xStart = Math.floor(toWorld(0, viewHeight).x / gridStepMm) * gridStepMm;
              const xEnd = Math.ceil(toWorld(0, 0).x / gridStepMm) * gridStepMm;

              const lines: React.ReactNode[] = [];
              for (let z = zStart; z <= zEnd; z += gridStepMm) {
                const { sx } = toScreen(0, z);
                const isZero = Math.abs(z) < 1e-4;
                const isMajor = Math.abs(z % (gridStepMm * 5)) < 1e-4;
                lines.push(
                  <g key={`gz-${z}`}>
                    <line
                      x1={sx}
                      y1={0}
                      x2={sx}
                      y2={viewHeight}
                      stroke={
                        isZero
                          ? isLight
                            ? '#15803d'
                            : '#28a05a'
                          : isMajor
                          ? isLight
                            ? '#b6bfcd'
                            : '#282b32'
                          : isLight
                          ? '#cbd2df'
                          : '#1f2126'
                      }
                      strokeWidth={isZero ? 1.4 : 1}
                      strokeOpacity={isZero ? 0.65 : 0.9}
                    />
                    {isMajor && (
                      <text
                        x={sx + 3}
                        y={viewHeight - 8}
                        fill={isLight ? '#555e70' : '#52555e'}
                        className="text-[9px] font-mono"
                      >
                        Z{Number(z.toFixed(1))}
                      </text>
                    )}
                  </g>
                );
              }
              for (let x = xStart; x <= xEnd; x += gridStepMm) {
                const { sy } = toScreen(x, 0);
                const isMajor = Math.abs(x % (gridStepMm * 5)) < 1e-4;
                lines.push(
                  <g key={`gx-${x}`}>
                    <line
                      x1={0}
                      y1={sy}
                      x2={viewWidth}
                      y2={sy}
                      stroke={isMajor ? (isLight ? '#b6bfcd' : '#282b32') : isLight ? '#cbd2df' : '#1f2126'}
                      strokeWidth={1}
                    />
                    {isMajor && Math.abs(x) > 0.1 && (showBlueprintView || x > 0) && (
                      <text
                        x={8}
                        y={sy - 3}
                        fill={isLight ? '#555e70' : '#52555e'}
                        className="text-[9px] font-mono"
                      >
                        {x < 0 ? '-' : ''}Ø{Number((Math.abs(x) * 2).toFixed(1))}
                      </text>
                    )}
                  </g>
                );
              }
              return lines;
            })()}

            {/* Reference Workholding Overlay: Jaw Mode vs Part Contour Mode */}
            {isJawMode ? (
              (() => {
                const gripR = computeStockGripRadius(stock);
                const jawPoly = jawEval?.polygonWorld || [];
                const jawMinZ =
                  jawPoly.length > 0
                    ? jawPoly.reduce((m, p) => Math.min(m, p.z), Infinity)
                    : -stock.stickout - (jawProfile?.jawLengthMm || 35);
                const jawMaxZ =
                  jawPoly.length > 0
                    ? jawPoly.reduce((m, p) => Math.max(m, p.z), -Infinity)
                    : -stock.stickout;
                const isPowerChuck = stock.chuckId === 'chuck_200_power';
                const chuckLen = isPowerChuck ? 52 : 42;
                const chuckOuterR = Math.max(gripR + 36, isPowerChuck ? 100 : 80);
                const chuckFaceZ = jawMinZ;
                const chuckBackZ = chuckFaceZ - chuckLen;
                const stopOffset = jawProfile?.shoulderOffsetFromNoseMm ?? 14;
                const stopZ = jawMaxZ - stopOffset;

                const chuckTopLeft = toScreen(chuckOuterR, chuckBackZ);
                const chuckBotRight = toScreen(showBlueprintView ? -chuckOuterR : 0, chuckFaceZ);
                const tl = toScreen(stock.od * 0.5, Math.min(chuckBackZ - 12, -stock.length));
                const br = toScreen(stock.id * 0.5, stock.faceAllow);
                const botTl = toScreen(-stock.id * 0.5, Math.min(chuckBackZ - 12, -stock.length));
                const botBr = toScreen(-stock.od * 0.5, stock.faceAllow);

                const stopTop = toScreen(chuckOuterR * 0.85, stopZ);
                const stopBot = toScreen(Math.max(0, gripR - 8), stopZ);
                const stopDiamond = toScreen(gripR, stopZ);
                const nosePos = toScreen(gripR, jawMaxZ);

                const upperHatchPts = jawPoly
                  .map((p) => {
                    const s = toScreen(p.x, p.z);
                    return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                  })
                  .join(' ');
                const lowerHatchPts = jawPoly
                  .map((p) => {
                    const s = toScreen(-p.x, p.z);
                    return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                  })
                  .join(' ');

                return (
                  <g className="pointer-events-none">
                    {/* Chuck Body */}
                    <rect
                      x={chuckTopLeft.sx}
                      y={chuckTopLeft.sy}
                      width={Math.max(4, chuckBotRight.sx - chuckTopLeft.sx)}
                      height={Math.max(4, chuckBotRight.sy - chuckTopLeft.sy)}
                      fill={isLight ? '#b2bac8' : '#23262d'}
                      fillOpacity="0.65"
                      stroke={isLight ? '#646e80' : '#52525b'}
                      strokeWidth="1.2"
                    />
                    <text
                      x={chuckTopLeft.sx + 6}
                      y={chuckTopLeft.sy + 14}
                      fill={isLight ? '#495160' : '#71717a'}
                      className="text-[9.5px] font-mono uppercase"
                    >
                      CHUCK BODY
                    </text>

                    {/* Raw Stock Bar Ghost */}
                    <rect
                      x={tl.sx}
                      y={tl.sy}
                      width={Math.max(1, br.sx - tl.sx)}
                      height={Math.max(1, br.sy - tl.sy)}
                      fill="#28a05a"
                      fillOpacity="0.06"
                      stroke="#28a05a"
                      strokeWidth="1.2"
                      strokeDasharray="4 3"
                      strokeOpacity="0.65"
                    />
                    {showBlueprintView && (
                      <rect
                        x={botTl.sx}
                        y={botTl.sy}
                        width={Math.max(1, botBr.sx - botTl.sx)}
                        height={Math.max(1, botBr.sy - botTl.sy)}
                        fill="#28a05a"
                        fillOpacity="0.04"
                        stroke="#28a05a"
                        strokeWidth="1.1"
                        strokeDasharray="4 3"
                        strokeOpacity="0.45"
                      />
                    )}
                    <text
                      x={nosePos.sx + 6}
                      y={tl.sy - 5}
                      fill="#28a05a"
                      className="text-[9.5px] font-mono"
                    >
                      Stock Ø{toDisplayLen(stock.od, units).toFixed(dimDecimals)} {uLabel} · Grip R
                      {toDisplayLen(gripR, units).toFixed(dimDecimals)} · Jaw Nose Z
                      {toDisplayLen(-stock.stickout, units).toFixed(1)}
                    </text>

                    {/* 2D Section Hatch & Symmetric Lower Mirror of Drawn Jaw */}
                    {showBlueprintView && jawPoly.length >= 3 && (
                      <g>
                        <polygon points={upperHatchPts} fill="url(#sketchSectionHatch)" />
                        <polygon
                          points={lowerHatchPts}
                          fill="url(#sketchSectionHatchLower)"
                          stroke="#4682e6"
                          strokeWidth="1.5"
                          strokeOpacity="0.65"
                        />
                      </g>
                    )}

                    {/* Workpiece Stop Shoulder Witness Line & Diamond */}
                    <line
                      x1={stopTop.sx}
                      y1={stopTop.sy}
                      x2={stopBot.sx}
                      y2={stopBot.sy}
                      stroke="#f59e0b"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                    <polygon
                      points={`${stopDiamond.sx},${stopDiamond.sy - 6} ${
                        stopDiamond.sx + 6
                      },${stopDiamond.sy} ${stopDiamond.sx},${stopDiamond.sy + 6} ${
                        stopDiamond.sx - 6
                      },${stopDiamond.sy}`}
                      fill="#f59e0b"
                      stroke="#141517"
                      strokeWidth="1.2"
                    />
                    <text
                      x={stopTop.sx + 4}
                      y={stopTop.sy + 10}
                      fill="#f59e0b"
                      className="text-[9.5px] font-mono font-semibold"
                    >
                      STOP (-{toDisplayLen(stopOffset, units).toFixed(dimDecimals)} {uLabel})
                    </text>
                  </g>
                );
              })()
            ) : (
              <>
                {/* Locked Raw Stock & Stepped Chuck Jaws Reference Outline */}
                {showWorkholdingOverlay && (() => {
                  const wh = computeWorkholdingGeometry(stock);
                  const tl = toScreen(stock.od * 0.5, wh.barBackZ);
                  const br = toScreen(stock.id * 0.5, stock.faceAllow);
                  const botTl = toScreen(-stock.id * 0.5, wh.barBackZ);
                  const botBr = toScreen(-stock.od * 0.5, stock.faceAllow);
                  const clampNose = toScreen(stock.od * 0.5, wh.jawNoseZ);
                  const jawPts = wh.jawPolygon2D
                    .map((pt) => {
                      const s = toScreen(pt.r, pt.z);
                      return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                    })
                    .join(' ');
                  const jawPtsLower = wh.jawPolygon2D
                    .map((pt) => {
                      const s = toScreen(-pt.r, pt.z);
                      return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                    })
                    .join(' ');
                  const shTop = toScreen(wh.gripR, wh.shoulderZ);
                  const shBot = toScreen(Math.max(0, wh.gripR - 6), wh.shoulderZ);
                  const landEnd = toScreen(wh.gripR, wh.clampLandEndZ);
                  return (
                    <g className="pointer-events-none">
                      <rect
                        x={tl.sx}
                        y={tl.sy}
                        width={Math.max(1, br.sx - tl.sx)}
                        height={Math.max(1, br.sy - tl.sy)}
                        fill="#28a05a"
                        fillOpacity="0.04"
                        stroke="#28a05a"
                        strokeWidth="1.2"
                        strokeDasharray="4 3"
                        strokeOpacity="0.55"
                      />
                      {showBlueprintView && (
                        <rect
                          x={botTl.sx}
                          y={botTl.sy}
                          width={Math.max(1, botBr.sx - botTl.sx)}
                          height={Math.max(1, botBr.sy - botTl.sy)}
                          fill="#28a05a"
                          fillOpacity="0.03"
                          stroke="#28a05a"
                          strokeWidth="1.1"
                          strokeDasharray="4 3"
                          strokeOpacity="0.4"
                        />
                      )}
                      {/* Stepped / Soft-Bored Chuck Jaw Silhouette */}
                      <polygon
                        points={jawPts}
                        fill={isLight ? '#8f99ab' : '#3d414a'}
                        fillOpacity="0.55"
                        stroke={isLight ? '#555e70' : '#71717a'}
                        strokeWidth="1.2"
                      />
                      {showBlueprintView && (
                        <polygon
                          points={jawPtsLower}
                          fill={isLight ? '#8f99ab' : '#3d414a'}
                          fillOpacity="0.42"
                          stroke={isLight ? '#555e70' : '#71717a'}
                          strokeWidth="1.1"
                        />
                      )}
                      <polyline
                        points={`${shBot.sx.toFixed(1)},${shBot.sy.toFixed(1)} ${shTop.sx.toFixed(
                          1
                        )},${shTop.sy.toFixed(1)} ${landEnd.sx.toFixed(1)},${landEnd.sy.toFixed(1)}`}
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="2"
                      />
                      <line
                        x1={clampNose.sx}
                        y1={clampNose.sy - 10}
                        x2={clampNose.sx}
                        y2={showBlueprintView ? botBr.sy : br.sy}
                        stroke="#f59e0b"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                        strokeOpacity="0.45"
                      />
                      <text
                        x={clampNose.sx + 4}
                        y={tl.sy - 5}
                        fill="#28a05a"
                        className="text-[9.5px] font-mono"
                      >
                        Raw Part Ø{toDisplayLen(stock.od, units)}{lenUnitLabel(units)} · Jaw Nose Z-{toDisplayLen(stock.stickout, units)}{lenUnitLabel(units)} · {wh.anchorLabel} (Z{toDisplayLen(wh.shoulderZ, units)}{lenUnitLabel(units)})
                      </text>
                    </g>
                  );
                })()}

                {/* Live CAM Residual Stock & Toolpaths Ghost Overlay inside Sketcher */}
                {showCamToolpathsOverlay && camSegments && camSegments.length > 0 && (
                  <g className="pointer-events-none">
                    {residualPoly && residualPoly.length >= 3 && (
                      <polygon
                        points={residualPoly
                          .map((pt) => {
                            const s = toScreen(pt.r, pt.z);
                            return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                          })
                          .join(' ')}
                        fill="#a8946a"
                        fillOpacity="0.16"
                        stroke="#d4c098"
                        strokeWidth="1"
                        strokeOpacity="0.45"
                      />
                    )}
                    {camSegments.map((seg, sIdx) => {
                      const p1 = toScreen(seg.from.x * 0.5, seg.from.z);
                      const p2 = toScreen(seg.to.x * 0.5, seg.to.z);
                      const col = seg.collision
                        ? '#ef4444'
                        : toolpathMoveColor(seg.type, isLight);
                      if (seg.arc) {
                        const steps = 12;
                        const pts: string[] = [];
                        for (let i = 0; i <= steps; i++) {
                          const ang =
                            seg.arc.startA + (seg.arc.endA - seg.arc.startA) * (i / steps);
                          const sp = toScreen(
                            seg.arc.cr + seg.arc.r * Math.sin(ang),
                            seg.arc.cz + seg.arc.r * Math.cos(ang)
                          );
                          pts.push(`${i === 0 ? 'M' : 'L'} ${sp.sx.toFixed(1)} ${sp.sy.toFixed(1)}`);
                        }
                        return (
                          <path
                            key={`camg-${sIdx}`}
                            d={pts.join(' ')}
                            fill="none"
                            stroke={col}
                            strokeWidth={seg.collision ? 2.2 : 1.15}
                            strokeOpacity={seg.type === 'RAPID' ? 0.35 : 0.62}
                          />
                        );
                      }
                      return (
                        <line
                          key={`camg-${sIdx}`}
                          x1={p1.sx}
                          y1={p1.sy}
                          x2={p2.sx}
                          y2={p2.sy}
                          stroke={col}
                          strokeWidth={seg.collision ? 2.2 : 1.1}
                          strokeDasharray={seg.type === 'RAPID' ? '4 3' : undefined}
                          strokeOpacity={seg.type === 'RAPID' ? 0.35 : 0.58}
                        />
                      );
                    })}
                  </g>
                )}

                {/* 2D Shop Blueprint Layer: 45° ANSI Section Cross-Hatch & Full Cylindrical Lower Mirror */}
                {showBlueprintView && (() => {
                  const effOdVerts =
                    combinedEval.od.orderedVertices.length >= 2
                      ? combinedEval.od.orderedVertices
                      : odProfile;
                  const effIdVerts =
                    combinedEval.id.pieceCount === 0
                      ? []
                      : combinedEval.id.orderedVertices.length >= 2
                      ? combinedEval.id.orderedVertices
                      : idProfile;
                  const odResolved = resolveProfile(effOdVerts);
                  const idResolved = resolveProfile(effIdVerts);
                  const hasOd = odResolved.poly.length >= 2;
                  const hasId = idResolved.poly.length >= 2;
                  if (!hasOd && !hasId) return null;

                  const upperPts = hasOd ? odResolved.poly : idResolved.poly;
                  const lowerBoundary =
                    hasOd && hasId
                      ? [...idResolved.poly].reverse()
                      : [
                          { z: upperPts[upperPts.length - 1].z, r: 0 },
                          { z: upperPts[0].z, r: 0 },
                        ];

                  const upperSectionPoly = [...upperPts, ...lowerBoundary]
                    .map((p) => {
                      const s = toScreen(p.r, p.z);
                      return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                    })
                    .join(' ');

                  const lowerSectionPoly = [...upperPts, ...lowerBoundary]
                    .map((p) => {
                      const s = toScreen(-p.r, p.z);
                      return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                    })
                    .join(' ');

                  const mirroredOdLine = hasOd
                    ? odResolved.poly
                        .map((p) => {
                          const s = toScreen(-p.r, p.z);
                          return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                        })
                        .join(' ')
                    : '';

                  const mirroredIdLine = hasId
                    ? idResolved.poly
                        .map((p) => {
                          const s = toScreen(-p.r, p.z);
                          return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                        })
                        .join(' ')
                    : '';

                  return (
                    <g className="pointer-events-none">
                      <polygon points={upperSectionPoly} fill="url(#sketchSectionHatch)" />
                      <polygon points={lowerSectionPoly} fill="url(#sketchSectionHatchLower)" />
                      {mirroredOdLine && (
                        <polyline
                          points={mirroredOdLine}
                          fill="none"
                          stroke="#4682e6"
                          strokeWidth="1.6"
                          strokeOpacity="0.68"
                        />
                      )}
                      {mirroredIdLine && (
                        <polyline
                          points={mirroredIdLine}
                          fill="none"
                          stroke="#fb923c"
                          strokeWidth="1.7"
                          strokeOpacity="0.78"
                        />
                      )}
                    </g>
                  );
                })()}
              </>
            )}

            {/* Spindle Axis Centre Line (AXIS_LINE_ID = -2) */}
            {(() => {
              const { sy } = toScreen(0, 0);
              const isAxisPicked =
                hoverPieceId === AXIS_LINE_ID ||
                dimPicks.some((p) => p.id === AXIS_LINE_ID);
              return (
                <g>
                  <line
                    x1={0}
                    y1={sy}
                    x2={viewWidth}
                    y2={sy}
                    stroke={isAxisPicked ? '#e628c8' : '#28a05a'}
                    strokeWidth={isAxisPicked ? 3 : 1.6}
                    strokeDasharray="10 4 2 4"
                  />
                  <text
                    x={12}
                    y={sy + 13}
                    fill="#28a05a"
                    className="text-[9.5px] font-mono pointer-events-none"
                  >
                    SPINDLE AXIS (X=0 · Dimension to here for Ø Diameter)
                  </text>
                </g>
              );
            })()}

            {/* Part Zero Datum Target Symbol at (0, 0) */}
            {(() => {
              const o = toScreen(0, 0);
              const isOrigPicked =
                hoverPointId === ORIGIN_ID ||
                selectedPoints.has(ORIGIN_ID) ||
                dimPicks.some((p) => p.id === ORIGIN_ID);
              const r = isOrigPicked ? 8.5 : 7;
              const arm = r + 5;
              const quadFill = isOrigPicked ? '#e628c8' : '#ef4444';
              const strokeCol = isOrigPicked ? '#e628c8' : isLight ? '#1e2430' : '#f4f4f5';
              return (
                <g className="cursor-pointer">
                  {/* Generous transparent hit area for clicking Part Zero */}
                  <circle cx={o.sx} cy={o.sy} r={13} fill="transparent" />
                  {/* Datum Crosshairs */}
                  <line x1={o.sx - arm} y1={o.sy} x2={o.sx + arm} y2={o.sy} stroke={strokeCol} strokeWidth={1.3} className="pointer-events-none" />
                  <line x1={o.sx} y1={o.sy - arm} x2={o.sx} y2={o.sy + arm} stroke={strokeCol} strokeWidth={1.3} className="pointer-events-none" />
                  {/* CNC Datum Target Base Circle */}
                  <circle cx={o.sx} cy={o.sy} r={r} fill={isLight ? '#eaedf2' : '#141517'} stroke={strokeCol} strokeWidth={1.5} className="pointer-events-none" />
                  {/* Alternating Filled Quadrants (Top-Right & Bottom-Left) */}
                  <path
                    d={`M ${o.sx} ${o.sy} L ${o.sx + r} ${o.sy} A ${r} ${r} 0 0 0 ${o.sx} ${o.sy - r} Z`}
                    fill={quadFill}
                    className="pointer-events-none"
                  />
                  <path
                    d={`M ${o.sx} ${o.sy} L ${o.sx - r} ${o.sy} A ${r} ${r} 0 0 0 ${o.sx} ${o.sy + r} Z`}
                    fill={quadFill}
                    className="pointer-events-none"
                  />
                  <circle cx={o.sx} cy={o.sy} r={r} fill="none" stroke={strokeCol} strokeWidth={1.4} className="pointer-events-none" />
                  {/* Z0 Part Zero Callout */}
                  <rect
                    x={o.sx + 9}
                    y={o.sy + 5}
                    width={20}
                    height={13}
                    rx={2}
                    fill={isLight ? '#eaedf2' : '#141517'}
                    fillOpacity={0.92}
                    stroke={isOrigPicked ? '#e628c8' : '#ef4444'}
                    strokeWidth={0.9}
                    className="pointer-events-none"
                  />
                  <text
                    x={o.sx + 19}
                    y={o.sy + 14.5}
                    textAnchor="middle"
                    fill={isOrigPicked ? '#e628c8' : isLight ? '#b91c1c' : '#fca5a5'}
                    className="text-[9px] font-mono font-bold pointer-events-none"
                  >
                    Z0
                  </text>
                </g>
              );
            })()}

            {/* Ortho / Alignment / Inferred Relation Guide Lines */}
            {hoverSnap.alignGuideX !== undefined && (
              <line
                x1={0}
                y1={toScreen(hoverSnap.alignGuideX, 0).sy}
                x2={viewWidth}
                y2={toScreen(hoverSnap.alignGuideX, 0).sy}
                stroke="#38bdf8"
                strokeWidth="1"
                strokeDasharray="4 4"
                strokeOpacity="0.65"
                className="pointer-events-none"
              />
            )}
            {hoverSnap.alignGuideZ !== undefined && (
              <line
                x1={toScreen(0, hoverSnap.alignGuideZ).sx}
                y1={0}
                x2={toScreen(0, hoverSnap.alignGuideZ).sx}
                y2={viewHeight}
                stroke="#38bdf8"
                strokeWidth="1"
                strokeDasharray="4 4"
                strokeOpacity="0.65"
                className="pointer-events-none"
              />
            )}
            {hoverSnap.inferredGuide && (() => {
              const g1 = toScreen(hoverSnap.inferredGuide.x1, hoverSnap.inferredGuide.z1);
              const g2 = toScreen(hoverSnap.inferredGuide.x2, hoverSnap.inferredGuide.z2);
              return (
                <line
                  x1={g1.sx}
                  y1={g1.sy}
                  x2={g2.sx}
                  y2={g2.sy}
                  stroke="#fde047"
                  strokeWidth="1.2"
                  strokeDasharray="4 3"
                  strokeOpacity="0.75"
                  className="pointer-events-none"
                />
              );
            })()}

            {/* Sketch Lines (with wide transparent hit-target stroke for effortless selection) */}
            {Object.values(sketch.lines).map((ln) => {
              const p1 = sketch.points[ln.p1];
              const p2 = sketch.points[ln.p2];
              if (!p1 || !p2) return null;
              const s1 = toScreen(p1.x, p1.z);
              const s2 = toScreen(p2.x, p2.z);
              const isChainPicked = Boolean(chainPickTarget && chainPickIds.has(ln.id));
              const isSelected =
                selectedPieces.has(ln.id) ||
                dimPicks.some((p) => p.kind === 'line' && p.id === ln.id) ||
                actionPicks.some((p) => p.kind === 'line' && p.id === ln.id) ||
                (selectedConstraint !== null &&
                  sketch.constraints[selectedConstraint]?.refs.includes(ln.id));
              const isRelHover =
                hoverConstraintId !== null &&
                Boolean(sketch.constraints[hoverConstraintId]?.refs.includes(ln.id));
              const isHover = hoverPieceId === ln.id;
              const isIdFeature = ln.feature === 'ID';
              const color = isChainPicked
                ? '#10b981'
                : isSelected
                ? '#e628c8'
                : isRelHover
                ? '#10b981'
                : isHover
                ? '#38bdf8'
                : ln.centre
                ? '#f59e0b'
                : ln.construction
                ? '#71717a'
                : isIdFeature
                ? '#fb923c'
                : '#4682e6';

              return (
                <g key={`ln-${ln.id}`} className={chainPickTarget ? 'cursor-pointer' : undefined}>
                  {/* Wide transparent hit target */}
                  <line
                    x1={s1.sx}
                    y1={s1.sy}
                    x2={s2.sx}
                    y2={s2.sy}
                    stroke="transparent"
                    strokeWidth={14}
                  />
                  {isChainPicked && (
                    <line
                      x1={s1.sx}
                      y1={s1.sy}
                      x2={s2.sx}
                      y2={s2.sy}
                      stroke="#10b981"
                      strokeOpacity={0.28}
                      strokeWidth={8}
                      strokeLinecap="round"
                      className="pointer-events-none"
                    />
                  )}
                  {/* Visible CAD Line */}
                  <line
                    x1={s1.sx}
                    y1={s1.sy}
                    x2={s2.sx}
                    y2={s2.sy}
                    stroke={color}
                    strokeWidth={
                      isChainPicked
                        ? 3.8
                        : isSelected || isRelHover
                        ? 3.4
                        : isHover
                        ? 2.8
                        : isIdFeature
                        ? 2.4
                        : 2.1
                    }
                    strokeDasharray={
                      ln.centre ? '8 3 2 3' : ln.construction ? '4 3' : undefined
                    }
                    className="pointer-events-none"
                  />
                </g>
              );
            })}

            {/* Sketch Arcs & Circles (with wide transparent hit-target stroke) */}
            {Object.values(sketch.arcs).map((arc) => {
              const c = sketch.points[arc.centre];
              const p1 = sketch.points[arc.start];
              const p2 = sketch.points[arc.end];
              if (!c || !p1 || !p2) return null;
              const sc = toScreen(c.x, c.z);
              const s1 = toScreen(p1.x, p1.z);
              const s2 = toScreen(p2.x, p2.z);
              const rPx = hypot2(p1.x - c.x, p1.z - c.z) * scale;
              const isChainPicked = Boolean(chainPickTarget && chainPickIds.has(arc.id));
              const isSelected =
                selectedPieces.has(arc.id) ||
                dimPicks.some((p) => p.kind === 'arc' && p.id === arc.id) ||
                (selectedConstraint !== null &&
                  sketch.constraints[selectedConstraint]?.refs.includes(arc.id));
              const isRelHover =
                hoverConstraintId !== null &&
                Boolean(sketch.constraints[hoverConstraintId]?.refs.includes(arc.id));
              const isHover = hoverPieceId === arc.id;
              const isIdFeature = arc.feature === 'ID';
              const color = isChainPicked
                ? '#10b981'
                : isSelected
                ? '#e628c8'
                : isRelHover
                ? '#10b981'
                : isHover
                ? '#38bdf8'
                : arc.construction
                ? '#71717a'
                : isIdFeature
                ? '#fb923c'
                : '#4682e6';

              if (arc.start === arc.end) {
                return (
                  <g key={`arc-${arc.id}`}>
                    <circle
                      cx={sc.sx}
                      cy={sc.sy}
                      r={rPx}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                    />
                    <circle
                      cx={sc.sx}
                      cy={sc.sy}
                      r={rPx}
                      fill="none"
                      stroke={color}
                      strokeWidth={isSelected ? 3.4 : isHover ? 2.8 : isIdFeature ? 2.4 : 2.1}
                      strokeDasharray={arc.construction ? '4 3' : undefined}
                      className="pointer-events-none"
                    />
                  </g>
                );
              }

              const sweepFlag = arc.ccw ? 0 : 1;
              const pathD = `M ${s1.sx.toFixed(1)} ${s1.sy.toFixed(1)} A ${rPx.toFixed(
                1
              )} ${rPx.toFixed(1)} 0 0 ${sweepFlag} ${s2.sx.toFixed(1)} ${s2.sy.toFixed(
                1
              )}`;
              return (
                <g key={`arc-${arc.id}`} className={chainPickTarget ? 'cursor-pointer' : undefined}>
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} />
                  {isChainPicked && (
                    <path
                      d={pathD}
                      fill="none"
                      stroke="#10b981"
                      strokeOpacity={0.28}
                      strokeWidth={8}
                      strokeLinecap="round"
                      className="pointer-events-none"
                    />
                  )}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={color}
                    strokeWidth={
                      isChainPicked
                        ? 3.8
                        : isSelected
                        ? 3.4
                        : isHover
                        ? 2.8
                        : isIdFeature
                        ? 2.4
                        : 2.1
                    }
                    strokeDasharray={arc.construction ? '4 3' : undefined}
                    className="pointer-events-none"
                  />
                </g>
              );
            })}

            {/* Active Chain Direction Arrows & Start/End Callouts */}
            {chainPickTarget &&
              chainPickEval &&
              chainPickEval.orderedVertices.length >= 2 &&
              (() => {
                const resolvedChain = resolveProfile(chainPickEval.orderedVertices);
                if (resolvedChain.poly.length < 2) return null;
                const firstPt = resolvedChain.poly[0];
                const lastPt = resolvedChain.poly[resolvedChain.poly.length - 1];
                const sStart = toScreen(firstPt.r, firstPt.z);
                const sEnd = toScreen(lastPt.r, lastPt.z);
                const midIdx = Math.floor(resolvedChain.poly.length * 0.5);
                const mA = resolvedChain.poly[Math.max(0, midIdx - 1)];
                const mB = resolvedChain.poly[Math.min(resolvedChain.poly.length - 1, midIdx)];
                const smA = toScreen(mA.r, mA.z);
                const smB = toScreen(mB.r, mB.z);
                const angDeg =
                  (Math.atan2(smB.sy - smA.sy, smB.sx - smA.sx) * 180) / Math.PI;
                const midX = (smA.sx + smB.sx) * 0.5;
                const midY = (smA.sy + smB.sy) * 0.5;
                return (
                  <g className="pointer-events-none">
                    {/* Mid-chain directional chevron */}
                    <g transform={`translate(${midX.toFixed(1)}, ${midY.toFixed(1)}) rotate(${angDeg.toFixed(1)})`}>
                      <polygon
                        points="7,0 -5,-5 -2,0 -5,5"
                        fill="#10b981"
                        stroke="#09130e"
                        strokeWidth={1}
                      />
                    </g>
                    {/* Start Marker (S) */}
                    <g transform={`translate(${sStart.sx.toFixed(1)}, ${sStart.sy.toFixed(1)})`}>
                      <circle r={7} fill="#10b981" stroke="#09130e" strokeWidth={1.5} />
                      <text
                        x={0}
                        y={3}
                        textAnchor="middle"
                        fill="#09130e"
                        className="text-[8.5px] font-mono font-bold"
                      >
                        S
                      </text>
                    </g>
                    {/* End Marker (E) */}
                    <g transform={`translate(${sEnd.sx.toFixed(1)}, ${sEnd.sy.toFixed(1)})`}>
                      <circle r={7} fill="#38bdf8" stroke="#09130e" strokeWidth={1.5} />
                      <text
                        x={0}
                        y={3}
                        textAnchor="middle"
                        fill="#08141e"
                        className="text-[8.5px] font-mono font-bold"
                      >
                        E
                      </text>
                    </g>
                  </g>
                );
              })()}

            {/* Live Preview Piece + Unit-Aware SolidWorks Dimension Callouts while drawing */}
            {pendingPoints.length > 0 && (() => {
              const p0 = pendingPoints[pendingPoints.length - 1];
              const s0 = toScreen(p0.x, p0.z);
              const sh = toScreen(hoverSnap.x, hoverSnap.z);
              if (activeTool === 'line' || activeTool === 'centerline') {
                const len = hypot2(hoverSnap.x - p0.x, hoverSnap.z - p0.z);
                const lenDisp = toDisplayLen(len, units).toFixed(dimDecimals);
                const ang =
                  (Math.atan2(hoverSnap.x - p0.x, hoverSnap.z - p0.z) * 180) / Math.PI;
                const midX = (s0.sx + sh.sx) * 0.5;
                const midY = (s0.sy + sh.sy) * 0.5;
                const boxW = Math.max(108, lenDisp.length * 6.5 + 70);
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={s0.sx}
                      y1={s0.sy}
                      x2={sh.sx}
                      y2={sh.sy}
                      stroke="#f59e0b"
                      strokeWidth="1.8"
                      strokeDasharray={activeTool === 'centerline' ? '8 3 2 3' : '5 3'}
                    />
                    {len > 0.05 && (
                      <g transform={`translate(${midX}, ${midY - 14})`}>
                        <rect
                          x={-boxW * 0.5}
                          y="-10"
                          width={boxW}
                          height="17"
                          rx="2"
                          fill={isLight ? '#eaedf2' : '#141517'}
                          stroke={isLight ? '#d97706' : '#f59e0b'}
                          strokeWidth="1"
                        />
                        <text
                          x="0"
                          y="2"
                          textAnchor="middle"
                          fill={isLight ? '#b45309' : '#f59e0b'}
                          className="text-[10px] font-mono font-semibold"
                        >
                          L={lenDisp}{uLabel} ∠{ang.toFixed(1)}°
                        </text>
                      </g>
                    )}
                  </g>
                );
              }
              if (activeTool === 'rect' || activeTool === 'rect_center') {
                const cornerA =
                  activeTool === 'rect_center'
                    ? toScreen(2 * p0.x - hoverSnap.x, 2 * p0.z - hoverSnap.z)
                    : s0;
                const rx = Math.min(cornerA.sx, sh.sx);
                const ry = Math.min(cornerA.sy, sh.sy);
                const rw = Math.abs(sh.sx - cornerA.sx);
                const rh = Math.abs(sh.sy - cornerA.sy);
                const spanZ =
                  activeTool === 'rect_center'
                    ? Math.abs(hoverSnap.z - p0.z) * 2
                    : Math.abs(hoverSnap.z - p0.z);
                const spanX =
                  activeTool === 'rect_center'
                    ? Math.abs(hoverSnap.x - p0.x) * 2
                    : Math.abs(hoverSnap.x - p0.x);
                const wDisp = toDisplayLen(spanZ, units).toFixed(dimDecimals);
                const hDisp = toDisplayLen(spanX, units).toFixed(dimDecimals);
                return (
                  <g className="pointer-events-none">
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill="#f59e0b"
                      fillOpacity="0.08"
                      stroke="#f59e0b"
                      strokeWidth="1.6"
                      strokeDasharray="5 3"
                    />
                    {activeTool === 'rect_center' && (
                      <>
                        <line
                          x1={rx}
                          y1={ry}
                          x2={rx + rw}
                          y2={ry + rh}
                          stroke="#71717a"
                          strokeWidth="1.1"
                          strokeDasharray="4 3"
                        />
                        <line
                          x1={rx + rw}
                          y1={ry}
                          x2={rx}
                          y2={ry + rh}
                          stroke="#71717a"
                          strokeWidth="1.1"
                          strokeDasharray="4 3"
                        />
                        <circle cx={s0.sx} cy={s0.sy} r={3.2} fill="#f59e0b" />
                      </>
                    )}
                    <text
                      x={rx + rw * 0.5}
                      y={ry - 6}
                      textAnchor="middle"
                      fill="#f59e0b"
                      className="text-[10px] font-mono font-semibold"
                    >
                      ΔZ={wDisp}{uLabel} × ΔR={hDisp}{uLabel}
                    </text>
                  </g>
                );
              }
              if (activeTool === 'circle') {
                const c0 = pendingPoints[0];
                const sc0 = toScreen(c0.x, c0.z);
                const rMm = hypot2(hoverSnap.x - c0.x, hoverSnap.z - c0.z);
                const rPx = rMm * scale;
                const rDisp = toDisplayLen(rMm, units).toFixed(dimDecimals);
                const dDisp = toDisplayLen(rMm * 2, units).toFixed(dimDecimals);
                return (
                  <g className="pointer-events-none">
                    <circle
                      cx={sc0.sx}
                      cy={sc0.sy}
                      r={rPx}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="1.6"
                      strokeDasharray="4 3"
                    />
                    <line
                      x1={sc0.sx}
                      y1={sc0.sy}
                      x2={sh.sx}
                      y2={sh.sy}
                      stroke="#38bdf8"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <text
                      x={(sc0.sx + sh.sx) * 0.5}
                      y={(sc0.sy + sh.sy) * 0.5 - 6}
                      textAnchor="middle"
                      fill="#38bdf8"
                      className="text-[10px] font-mono font-semibold"
                    >
                      R={rDisp}{uLabel} (Ø{dDisp})
                    </text>
                  </g>
                );
              }
              if (activeTool === 'arc_centre' && pendingPoints.length === 2) {
                const c0 = pendingPoints[0];
                const pStart = pendingPoints[1];
                const r = hypot2(pStart.x - c0.x, pStart.z - c0.z);
                const reach = hypot2(hoverSnap.x - c0.x, hoverSnap.z - c0.z);
                if (r > 0.1 && reach > 0.1) {
                  const endW = {
                    x: c0.x + ((hoverSnap.x - c0.x) / reach) * r,
                    z: c0.z + ((hoverSnap.z - c0.z) / reach) * r,
                  };
                  const sStart = toScreen(pStart.x, pStart.z);
                  const sEnd = toScreen(endW.x, endW.z);
                  const cross =
                    (pStart.z - c0.z) * (endW.x - c0.x) -
                    (pStart.x - c0.x) * (endW.z - c0.z);
                  const sweep = cross >= 0 ? 0 : 1;
                  const rDisp = toDisplayLen(r, units).toFixed(dimDecimals);
                  return (
                    <g className="pointer-events-none">
                      <path
                        d={`M ${sStart.sx} ${sStart.sy} A ${r * scale} ${
                          r * scale
                        } 0 0 ${sweep} ${sEnd.sx} ${sEnd.sy}`}
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="1.6"
                        strokeDasharray="4 3"
                      />
                      <text
                        x={sEnd.sx + 8}
                        y={sEnd.sy - 8}
                        fill="#38bdf8"
                        className="text-[10px] font-mono font-semibold"
                      >
                        R={rDisp}{uLabel}
                      </text>
                    </g>
                  );
                }
              }
              if (activeTool === 'arc_three' && pendingPoints.length === 2) {
                const [s, ePt] = pendingPoints;
                const solved = arcFromThreePoints(s, hoverSnap, ePt);
                if (solved) {
                  const r = hypot2(s.x - solved.centre.x, s.z - solved.centre.z);
                  const sStart = toScreen(s.x, s.z);
                  const sEnd = toScreen(ePt.x, ePt.z);
                  const sweep = solved.ccw ? 0 : 1;
                  const rDisp = toDisplayLen(r, units).toFixed(dimDecimals);
                  return (
                    <g className="pointer-events-none">
                      <path
                        d={`M ${sStart.sx.toFixed(1)} ${sStart.sy.toFixed(1)} A ${(
                          r * scale
                        ).toFixed(1)} ${(r * scale).toFixed(
                          1
                        )} 0 0 ${sweep} ${sEnd.sx.toFixed(1)} ${sEnd.sy.toFixed(1)}`}
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="1.6"
                        strokeDasharray="4 3"
                      />
                      <text
                        x={sh.sx + 8}
                        y={sh.sy - 8}
                        fill="#38bdf8"
                        className="text-[10px] font-mono font-semibold"
                      >
                        R={rDisp}{uLabel}
                      </text>
                    </g>
                  );
                }
              }
              if (activeTool === 'arc_tangent' && pendingPoints.length === 1) {
                const s = pendingPoints[0];
                const solved = computeTangentArcFromPoint(sketch, s.pointId, s, hoverSnap);
                if (solved) {
                  const r = hypot2(s.x - solved.centre.x, s.z - solved.centre.z);
                  const sweep = solved.ccw ? 0 : 1;
                  const rDisp = toDisplayLen(r, units).toFixed(dimDecimals);
                  return (
                    <g className="pointer-events-none">
                      <path
                        d={`M ${s0.sx.toFixed(1)} ${s0.sy.toFixed(1)} A ${(r * scale).toFixed(
                          1
                        )} ${(r * scale).toFixed(1)} 0 0 ${sweep} ${sh.sx.toFixed(
                          1
                        )} ${sh.sy.toFixed(1)}`}
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="1.8"
                        strokeDasharray="4 3"
                      />
                      <text
                        x={sh.sx + 10}
                        y={sh.sy - 8}
                        fill="#38bdf8"
                        className="text-[10px] font-mono font-semibold"
                      >
                        tan R={rDisp}{uLabel}
                      </text>
                    </g>
                  );
                }
              }
              return null;
            })()}

            {/* Live Fillet / Chamfer Hover Preview (Auto Inside/Outside Detection + Click-Arc-to-Reverse Preview) */}
            {(armedAction === 'fillet' || armedAction === 'chamfer') &&
              (() => {
                // 1. Hovering an existing fillet/arc while Fillet is armed -> preview reversed concavity
                if (
                  armedAction === 'fillet' &&
                  (hoverPointId === null || hoverPointId <= 0) &&
                  hoverPieceId !== null &&
                  sketch.arcs[hoverPieceId] &&
                  sketch.arcs[hoverPieceId].start !== sketch.arcs[hoverPieceId].end
                ) {
                  const hArc = sketch.arcs[hoverPieceId];
                  const p1 = sketch.points[hArc.start];
                  const p2 = sketch.points[hArc.end];
                  const c = sketch.points[hArc.centre];
                  if (p1 && p2 && c) {
                    const r = hypot2(p1.x - c.x, p1.z - c.z);
                    const s1 = toScreen(p1.x, p1.z);
                    const s2 = toScreen(p2.x, p2.z);
                    const revSweep = !hArc.ccw ? 0 : 1;
                    const rPx = r * scale;
                    const midSx = (s1.sx + s2.sx) * 0.5;
                    const midSy = (s1.sy + s2.sy) * 0.5;
                    return (
                      <g className="pointer-events-none">
                        <path
                          d={`M ${s1.sx.toFixed(1)} ${s1.sy.toFixed(1)} A ${rPx.toFixed(
                            1
                          )} ${rPx.toFixed(1)} 0 0 ${revSweep} ${s2.sx.toFixed(1)} ${s2.sy.toFixed(
                            1
                          )}`}
                          fill="none"
                          stroke="#f59e0b"
                          strokeWidth="2.4"
                          strokeDasharray="4 2"
                        />
                        <text
                          x={midSx + 10}
                          y={midSy - 8}
                          fill={isLight ? '#b45309' : '#f59e0b'}
                          className="text-[10px] font-mono font-bold"
                        >
                          ⇄ Click to Reverse
                        </text>
                      </g>
                    );
                  }
                }

                if (hoverPointId === null || hoverPointId <= 0) return null;
                const v = sketch.points[hoverPointId];
                if (!v) return null;
                const sv = toScreen(v.x, v.z);
                const activeCornerVal =
                  armedAction === 'fillet' ? filletRadiusInput : chamferSizeInput;
                const szDisp = toDisplayLen(activeCornerVal, units).toFixed(dimDecimals);

                if (armedAction === 'fillet') {
                  const effRev = filletReverseInput !== altPressed;
                  const solved = computeCornerFilletGeometry(
                    sketch,
                    hoverPointId,
                    activeCornerVal,
                    isJawMode,
                    effRev
                  );
                  if (!solved.ok) {
                    if (solved.reason === 'too_big') {
                      return (
                        <g className="pointer-events-none">
                          <circle
                            cx={sv.sx}
                            cy={sv.sy}
                            r={8}
                            fill="none"
                            stroke="#ef4444"
                            strokeWidth="1.8"
                          />
                          <text
                            x={sv.sx + 11}
                            y={sv.sy - 6}
                            fill="#ef4444"
                            className="text-[10px] font-mono font-bold"
                          >
                            Radius too big
                          </text>
                        </g>
                      );
                    }
                    return null;
                  }
                  const sIn = toScreen(solved.pIn.x, solved.pIn.z);
                  const sOut = toScreen(solved.pOut.x, solved.pOut.z);
                  const sweep = solved.ccw ? 0 : 1;
                  const rPx = activeCornerVal * scale;
                  const tagText = solved.reversed
                    ? `R${szDisp}${uLabel} · Reversed (${
                        solved.filletShape === 'CONVEX' ? 'Convex' : 'Concave'
                      })`
                    : `R${szDisp}${uLabel} · ${
                        solved.cornerKind === 'OUTSIDE' ? 'Outside (Convex)' : 'Inside (Concave)'
                      }`;
                  return (
                    <g className="pointer-events-none">
                      <path
                        d={`M ${sIn.sx.toFixed(1)} ${sIn.sy.toFixed(1)} A ${rPx.toFixed(
                          1
                        )} ${rPx.toFixed(1)} 0 0 ${sweep} ${sOut.sx.toFixed(1)} ${sOut.sy.toFixed(
                          1
                        )}`}
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="2.4"
                        strokeDasharray="3 2"
                      />
                      <circle cx={sIn.sx} cy={sIn.sy} r={3} fill="#f59e0b" />
                      <circle cx={sOut.sx} cy={sOut.sy} r={3} fill="#f59e0b" />
                      <text
                        x={sv.sx + 10}
                        y={sv.sy - 8}
                        fill={isLight ? '#b45309' : '#f59e0b'}
                        className="text-[10px] font-mono font-bold"
                      >
                        {tagText}
                      </text>
                    </g>
                  );
                }

                // Chamfer hover preview
                const connectedLines = Object.values(sketch.lines).filter(
                  (l) =>
                    !l.construction &&
                    !l.centre &&
                    (l.p1 === hoverPointId || l.p2 === hoverPointId)
                );
                if (connectedLines.length !== 2) return null;
                const l1 = connectedLines[0];
                const l2 = connectedLines[1];
                const o1 = sketch.points[l1.p1 === hoverPointId ? l1.p2 : l1.p1];
                const o2 = sketch.points[l2.p1 === hoverPointId ? l2.p2 : l2.p1];
                if (!o1 || !o2) return null;
                const len1 = hypot2(o1.x - v.x, o1.z - v.z);
                const len2 = hypot2(o2.x - v.x, o2.z - v.z);
                if (len1 < activeCornerVal * 1.1 || len2 < activeCornerVal * 1.1) {
                  return (
                    <g className="pointer-events-none">
                      <circle
                        cx={sv.sx}
                        cy={sv.sy}
                        r={8}
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth="1.8"
                      />
                      <text
                        x={sv.sx + 11}
                        y={sv.sy - 6}
                        fill="#ef4444"
                        className="text-[10px] font-mono font-bold"
                      >
                        Size too big
                      </text>
                    </g>
                  );
                }
                const u1x = (o1.x - v.x) / len1;
                const u1z = (o1.z - v.z) / len1;
                const u2x = (o2.x - v.x) / len2;
                const u2z = (o2.z - v.z) / len2;
                const dot = Math.max(-1, Math.min(1, u1x * u2x + u1z * u2z));
                const halfAng = Math.acos(dot) * 0.5;
                if (halfAng < 0.04) return null;
                const sIn = toScreen(v.x + u1x * activeCornerVal, v.z + u1z * activeCornerVal);
                const sOut = toScreen(v.x + u2x * activeCornerVal, v.z + u2z * activeCornerVal);
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={sIn.sx}
                      y1={sIn.sy}
                      x2={sOut.sx}
                      y2={sOut.sy}
                      stroke="#f59e0b"
                      strokeWidth="2.4"
                      strokeDasharray="3 2"
                    />
                    <circle cx={sIn.sx} cy={sIn.sy} r={3} fill="#f59e0b" />
                    <circle cx={sOut.sx} cy={sOut.sy} r={3} fill="#f59e0b" />
                    <text
                      x={sv.sx + 10}
                      y={sv.sy - 8}
                      fill={isLight ? '#b45309' : '#f59e0b'}
                      className="text-[10px] font-mono font-bold"
                    >
                      C{szDisp}{uLabel}
                    </text>
                  </g>
                );
              })()}

            {/* Armed Angle Relation Live Ghost Preview */}
            {armedAction === 'angle_rel' && actionPicks.length === 1 && actionPicks[0].kind === 'line' && (() => {
              const p0 = actionPicks[0];
              const secondId =
                hoverPieceId !== null && hoverPieceId !== p0.id && (hoverPieceId === AXIS_LINE_ID || Boolean(sketch.lines[hoverPieceId]))
                  ? hoverPieceId
                  : AXIS_LINE_ID;
              const refs =
                p0.id === AXIS_LINE_ID
                  ? secondId > 0
                    ? [AXIS_LINE_ID, secondId]
                    : null
                  : [secondId, p0.id];
              if (!refs) return null;
              const geom = resolveAngleGeometry(sketch, refs, hoverWorld);
              if (!geom) return null;
              const sI = toScreen(geom.ix, geom.iz);
              const sCur = toScreen(hoverWorld.x, hoverWorld.z);
              const lbl = `∠${geom.deg.toFixed(1)}°`;
              return (
                <g className="pointer-events-none opacity-90">
                  <line x1={sI.sx} y1={sI.sy} x2={sCur.sx} y2={sCur.sy} stroke="#10b981" strokeWidth="1.1" strokeDasharray="3 3" />
                  <rect x={sCur.sx - 28} y={sCur.sy - 20} width={56} height={16} rx={2} fill="#052e24" stroke="#10b981" strokeWidth="1" />
                  <text x={sCur.sx} y={sCur.sy - 9} textAnchor="middle" fill="#6ee7b7" className="text-[10px] font-mono font-bold">
                    {lbl}
                  </text>
                </g>
              );
            })()}

            {/* SolidWorks Smart Dimension Live Ghost Preview */}
            {activeTool === 'dimension' && dimPicks.length === 1 && (() => {
              const p0 = dimPicks[0];
              const sCur = toScreen(hoverWorld.x, hoverWorld.z);
              if (p0.kind === 'line' && (p0.id === AXIS_LINE_ID || sketch.lines[p0.id])) {
                // Check if hovering another line or Spindle Axis -> preview 2-line / Z-axis taper angle
                if (
                  hoverPieceId !== null &&
                  hoverPieceId !== p0.id &&
                  (hoverPieceId === AXIS_LINE_ID || Boolean(sketch.lines[hoverPieceId]))
                ) {
                  const geom = resolveAngleGeometry(sketch, [p0.id, hoverPieceId], hoverWorld);
                  if (geom) {
                    const sI = toScreen(geom.ix, geom.iz);
                    return (
                      <g className="pointer-events-none opacity-85">
                        <line x1={sI.sx} y1={sI.sy} x2={sCur.sx} y2={sCur.sy} stroke="#38bdf8" strokeWidth="1" strokeDasharray="3 3" />
                        <rect x={sCur.sx - 26} y={sCur.sy - 20} width={52} height={16} rx={2} fill={isLight ? '#eaedf2' : '#141517'} stroke={isLight ? '#0369a1' : '#38bdf8'} strokeWidth="1" />
                        <text x={sCur.sx} y={sCur.sy - 9} textAnchor="middle" fill={isLight ? '#0369a1' : '#38bdf8'} className="text-[10px] font-mono font-bold">
                          ∠{geom.deg.toFixed(1)}°
                        </text>
                      </g>
                    );
                  }
                }
                const ln = sketch.lines[p0.id];
                if (!ln) return null;
                const pA = sketch.points[ln.p1];
                const pB = sketch.points[ln.p2];
                if (!pA || !pB) return null;
                const sA = toScreen(pA.x, pA.z);
                const sB = toScreen(pB.x, pB.z);
                const minX = Math.min(pA.x, pB.x);
                const maxX = Math.max(pA.x, pB.x);
                const minZ = Math.min(pA.z, pB.z);
                const maxZ = Math.max(pA.z, pB.z);
                let val = hypot2(pB.x - pA.x, pB.z - pA.z);
                let modeLabel = 'L';
                if (hoverWorld.x > maxX + 2 || hoverWorld.x < minX - 2) {
                  val = Math.abs(pB.z - pA.z);
                  modeLabel = 'ΔZ';
                } else if (hoverWorld.z > maxZ + 2 || hoverWorld.z < minZ - 2) {
                  val = Math.abs(pB.x - pA.x);
                  modeLabel = 'ΔX';
                }
                const txt = `${modeLabel} ${toDisplayLen(val, units).toFixed(dimDecimals)}`;
                const w = Math.max(52, txt.length * 6.5 + 12);
                return (
                  <g className="pointer-events-none opacity-85">
                    {modeLabel === 'ΔZ' && (
                      <>
                        <line x1={sA.sx} y1={sA.sy} x2={sA.sx} y2={sCur.sy} stroke="#38bdf8" strokeWidth="1" strokeDasharray="3 3" />
                        <line x1={sB.sx} y1={sB.sy} x2={sB.sx} y2={sCur.sy} stroke="#38bdf8" strokeWidth="1" strokeDasharray="3 3" />
                        <line x1={sA.sx} y1={sCur.sy} x2={sB.sx} y2={sCur.sy} stroke="#38bdf8" strokeWidth="1.2" strokeDasharray="4 2" />
                      </>
                    )}
                    {modeLabel === 'ΔX' && (
                      <>
                        <line x1={sA.sx} y1={sA.sy} x2={sCur.sx} y2={sA.sy} stroke="#38bdf8" strokeWidth="1" strokeDasharray="3 3" />
                        <line x1={sB.sx} y1={sB.sy} x2={sCur.sx} y2={sB.sy} stroke="#38bdf8" strokeWidth="1" strokeDasharray="3 3" />
                        <line x1={sCur.sx} y1={sA.sy} x2={sCur.sx} y2={sB.sy} stroke="#38bdf8" strokeWidth="1.2" strokeDasharray="4 2" />
                      </>
                    )}
                    <rect x={sCur.sx - w * 0.5} y={sCur.sy - 8} width={w} height={16} rx={2} fill={isLight ? '#eaedf2' : '#141517'} stroke={isLight ? '#0369a1' : '#38bdf8'} strokeWidth="1" />
                    <text x={sCur.sx} y={sCur.sy + 3.5} textAnchor="middle" fill={isLight ? '#0369a1' : '#38bdf8'} className="text-[10px] font-mono font-semibold">
                      {txt}
                    </text>
                  </g>
                );
              }
              if (p0.kind === 'arc' && sketch.arcs[p0.id]) {
                const arc = sketch.arcs[p0.id];
                const cen = sketch.points[arc.centre];
                const ps = sketch.points[arc.start];
                if (!cen || !ps) return null;
                const sc = toScreen(cen.x, cen.z);
                const r = hypot2(ps.x - cen.x, ps.z - cen.z);
                const txt = `R${toDisplayLen(r, units).toFixed(dimDecimals)}`;
                return (
                  <g className="pointer-events-none opacity-85">
                    <line x1={sc.sx} y1={sc.sy} x2={sCur.sx} y2={sCur.sy} stroke="#38bdf8" strokeWidth="1.1" strokeDasharray="4 2" />
                    <rect x={sCur.sx - 28} y={sCur.sy - 8} width={56} height={16} rx={2} fill={isLight ? '#eaedf2' : '#141517'} stroke={isLight ? '#0369a1' : '#38bdf8'} strokeWidth="1" />
                    <text x={sCur.sx} y={sCur.sy + 3.5} textAnchor="middle" fill={isLight ? '#0369a1' : '#38bdf8'} className="text-[10px] font-mono font-semibold">
                      {txt}
                    </text>
                  </g>
                );
              }
              if (p0.kind === 'point') {
                const pA = p0.id === ORIGIN_ID ? { x: 0, z: 0 } : sketch.points[p0.id];
                if (!pA) return null;
                const sA = toScreen(pA.x, pA.z);
                if (hoverPieceId === AXIS_LINE_ID) {
                  const diaTxt = `Ø${toDisplayLen(pA.x * 2, units).toFixed(dimDecimals)}`;
                  return (
                    <g className="pointer-events-none opacity-85">
                      <line x1={sA.sx} y1={sA.sy} x2={sA.sx} y2={toScreen(-pA.x, pA.z).sy} stroke="#38bdf8" strokeWidth="1.2" strokeDasharray="4 2" />
                      <rect x={sCur.sx - 28} y={sCur.sy - 18} width={56} height={16} rx={2} fill={isLight ? '#eaedf2' : '#141517'} stroke={isLight ? '#0369a1' : '#38bdf8'} strokeWidth="1" />
                      <text x={sCur.sx} y={sCur.sy - 6.5} textAnchor="middle" fill={isLight ? '#0369a1' : '#38bdf8'} className="text-[10px] font-mono font-bold">
                        {diaTxt}
                      </text>
                    </g>
                  );
                }
                return (
                  <line x1={sA.sx} y1={sA.sy} x2={sCur.sx} y2={sCur.sy} stroke="#38bdf8" strokeWidth="1" strokeDasharray="3 3" className="pointer-events-none" />
                );
              }
              return null;
            })()}

            {/* SolidWorks Power-Trim Sub-Segment Crimson Preview */}
            {activeTool === 'trim' &&
              !dragState &&
              hoverPieceId !== null &&
              hoverPieceId > 0 &&
              (() => {
                const seg = computeTrimSegmentPreview(hoverPieceId, hoverWorld);
                if (!seg) return null;
                const sA = toScreen(seg.x1, seg.z1);
                const sB = toScreen(seg.x2, seg.z2);
                const mx = (sA.sx + sB.sx) * 0.5;
                const my = (sA.sy + sB.sy) * 0.5;
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={sA.sx}
                      y1={sA.sy}
                      x2={sB.sx}
                      y2={sB.sy}
                      stroke="#ef4444"
                      strokeWidth="3.8"
                      strokeDasharray="4 2"
                    />
                    <line x1={mx - 4} y1={my - 4} x2={mx + 4} y2={my + 4} stroke="#ef4444" strokeWidth="2" />
                    <line x1={mx - 4} y1={my + 4} x2={mx + 4} y2={my - 4} stroke="#ef4444" strokeWidth="2" />
                  </g>
                );
              })()}

            {/* SolidWorks Extend Entities Ray Preview */}
            {activeTool === 'extend' &&
              hoverPieceId !== null &&
              hoverPieceId > 0 &&
              (() => {
                const ext = computeExtendTarget(hoverPieceId, hoverWorld);
                if (!ext) return null;
                const sFrom = toScreen(ext.fromPt.x, ext.fromPt.z);
                const sHit = toScreen(ext.hitPt.x, ext.hitPt.z);
                const extLen = hypot2(ext.hitPt.x - ext.fromPt.x, ext.hitPt.z - ext.fromPt.z);
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={sFrom.sx}
                      y1={sFrom.sy}
                      x2={sHit.sx}
                      y2={sHit.sy}
                      stroke="#f59e0b"
                      strokeWidth="2.2"
                      strokeDasharray="5 3"
                    />
                    <circle cx={sHit.sx} cy={sHit.sy} r={4.5} fill="none" stroke="#f59e0b" strokeWidth="2" />
                    <text
                      x={sHit.sx + 8}
                      y={sHit.sy - 6}
                      fill="#f59e0b"
                      className="text-[10px] font-mono font-bold"
                    >
                      +{toDisplayLen(extLen, units).toFixed(dimDecimals)}{uLabel}
                    </text>
                  </g>
                );
              })()}

            {/* SolidWorks Mint-Emerald Relation Badges (H, V, ∠, ∥, ⊥, col, =, tan, F, mid, on) */}
            {showRelations &&
              Object.values(sketch.constraints).map((c) => {
                const tagText =
                  c.kind === 'angle' && !c.driven
                    ? showDimensions
                      ? '∠'
                      : `∠${(c.value ?? 0).toFixed(0)}°`
                    : RELATION_TAG_TEXT[c.kind];
                if (!tagText) return null;
                let tx = 0;
                let tz = 0;
                const firstRealLineId = c.refs.find((r) => r > 0 && Boolean(sketch.lines[r]));
                if (firstRealLineId !== undefined && sketch.lines[firstRealLineId]) {
                  const ln = sketch.lines[firstRealLineId];
                  const p1 = sketch.points[ln.p1];
                  const p2 = sketch.points[ln.p2];
                  if (!p1 || !p2) return null;
                  const frac = c.kind === 'angle' ? 0.62 : 0.5;
                  tx = p1.x + (p2.x - p1.x) * frac;
                  tz = p1.z + (p2.z - p1.z) * frac;
                } else if (c.refs.length >= 1 && sketch.arcs[c.refs[0]]) {
                  const arc = sketch.arcs[c.refs[0]];
                  const sPt = sketch.points[arc.start];
                  if (!sPt) return null;
                  tx = sPt.x;
                  tz = sPt.z;
                } else if (sketch.points[c.refs[0]]) {
                  tx = sketch.points[c.refs[0]].x;
                  tz = sketch.points[c.refs[0]].z;
                } else {
                  return null;
                }
                const sp = toScreen(tx, tz);
                const isSelected = selectedConstraint === c.id;
                const isHovered = hoverConstraintId === c.id;
                const badgeW = tagText.length * 6 + 9;
                return (
                  <g
                    key={`rel-${c.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedConstraint(c.id);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (c.value !== undefined) openConstraintValueEditor(c);
                    }}
                    onMouseEnter={() => setHoverConstraintId(c.id)}
                    onMouseLeave={() => setHoverConstraintId(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={sp.sx + 5}
                      y={sp.sy - 15}
                      width={badgeW}
                      height={14}
                      rx={2}
                      fill={isSelected ? '#3b0764' : isHovered ? '#065f46' : '#052e24'}
                      stroke={isSelected ? '#e628c8' : '#10b981'}
                      strokeWidth={isSelected || isHovered ? 1.4 : 1}
                    />
                    <text
                      x={sp.sx + 5 + badgeW * 0.5}
                      y={sp.sy - 5}
                      textAnchor="middle"
                      fill={isSelected ? '#f5d0fe' : '#6ee7b7'}
                      className="text-[9.5px] font-mono font-bold"
                    >
                      {tagText}
                    </text>
                  </g>
                );
              })}

            <g pointerEvents={selectionFilter === 'all' || selectionFilter === 'dimensions' || activeTool === 'dimension' ? 'auto' : 'none'}>
            {/* Dimension Graphics (Diameter Ø, Distance Z, Distance X, Length, Radius R) */}
            {showDimensions &&
              Object.values(sketch.constraints).map((c) => {
                if (c.value === undefined) return null;
                const layout = resolvedDimLayout.get(c.id);
                if (!layout) return null;
                const isSelected = selectedConstraint === c.id;
                const color = isSelected ? '#e628c8' : isLight ? '#495160' : '#d4d4d8';
                const pillBg = isLight ? '#eaedf2' : '#141517';
                const pillFg = isSelected ? '#e628c8' : isLight ? '#171a20' : '#f4f4f5';
                const pillSkyFg = isSelected ? '#e628c8' : isLight ? '#0369a1' : '#38bdf8';
                const startDimDrag = (e: React.MouseEvent<SVGGElement>) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  setSelectedConstraint(c.id);
                  const { world } = getSvgCoordsFromClient(e.clientX, e.clientY);
                  setDragState({
                    mode: 'dimension',
                    constraintId: c.id,
                    snapshot: cloneSketch(sketch),
                    startWorld: world,
                    startOffsetZ: layout.displayOffsetZ,
                    startOffsetX: layout.displayOffsetX,
                  });
                };

                if (c.kind === 'diameter') {
                  const pt = sketch.points[c.refs[0]];
                  if (!pt) return null;
                  const topS = toScreen(pt.x, layout.displayOffsetZ);
                  const botS = toScreen(-pt.x, layout.displayOffsetZ);
                  const ptS = toScreen(pt.x, pt.z);
                  const ptBotS = toScreen(-pt.x, pt.z);
                  const minLineY = Math.min(topS.sy, botS.sy);
                  const maxLineY = Math.max(topS.sy, botS.sy);
                  const labelSy = layout.labelSy;
                  const dimSx = layout.labelSx;
                  const boxX = dimSx - layout.w * 0.5;
                  const boxY = labelSy - layout.h * 0.5;
                  return (
                    <g
                      key={`dim-${c.id}`}
                      onMouseDown={startDimDrag}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        openConstraintValueEditor(c);
                      }}
                      className="cursor-grab active:cursor-grabbing"
                    >
                      <line
                        x1={ptS.sx}
                        y1={ptS.sy}
                        x2={topS.sx}
                        y2={topS.sy}
                        stroke={color}
                        strokeWidth={0.9}
                        strokeOpacity={0.55}
                      />
                      {showBlueprintView && (
                        <line
                          x1={ptBotS.sx}
                          y1={ptBotS.sy}
                          x2={botS.sx}
                          y2={botS.sy}
                          stroke={color}
                          strokeWidth={0.9}
                          strokeOpacity={0.4}
                        />
                      )}
                      {labelSy < minLineY && (
                        <line
                          x1={dimSx}
                          y1={minLineY}
                          x2={dimSx}
                          y2={labelSy}
                          stroke={color}
                          strokeWidth={0.9}
                          strokeOpacity={0.65}
                        />
                      )}
                      {labelSy > maxLineY && (
                        <line
                          x1={dimSx}
                          y1={maxLineY}
                          x2={dimSx}
                          y2={labelSy}
                          stroke={color}
                          strokeWidth={0.9}
                          strokeOpacity={0.65}
                        />
                      )}
                      <line
                        x1={dimSx}
                        y1={topS.sy}
                        x2={dimSx}
                        y2={botS.sy}
                        stroke="transparent"
                        strokeWidth={10}
                      />
                      <line
                        x1={dimSx}
                        y1={topS.sy}
                        x2={dimSx}
                        y2={botS.sy}
                        stroke={color}
                        strokeWidth={isSelected ? 2 : 1.1}
                        markerStart={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                        markerEnd={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                      />
                      <rect
                        x={boxX}
                        y={boxY}
                        width={layout.w}
                        height={layout.h}
                        rx={2}
                        fill={pillBg}
                        stroke={color}
                        strokeWidth={1}
                      />
                      <text
                        x={dimSx}
                        y={labelSy + 3.5}
                        textAnchor="middle"
                        fill={pillSkyFg}
                        className="text-[10px] font-mono font-semibold"
                      >
                        {layout.labelText}
                      </text>
                    </g>
                  );
                }

                if (
                  c.kind === 'distance_z' ||
                  c.kind === 'distance_x' ||
                  c.kind === 'distance'
                ) {
                  const pA =
                    c.refs[0] === ORIGIN_ID
                      ? { x: 0, z: 0 }
                      : sketch.points[c.refs[0]];
                  const pB =
                    c.refs[1] === ORIGIN_ID
                      ? { x: 0, z: 0 }
                      : sketch.points[c.refs[1]];
                  if (!pA || !pB) return null;
                  const sA = toScreen(pA.x, pA.z);
                  const sB = toScreen(pB.x, pB.z);
                  const labelSx = layout.labelSx;
                  const labelSy = layout.labelSy;
                  const boxX = labelSx - layout.w * 0.5;
                  const boxY = labelSy - layout.h * 0.5;

                  if (c.kind === 'distance_x') {
                    const minY = Math.min(sA.sy, sB.sy);
                    const maxY = Math.max(sA.sy, sB.sy);
                    return (
                      <g
                        key={`dim-${c.id}`}
                        onMouseDown={startDimDrag}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          openConstraintValueEditor(c);
                        }}
                        className="cursor-grab active:cursor-grabbing"
                      >
                        <line
                          x1={sA.sx}
                          y1={sA.sy}
                          x2={labelSx}
                          y2={sA.sy}
                          stroke={color}
                          strokeWidth={0.9}
                          strokeOpacity={0.55}
                        />
                        <line
                          x1={sB.sx}
                          y1={sB.sy}
                          x2={labelSx}
                          y2={sB.sy}
                          stroke={color}
                          strokeWidth={0.9}
                          strokeOpacity={0.55}
                        />
                        {labelSy < minY && (
                          <line
                            x1={labelSx}
                            y1={minY}
                            x2={labelSx}
                            y2={labelSy}
                            stroke={color}
                            strokeWidth={0.9}
                            strokeOpacity={0.65}
                          />
                        )}
                        {labelSy > maxY && (
                          <line
                            x1={labelSx}
                            y1={maxY}
                            x2={labelSx}
                            y2={labelSy}
                            stroke={color}
                            strokeWidth={0.9}
                            strokeOpacity={0.65}
                          />
                        )}
                        <line
                          x1={labelSx}
                          y1={sA.sy}
                          x2={labelSx}
                          y2={sB.sy}
                          stroke="transparent"
                          strokeWidth={10}
                        />
                        <line
                          x1={labelSx}
                          y1={sA.sy}
                          x2={labelSx}
                          y2={sB.sy}
                          stroke={color}
                          strokeWidth={isSelected ? 2 : 1.1}
                          markerStart={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                          markerEnd={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                        />
                        <rect
                          x={boxX}
                          y={boxY}
                          width={layout.w}
                          height={layout.h}
                          rx={2}
                          fill={pillBg}
                          stroke={color}
                          strokeWidth={1}
                        />
                        <text
                          x={labelSx}
                          y={labelSy + 3.5}
                          textAnchor="middle"
                          fill={pillFg}
                          className="text-[10px] font-mono font-semibold"
                        >
                          {layout.labelText}
                        </text>
                      </g>
                    );
                  }

                  if (c.kind === 'distance') {
                    const dx = sB.sx - sA.sx;
                    const dy = sB.sy - sA.sy;
                    const segLen = Math.hypot(dx, dy);
                    if (segLen > 1) {
                      const ux = dx / segLen;
                      const uy = dy / segLen;
                      const nx = -uy;
                      const ny = ux;
                      const dPerp = (labelSx - sA.sx) * nx + (labelSy - sA.sy) * ny;
                      const dAx = sA.sx + nx * dPerp;
                      const dAy = sA.sy + ny * dPerp;
                      const dBx = sB.sx + nx * dPerp;
                      const dBy = sB.sy + ny * dPerp;
                      const proj = (labelSx - dAx) * ux + (labelSy - dAy) * uy;
                      const nearX = proj < 0 ? dAx : proj > segLen ? dBx : labelSx;
                      const nearY = proj < 0 ? dAy : proj > segLen ? dBy : labelSy;
                      return (
                        <g
                          key={`dim-${c.id}`}
                          onMouseDown={startDimDrag}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            openConstraintValueEditor(c);
                          }}
                          className="cursor-grab active:cursor-grabbing"
                        >
                          <line
                            x1={sA.sx}
                            y1={sA.sy}
                            x2={dAx}
                            y2={dAy}
                            stroke={color}
                            strokeWidth={0.9}
                            strokeOpacity={0.55}
                          />
                          <line
                            x1={sB.sx}
                            y1={sB.sy}
                            x2={dBx}
                            y2={dBy}
                            stroke={color}
                            strokeWidth={0.9}
                            strokeOpacity={0.55}
                          />
                          {(proj < 0 || proj > segLen) && (
                            <line
                              x1={nearX}
                              y1={nearY}
                              x2={labelSx}
                              y2={labelSy}
                              stroke={color}
                              strokeWidth={0.9}
                              strokeOpacity={0.65}
                            />
                          )}
                          <line
                            x1={dAx}
                            y1={dAy}
                            x2={dBx}
                            y2={dBy}
                            stroke="transparent"
                            strokeWidth={10}
                          />
                          <line
                            x1={dAx}
                            y1={dAy}
                            x2={dBx}
                            y2={dBy}
                            stroke={color}
                            strokeWidth={isSelected ? 2 : 1.1}
                            markerStart={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                            markerEnd={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                          />
                          <rect
                            x={boxX}
                            y={boxY}
                            width={layout.w}
                            height={layout.h}
                            rx={2}
                            fill={pillBg}
                            stroke={color}
                            strokeWidth={1}
                          />
                          <text
                            x={labelSx}
                            y={labelSy + 3.5}
                            textAnchor="middle"
                            fill={pillFg}
                            className="text-[10px] font-mono font-semibold"
                          >
                            {layout.labelText}
                          </text>
                        </g>
                      );
                    }
                  }

                  // distance_z (horizontal along Z)
                  const minX = Math.min(sA.sx, sB.sx);
                  const maxX = Math.max(sA.sx, sB.sx);
                  return (
                    <g
                      key={`dim-${c.id}`}
                      onMouseDown={startDimDrag}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        openConstraintValueEditor(c);
                      }}
                      className="cursor-grab active:cursor-grabbing"
                    >
                      <line
                        x1={sA.sx}
                        y1={sA.sy}
                        x2={sA.sx}
                        y2={labelSy}
                        stroke={color}
                        strokeWidth={0.9}
                        strokeOpacity={0.55}
                      />
                      <line
                        x1={sB.sx}
                        y1={sB.sy}
                        x2={sB.sx}
                        y2={labelSy}
                        stroke={color}
                        strokeWidth={0.9}
                        strokeOpacity={0.55}
                      />
                      {labelSx < minX && (
                        <line
                          x1={minX}
                          y1={labelSy}
                          x2={labelSx}
                          y2={labelSy}
                          stroke={color}
                          strokeWidth={0.9}
                          strokeOpacity={0.65}
                        />
                      )}
                      {labelSx > maxX && (
                        <line
                          x1={maxX}
                          y1={labelSy}
                          x2={labelSx}
                          y2={labelSy}
                          stroke={color}
                          strokeWidth={0.9}
                          strokeOpacity={0.65}
                        />
                      )}
                      <line
                        x1={sA.sx}
                        y1={labelSy}
                        x2={sB.sx}
                        y2={labelSy}
                        stroke="transparent"
                        strokeWidth={10}
                      />
                      <line
                        x1={sA.sx}
                        y1={labelSy}
                        x2={sB.sx}
                        y2={labelSy}
                        stroke={color}
                        strokeWidth={isSelected ? 2 : 1.1}
                        markerStart={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                        markerEnd={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                      />
                      <rect
                        x={boxX}
                        y={boxY}
                        width={layout.w}
                        height={layout.h}
                        rx={2}
                        fill={pillBg}
                        stroke={color}
                        strokeWidth={1}
                      />
                      <text
                        x={labelSx}
                        y={labelSy + 3.5}
                        textAnchor="middle"
                        fill={pillFg}
                        className="text-[10px] font-mono font-semibold"
                      >
                        {layout.labelText}
                      </text>
                    </g>
                  );
                }

                if (c.kind === 'radius') {
                  const arc = sketch.arcs[c.refs[0]];
                  if (!arc) return null;
                  const center = sketch.points[arc.centre];
                  const p1 = sketch.points[arc.start];
                  if (!center || !p1) return null;
                  const sc = toScreen(center.x, center.z);
                  const slx = layout.labelSx;
                  const sly = layout.labelSy;
                  return (
                    <g
                      key={`dim-${c.id}`}
                      onMouseDown={startDimDrag}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        openConstraintValueEditor(c);
                      }}
                      className="cursor-grab active:cursor-grabbing"
                    >
                      <line
                        x1={sc.sx}
                        y1={sc.sy}
                        x2={slx}
                        y2={sly}
                        stroke="transparent"
                        strokeWidth={10}
                      />
                      <line
                        x1={sc.sx}
                        y1={sc.sy}
                        x2={slx}
                        y2={sly}
                        stroke={color}
                        strokeWidth={1.1}
                      />
                      <rect
                        x={slx - layout.w * 0.5}
                        y={sly - layout.h * 0.5}
                        width={layout.w}
                        height={layout.h}
                        rx={2}
                        fill={pillBg}
                        stroke={color}
                        strokeWidth={1}
                      />
                      <text
                        x={slx}
                        y={sly + 3.5}
                        textAnchor="middle"
                        fill={pillSkyFg}
                        className="text-[10px] font-mono font-semibold"
                      >
                        {layout.labelText}
                      </text>
                    </g>
                  );
                }

                if (c.kind === 'angle') {
                  const oz = layout.displayOffsetZ;
                  const ox = layout.displayOffsetX;
                  const geom = resolveAngleGeometry(sketch, c.refs, { x: ox, z: oz });
                  if (!geom) return null;
                  const { ix, iz, rAz, rAx, rBz, rBx, arcCcw, isAxisRef } = geom;
                  const arcRadiusMm = Math.max(4, hypot2(ox - ix, oz - iz));
                  const sI = toScreen(ix, iz);
                  const sArcStart = toScreen(ix + rAx * arcRadiusMm, iz + rAz * arcRadiusMm);
                  const sArcEnd = toScreen(ix + rBx * arcRadiusMm, iz + rBz * arcRadiusMm);
                  const sAxisTick = isAxisRef
                    ? toScreen(ix, iz + rAz * (arcRadiusMm + 2.5))
                    : null;
                  const rPx = arcRadiusMm * scale;
                  const sweepFlag = arcCcw ? 0 : 1;
                  const slx = layout.labelSx;
                  const sly = layout.labelSy;
                  const strokeCol = isSelected
                    ? '#e628c8'
                    : c.driven
                    ? '#71717a'
                    : '#10b981';
                  return (
                    <g
                      key={`dim-${c.id}`}
                      onMouseDown={startDimDrag}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        openConstraintValueEditor(c);
                      }}
                      onMouseEnter={() => setHoverConstraintId(c.id)}
                      onMouseLeave={() => setHoverConstraintId(null)}
                      className="cursor-grab active:cursor-grabbing"
                    >
                      {sAxisTick && (
                        <line
                          x1={sI.sx}
                          y1={sI.sy}
                          x2={sAxisTick.sx}
                          y2={sAxisTick.sy}
                          stroke="#f59e0b"
                          strokeWidth={1.1}
                          strokeOpacity={0.75}
                          strokeDasharray="4 2"
                        />
                      )}
                      <line
                        x1={sI.sx}
                        y1={sI.sy}
                        x2={sArcStart.sx}
                        y2={sArcStart.sy}
                        stroke={color}
                        strokeWidth={0.8}
                        strokeOpacity={0.45}
                        strokeDasharray="3 2"
                      />
                      <line
                        x1={sI.sx}
                        y1={sI.sy}
                        x2={sArcEnd.sx}
                        y2={sArcEnd.sy}
                        stroke={color}
                        strokeWidth={0.8}
                        strokeOpacity={0.45}
                        strokeDasharray="3 2"
                      />
                      <path
                        d={`M ${sArcStart.sx} ${sArcStart.sy} A ${rPx} ${rPx} 0 0 ${sweepFlag} ${sArcEnd.sx} ${sArcEnd.sy}`}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={10}
                      />
                      <path
                        d={`M ${sArcStart.sx} ${sArcStart.sy} A ${rPx} ${rPx} 0 0 ${sweepFlag} ${sArcEnd.sx} ${sArcEnd.sy}`}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={isSelected ? 2 : 1.2}
                        markerStart={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                        markerEnd={isSelected ? 'url(#cadArrowSel)' : 'url(#cadArrow)'}
                      />
                      <rect
                        x={slx - layout.w * 0.5}
                        y={sly - layout.h * 0.5}
                        width={layout.w}
                        height={layout.h}
                        rx={2}
                        fill={pillBg}
                        stroke={strokeCol}
                        strokeWidth={1}
                      />
                      <text
                        x={slx}
                        y={sly + 3.5}
                        textAnchor="middle"
                        fill={isSelected ? '#e628c8' : c.driven ? (isLight ? '#495160' : '#a1a1aa') : isLight ? '#b45309' : '#f59e0b'}
                        className="text-[10px] font-mono font-semibold"
                      >
                        {layout.labelText}
                      </text>
                    </g>
                  );
                }
                return null;
              })}

            </g>
            {/* Sketch Points (Circles for vertices, Crosshairs for arc centres, with 10px hit targets) */}
            {Object.values(sketch.points).map((pt) => {
              const s = toScreen(pt.x, pt.z);
              const isCentre = Object.values(sketch.arcs).some((a) => a.centre === pt.id);
              const isSelected =
                selectedPoints.has(pt.id) ||
                dimPicks.some((p) => p.kind === 'point' && p.id === pt.id) ||
                actionPicks.some((p) => p.kind === 'point' && p.id === pt.id);
              const isHover = hoverPointId === pt.id;
              const isIdPt = idPointIds.has(pt.id);
              const color = isSelected
                ? '#e628c8'
                : isHover
                ? '#f59e0b'
                : isIdPt
                ? '#fb923c'
                : '#4682e6';

              if (isCentre) {
                return (
                  <g key={`pt-${pt.id}`} data-sketch-point={pt.id}>
                    <circle cx={s.sx} cy={s.sy} r={10} fill="transparent" />
                    <line
                      x1={s.sx - 5}
                      y1={s.sy}
                      x2={s.sx + 5}
                      y2={s.sy}
                      stroke={color}
                      strokeWidth={isSelected || isHover ? 2.2 : 1.5}
                      className="pointer-events-none"
                    />
                    <line
                      x1={s.sx}
                      y1={s.sy - 5}
                      x2={s.sx}
                      y2={s.sy + 5}
                      stroke={color}
                      strokeWidth={isSelected || isHover ? 2.2 : 1.5}
                      className="pointer-events-none"
                    />
                  </g>
                );
              }

              return (
                <g key={`pt-${pt.id}`} data-sketch-point={pt.id}>
                  <circle cx={s.sx} cy={s.sy} r={10} fill="transparent" />
                  <circle
                    cx={s.sx}
                    cy={s.sy}
                    r={isSelected || isHover ? 5.2 : 3.8}
                    fill={isSelected || isHover ? color : isLight ? '#eaedf2' : '#141517'}
                    stroke={color}
                    strokeWidth={isSelected ? 2.4 : 1.8}
                    className="pointer-events-none"
                  />
                </g>
              );
            })}

            {/* Active CAD OSNAP Glyph & SolidWorks Yellow Relation Inference Badge */}
            {(hoverSnap.snapKind || hoverSnap.inferredRelation) && (() => {
              const sp = toScreen(hoverSnap.x, hoverSnap.z);
              const badgeText =
                hoverSnap.inferredRelation === 'H'
                  ? 'H'
                  : hoverSnap.inferredRelation === 'V'
                  ? 'V'
                  : hoverSnap.inferredRelation === 'PERP'
                  ? '⊥'
                  : hoverSnap.inferredRelation === 'TAN'
                  ? 'tan'
                  : hoverSnap.inferredRelation === 'ANG45'
                  ? '45°'
                  : null;
              return (
                <g className="pointer-events-none">
                  {hoverSnap.snapKind === 'END' && (
                    <rect
                      x={sp.sx - 5.5}
                      y={sp.sy - 5.5}
                      width={11}
                      height={11}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.8"
                    />
                  )}
                  {hoverSnap.snapKind === 'MID' && (
                    <polygon
                      points={`${sp.sx},${sp.sy - 6.5} ${sp.sx - 6},${sp.sy + 5} ${
                        sp.sx + 6
                      },${sp.sy + 5}`}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.8"
                    />
                  )}
                  {hoverSnap.snapKind === 'QUAD' && (
                    <polygon
                      points={`${sp.sx},${sp.sy - 6.5} ${sp.sx + 6.5},${sp.sy} ${sp.sx},${
                        sp.sy + 6.5
                      } ${sp.sx - 6.5},${sp.sy}`}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.8"
                    />
                  )}
                  {(hoverSnap.snapKind === 'CEN' || hoverSnap.snapKind === 'ORIGIN') && (
                    <circle
                      cx={sp.sx}
                      cy={sp.sy}
                      r={6.5}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.8"
                    />
                  )}
                  {hoverSnap.snapKind === 'INT' && (
                    <g stroke="#10b981" strokeWidth="1.8">
                      <line x1={sp.sx - 5.5} y1={sp.sy - 5.5} x2={sp.sx + 5.5} y2={sp.sy + 5.5} />
                      <line x1={sp.sx - 5.5} y1={sp.sy + 5.5} x2={sp.sx + 5.5} y2={sp.sy - 5.5} />
                    </g>
                  )}
                  {hoverSnap.snapKind && (
                    <text
                      x={sp.sx + 9}
                      y={sp.sy - 8}
                      fill="#10b981"
                      className="text-[9.5px] font-mono font-bold"
                    >
                      {hoverSnap.snapKind}
                    </text>
                  )}
                  {badgeText && (
                    <g transform={`translate(${sp.sx + 10}, ${sp.sy + 6})`}>
                      <rect
                        x={0}
                        y={0}
                        width={badgeText.length * 6.5 + 8}
                        height={15}
                        rx={2}
                        fill="#fde047"
                        stroke="#141517"
                        strokeWidth="1"
                      />
                      <text
                        x={(badgeText.length * 6.5 + 8) * 0.5}
                        y={11}
                        textAnchor="middle"
                        fill="#141517"
                        className="text-[10px] font-mono font-bold"
                      >
                        {badgeText}
                      </text>
                    </g>
                  )}
                </g>
              );
            })()}

            {/* Box / Crossing Selection Rubberband */}
            {dragState?.mode === 'box' && (() => {
              const p1 = toScreen(dragState.startWorld.x, dragState.startWorld.z);
              const p2 = toScreen(dragState.curWorld.x, dragState.curWorld.z);
              const isCrossing = dragState.curWorld.z < dragState.startWorld.z;
              const boxColor = isCrossing ? '#10b981' : '#38bdf8';
              return (
                <rect
                  x={Math.min(p1.sx, p2.sx)}
                  y={Math.min(p1.sy, p2.sy)}
                  width={Math.abs(p2.sx - p1.sx)}
                  height={Math.abs(p2.sy - p1.sy)}
                  fill={boxColor}
                  fillOpacity="0.12"
                  stroke={boxColor}
                  strokeWidth="1.3"
                  strokeDasharray={isCrossing ? '5 3' : undefined}
                />
              );
            })()}

            {/* Zoom Window Rubberband */}
            {dragState?.mode === 'zoom_box' && (() => {
              const p1 = toScreen(dragState.startWorld.x, dragState.startWorld.z);
              const p2 = toScreen(dragState.curWorld.x, dragState.curWorld.z);
              return (
                <rect
                  x={Math.min(p1.sx, p2.sx)}
                  y={Math.min(p1.sy, p2.sy)}
                  width={Math.abs(p2.sx - p1.sx)}
                  height={Math.abs(p2.sy - p1.sy)}
                  fill="#f59e0b"
                  fillOpacity="0.12"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeDasharray="4 2"
                />
              );
            })()}

            {/* Swipe-Trim Trail */}
            {dragState?.mode === 'swipe' && dragState.trail.length > 1 && (
              <polyline
                points={dragState.trail
                  .map((pt) => {
                    const s = toScreen(pt.x, pt.z);
                    return `${s.sx},${s.sy}`;
                  })
                  .join(' ')}
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2"
                strokeDasharray="3 2"
              />
            )}

            {(() => {
              const model = dimensionPreview ?? (editingCornerId !== null ? cornerPreview?.model : null) ?? transformPreview?.model;
              if (!model) return null;
              return <g pointerEvents="none" stroke="#22d3ee" fill="none" strokeWidth={2.2} strokeDasharray="6 3" opacity={0.9}>
                {Object.values(model.lines).map((line) => {
                  const p = model.points[line.p1], q = model.points[line.p2];
                  if (!p || !q) return null;
                  const s = toScreen(p.x, p.z), e = toScreen(q.x, q.z);
                  return <line key={`preview-line-${line.id}`} x1={s.sx} y1={s.sy} x2={e.sx} y2={e.sy} />;
                })}
                {Object.values(model.arcs).map((arc) => {
                  const c = model.points[arc.centre], s = model.points[arc.start], e = model.points[arc.end];
                  if (!c || !s || !e) return null;
                  const centre = toScreen(c.x, c.z), start = toScreen(s.x, s.z), end = toScreen(e.x, e.z);
                  const radius = hypot2(s.x - c.x, s.z - c.z) * scale;
                  if (arc.start === arc.end) return <circle key={`preview-arc-${arc.id}`} cx={centre.sx} cy={centre.sy} r={radius} />;
                  const a = Math.atan2(s.x - c.x, s.z - c.z), b = Math.atan2(e.x - c.x, e.z - c.z);
                  const sweep = ((arc.ccw ? b - a : a - b) + Math.PI * 2) % (Math.PI * 2);
                  return <path key={`preview-arc-${arc.id}`} d={`M ${start.sx} ${start.sy} A ${radius} ${radius} 0 ${sweep > Math.PI ? 1 : 0} ${arc.ccw ? 0 : 1} ${end.sx} ${end.sy}`} />;
                })}
              </g>;
            })()}

            {/* On-Canvas Diagnostic Markers for Conflicting Relations & Open Micro-Gaps */}
            {(diagnosticsOpen || sketchDiagnostics.conflictingConstraintIds.length > 0) && (
              <g className="pointer-events-none">
                {sketchDiagnostics.conflictingConstraintIds.map((item) => {
                  const sp = toScreen(item.x, item.z);
                  return (
                    <g key={`diag-conf-${item.id}`}>
                      <circle
                        cx={sp.sx}
                        cy={sp.sy}
                        r={12}
                        fill="#ef4444"
                        fillOpacity="0.18"
                        stroke="#ef4444"
                        strokeWidth="1.8"
                        strokeDasharray="3 2"
                      />
                      <text
                        x={sp.sx + 14}
                        y={sp.sy - 6}
                        fill="#fca5a5"
                        className="text-[9.5px] font-mono font-bold"
                      >
                        Conflict #{item.id}
                      </text>
                    </g>
                  );
                })}
                {(diagnosticsOpen || gapPreview) &&
                  sketchDiagnostics.nearGaps.map((g, idx) => {
                    const sp = toScreen(g.x, g.z);
                    return (
                      <g key={`diag-gap-${idx}`}>
                        <circle
                          cx={sp.sx}
                          cy={sp.sy}
                          r={10}
                          fill="#f59e0b"
                          fillOpacity="0.2"
                          stroke="#f59e0b"
                          strokeWidth="1.6"
                        />
                        <text
                          x={sp.sx + 12}
                          y={sp.sy + 3}
                          fill="#fde68a"
                          className="text-[9.5px] font-mono font-bold"
                        >
                          Gap {toDisplayLen(g.dist, units)}{lenUnitLabel(units)}
                        </text>
                      </g>
                    );
                  })}
              </g>
            )}
            {measurePoints.length > 0 && (
              <g pointerEvents="none">
                {measurePoints.length === 2 &&
                  (() => {
                    const start = toScreen(measurePoints[0].x, measurePoints[0].z);
                    const end = toScreen(measurePoints[1].x, measurePoints[1].z);
                    return (
                      <line
                        x1={start.sx}
                        y1={start.sy}
                        x2={end.sx}
                        y2={end.sy}
                        stroke="#06b6d4"
                        strokeWidth="1.8"
                        strokeDasharray="5 3"
                      />
                    );
                  })()}
                {measurePoints.map((point, index) => {
                  const screenPoint = toScreen(point.x, point.z);
                  return (
                    <g key={`measure-point-${index}`}>
                      <circle
                        cx={screenPoint.sx}
                        cy={screenPoint.sy}
                        r={5}
                        fill="#06b6d4"
                        stroke="#ecfeff"
                        strokeWidth="1.5"
                      />
                      <text
                        x={screenPoint.sx + 8}
                        y={screenPoint.sy - 8}
                        fill="#06b6d4"
                        className="text-[10px] font-mono font-bold"
                      >
                        {index + 1}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}
          </svg>

          {/* SolidWorks In-Context Floating "Add Relations" Selection Popup */}
          {activeTool === 'select' &&
            !armedAction &&
            !dragState &&
            editingConstraintId === null &&
            shortcutMenuPos === null &&
            (selectedPieces.size > 0 || selectedPoints.size > 0) &&
            selectedPieces.size + selectedPoints.size <= 2 &&
            (() => {
              const selPts: Array<{ x: number; z: number }> = [];
              selectedPoints.forEach((pid) => {
                if (pid === ORIGIN_ID) selPts.push({ x: 0, z: 0 });
                else if (sketch.points[pid]) selPts.push(sketch.points[pid]);
              });
              selectedPieces.forEach((id) => {
                const ln = sketch.lines[id];
                if (ln) {
                  if (sketch.points[ln.p1]) selPts.push(sketch.points[ln.p1]);
                  if (sketch.points[ln.p2]) selPts.push(sketch.points[ln.p2]);
                }
                const arc = sketch.arcs[id];
                if (arc) {
                  if (sketch.points[arc.start]) selPts.push(sketch.points[arc.start]);
                  if (sketch.points[arc.end]) selPts.push(sketch.points[arc.end]);
                  if (sketch.points[arc.centre]) selPts.push(sketch.points[arc.centre]);
                }
              });
              if (selPts.length === 0) return null;

              let minSx = Infinity;
              let maxSx = -Infinity;
              let minSy = Infinity;
              for (const p of selPts) {
                const sp = toScreen(p.x, p.z);
                minSx = Math.min(minSx, sp.sx);
                maxSx = Math.max(maxSx, sp.sx);
                minSy = Math.min(minSy, sp.sy);
              }
              const popX = Math.max(16, Math.min(viewWidth - 260, (minSx + maxSx) * 0.5 - 90));
              const popY = minSy > 62 ? minSy - 46 : Math.min(viewHeight - 64, minSy + 26);

              const pcIds = Array.from(selectedPieces);
              const ptIds = Array.from(selectedPoints);
              const isOneLine =
                pcIds.length === 1 && ptIds.length === 0 && Boolean(sketch.lines[pcIds[0]]);
              const isOneArc =
                pcIds.length === 1 && ptIds.length === 0 && Boolean(sketch.arcs[pcIds[0]]);
              const isTwoLines =
                pcIds.length === 2 &&
                ptIds.length === 0 &&
                Boolean(sketch.lines[pcIds[0]]) &&
                Boolean(sketch.lines[pcIds[1]]);
              const isTwoArcs =
                pcIds.length === 2 &&
                ptIds.length === 0 &&
                Boolean(sketch.arcs[pcIds[0]]) &&
                Boolean(sketch.arcs[pcIds[1]]);
              const isLineAndArc =
                pcIds.length === 2 &&
                ptIds.length === 0 &&
                ((Boolean(sketch.lines[pcIds[0]]) && Boolean(sketch.arcs[pcIds[1]])) ||
                  (Boolean(sketch.arcs[pcIds[0]]) && Boolean(sketch.lines[pcIds[1]])));
              const isOnePoint = ptIds.length === 1 && pcIds.length === 0;
              const isTwoPoints = ptIds.length === 2 && pcIds.length === 0;
              const isPointAndPiece = ptIds.length === 1 && pcIds.length === 1;

              const quickAddDim = () => {
                if (isOneLine) {
                  const ln = sketch.lines[pcIds[0]];
                  const pA = sketch.points[ln.p1];
                  const pB = sketch.points[ln.p2];
                  if (!pA || !pB) return;
                  const next = cloneSketch(sketch);
                  const cid = next.nextId++;
                  const val = hypot2(pB.x - pA.x, pB.z - pA.z);
                  next.constraints[cid] = {
                    id: cid,
                    kind: 'distance',
                    refs: [ln.p1, ln.p2],
                    value: Number(val.toFixed(6)),
                    offsetZ: (pA.z + pB.z) * 0.5,
                    offsetX: Math.max(pA.x, pB.x) + 5,
                  };
                  commitSketch(next);
                  openConstraintValueEditor(next.constraints[cid]);
                } else if (isOneArc) {
                  const arc = sketch.arcs[pcIds[0]];
                  const c = sketch.points[arc.centre];
                  const p1 = sketch.points[arc.start];
                  if (!c || !p1) return;
                  const next = cloneSketch(sketch);
                  const cid = next.nextId++;
                  const r = hypot2(p1.x - c.x, p1.z - c.z);
                  next.constraints[cid] = {
                    id: cid,
                    kind: 'radius',
                    refs: [arc.id],
                    value: Number(r.toFixed(6)),
                    offsetZ: c.z + r + 4,
                    offsetX: c.x + 4,
                  };
                  commitSketch(next);
                  openConstraintValueEditor(next.constraints[cid]);
                } else if (isOnePoint && ptIds[0] > 0 && sketch.points[ptIds[0]]) {
                  const pt = sketch.points[ptIds[0]];
                  const next = cloneSketch(sketch);
                  const cid = next.nextId++;
                  next.constraints[cid] = {
                    id: cid,
                    kind: 'diameter',
                    refs: [pt.id, AXIS_LINE_ID],
                    value: Number((pt.x * 2).toFixed(6)),
                    offsetZ: pt.z + 4,
                    offsetX: pt.x * 0.5,
                  };
                  commitSketch(next);
                  openConstraintValueEditor(next.constraints[cid]);
                } else if (isTwoPoints) {
                  const pA = ptIds[0] === ORIGIN_ID ? { x: 0, z: 0 } : sketch.points[ptIds[0]];
                  const pB = ptIds[1] === ORIGIN_ID ? { x: 0, z: 0 } : sketch.points[ptIds[1]];
                  if (!pA || !pB) return;
                  const next = cloneSketch(sketch);
                  const cid = next.nextId++;
                  const dz = Math.abs(pB.z - pA.z);
                  const dx = Math.abs(pB.x - pA.x);
                  const kind: ConstraintType = dz >= dx ? 'distance_z' : 'distance_x';
                  next.constraints[cid] = {
                    id: cid,
                    kind,
                    refs: [ptIds[0], ptIds[1]],
                    value: Number((kind === 'distance_z' ? dz : dx).toFixed(6)),
                    offsetZ: (pA.z + pB.z) * 0.5,
                    offsetX: Math.max(pA.x, pB.x) + 6,
                  };
                  commitSketch(next);
                  openConstraintValueEditor(next.constraints[cid]);
                }
              };

              const btnCls =
                'px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 hover:border-tc-emerald rounded-xs text-[11px] font-mono text-tc-fg2 cursor-pointer transition-colors';

              return (
                <div
                  style={{ left: `${Math.round(popX)}px`, top: `${Math.round(popY)}px` }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="absolute z-20 flex items-center gap-1 bg-tc-s3/95 border border-tc-b3 rounded-sm px-1.5 py-1 shadow-xl"
                >
                  {isOneLine && (
                    <>
                      <button
                        type="button"
                        title="Make Horizontal"
                        onClick={() => handleToolboxClick('horizontal', 'relation')}
                        className={btnCls}
                      >
                        H
                      </button>
                      <button
                        type="button"
                        title="Make Vertical"
                        onClick={() => handleToolboxClick('vertical', 'relation')}
                        className={btnCls}
                      >
                        V
                      </button>
                      <button
                        type="button"
                        title="Lock Taper/Chamfer Angle Relation to Spindle Z-Axis (G)"
                        onClick={() => handleToolboxClick('angle_rel', 'relation')}
                        className="px-2 py-1 bg-tc-well-em hover:bg-tc-well-em-hi border border-tc-emerald/80 rounded-xs text-[11px] font-mono text-tc-emerald-soft cursor-pointer"
                      >
                        ∠ Ang
                      </button>
                      <button
                        type="button"
                        title="Toggle Construction Geometry"
                        onClick={() => handleToolboxClick('construction', 'modify')}
                        className={btnCls}
                      >
                        Constr
                      </button>
                      <button
                        type="button"
                        title="Toggle Centreline"
                        onClick={() => handleToolboxClick('centre', 'modify')}
                        className={btnCls}
                      >
                        CL
                      </button>
                      <button
                        type="button"
                        title="Dimension Line Length"
                        onClick={quickAddDim}
                        className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/60 rounded-xs text-[11px] font-mono text-tc-sky cursor-pointer"
                      >
                        Dim
                      </button>
                    </>
                  )}
                  {isOneArc && (
                    <>
                      {sketch.arcs[pcIds[0]] &&
                        sketch.arcs[pcIds[0]].start !== sketch.arcs[pcIds[0]].end && (
                          <button
                            type="button"
                            title="Reverse Fillet / Arc Direction (Convex ⇄ Concave)"
                            onClick={() => handleReverseArcs([pcIds[0]])}
                            className="px-2 py-1 bg-[#f59e0b]/20 hover:bg-[#f59e0b]/30 border border-tc-amber/60 rounded-xs text-[11px] font-mono text-tc-amber font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            ⇄ Reverse
                          </button>
                        )}
                      <button
                        type="button"
                        title="Toggle Construction Arc"
                        onClick={() => handleToolboxClick('construction', 'modify')}
                        className={btnCls}
                      >
                        Constr
                      </button>
                      <button
                        type="button"
                        title="Dimension Radius R"
                        onClick={quickAddDim}
                        className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/60 rounded-xs text-[11px] font-mono text-tc-sky cursor-pointer"
                      >
                        R Dim
                      </button>
                    </>
                  )}
                  {isTwoLines && (
                    <>
                      <button
                        type="button"
                        title="Add 2-Line Angle Relation (∠, G)"
                        onClick={() => handleToolboxClick('angle_rel', 'relation')}
                        className="px-2 py-1 bg-tc-well-em hover:bg-tc-well-em-hi border border-tc-emerald/80 rounded-xs text-[11px] font-mono text-tc-emerald-soft cursor-pointer"
                      >
                        ∠ Angle
                      </button>
                      <button
                        type="button"
                        title="Make Parallel (∥)"
                        onClick={() => handleToolboxClick('parallel', 'relation')}
                        className={btnCls}
                      >
                        ∥ Par
                      </button>
                      <button
                        type="button"
                        title="Make Perpendicular (⊥)"
                        onClick={() => handleToolboxClick('perpendicular', 'relation')}
                        className={btnCls}
                      >
                        ⊥ Perp
                      </button>
                      <button
                        type="button"
                        title="Make Collinear"
                        onClick={() => handleToolboxClick('collinear', 'relation')}
                        className={btnCls}
                      >
                        Collin
                      </button>
                      <button
                        type="button"
                        title="Make Equal Length (=)"
                        onClick={() => handleToolboxClick('equal', 'relation')}
                        className={btnCls}
                      >
                        = Equal
                      </button>
                    </>
                  )}
                  {isTwoArcs && (
                    <>
                      <button
                        type="button"
                        title="Reverse Selected Fillets / Arcs (Convex ⇄ Concave)"
                        onClick={() => handleReverseArcs(pcIds)}
                        className="px-2 py-1 bg-[#f59e0b]/20 hover:bg-[#f59e0b]/30 border border-tc-amber/60 rounded-xs text-[11px] font-mono text-tc-amber font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        ⇄ Reverse
                      </button>
                      <button
                        type="button"
                        title="Make Equal Radius (=)"
                        onClick={() => handleToolboxClick('equal', 'relation')}
                        className={btnCls}
                      >
                        = Equal R
                      </button>
                    </>
                  )}
                  {isLineAndArc && (
                    <button
                      type="button"
                      title="Make Tangent"
                      onClick={() => handleToolboxClick('tangent', 'relation')}
                      className={btnCls}
                    >
                      tan
                    </button>
                  )}
                  {isOnePoint && ptIds[0] > 0 && (
                    <>
                      <button
                        type="button"
                        title="Fix Point in Place"
                        onClick={() => handleToolboxClick('fixed', 'relation')}
                        className={btnCls}
                      >
                        Fix
                      </button>
                      <button
                        type="button"
                        title="Fillet Corner"
                        onClick={() => handleToolboxClick('fillet', 'modify')}
                        className={btnCls}
                      >
                        Fillet
                      </button>
                      <button
                        type="button"
                        title="Chamfer Corner"
                        onClick={() => handleToolboxClick('chamfer', 'modify')}
                        className={btnCls}
                      >
                        Chamf
                      </button>
                      <button
                        type="button"
                        title="Add Ø Diameter Dimension"
                        onClick={quickAddDim}
                        className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/60 rounded-xs text-[11px] font-mono text-tc-sky cursor-pointer"
                      >
                        Ø Dim
                      </button>
                    </>
                  )}
                  {isTwoPoints && (
                    <>
                      <button
                        type="button"
                        title="Align Horizontally (same ØX)"
                        onClick={() => handleToolboxClick('horizontal', 'relation')}
                        className={btnCls}
                      >
                        H
                      </button>
                      <button
                        type="button"
                        title="Align Vertically (same Z)"
                        onClick={() => handleToolboxClick('vertical', 'relation')}
                        className={btnCls}
                      >
                        V
                      </button>
                      {ptIds[0] > 0 && ptIds[1] > 0 && (
                        <button
                          type="button"
                          title="Merge Points (Coincident)"
                          onClick={() => handleToolboxClick('join', 'relation')}
                          className={btnCls}
                        >
                          Merge
                        </button>
                      )}
                      <button
                        type="button"
                        title="Dimension Distance"
                        onClick={quickAddDim}
                        className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/60 rounded-xs text-[11px] font-mono text-tc-sky cursor-pointer"
                      >
                        Dim
                      </button>
                    </>
                  )}
                  {isPointAndPiece && (
                    <>
                      <button
                        type="button"
                        title="Constrain Point onto Curve"
                        onClick={() => handleToolboxClick('point_on', 'relation')}
                        className={btnCls}
                      >
                        On Curve
                      </button>
                      {Boolean(sketch.lines[pcIds[0]]) && (
                        <button
                          type="button"
                          title="Constrain Point to Midpoint"
                          onClick={() => handleToolboxClick('midpoint', 'relation')}
                          className={btnCls}
                        >
                          Midpt
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })()}

          {/* SolidWorks 'S'-Key Cursor Shortcut Bar */}
          {shortcutMenuPos && (
            <div
              style={{ left: `${Math.round(shortcutMenuPos.x)}px`, top: `${Math.round(shortcutMenuPos.y)}px` }}
              onMouseDown={(e) => e.stopPropagation()}
              className="absolute z-30 bg-tc-s3/98 border border-tc-amber/70 rounded-sm p-1.5 shadow-2xl w-[192px]"
            >
              <div className="flex items-center justify-between px-1 pb-1 mb-1 border-b border-tc-b2 text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                <span>Sketch Shortcuts (S)</span>
                <button
                  type="button"
                  onClick={() => setShortcutMenuPos(null)}
                  className="text-tc-fg5 hover:text-tc-fg1 cursor-pointer"
                >
                  ×
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'line', group: 'tool', label: 'Line (L)' },
                    { id: 'centerline', group: 'tool', label: 'Centerline' },
                    { id: 'rect', group: 'tool', label: 'Corner Rect (R)' },
                    { id: 'rect_center', group: 'tool', label: 'Center Rect' },
                    { id: 'circle', group: 'tool', label: 'Circle (C)' },
                    { id: 'arc_tangent', group: 'tool', label: 'Tangent Arc (A)' },
                    { id: 'dimension', group: 'tool', label: 'Smart Dim (D)' },
                    { id: 'angle_rel', group: 'relation', label: 'Angle Relation (∠, G)' },
                    { id: 'trim', group: 'tool', label: 'Power Trim (T)' },
                    { id: 'extend', group: 'tool', label: 'Extend (E)' },
                    { id: 'fillet', group: 'modify', label: 'Fillet' },
                    { id: 'offset', group: 'modify', label: 'Offset' },
                  ] as const
                ).map((item) => {
                  const isAct =
                    (item.group === 'tool' && activeTool === item.id && !armedAction) ||
                    (item.group !== 'tool' && armedAction === item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      onClick={() => {
                        setShortcutMenuPos(null);
                        handleToolboxClick(item.id, item.group);
                      }}
                      className={`h-9 flex items-center justify-center rounded-xs border cursor-pointer transition-colors ${
                        isAct
                          ? 'bg-[#f59e0b]/20 border-tc-amber text-tc-amber'
                          : 'bg-tc-s5 border-tc-b3 text-tc-fg2 hover:border-tc-amber/60'
                      }`}
                    >
                      <SketchIconSvg name={item.id} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* SolidWorks Modify Dimension / Angle Relation Spin-Box Modal */}
          {editingConstraintId !== null && (() => {
            const editC = sketch.constraints[editingConstraintId];
            const isAng = editC?.kind === 'angle';
            const spinStep = isAng ? 1 : units === 'INCH' ? 0.05 : 0.5;
            const nudgeVal = (delta: number) => {
              const cur = parseFloat(editingValueStr.replace(',', '.'));
              if (isNaN(cur)) return;
              const nextNum = isAng
                ? Math.max(0, Math.min(180, cur + delta))
                : Math.max(0.001, cur + delta);
              setEditingValueStr(
                Number(nextNum.toFixed(isAng ? 2 : lenDecimals)).toString()
              );
            };
            return (
              <div className="absolute inset-0 bg-black/45 flex items-center justify-center z-30">
                <div role="dialog" aria-modal="true" aria-label="Modify dimension" className="bg-tc-s4 border border-tc-b3 rounded-sm p-3.5 w-80 shadow-2xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-tc-amber">
                      {isAng ? 'Angle Relation (∠ deg)' : `Modify Dimension (${uLabel})`}
                    </span>
                    <span className="text-[10px] font-mono text-tc-fg5">
                      {editC ? formatConstraintLabel(editC).split('  ')[0] : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title={`Decrease by ${spinStep}`}
                      onClick={() => nudgeVal(-spinStep)}
                      className="h-8 w-8 shrink-0 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm font-mono text-sm text-tc-fg2 cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="text"
                      aria-label="Dimension value"
                      autoFocus
                      onFocus={(e) => e.currentTarget.select()}
                      value={editingValueStr}
                      onChange={(e) => setEditingValueStr(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEditedDimension();
                        else if (e.key === 'Escape') setEditingConstraintId(null);
                        else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          nudgeVal(e.shiftKey ? spinStep * 0.2 : spinStep);
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          nudgeVal(e.shiftKey ? -spinStep * 0.2 : -spinStep);
                        }
                      }}
                      className="w-full h-8 bg-tc-s1 border border-tc-amber rounded-sm px-2.5 text-sm font-mono text-tc-fg1 focus:outline-none"
                    />
                    <button
                      type="button"
                      title={`Increase by ${spinStep}`}
                      onClick={() => nudgeVal(spinStep)}
                      className="h-8 w-8 shrink-0 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm font-mono text-sm text-tc-fg2 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                  {isAng && (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-7 gap-1 text-[10px] font-mono">
                        {[15, 30, 45, 60, 90, 120].map((degPreset) => (
                          <button
                            key={degPreset}
                            type="button"
                            onClick={() => setEditingValueStr(String(degPreset))}
                            className="py-1 bg-tc-s5 hover:bg-tc-well-em-hi border border-tc-b3 hover:border-tc-emerald rounded-xs text-tc-fg2 cursor-pointer"
                          >
                            {degPreset}°
                          </button>
                        ))}
                        <button
                          type="button"
                          title="Flip to supplementary angle (180° - θ)"
                          onClick={() => {
                            const cur = parseFloat(editingValueStr.replace(',', '.'));
                            if (!isNaN(cur)) {
                              setEditingValueStr(Number((180 - cur).toFixed(2)).toString());
                            }
                          }}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-sky cursor-pointer"
                        >
                          180-θ
                        </button>
                      </div>
                      {editC && (
                        <label className="flex items-center gap-1.5 text-[11px] text-tc-fg4 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={dimensionDrivenOverride ?? Boolean(editC.driven)}
                            onChange={(e) => setDimensionDrivenOverride(e.target.checked)}
                            className="accent-[#10b981]"
                          />
                          Driven reference only (do not lock angle on drag)
                        </label>
                      )}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-0.5">
                    <label className="flex items-center gap-1.5 text-[11px] text-tc-fg4 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoEditNewDim}
                        onChange={(e) => setAutoEditNewDim(e.target.checked)}
                        className="accent-[#f59e0b]"
                      />
                      Prompt on new dim
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingConstraintId(null)}
                        className="px-2.5 py-1 bg-tc-s5 border border-tc-b3 rounded-sm text-xs text-tc-fg4 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={commitEditedDimension}
                        disabled={Boolean(dimensionError)}
                        className="px-3 py-1 bg-[#f59e0b] text-[#141517] font-semibold rounded-sm text-xs cursor-pointer disabled:opacity-40"
                      >
                        OK
                      </button>
                    </div>
                    <p className="text-[11px] text-tc-fg4">Cyan geometry previews the result. Cancel keeps the original drawing.</p>
                    {dimensionError && <p role="alert" className="text-[11px] text-red-600 dark:text-red-400">{dimensionError}</p>}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Bottom Status & Prompt Bar */}
          <div className="h-8 shrink-0 bg-tc-s4 border-t border-tc-b2 px-3 flex items-center justify-between text-xs gap-3">
            <span className="text-tc-fg3 truncate">{activePrompt}</span>
            <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
              <span className="text-tc-fg5 truncate">
                S Shortcuts · L Line · A Arc · D Dim · G Angle · T Trim · E Extend
              </span>
              <span
                className={
                  sketchDiagnostics.conflictingConstraintIds.length ? 'text-tc-amber' : 'text-tc-sky'
                }
                title="Constraint-count estimate only, not a rank-based solver guarantee"
              >
                {sketchDiagnostics.conflictingConstraintIds.length
                  ? 'Constraint conflicts'
                  : `Definition estimate: ${chainEval.freeDoF}`}
              </span>
              <span
                className={
                  chainEval.problems.length === 0 ? 'tc-status-label tc-status-success px-1.5 py-0.5' : 'tc-status-label tc-status-warning px-1.5 py-0.5'
                }
              >
                {chainEval.problems.length === 0
                  ? isJawMode
                    ? `Closed Jaw (${chainEval.pieceCount} segs)`
                    : `Contour Ready (${chainEval.pieceCount} segs)`
                  : chainEval.problems[0]}
              </span>
            </div>
          </div>
        </div>

        {/* 3. RIGHT SELECTION INSPECTOR + RELATIONS AND DIMENSIONS TRAY (275px) */}
        <aside className="w-[275px] shrink-0 border-l border-tc-b2 bg-tc-s4 flex flex-col overflow-hidden p-3 space-y-2.5">
          {/* Selected Point / Line / Arc Inspector */}
          {(selectedPoints.size > 0 || selectedPieces.size > 0) && (() => {
            const singlePtId =
              selectedPoints.size === 1 && selectedPieces.size === 0
                ? Array.from(selectedPoints)[0]
                : null;
            const singlePt =
              singlePtId !== null && singlePtId > 0 ? sketch.points[singlePtId] : null;

            const singlePcId =
              selectedPieces.size === 1 && selectedPoints.size === 0
                ? Array.from(selectedPieces)[0]
                : null;
            const singleLine =
              singlePcId !== null ? sketch.lines[singlePcId] : undefined;
            const singleArc =
              singlePcId !== null ? sketch.arcs[singlePcId] : undefined;

            const translateSelectedBy = (dX: number, dZ: number) => {
              const moveIds = new Set<number>();
              selectedPoints.forEach((id) => {
                if (id > 0 && sketch.points[id]) moveIds.add(id);
              });
              selectedPieces.forEach((pid) => {
                const ln = sketch.lines[pid];
                if (ln) {
                  moveIds.add(ln.p1);
                  moveIds.add(ln.p2);
                }
                const arc = sketch.arcs[pid];
                if (arc) {
                  moveIds.add(arc.centre);
                  moveIds.add(arc.start);
                  moveIds.add(arc.end);
                }
              });
              if (moveIds.size === 0) return;
              const next = cloneSketch(sketch);
              moveIds.forEach((id) => {
                const pt = next.points[id];
                if (pt) {
                  pt.x = Number((pt.x + dX).toFixed(6));
                  pt.z = Number((pt.z + dZ).toFixed(6));
                }
              });
              solveSketchConstraints(next, moveIds);
              commitSketch(next);
            };

            const setSelectedPiecesFeature = (feat: 'OD' | 'ID', includeConnected = false) => {
              const targetIds = new Set<number>();
              selectedPieces.forEach((pid) => targetIds.add(pid));
              if (targetIds.size === 0) return;

              if (includeConnected) {
                // Walk connected segments that share the same current feature role as the seed piece(s)
                const queue = Array.from(targetIds);
                const visited = new Set<number>(queue);
                while (queue.length > 0) {
                  const curId = queue.shift()!;
                  const curLine = sketch.lines[curId];
                  const curArc = sketch.arcs[curId];
                  const curFeat: 'OD' | 'ID' =
                    (curLine?.feature ?? curArc?.feature) === 'ID' ? 'ID' : 'OD';
                  const ptIds = curLine
                    ? [curLine.p1, curLine.p2]
                    : curArc
                    ? [curArc.start, curArc.end]
                    : [];
                  for (const ln of Object.values(sketch.lines)) {
                    if (ln.construction || ln.centre || visited.has(ln.id)) continue;
                    const lnFeat: 'OD' | 'ID' = ln.feature === 'ID' ? 'ID' : 'OD';
                    if (lnFeat !== curFeat) continue;
                    if (ptIds.includes(ln.p1) || ptIds.includes(ln.p2)) {
                      visited.add(ln.id);
                      queue.push(ln.id);
                    }
                  }
                  for (const arc of Object.values(sketch.arcs)) {
                    if (arc.construction || visited.has(arc.id)) continue;
                    const arcFeat: 'OD' | 'ID' = arc.feature === 'ID' ? 'ID' : 'OD';
                    if (arcFeat !== curFeat) continue;
                    if (ptIds.includes(arc.start) || ptIds.includes(arc.end)) {
                      visited.add(arc.id);
                      queue.push(arc.id);
                    }
                  }
                }
                visited.forEach((id) => targetIds.add(id));
              }

              const next = cloneSketch(sketch);
              targetIds.forEach((pid) => {
                if (next.lines[pid]) next.lines[pid].feature = feat;
                if (next.arcs[pid]) next.arcs[pid].feature = feat;
              });
              commitSketch(next);
            };

            const selectedAnyPieceFeature = (() => {
              let hasId = false;
              let hasOd = false;
              selectedPieces.forEach((pid) => {
                const pc = sketch.lines[pid] || sketch.arcs[pid];
                if (pc) {
                  if (pc.feature === 'ID') hasId = true;
                  else hasOd = true;
                }
              });
              return { hasId, hasOd };
            })();

            return (
              <div className="bg-tc-s1 border border-tc-cad-mag/50 rounded-sm p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-tc-cad-mag">
                    {singlePt
                      ? `Point #${singlePt.id}`
                      : singleLine
                      ? `Line #${singleLine.id} (${singleLine.feature === 'ID' ? 'ID Bore' : 'OD'})`
                      : singleArc
                      ? `Arc #${singleArc.id} (${singleArc.feature === 'ID' ? 'ID Bore' : 'OD'})`
                      : `Selected (${selectedPoints.size} pts, ${selectedPieces.size} pcs)`}
                  </span>
                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    className="text-[10px] font-mono text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 cursor-pointer"
                  >
                    Delete
                  </button>
                </div>

                {/* Feature Role Assignment (OD Contour vs ID Bore Feature) for Selected Contours */}
                {singlePcId !== null && sketch.cornerFeatures?.[singlePcId] && (
                  <div className="space-y-1">
                    <p className="text-tc-amber">Editable {sketch.cornerFeatures[singlePcId].kind}</p>
                    <div className="flex gap-2">
                      <button type="button" className="border border-tc-b3 p-1" onClick={() => {
                        setCornerSize(sketch.cornerFeatures![singlePcId].sizeMm);
                        setEditingCornerId(singlePcId);
                      }}>Edit corner size</button>
                      <button type="button" className="border border-tc-b3 p-1" onClick={() => {
                        const next = cloneSketch(sketch);
                        if (!restoreSketchCorner(next, singlePcId)) {
                          setStatusMessage('Cannot restore this corner because its adjacent geometry has changed.');
                          return;
                        }
                        if (commitSketch(next)) { setSelectedPieces(new Set()); setStatusMessage('Removed corner treatment and restored the original corner.'); }
                      }}>Restore sharp corner</button>
                    </div>
                  </div>
                )}
                {!isJawMode && selectedPieces.size > 0 && (
                  <div className="space-y-1.5 pt-1 pb-1.5 border-b border-tc-b1">
                    <div className="text-[10px] font-mono uppercase text-tc-fg4">
                      Machining Feature Role
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => setSelectedPiecesFeature('OD', false)}
                        className={`py-1 rounded-xs border flex items-center justify-center gap-1 cursor-pointer ${
                          selectedAnyPieceFeature.hasOd && !selectedAnyPieceFeature.hasId
                            ? 'bg-[#4682e6]/25 border-tc-cad-blue text-tc-sky-hi font-semibold'
                            : 'bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg3'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-xs bg-[#4682e6]" />
                        Set OD
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedPiecesFeature('ID', false)}
                        className={`py-1 rounded-xs border flex items-center justify-center gap-1 cursor-pointer ${
                          selectedAnyPieceFeature.hasId && !selectedAnyPieceFeature.hasOd
                            ? 'bg-[#fb923c]/25 border-tc-orange text-tc-amber-hi font-semibold'
                            : 'bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg3'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-xs bg-[#fb923c]" />
                        Set ID Feature
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPiecesFeature(
                          selectedAnyPieceFeature.hasId ? 'OD' : 'ID',
                          true
                        )
                      }
                      className={`w-full py-1 bg-tc-s4 hover:bg-tc-s5 border border-tc-b2 rounded-xs text-[10px] font-mono cursor-pointer ${
                        selectedAnyPieceFeature.hasId ? 'text-tc-sky-hi' : 'text-tc-orange'
                      }`}
                      title="Apply OD or ID Feature role to all connected segments matching this piece"
                    >
                      {selectedAnyPieceFeature.hasId
                        ? 'Set Connected Chain as OD Contour'
                        : 'Set Connected Chain as ID Feature'}
                    </button>
                  </div>
                )}

                {/* Single Point Properties */}
                {singlePt && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5 text-xs font-mono">
                      <div>
                        <label className="block text-[10px] text-tc-fg4 mb-0.5">
                          ØX Dia ({uLabel})
                        </label>
                        <NumericInput
                          value={Number((singlePt.x * 2).toFixed(6))}
                          scale={lenScale}
                          onChangeValue={(dia) => {
                            const next = cloneSketch(sketch);
                            if (next.points[singlePt.id]) {
                              next.points[singlePt.id].x = Number((dia * 0.5).toFixed(6));
                              solveSketchConstraints(next, new Set([singlePt.id]));
                              commitSketch(next);
                            }
                          }}
                          className="w-full bg-tc-s5 border border-tc-b2 rounded-sm px-1.5 py-0.5 text-tc-sky"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-tc-fg4 mb-0.5">
                          Z Axial ({uLabel})
                        </label>
                        <NumericInput
                          value={singlePt.z}
                          scale={lenScale}
                          onChangeValue={(zVal) => {
                            const next = cloneSketch(sketch);
                            if (next.points[singlePt.id]) {
                              next.points[singlePt.id].z = Number(zVal.toFixed(6));
                              solveSketchConstraints(next, new Set([singlePt.id]));
                              commitSketch(next);
                            }
                          }}
                          className="w-full bg-tc-s5 border border-tc-b2 rounded-sm px-1.5 py-0.5 text-tc-amber"
                        />
                      </div>
                    </div>

                    {/* Interactive Corner Fillet / Chamfer Quick-Apply when selected point joins 2 lines */}
                    {(() => {
                      const connLines = Object.values(sketch.lines).filter(
                        (l) =>
                          !l.construction &&
                          !l.centre &&
                          (l.p1 === singlePt.id || l.p2 === singlePt.id)
                      );
                      if (connLines.length !== 2) return null;
                      const dispFilletR = toDisplayLen(filletRadiusInput, units);
                      const dispChamferC = toDisplayLen(chamferSizeInput, units);
                      const cornerPreview = computeCornerFilletGeometry(
                        sketch,
                        singlePt.id,
                        filletRadiusInput,
                        isJawMode,
                        false
                      );
                      const autoCornerLabel = cornerPreview.ok
                        ? cornerPreview.cornerKind === 'OUTSIDE'
                          ? 'Outside · Convex'
                          : 'Inside · Concave'
                        : '2 lines meet';
                      return (
                        <div className="pt-1.5 border-t border-tc-b1 space-y-1.5">
                          <div className="flex items-center justify-between text-[10px] font-mono text-tc-amber">
                            <span>Corner ({autoCornerLabel})</span>
                            <span>
                              R{dispFilletR} / C{dispChamferC}
                              {uLabel}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-1 text-[11px] font-mono">
                            <button
                              type="button"
                              title="Apply auto-detected tangent fillet (convex on outside corner, concave on inside corner)"
                              onClick={() => {
                                const createdId = applyCornerAtPoint(
                                  singlePt.id,
                                  'fillet',
                                  filletRadiusInput,
                                  false
                                );
                                if (createdId !== null) {
                                  setSelectedPoints(new Set());
                                  setSelectedPieces(new Set([createdId]));
                                }
                              }}
                              className="py-1 bg-[#f59e0b]/20 hover:bg-[#f59e0b]/30 border border-tc-amber/50 rounded-xs text-tc-amber font-semibold cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Fillet R{dispFilletR}
                            </button>
                            <button
                              type="button"
                              title="Apply reversed (inverted) fillet at this corner"
                              onClick={() => {
                                const createdId = applyCornerAtPoint(
                                  singlePt.id,
                                  'fillet',
                                  filletRadiusInput,
                                  true
                                );
                                if (createdId !== null) {
                                  setSelectedPoints(new Set());
                                  setSelectedPieces(new Set([createdId]));
                                }
                              }}
                              className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-amber/40 rounded-xs text-tc-amber cursor-pointer whitespace-nowrap shrink-0"
                            >
                              ⇄ Rev R{dispFilletR}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const createdId = applyCornerAtPoint(
                                  singlePt.id,
                                  'chamfer',
                                  chamferSizeInput
                                );
                                if (createdId !== null) {
                                  setSelectedPoints(new Set());
                                  setSelectedPieces(new Set([createdId]));
                                }
                              }}
                              className="py-1 bg-[#38bdf8]/20 hover:bg-[#38bdf8]/30 border border-tc-sky/50 rounded-xs text-tc-sky font-semibold cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Chamf C{dispChamferC}
                            </button>
                          </div>
                          <div className="grid grid-cols-6 gap-1 text-[10px] font-mono">
                            {[
                              { kind: 'fillet' as const, val: 1, label: 'R1' },
                              { kind: 'fillet' as const, val: 2, label: 'R2' },
                              { kind: 'fillet' as const, val: 3, label: 'R3' },
                              { kind: 'chamfer' as const, val: 1, label: 'C1' },
                              { kind: 'chamfer' as const, val: 1.5, label: 'C1.5' },
                              { kind: 'chamfer' as const, val: 2, label: 'C2' },
                            ].map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => {
                                  if (preset.kind === 'fillet') {
                                    setFilletRadiusInput(preset.val);
                                  } else {
                                    setChamferSizeInput(preset.val);
                                  }
                                  const createdId = applyCornerAtPoint(
                                    singlePt.id,
                                    preset.kind,
                                    preset.val,
                                    false
                                  );
                                  if (createdId !== null) {
                                    setSelectedPoints(new Set());
                                    setSelectedPieces(new Set([createdId]));
                                  }
                                }}
                                className="py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg3 cursor-pointer"
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}

                {/* Single Line Properties (Start, End, Length & Quick H/V Constraints) */}
                {singleLine && (() => {
                  const p1 = sketch.points[singleLine.p1];
                  const p2 = sketch.points[singleLine.p2];
                  if (!p1 || !p2) return null;
                  const len = hypot2(p2.x - p1.x, p2.z - p1.z);
                  const ang = (Math.atan2(p2.x - p1.x, p2.z - p1.z) * 180) / Math.PI;
                  return (
                    <div className="space-y-2 text-xs font-mono">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            Start ØX1 ({uLabel})
                          </label>
                          <NumericInput
                            value={Number((p1.x * 2).toFixed(6))}
                            scale={lenScale}
                            onChangeValue={(val) => {
                              const next = cloneSketch(sketch);
                              next.points[p1.id].x = Number((val * 0.5).toFixed(6));
                              solveSketchConstraints(next, new Set([p1.id]));
                              commitSketch(next);
                            }}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-tc-sky"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            Start Z1 ({uLabel})
                          </label>
                          <NumericInput
                            value={Number(p1.z.toFixed(6))}
                            scale={lenScale}
                            onChangeValue={(val) => {
                              const next = cloneSketch(sketch);
                              next.points[p1.id].z = Number(val.toFixed(6));
                              solveSketchConstraints(next, new Set([p1.id]));
                              commitSketch(next);
                            }}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-tc-amber"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            End ØX2 ({uLabel})
                          </label>
                          <NumericInput
                            value={Number((p2.x * 2).toFixed(6))}
                            scale={lenScale}
                            onChangeValue={(val) => {
                              const next = cloneSketch(sketch);
                              next.points[p2.id].x = Number((val * 0.5).toFixed(6));
                              solveSketchConstraints(next, new Set([p2.id]));
                              commitSketch(next);
                            }}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-tc-sky"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            End Z2 ({uLabel})
                          </label>
                          <NumericInput
                            value={Number(p2.z.toFixed(6))}
                            scale={lenScale}
                            onChangeValue={(val) => {
                              const next = cloneSketch(sketch);
                              next.points[p2.id].z = Number(val.toFixed(6));
                              solveSketchConstraints(next, new Set([p2.id]));
                              commitSketch(next);
                            }}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-tc-amber"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            Length L ({uLabel})
                          </label>
                          <NumericInput
                            value={Number(len.toFixed(6))}
                            scale={lenScale}
                            onChangeValue={(newLen) => {
                              if (len < 1e-5) return;
                              const next = cloneSketch(sketch);
                              const ux = (p2.x - p1.x) / len;
                              const uz = (p2.z - p1.z) / len;
                              next.points[p2.id].x = Number(
                                (p1.x + ux * newLen).toFixed(6)
                              );
                              next.points[p2.id].z = Number(
                                (p1.z + uz * newLen).toFixed(6)
                              );
                              solveSketchConstraints(next, new Set([p1.id, p2.id]));
                              commitSketch(next);
                            }}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-tc-emerald"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            Taper ∠Z (°)
                          </label>
                          <NumericInput
                            value={Number(
                              (
                                resolveAngleGeometry(sketch, [AXIS_LINE_ID, singleLine.id])?.deg ??
                                Math.abs(ang)
                              ).toFixed(2)
                            )}
                            onChangeValue={(newDeg) => {
                              if (len < 1e-5) return;
                              createAngleRelation(AXIS_LINE_ID, singleLine.id, undefined, newDeg);
                            }}
                            className="w-full bg-tc-s5 border border-tc-emerald/60 rounded-xs px-1.5 py-0.5 text-tc-emerald-soft"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1 text-[10px]">
                        <button
                          type="button"
                          onClick={() => handleToolboxClick('horizontal', 'relation')}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-amber cursor-pointer"
                        >
                          Make H
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToolboxClick('vertical', 'relation')}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-amber cursor-pointer"
                        >
                          Make V
                        </button>
                        <button
                          type="button"
                          title="Lock Taper/Chamfer Angle Relation to Spindle Z-Axis"
                          onClick={() => createAngleRelation(AXIS_LINE_ID, singleLine.id)}
                          className="py-1 bg-tc-well-em hover:bg-tc-well-em-hi border border-tc-emerald/70 rounded-xs text-tc-emerald-soft cursor-pointer"
                        >
                          ∠ Lock
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToolboxClick('construction', 'modify')}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-sky cursor-pointer"
                        >
                          Constr.
                        </button>
                      </div>
                      <div className="grid grid-cols-4 gap-1 text-[10px]">
                        {[15, 30, 45, 60].map((degPreset) => (
                          <button
                            key={degPreset}
                            type="button"
                            title={`Lock ${degPreset}° taper/chamfer angle relation to Z-axis`}
                            onClick={() =>
                              createAngleRelation(AXIS_LINE_ID, singleLine.id, undefined, degPreset)
                            }
                            className="py-0.5 bg-tc-s5 hover:bg-tc-well-em-hi border border-tc-b3 hover:border-tc-emerald rounded-xs text-tc-fg3 cursor-pointer"
                          >
                            ∠{degPreset}°
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Two Selected Lines — Angle & Geometric Relations Inspector */}
                {selectedPoints.size === 0 &&
                  selectedPieces.size === 2 &&
                  (() => {
                    const [idA, idB] = Array.from(selectedPieces);
                    const lA = sketch.lines[idA];
                    const lB = sketch.lines[idB];
                    if (!lA || !lB) return null;
                    const geom = resolveAngleGeometry(sketch, [idA, idB]);
                    return (
                      <div className="space-y-1.5 text-xs font-mono pt-1 border-t border-tc-b1">
                        <div className="flex items-center justify-between text-[10px] text-tc-fg4">
                          <span>Included Angle (Line #{idA} · #{idB})</span>
                          <span className="text-tc-emerald-soft font-semibold">
                            {geom ? `∠${geom.deg.toFixed(1)}°` : '—'}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1 text-[10px]">
                          <button
                            type="button"
                            onClick={() => createAngleRelation(idA, idB)}
                            className="py-1 bg-tc-well-em hover:bg-tc-well-em-hi border border-tc-emerald/80 rounded-xs text-tc-emerald-soft font-semibold cursor-pointer"
                          >
                            ∠ Angle
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToolboxClick('parallel', 'relation')}
                            className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg2 cursor-pointer"
                          >
                            ∥ Par
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToolboxClick('perpendicular', 'relation')}
                            className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg2 cursor-pointer"
                          >
                            ⊥ Perp
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToolboxClick('collinear', 'relation')}
                            className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg2 cursor-pointer"
                          >
                            Collinear
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToolboxClick('equal', 'relation')}
                            className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg2 cursor-pointer"
                          >
                            = Equal
                          </button>
                          <button
                            type="button"
                            onClick={() => createAngleRelation(idA, idB, undefined, 45)}
                            className="py-1 bg-tc-s5 hover:bg-tc-well-em-hi border border-tc-b3 rounded-xs text-tc-amber cursor-pointer"
                          >
                            ∠45°
                          </button>
                        </div>
                        <div className="grid grid-cols-4 gap-1 text-[10px]">
                          {[30, 60, 90, 120].map((degPreset) => (
                            <button
                              key={degPreset}
                              type="button"
                              onClick={() => createAngleRelation(idA, idB, undefined, degPreset)}
                              className="py-0.5 bg-tc-s5 hover:bg-tc-well-em-hi border border-tc-b3 hover:border-tc-emerald rounded-xs text-tc-fg3 cursor-pointer"
                            >
                              ∠{degPreset}°
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                {/* Single Arc / Circle Properties */}
                {singleArc && (() => {
                  const c = sketch.points[singleArc.centre];
                  const p1 = sketch.points[singleArc.start];
                  if (!c || !p1) return null;
                  const r = hypot2(p1.x - c.x, p1.z - c.z);
                  const isFullCircle = singleArc.start === singleArc.end;
                  return (
                    <div className="space-y-2 text-xs font-mono">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            Radius R ({uLabel})
                          </label>
                          <NumericInput
                            value={Number(r.toFixed(6))}
                            scale={lenScale}
                            onChangeValue={(newR) => {
                              if (r < 1e-5) return;
                              const next = cloneSketch(sketch);
                              const arc = next.arcs[singleArc.id];
                              const center = next.points[arc.centre];
                              const sPt = next.points[arc.start];
                              const ePt = next.points[arc.end];
                              if (center && sPt && ePt) {
                                const d1 = hypot2(sPt.x - center.x, sPt.z - center.z);
                                const d2 = hypot2(ePt.x - center.x, ePt.z - center.z);
                                if (d1 > 1e-5) {
                                  sPt.x = Number(
                                    (center.x + ((sPt.x - center.x) / d1) * newR).toFixed(6)
                                  );
                                  sPt.z = Number(
                                    (center.z + ((sPt.z - center.z) / d1) * newR).toFixed(6)
                                  );
                                }
                                if (d2 > 1e-5 && ePt.id !== sPt.id) {
                                  ePt.x = Number(
                                    (center.x + ((ePt.x - center.x) / d2) * newR).toFixed(6)
                                  );
                                  ePt.z = Number(
                                    (center.z + ((ePt.z - center.z) / d2) * newR).toFixed(6)
                                  );
                                }
                                commitSketch(next);
                              }
                            }}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-tc-sky"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-tc-fg4">
                            Sense ({singleArc.ccw ? 'G03 CCW' : 'G02 CW'})
                          </label>
                          <button
                            type="button"
                            disabled={isFullCircle}
                            title="Reverse fillet / arc concavity across its chord (Convex ⇄ Concave)"
                            onClick={() => handleReverseArcs([singleArc.id])}
                            className="w-full py-0.5 bg-[#f59e0b]/20 hover:bg-[#f59e0b]/30 disabled:opacity-40 border border-tc-amber/60 rounded-xs text-tc-amber font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            ⇄ Reverse
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Quick Nudge / Move Buttons for any selected point or element */}
                {(() => {
                  const nudgeZ = units === 'INCH' ? 1.27 : 1;
                  const nudgeR = units === 'INCH' ? 0.635 : 0.5;
                  const nudgeLbl = units === 'INCH' ? '0.05"' : '1';
                  return (
                    <div className="space-y-1 pt-1 border-t border-tc-b1">
                      <div className="text-[10px] font-mono text-tc-fg4">
                        Nudge Selection ({nudgeLbl}{units === 'INCH' ? '' : ' mm'}):
                      </div>
                      <div className="grid grid-cols-4 gap-1 text-[11px] font-mono">
                        <button
                          type="button"
                          onClick={() => translateSelectedBy(0, -nudgeZ)}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg3 cursor-pointer"
                          title={`Move Left (Z - ${nudgeLbl}${units === 'INCH' ? '' : ' mm'})`}
                        >
                          Z-{nudgeLbl}
                        </button>
                        <button
                          type="button"
                          onClick={() => translateSelectedBy(0, nudgeZ)}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-fg3 cursor-pointer"
                          title={`Move Right (Z + ${nudgeLbl}${units === 'INCH' ? '' : ' mm'})`}
                        >
                          Z+{nudgeLbl}
                        </button>
                        <button
                          type="button"
                          onClick={() => translateSelectedBy(-nudgeR, 0)}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-sky cursor-pointer"
                          title={`Move Down (ØX - ${nudgeLbl}${units === 'INCH' ? '' : ' mm'})`}
                        >
                          Ø-{nudgeLbl}
                        </button>
                        <button
                          type="button"
                          onClick={() => translateSelectedBy(nudgeR, 0)}
                          className="py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-tc-sky cursor-pointer"
                          title={`Move Up (ØX + ${nudgeLbl}${units === 'INCH' ? '' : ' mm'})`}
                        >
                          Ø+{nudgeLbl}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}

          <div className="text-xs font-semibold text-tc-fg1">
            Relations and dimensions
          </div>

          <div className="flex-1 bg-tc-s1 border border-tc-b2 rounded-sm overflow-y-auto divide-y divide-tc-b1">
            {Object.values(sketch.constraints).length === 0 ? (
              <div className="p-3 text-xs text-tc-fg5 italic">
                No relations or dimensions yet. Use the Constraints strip on the left.
              </div>
            ) : (
              Object.values(sketch.constraints).map((c) => {
                const isSelected = selectedConstraint === c.id;
                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedConstraint(c.id)}
                    onDoubleClick={() => openConstraintValueEditor(c)}
                    className={`px-2.5 py-1.5 text-xs font-mono flex items-center justify-between cursor-pointer ${
                      isSelected
                        ? 'bg-[#e628c8]/20 text-tc-fg1 border-l-2 border-l-tc-cad-mag'
                        : 'text-tc-fg3 hover:bg-tc-s5'
                    }`}
                  >
                    <span>{formatConstraintLabel(c)}</span>
                    {c.value !== undefined && (
                      <span className="text-[10px] text-tc-sky">2×click</span>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <button
            type="button"
            disabled={selectedConstraint === null}
            onClick={() => {
              if (selectedConstraint === null) return;
              const next = cloneSketch(sketch);
              delete next.constraints[selectedConstraint];
              setSelectedConstraint(null);
              commitSketch(next);
            }}
            className="w-full py-1.5 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-40 border border-tc-b3 rounded-sm text-xs text-tc-fg1 cursor-pointer"
          >
            Remove Constraint
          </button>

          {/* Jaw-Specific Parameters OR Combined OD / ID Chain Diagnostics */}
          {isJawMode && jawProfile && onUpdateJawProfile ? (
            <div className="pt-2 border-t border-tc-b2 text-xs space-y-2">
              <div className="text-[11px] font-mono uppercase text-tc-amber flex items-center justify-between">
                <span>Jaw Stop &amp; Width</span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTool('select');
                    setArmedAction((prev) => (prev === 'jaw_stop' ? null : 'jaw_stop'));
                  }}
                  className={`px-1.5 py-0.5 rounded-xs border text-[10px] cursor-pointer ${
                    armedAction === 'jaw_stop'
                      ? 'bg-[#f59e0b] text-[#141517] border-tc-amber font-semibold'
                      : 'bg-tc-s5 text-tc-amber border-tc-b3 hover:border-tc-amber/60'
                  }`}
                >
                  {armedAction === 'jaw_stop' ? 'Click on Jaw...' : 'Pick Stop Z'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono">
                <div>
                  <label className="block text-[9.5px] text-tc-fg4 mb-0.5">
                    Stop Depth ({uLabel})
                  </label>
                  <NumericInput
                    value={jawProfile.shoulderOffsetFromNoseMm}
                    scale={lenScale}
                    onChangeValue={(v) =>
                      onUpdateJawProfile({
                        ...jawProfile,
                        shoulderOffsetFromNoseMm: Math.max(
                          0,
                          Math.min(jawProfile.jawLengthMm || 60, v)
                        ),
                      })
                    }
                    className="w-full bg-tc-s1 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-xs text-tc-amber"
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] text-tc-fg4 mb-0.5">
                    3D Width ({uLabel})
                  </label>
                  <NumericInput
                    value={jawProfile.jawWidthMm}
                    scale={lenScale}
                    onChangeValue={(v) =>
                      onUpdateJawProfile({
                        ...jawProfile,
                        jawWidthMm: Math.max(4, Math.min(80, v)),
                      })
                    }
                    className="w-full bg-tc-s1 border border-tc-b3 rounded-xs px-1.5 py-0.5 text-xs text-tc-fg1"
                  />
                </div>
              </div>

              {chainEval.problems.length > 0 ? (
                <div className="p-2 bg-amber-500/15 dark:bg-amber-950/50 border border-amber-500/40 rounded-sm text-[11px] text-amber-900 dark:text-amber-200 space-y-1.5">
                  {chainEval.problems.map((p, i) => (
                    <div key={i}>{p}</div>
                  ))}
                  {jawEval?.openEndpoints && (
                    <button
                      type="button"
                      onClick={() => {
                        const [p1, p2] = jawEval.openEndpoints!;
                        const next = cloneSketch(sketch);
                        const lid = next.nextId++;
                        next.lines[lid] = { id: lid, kind: 'line', p1, p2, feature: 'OD' };
                        commitSketch(next);
                      }}
                      className="w-full py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-xs text-[11px] font-mono cursor-pointer"
                    >
                      Close Loop (Connect Endpoints)
                    </button>
                  )}
                </div>
              ) : (
                <div className="p-2 bg-emerald-500/15 dark:bg-emerald-950/40 border border-emerald-500/30 rounded-sm text-[11px] text-emerald-800 dark:text-emerald-300 space-y-0.5 font-mono tabular-nums">
                  <div>
                    Closed Jaw Loop: {jawEval?.polygonWorld.length || 0} pts · {chainEval.pieceCount} segs
                  </div>
                  <div className="text-tc-fg4">
                    L {toDisplayLen(jawProfile.jawLengthMm, units).toFixed(dimDecimals)} {uLabel} · Stop -
                    {toDisplayLen(jawProfile.shoulderOffsetFromNoseMm, units).toFixed(dimDecimals)} {uLabel}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="pt-2 border-t border-tc-b2 text-xs space-y-1.5">
              <div className="text-tc-fg4 font-mono text-[11px]">
                {chainEval.freeDoF === 0
                  ? 'Definition estimate: 0 freedoms'
                  : `Estimated freedoms: ${chainEval.freeDoF} (not solver rank)`}
              </div>
              {chainEval.problems.length > 0 ? (
                <div className="p-2 bg-amber-500/15 dark:bg-amber-950/50 border border-amber-500/40 rounded-sm text-[11px] text-amber-900 dark:text-amber-200 space-y-0.5">
                  {chainEval.problems.map((p, i) => (
                    <div key={i}>{p}</div>
                  ))}
                </div>
              ) : (
                <div className="p-2 bg-emerald-500/15 dark:bg-emerald-950/40 border border-emerald-500/30 rounded-sm text-[11px] text-emerald-800 dark:text-emerald-300 space-y-0.5">
                  <div>
                    <span className="text-tc-sky-hi font-mono">OD:</span> {combinedEval.od.pieceCount} segs ready
                  </div>
                  <div>
                    <span className="text-tc-amber-hi font-mono">ID Bore:</span>{' '}
                    {combinedEval.id.pieceCount > 0
                      ? `${combinedEval.id.pieceCount} segs marked & synced`
                      : 'None (mark bore segments as ID Feature)'}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
