import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Crosshair,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Ruler,
  X,
  ChevronDown,
  ChevronUp,
  Layers,
  Check,
} from 'lucide-react';
import {
  ProfileVertex,
  StockConfig,
  ToolpathSegment,
  IsoTool,
  RoughStyleKey,
  CamWarning,
  CamOperation,
  OperationType,
} from '../types/cam';
import { computeWorkholdingGeometry, getWorkMaterial } from '../data/latheData';
import {
  describeRearTurretToolSetup,
  doesExternalToolMirrorZ,
  doesIdToolBackBore,
} from '../data/presets';
import { probeWorkpieceAtZ, resolveProfile } from '../engine/camEngine';
import { computeTool2DGeometry } from '../utils/toolGeometry';
import { lenUnitLabel, toDisplayLen } from '../utils/units';
import { useTheme } from '../context/ThemeContext';
import { TOOLPATH_LEGEND, toolpathColor, toolpathMoveColor } from '../utils/toolpathColors';

export interface CanvasFeatureSelection {
  side: 'OD' | 'ID';
  segStartIdx: number;
  segEndIdx: number;
  zStart: number;
  zEnd: number;
  xMaxDia: number;
  xMinDia: number;
  avgDia: number;
  kind: 'FACE' | 'CYLINDER' | 'SHOULDER' | 'TAPER' | 'GROOVE' | 'MULTI';
  lengthZ: number;
}

interface CrossSection2DProps {
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  stock: StockConfig;
  segments: ToolpathSegment[];
  tools?: IsoTool[];
  ops?: CamOperation[];
  residualPoly?: Array<{ z: number; r: number }>;
  residualPolys?: Array<Array<{ z: number; r: number }>>;
  machinedPolys?: Array<Array<{ z: number; r: number }>>;
  warnings?: CamWarning[];
  activeTool?: IsoTool;
  turret?: 'REAR' | 'FRONT';
  units?: 'MM' | 'INCH';
  dropSlug?: boolean;
  onToggleDropSlug?: () => void;
  hideSlug?: boolean;
  onToggleHideSlug?: () => void;
  simPlaying?: boolean;
  simProgress?: number; // 0..totalDuration
  totalDuration?: number;
  simSpeed?: number;
  onTogglePlay?: () => void;
  onResetSim?: () => void;
  onStepSegment?: (dir: 1 | -1) => void;
  onScrub?: (newProgress: number) => void;
  onSpeedChange?: (speed: number) => void;
  showTransportBar?: boolean;
  compactMode?: boolean;
  enableMeasureShortcut?: boolean;
  selectedOpId?: string | null;
  onlyUpToSelected?: boolean;
  selectedSelectionKind?: 'SETUP' | 'CONTOUR_OD' | 'CONTOUR_ID' | 'BLOCK';
  selectedOp?: CamOperation | null;
  onSelectOp?: (opId: string) => void;
  onBeginInteractiveEdit?: () => void;
  onUpdateOp?: (opId: string, patch: Partial<CamOperation>) => void;
  onUpdateStock?: (patch: Partial<StockConfig>) => void;
  onUpdateOdProfile?: (next: ProfileVertex[]) => void;
  onUpdateIdProfile?: (next: ProfileVertex[]) => void;
  onQuickMachineFeature?: (opType: OperationType, feat: CanvasFeatureSelection) => void;
}

export const RoughStyleSvgPreview: React.FC<{ styleKey: RoughStyleKey }> = ({ styleKey }) => {
  const { isLight } = useTheme();
  return (
    <svg
      viewBox="0 0 210 74"
      className="w-full h-[74px] bg-tc-s3 border border-tc-b2 rounded-sm select-none"
    >
      {/* Spindle Axis */}
      <line
        x1="0"
        y1="62"
        x2="210"
        y2="62"
        stroke={isLight ? '#d97706' : '#f59e0b'}
        strokeWidth="1"
        strokeDasharray="4 3"
        opacity={isLight ? '0.65' : '0.5'}
      />
      {/* Stock boundary */}
      <rect
        x="20"
        y="12"
        width="166"
        height="46"
        fill={isLight ? '#b8c0ce' : '#2c2e33'}
        opacity="0.45"
        stroke={isLight ? '#646e80' : '#52555e'}
        strokeWidth="1"
        strokeDasharray="3 2"
      />
      {/* Part contour with a pocket */}
      <path
        d="M 186 58 L 186 42 L 154 36 L 138 36 L 128 48 L 88 48 L 78 32 L 50 32 L 42 20 L 20 20 L 20 58 Z"
        fill="#a8946a"
        fillOpacity={isLight ? '0.52' : '0.45'}
        stroke={isLight ? '#db2777' : '#ff80ab'}
        strokeWidth="1.5"
        strokeDasharray="3 2"
      />
      {styleKey === 'standard' ? (
        <g>
          <line x1="184" y1="18" x2="22" y2="18" stroke={isLight ? '#1d4ed8' : '#5a9bff'} strokeWidth="1.4" />
          <line x1="184" y1="25" x2="46" y2="25" stroke={isLight ? '#1d4ed8' : '#5a9bff'} strokeWidth="1.4" />
          <line x1="184" y1="31" x2="50" y2="31" stroke={isLight ? '#1d4ed8' : '#5a9bff'} strokeWidth="1.4" />
          <path
            d="M 152 39 L 135 39 L 131 44 L 85 44 L 81 39"
            fill="none"
            stroke={isLight ? '#0369a1' : '#38bdf8'}
            strokeWidth="1.6"
          />
          <text x="24" y="10" fill={isLight ? '#495160' : '#a1a1aa'} className="text-[8px] font-mono">
            Standard: Cuts pockets progressively on each pass
          </text>
        </g>
      ) : (
        <g>
          <line x1="184" y1="18" x2="22" y2="18" stroke={isLight ? '#15803d' : '#4fd17f'} strokeWidth="1.4" />
          <line x1="184" y1="25" x2="46" y2="25" stroke={isLight ? '#15803d' : '#4fd17f'} strokeWidth="1.4" />
          <line x1="184" y1="33" x2="52" y2="33" stroke={isLight ? '#15803d' : '#4fd17f'} strokeWidth="1.4" />
          <line
            x1="134"
            y1="40"
            x2="83"
            y2="40"
            stroke={isLight ? '#d97706' : '#f59e0b'}
            strokeWidth="1.5"
            strokeDasharray="3 1.5"
          />
          <line
            x1="130"
            y1="45"
            x2="86"
            y2="45"
            stroke={isLight ? '#d97706' : '#f59e0b'}
            strokeWidth="1.5"
            strokeDasharray="3 1.5"
          />
          <text x="24" y="10" fill={isLight ? '#495160' : '#a1a1aa'} className="text-[8px] font-mono">
            Pockets last: Bridges across pockets, clears cavities last
          </text>
        </g>
      )}
    </svg>
  );
};

export const CrossSection2D: React.FC<CrossSection2DProps> = ({
  odProfile,
  idProfile,
  stock,
  segments,
  tools,
  ops = [],
  residualPoly,
  residualPolys,
  machinedPolys,
  warnings = [],
  activeTool,
  turret = 'REAR',
  units = 'MM',
  dropSlug,
  onToggleDropSlug,
  hideSlug,
  onToggleHideSlug,
  simPlaying = false,
  simProgress = 0,
  totalDuration = 1,
  simSpeed = 1,
  onTogglePlay,
  onResetSim,
  onStepSegment,
  onScrub,
  onSpeedChange,
  showTransportBar = false,
  compactMode = false,
  enableMeasureShortcut = false,
  selectedOpId,
  onlyUpToSelected = true,
  selectedSelectionKind,
  selectedOp,
  onSelectOp,
  onBeginInteractiveEdit,
  onUpdateOp,
  onUpdateStock,
  onUpdateOdProfile,
  onUpdateIdProfile,
  onQuickMachineFeature,
}) => {
  const { isLight } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const initializedRef = useRef<boolean>(false);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 920,
    height: 520,
  });
  const [zoom, setZoom] = useState<number>(3.6);
  const [originPx, setOriginPx] = useState<{ x: number; y: number }>({ x: 640, y: 280 });
  const viewRef = useRef<{ zoom: number; originX: number; originY: number }>({
    zoom: 3.6,
    originX: 640,
    originY: 280,
  });

  useEffect(() => {
    viewRef.current = { zoom, originX: originPx.x, originY: originPx.y };
  }, [zoom, originPx]);

  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number; origX: number; origY: number }>({
    x: 0,
    y: 0,
    origX: 0,
    origY: 0,
  });
  const [mouseWorld, setMouseWorld] = useState<{ z: number; r: number; xDia: number }>({
    z: 0,
    r: 0,
    xDia: 0,
  });
  const [showMirror, setShowMirror] = useState<boolean>(true);
  const [showRapids, setShowRapids] = useState<boolean>(true);
  const [showTargetOutline, setShowTargetOutline] = useState<boolean>(true);
  const [showHolder, setShowHolder] = useState<boolean>(true);
  const [showDiff, setShowDiff] = useState<boolean>(false);
  const [showHandles, setShowHandles] = useState<boolean>(true);
  const [measureActive, setMeasureActive] = useState<boolean>(false);
  const [caliperPts, setCaliperPts] = useState<Array<{ z: number; r: number }>>([]);
  const clickDownPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [draggingHandleId, setDraggingHandleId] = useState<string | null>(null);
  const [hoveredHandleId, setHoveredHandleId] = useState<string | null>(null);
  const [hoveredSegKey, setHoveredSegKey] = useState<string | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<CanvasFeatureSelection | null>(null);
  const [localDropSlug, setLocalDropSlug] = useState<boolean>(false);
  const [legendOpen, setLegendOpen] = useState<boolean>(() => !compactMode);
  const [layersMenuOpen, setLayersMenuOpen] = useState<boolean>(false);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (compactMode) {
      setLegendOpen(false);
    }
  }, [compactMode]);

  useEffect(() => {
    if (!layersMenuOpen) return;
    const onOutside = (ev: MouseEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(ev.target as Node)) {
        setLayersMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [layersMenuOpen]);

  useEffect(() => {
    if (!enableMeasureShortcut) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active?.isContentEditable) {
        return;
      }
      if (ev.key.toLowerCase() === 'm') {
        ev.preventDefault();
        setMeasureActive((v) => !v);
        setCaliperPts([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enableMeasureShortcut]);

  useEffect(() => {
    if (!measureActive) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setCaliperPts([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [measureActive]);

  const effectiveDropSlug = dropSlug ?? localDropSlug;
  const toggleDropSlug = onToggleDropSlug ?? (() => setLocalDropSlug((v) => !v));

  const odPoly = useMemo(() => resolveProfile(odProfile).poly, [odProfile]);
  const idPoly = useMemo(() => resolveProfile(idProfile).poly, [idProfile]);

  const fitView = useCallback(
    (w: number, h: number) => {
      const zMin = Math.min(-stock.stickout - 28, ...odPoly.map((p) => p.z), -90);
      const zMax = Math.max(stock.faceAllow + 22, 20);
      const rMax = Math.max(stock.od * 0.5 + 22, ...odPoly.map((p) => p.r), 35);
      const rSpan = showMirror ? rMax * 2.1 : rMax * 1.35;
      const zSpan = Math.max(40, zMax - zMin);
      const nextZoom = Math.max(
        1.2,
        Math.min(45, Math.min((w * 0.82) / zSpan, (h * 0.78) / rSpan))
      );
      const midZ = (zMin + zMax) * 0.5;
      const midR = showMirror ? 0 : rMax * 0.42;
      const nextOrig = {
        x: Math.round(w * 0.5 - midZ * nextZoom),
        y: Math.round(h * 0.52 + midR * nextZoom),
      };
      const roundedZoom = Number(nextZoom.toFixed(2));
      viewRef.current = { zoom: roundedZoom, originX: nextOrig.x, originY: nextOrig.y };
      setZoom(roundedZoom);
      setOriginPx(nextOrig);
    },
    [stock.stickout, stock.faceAllow, stock.od, odPoly, showMirror]
  );

  const fitViewRef = useRef(fitView);
  fitViewRef.current = fitView;

  // Measure container size; only auto-fit once on initial mount so user zoom/pan is preserved
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.round(entry.contentRect.width));
        const h = Math.max(220, Math.round(entry.contentRect.height));
        setCanvasSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
        if (!initializedRef.current) {
          initializedRef.current = true;
          fitViewRef.current(w, h);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const width = canvasSize.width;
  const height = canvasSize.height;

  const worldToScreen = useCallback(
    (z: number, r: number) => ({
      x: originPx.x + z * zoom,
      y: originPx.y - r * zoom,
    }),
    [originPx, zoom]
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number) => {
      const z = (sx - originPx.x) / zoom;
      const r = (originPx.y - sy) / zoom;
      return {
        z: Number(z.toFixed(2)),
        r: Number(r.toFixed(2)),
        xDia: Number((r * 2).toFixed(2)),
      };
    },
    [originPx, zoom]
  );

  const getLocalCursor = useCallback(
    (clientX: number, clientY: number) => {
      if (!svgRef.current) return { sx: 0, sy: 0 };
      const rect = svgRef.current.getBoundingClientRect();
      return {
        sx: clientX - rect.left,
        sy: clientY - rect.top,
      };
    },
    []
  );

  const snapMm = useCallback(
    (rawMm: number, coarse: boolean) => {
      if (units === 'INCH') {
        const stepIn = coarse ? 0.025 : 0.005;
        const valIn = rawMm / 25.4;
        const snappedIn = Math.round(valIn / stepIn) * stepIn;
        return Number((snappedIn * 25.4).toFixed(4));
      }
      const stepMm = coarse ? 0.5 : 0.1;
      return Number((Math.round(rawMm / stepMm) * stepMm).toFixed(2));
    },
    [units]
  );

  const interactiveHandles = useMemo(() => {
    if (!showHandles) return [];
    const uLbl = lenUnitLabel(units);
    const fmt = (mm: number) =>
      `${toDisplayLen(mm, units).toFixed(units === 'INCH' ? 3 : 1)}${uLbl}`;

    type HandleDef = {
      id: string;
      axis: 'Z' | 'DIA' | 'VERTEX_2D';
      z: number;
      r: number;
      spanA: number;
      spanB: number;
      color: string;
      shortTag: string;
      detailLabel: string;
      applyWorld: (w: { z: number; r: number }, shiftKey: boolean) => void;
    };

    const list: HandleDef[] = [];

    if (selectedSelectionKind === 'SETUP' && onUpdateStock) {
      const stickZ = -stock.stickout;
      list.push({
        id: 'setup_stickout',
        axis: 'Z',
        z: stickZ,
        r: stock.od * 0.5 + 9,
        spanA: 0,
        spanB: stock.od * 0.5 + 12,
        color: '#f59e0b',
        shortTag: 'Stick-out',
        detailLabel: `Stick-out ${fmt(stock.stickout)} (Z ${fmt(stickZ)})`,
        applyWorld: (w, shift) => {
          const snappedZ = snapMm(w.z, shift);
          const nextStick = Math.max(8, Math.min(stock.length, Number((-snappedZ).toFixed(3))));
          onUpdateStock({ stickout: nextStick });
        },
      });
      list.push({
        id: 'setup_od',
        axis: 'DIA',
        z: -stock.stickout * 0.45,
        r: stock.od * 0.5,
        spanA: -stock.stickout,
        spanB: stock.faceAllow,
        color: '#38bdf8',
        shortTag: 'Stock Ø',
        detailLabel: `Stock Ø ${fmt(stock.od)}`,
        applyWorld: (w, shift) => {
          const rawDia = Math.max(stock.id + 4, Math.abs(w.r) * 2);
          onUpdateStock({ od: Math.max(4, snapMm(rawDia, shift)) });
        },
      });
      list.push({
        id: 'setup_face',
        axis: 'Z',
        z: stock.faceAllow,
        r: stock.od * 0.32,
        spanA: 0,
        spanB: stock.od * 0.5 + 4,
        color: '#10b981',
        shortTag: 'Face +Z',
        detailLabel: `Face Stock +${fmt(stock.faceAllow)}`,
        applyWorld: (w, shift) => {
          const nextFace = Math.max(0, Math.min(25, snapMm(w.z, shift)));
          onUpdateStock({ faceAllow: nextFace });
        },
      });
      return list;
    }

    if (selectedSelectionKind === 'BLOCK' && selectedOp && onUpdateOp) {
      const op = selectedOp;
      const up = (patch: Partial<CamOperation>) => onUpdateOp(op.id, patch);

      if (op.type === 'FACE') {
        const sZ = op.startZ ?? stock.faceAllow;
        const eZ = op.endZ ?? 0;
        const sDia = op.startDia ?? stock.od;
        list.push({
          id: 'op_startZ',
          axis: 'Z',
          z: sZ,
          r: sDia * 0.5 + 6,
          spanA: 0,
          spanB: sDia * 0.5 + 8,
          color: '#f59e0b',
          shortTag: 'Start Z',
          detailLabel: `Start Z ${fmt(sZ)}`,
          applyWorld: (w, shift) => up({ startZ: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_endZ',
          axis: 'Z',
          z: eZ,
          r: sDia * 0.35 + 4,
          spanA: 0,
          spanB: sDia * 0.5 + 6,
          color: '#10b981',
          shortTag: 'Target Z',
          detailLabel: `Target Z ${fmt(eZ)}`,
          applyWorld: (w, shift) => up({ endZ: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_startDia',
          axis: 'DIA',
          z: (sZ + eZ) * 0.5 + 2,
          r: sDia * 0.5,
          spanA: Math.min(sZ, eZ) - 4,
          spanB: Math.max(sZ, eZ) + 4,
          color: '#38bdf8',
          shortTag: 'Start ØX',
          detailLabel: `Start ØX ${fmt(sDia)}`,
          applyWorld: (w, shift) =>
            up({ startDia: Math.max(2, snapMm(Math.abs(w.r) * 2, shift)) }),
        });
      } else if (op.type === 'STRAIGHT_TURN') {
        const sZ = op.startZ ?? 0;
        const eZ = op.endZ ?? -40;
        const sDia = op.startDia ?? stock.od;
        const tDia = op.targetDia ?? Math.max(6, stock.od - 10);
        list.push({
          id: 'op_startZ',
          axis: 'Z',
          z: sZ,
          r: sDia * 0.5 + 6,
          spanA: tDia * 0.5,
          spanB: sDia * 0.5 + 8,
          color: '#f59e0b',
          shortTag: 'Start Z',
          detailLabel: `Start Z ${fmt(sZ)}`,
          applyWorld: (w, shift) => up({ startZ: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_endZ',
          axis: 'Z',
          z: eZ,
          r: sDia * 0.5 + 6,
          spanA: tDia * 0.5,
          spanB: sDia * 0.5 + 8,
          color: '#f59e0b',
          shortTag: 'End Z',
          detailLabel: `End Z ${fmt(eZ)}`,
          applyWorld: (w, shift) => up({ endZ: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_startDia',
          axis: 'DIA',
          z: (sZ + eZ) * 0.5,
          r: sDia * 0.5,
          spanA: Math.min(sZ, eZ),
          spanB: Math.max(sZ, eZ),
          color: '#38bdf8',
          shortTag: 'Start ØX',
          detailLabel: `Start ØX ${fmt(sDia)}`,
          applyWorld: (w, shift) =>
            up({ startDia: Math.max(tDia + 0.5, snapMm(Math.abs(w.r) * 2, shift)) }),
        });
        list.push({
          id: 'op_targetDia',
          axis: 'DIA',
          z: (sZ + eZ) * 0.5,
          r: tDia * 0.5,
          spanA: Math.min(sZ, eZ),
          spanB: Math.max(sZ, eZ),
          color: '#10b981',
          shortTag: 'Target ØX',
          detailLabel: `Target ØX ${fmt(tDia)}`,
          applyWorld: (w, shift) =>
            up({ targetDia: Math.max(1, snapMm(Math.abs(w.r) * 2, shift)) }),
        });
      } else if (op.type === 'PART_OFF') {
        const zCut = op.zCut ?? -78;
        const sDia = op.startDia ?? stock.od;
        const eDia = op.endDia ?? 0;
        list.push({
          id: 'op_zCut',
          axis: 'Z',
          z: zCut,
          r: sDia * 0.5 + 8,
          spanA: eDia * 0.5,
          spanB: sDia * 0.5 + 10,
          color: '#f59e0b',
          shortTag: 'Cutoff Z',
          detailLabel: `Cutoff Z ${fmt(zCut)}`,
          applyWorld: (w, shift) => up({ zCut: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_startDia',
          axis: 'DIA',
          z: zCut + 5,
          r: sDia * 0.5,
          spanA: zCut - 5,
          spanB: zCut + 8,
          color: '#38bdf8',
          shortTag: 'Start ØX',
          detailLabel: `Start ØX ${fmt(sDia)}`,
          applyWorld: (w, shift) =>
            up({ startDia: Math.max(2, snapMm(Math.abs(w.r) * 2, shift)) }),
        });
      } else if (op.type === 'OD_GROOVE' || op.type === 'ID_GROOVE') {
        const zStart = op.zStart ?? (op.type === 'ID_GROOVE' ? -18 : -24.5);
        const grvWidth = op.width ?? 4.5;
        const zLeft = zStart - grvWidth;
        const sDia = op.startDia ?? (op.type === 'ID_GROOVE' ? 22 : 24.5);
        const tDia = op.targetDia ?? (op.type === 'ID_GROOVE' ? 30 : 19);
        const topR = Math.max(sDia, tDia) * 0.5;
        list.push({
          id: 'op_zStart',
          axis: 'Z',
          z: zStart,
          r: topR + 6,
          spanA: Math.min(sDia, tDia) * 0.5,
          spanB: topR + 8,
          color: '#f59e0b',
          shortTag: 'Grv Z',
          detailLabel: `Groove Z ${fmt(zStart)}`,
          applyWorld: (w, shift) => up({ zStart: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_width',
          axis: 'Z',
          z: zLeft,
          r: topR + 12,
          spanA: Math.min(sDia, tDia) * 0.5,
          spanB: topR + 14,
          color: '#fb923c',
          shortTag: 'Width',
          detailLabel: `Width ${fmt(grvWidth)}`,
          applyWorld: (w, shift) => {
            const nextW = Math.max(1.2, snapMm(zStart - w.z, shift));
            up({ width: nextW });
          },
        });
        list.push({
          id: 'op_targetDia',
          axis: 'DIA',
          z: (zStart + zLeft) * 0.5,
          r: tDia * 0.5,
          spanA: zLeft - 2,
          spanB: zStart + 2,
          color: '#38bdf8',
          shortTag: 'Floor ØX',
          detailLabel: `Floor ØX ${fmt(tDia)}`,
          applyWorld: (w, shift) =>
            up({ targetDia: Math.max(1, snapMm(Math.abs(w.r) * 2, shift)) }),
        });
      } else if (op.type === 'FACE_GROOVE') {
        const sDia = op.startDia ?? stock.od * 0.75;
        const tDia = op.targetDia ?? stock.od * 0.45;
        const eZ = op.endZ ?? -6;
        list.push({
          id: 'op_endZ',
          axis: 'Z',
          z: eZ,
          r: (sDia + tDia) * 0.25,
          spanA: tDia * 0.5,
          spanB: sDia * 0.5,
          color: '#f59e0b',
          shortTag: 'Depth Z',
          detailLabel: `Depth Z ${fmt(eZ)}`,
          applyWorld: (w, shift) => up({ endZ: Math.min(0, snapMm(w.z, shift)) }),
        });
        list.push({
          id: 'op_startDia',
          axis: 'DIA',
          z: eZ * 0.5,
          r: sDia * 0.5,
          spanA: eZ,
          spanB: 2,
          color: '#38bdf8',
          shortTag: 'Outer ØX',
          detailLabel: `Outer ØX ${fmt(sDia)}`,
          applyWorld: (w, shift) =>
            up({ startDia: Math.max(tDia + 2, snapMm(Math.abs(w.r) * 2, shift)) }),
        });
        list.push({
          id: 'op_targetDia',
          axis: 'DIA',
          z: eZ * 0.5,
          r: tDia * 0.5,
          spanA: eZ,
          spanB: 2,
          color: '#10b981',
          shortTag: 'Inner ØX',
          detailLabel: `Inner ØX ${fmt(tDia)}`,
          applyWorld: (w, shift) =>
            up({ targetDia: Math.max(1, Math.min(sDia - 2, snapMm(Math.abs(w.r) * 2, shift))) }),
        });
      } else if (op.type === 'OD_THREAD' || op.type === 'ID_THREAD') {
        const sZ = op.startZ ?? 2;
        const eZ = op.endZ ?? -22;
        const maj = op.majorDia ?? 24;
        list.push({
          id: 'op_startZ',
          axis: 'Z',
          z: sZ,
          r: maj * 0.5 + 5,
          spanA: maj * 0.5 - 2,
          spanB: maj * 0.5 + 7,
          color: '#f59e0b',
          shortTag: 'Start Z',
          detailLabel: `Start Z ${fmt(sZ)}`,
          applyWorld: (w, shift) => up({ startZ: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_endZ',
          axis: 'Z',
          z: eZ,
          r: maj * 0.5 + 5,
          spanA: maj * 0.5 - 2,
          spanB: maj * 0.5 + 7,
          color: '#f59e0b',
          shortTag: 'End Z',
          detailLabel: `End Z ${fmt(eZ)}`,
          applyWorld: (w, shift) => up({ endZ: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_majorDia',
          axis: 'DIA',
          z: (sZ + eZ) * 0.5,
          r: maj * 0.5,
          spanA: Math.min(sZ, eZ),
          spanB: Math.max(sZ, eZ),
          color: '#38bdf8',
          shortTag: 'Major Ø',
          detailLabel: `Major Ø ${fmt(maj)}`,
          applyWorld: (w, shift) =>
            up({ majorDia: Math.max(2, snapMm(Math.abs(w.r) * 2, shift)) }),
        });
      } else if (op.type === 'DRILL' || op.type === 'CENTER_DRILL' || op.type === 'TAP') {
        const sZ = op.startZ ?? 2;
        const eZ =
          op.endZ ?? (op.type === 'CENTER_DRILL' ? -6 : op.type === 'TAP' ? -20 : -55);
        list.push({
          id: 'op_startZ',
          axis: 'Z',
          z: sZ,
          r: 8,
          spanA: 0,
          spanB: 10,
          color: '#38bdf8',
          shortTag: 'Start Z',
          detailLabel: `Start Z ${fmt(sZ)}`,
          applyWorld: (w, shift) => up({ startZ: snapMm(w.z, shift) }),
        });
        list.push({
          id: 'op_endZ',
          axis: 'Z',
          z: eZ,
          r: 8,
          spanA: 0,
          spanB: 10,
          color: '#f59e0b',
          shortTag: op.type === 'TAP' ? 'Tap Z' : 'Drill Z',
          detailLabel: `${op.type === 'TAP' ? 'Tap Depth Z' : 'Target Depth Z'} ${fmt(eZ)}`,
          applyWorld: (w, shift) => up({ endZ: snapMm(w.z, shift) }),
        });
      } else if (
        op.type === 'OD_ROUGH' ||
        op.type === 'OD_FINISH' ||
        op.type === 'ID_ROUGH' ||
        op.type === 'ID_FINISH'
      ) {
        const rzStart = op.regionZStart ?? 1.5;
        const rzEnd = op.regionZEnd ?? -Math.min(stock.stickout, stock.length * 0.65);
        const rxMax = op.regionXMax ?? stock.od + 2;
        const rxMin = op.regionXMin ?? 0;
        list.push({
          id: 'reg_zStart',
          axis: 'Z',
          z: rzStart,
          r: rxMax * 0.5 + 4,
          spanA: Math.max(0, rxMin * 0.5),
          spanB: rxMax * 0.5 + 6,
          color: op.regionEnabled ? '#22d3ee' : '#64748b',
          shortTag: op.regionEnabled ? 'Reg Z1' : 'Limit Z1',
          detailLabel: `Region Z Start ${fmt(rzStart)}`,
          applyWorld: (w, shift) =>
            up({ regionEnabled: true, regionZStart: snapMm(w.z, shift), regionZEnd: rzEnd }),
        });
        list.push({
          id: 'reg_zEnd',
          axis: 'Z',
          z: rzEnd,
          r: rxMax * 0.5 + 4,
          spanA: Math.max(0, rxMin * 0.5),
          spanB: rxMax * 0.5 + 6,
          color: op.regionEnabled ? '#22d3ee' : '#64748b',
          shortTag: op.regionEnabled ? 'Reg Z2' : 'Limit Z2',
          detailLabel: `Region Z End ${fmt(rzEnd)}`,
          applyWorld: (w, shift) =>
            up({ regionEnabled: true, regionZStart: rzStart, regionZEnd: snapMm(w.z, shift) }),
        });
        if (op.regionEnabled && op.regionXMax !== undefined) {
          list.push({
            id: 'reg_xMax',
            axis: 'DIA',
            z: (rzStart + rzEnd) * 0.5,
            r: rxMax * 0.5,
            spanA: Math.min(rzStart, rzEnd),
            spanB: Math.max(rzStart, rzEnd),
            color: '#22d3ee',
            shortTag: 'Reg ØMax',
            detailLabel: `Region ØMax ${fmt(rxMax)}`,
            applyWorld: (w, shift) =>
              up({ regionXMax: Math.max(2, snapMm(Math.abs(w.r) * 2, shift)) }),
          });
        }
        if (op.regionEnabled && op.regionXMin !== undefined) {
          list.push({
            id: 'reg_xMin',
            axis: 'DIA',
            z: (rzStart + rzEnd) * 0.5,
            r: rxMin * 0.5,
            spanA: Math.min(rzStart, rzEnd),
            spanB: Math.max(rzStart, rzEnd),
            color: '#22d3ee',
            shortTag: 'Reg ØMin',
            detailLabel: `Region ØMin ${fmt(rxMin)}`,
            applyWorld: (w, shift) =>
              up({ regionXMin: Math.max(0, snapMm(Math.abs(w.r) * 2, shift)) }),
          });
        }
      }
    }

    // Direct-on-Canvas Feature Dragging: 2D Contour Vertices + Cylindrical Step ØX & Shoulder Z Grips
    const buildProfileFeatureHandles = (
      prof: ProfileVertex[],
      side: 'OD' | 'ID',
      updater?: (next: ProfileVertex[]) => void
    ) => {
      if (!updater || prof.length < 2) return;
      const isFocusedSide =
        (side === 'OD' && selectedSelectionKind === 'CONTOUR_OD') ||
        (side === 'ID' && selectedSelectionKind === 'CONTOUR_ID');
      // Always expose OD/ID direct feature handles when Contour tab is active OR when no op block is obscuring them (or on focused contour)
      const showStepGrips =
        isFocusedSide ||
        selectedSelectionKind === 'CONTOUR_OD' ||
        selectedSelectionKind === 'CONTOUR_ID' ||
        !selectedOp ||
        selectedOp.type === 'OD_ROUGH' ||
        selectedOp.type === 'OD_FINISH' ||
        selectedOp.type === 'ID_ROUGH' ||
        selectedOp.type === 'ID_FINISH';
      if (!showStepGrips) return;

      const baseCol = side === 'OD' ? '#f472b6' : '#a78bfa';

      // 1. Mid-segment Step Diameter (ΔØX) & Axial Shoulder (ΔZ) handles so perpendicular steps stay square when dragged!
      for (let i = 1; i < prof.length; i++) {
        const v1 = prof[i - 1];
        const v2 = prof[i];
        const dz = Math.abs(v1.z - v2.z);
        const dx = Math.abs(v1.x - v2.x);
        if (dz >= 2.5 && dx <= 0.15 && v1.x > 0.5) {
          // Horizontal cylindrical step -> drag ØX radially together!
          const midZ = (v1.z + v2.z) * 0.5;
          const rCur = v1.x * 0.5;
          list.push({
            id: `feat_dia_${side}_${i}`,
            axis: 'DIA',
            z: midZ,
            r: rCur,
            spanA: Math.min(v1.z, v2.z),
            spanB: Math.max(v1.z, v2.z),
            color: baseCol,
            shortTag: `Ø${toDisplayLen(v1.x, units).toFixed(units === 'INCH' ? 3 : 1)}`,
            detailLabel: `${side} Step Ø ${fmt(v1.x)}`,
            applyWorld: (w, shift) => {
              const newDia = Math.max(side === 'ID' ? 2 : 1, snapMm(Math.abs(w.r) * 2, shift));
              const next = prof.map((pt, idx) =>
                idx === i - 1 || idx === i ? { ...pt, x: newDia } : pt
              );
              updater(next);
            },
          });
        } else if (dx >= 3.0 && dz <= 0.15 && Math.abs(v1.z) > 0.25) {
          // Vertical radial shoulder (not Z0 front face) -> slide Z axially together!
          const midR = (v1.x + v2.x) * 0.25;
          list.push({
            id: `feat_shld_${side}_${i}`,
            axis: 'Z',
            z: v1.z,
            r: midR,
            spanA: Math.min(v1.x, v2.x) * 0.5,
            spanB: Math.max(v1.x, v2.x) * 0.5,
            color: '#fbbf24',
            shortTag: `Z${toDisplayLen(v1.z, units).toFixed(units === 'INCH' ? 3 : 1)}`,
            detailLabel: `${side} Shoulder Z ${fmt(v1.z)}`,
            applyWorld: (w, shift) => {
              const newZ = Math.min(0, snapMm(w.z, shift));
              const next = prof.map((pt, idx) =>
                idx === i - 1 || idx === i ? { ...pt, z: newZ } : pt
              );
              updater(next);
            },
          });
        }
      }

      // 2. Individual 2D Vertex Corner Grips (ØX, Z)
      for (let i = 0; i < prof.length; i++) {
        const v = prof[i];
        const lockCenterlineX = i === 0 && side === 'OD' && Math.abs(v.x) < 0.05;
        list.push({
          id: `vtx_${side}_${i}`,
          axis: 'VERTEX_2D',
          z: v.z,
          r: v.x * 0.5,
          spanA: 0,
          spanB: 0,
          color: isFocusedSide ? '#ffffff' : baseCol,
          shortTag: `#${i + 1}`,
          detailLabel: `${side} Pt#${i + 1}: Ø${fmt(v.x)} · Z${fmt(v.z)}`,
          applyWorld: (w, shift) => {
            const nextZ = Math.min(2, snapMm(w.z, shift));
            const nextX = lockCenterlineX
              ? 0
              : Math.max(0, snapMm(Math.abs(w.r) * 2, shift));
            const next = prof.map((pt, idx) =>
              idx === i ? { ...pt, x: nextX, z: nextZ } : pt
            );
            updater(next);
          },
        });
      }
    };

    if (showTargetOutline) {
      buildProfileFeatureHandles(odProfile, 'OD', onUpdateOdProfile);
      buildProfileFeatureHandles(idProfile, 'ID', onUpdateIdProfile);
    }

    return list;
  }, [
    showHandles,
    showTargetOutline,
    units,
    selectedSelectionKind,
    selectedOp,
    onUpdateOp,
    onUpdateStock,
    onUpdateOdProfile,
    onUpdateIdProfile,
    odProfile,
    idProfile,
    stock,
    snapMm,
  ]);

  // Helper to build a CanvasFeatureSelection across segment range [iStart..iEnd] (1-based segment indices)
  const buildCanvasFeatureSelection = useCallback(
    (side: 'OD' | 'ID', idxA: number, idxB: number): CanvasFeatureSelection | null => {
      const prof = side === 'OD' ? odProfile : idProfile;
      if (prof.length < 2) return null;
      const s0 = Math.max(1, Math.min(prof.length - 1, Math.min(idxA, idxB)));
      const s1 = Math.max(1, Math.min(prof.length - 1, Math.max(idxA, idxB)));
      let zHi = -Infinity;
      let zLo = Infinity;
      let xHi = -Infinity;
      let xLo = Infinity;
      for (let k = s0 - 1; k <= s1; k++) {
        const pt = prof[k];
        zHi = Math.max(zHi, pt.z);
        zLo = Math.min(zLo, pt.z);
        xHi = Math.max(xHi, pt.x);
        xLo = Math.min(xLo, pt.x);
      }
      const dz = Math.abs(zHi - zLo);
      const dx = Math.abs(xHi - xLo);
      let kind: CanvasFeatureSelection['kind'] = 'MULTI';
      if (s0 === s1) {
        if (dz <= 0.2 && Math.abs(zHi) <= 0.25) kind = 'FACE';
        else if (dz <= 0.2) kind = 'SHOULDER';
        else if (dx <= 0.2) {
          // Check if recessed groove neck between two larger OD diameters
          const prevPt = s0 >= 2 ? prof[s0 - 2] : null;
          const nextPt = s0 + 1 < prof.length ? prof[s0 + 1] : null;
          const isRecessedOd =
            side === 'OD' &&
            dz <= 10 &&
            prevPt !== null &&
            nextPt !== null &&
            prevPt.x > xHi + 1.5 &&
            nextPt.x > xHi + 1.5;
          kind = isRecessedOd ? 'GROOVE' : 'CYLINDER';
        } else {
          kind = 'TAPER';
        }
      } else if (side === 'OD' && s1 - s0 <= 2 && dz <= 12) {
        // Check 3-segment U-groove selection
        const vFirst = prof[s0 - 1];
        const vLast = prof[s1];
        if (xLo < Math.min(vFirst.x, vLast.x) - 1.0) {
          kind = 'GROOVE';
        }
      }

      return {
        side,
        segStartIdx: s0,
        segEndIdx: s1,
        zStart: zHi,
        zEnd: zLo,
        xMaxDia: xHi,
        xMinDia: xLo,
        avgDia: Number(((xHi + xLo) * 0.5).toFixed(3)),
        kind,
        lengthZ: Number(dz.toFixed(3)),
      };
    },
    [odProfile, idProfile]
  );

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const { sx, sy } = getLocalCursor(e.clientX, e.clientY);
    const w = screenToWorld(sx, sy);
    setMouseWorld({ z: w.z, r: w.r, xDia: w.xDia });

    if (draggingHandleId) {
      const targetHandle = interactiveHandles.find((h) => h.id === draggingHandleId);
      if (targetHandle) {
        targetHandle.applyWorld(w, e.shiftKey);
        return;
      }
    }

    if (isDragging) {
      const nextOrig = {
        x: dragStart.origX + (e.clientX - dragStart.x),
        y: dragStart.origY + (e.clientY - dragStart.y),
      };
      viewRef.current.originX = nextOrig.x;
      viewRef.current.originY = nextOrig.y;
      setOriginPx(nextOrig);
    }
  };

  // Smooth cursor-anchored wheel zoom (supports both mouse wheel steps and trackpad pinch)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = svg.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      const { zoom: prevZoom, originX: prevOrigX, originY: prevOrigY } = viewRef.current;
      const rawDelta = e.deltaMode === 1 ? e.deltaY * 28 : e.deltaY;
      const clampedDelta = Math.max(-140, Math.min(140, rawDelta));
      const factor = Math.exp(-clampedDelta * 0.0022);
      const nextZoom = Math.max(0.4, Math.min(2400, Number((prevZoom * factor).toFixed(4))));

      const wz = (sx - prevOrigX) / prevZoom;
      const wr = (prevOrigY - sy) / prevZoom;
      const nextOrig = {
        x: sx - wz * nextZoom,
        y: sy + wr * nextZoom,
      };

      viewRef.current = { zoom: nextZoom, originX: nextOrig.x, originY: nextOrig.y };
      setZoom(nextZoom);
      setOriginPx(nextOrig);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const zoomAtCenter = (factor: number) => {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const { zoom: prevZoom, originX: prevOrigX, originY: prevOrigY } = viewRef.current;
    const wz = (cx - prevOrigX) / prevZoom;
    const wr = (prevOrigY - cy) / prevZoom;
    const nextZoom = Math.max(0.4, Math.min(2400, Number((prevZoom * factor).toFixed(4))));
    const nextOrig = {
      x: cx - wz * nextZoom,
      y: cy + wr * nextZoom,
    };
    viewRef.current = { zoom: nextZoom, originX: nextOrig.x, originY: nextOrig.y };
    setZoom(nextZoom);
    setOriginPx(nextOrig);
  };

  const wh = useMemo(() => computeWorkholdingGeometry(stock), [stock]);

  const stockTopLeft = worldToScreen(wh.barBackZ, stock.od * 0.5);
  const stockBottomRight = worldToScreen(stock.faceAllow, stock.id * 0.5);

  const stockMirrorTopLeft = worldToScreen(wh.barBackZ, -stock.id * 0.5);
  const stockMirrorBottomRight = worldToScreen(stock.faceAllow, -stock.od * 0.5);

  const customStockUpperD = useMemo(() => {
    if (!stock.customStockPoly || stock.customStockPoly.length < 3) return '';
    return (
      stock.customStockPoly
        .map((pt, idx) => {
          const s = worldToScreen(pt.z, pt.r);
          return `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
        })
        .join(' ') + ' Z'
    );
  }, [stock.customStockPoly, worldToScreen]);

  const customStockMirrorD = useMemo(() => {
    if (!stock.customStockPoly || stock.customStockPoly.length < 3) return '';
    return (
      stock.customStockPoly
        .map((pt, idx) => {
          const s = worldToScreen(pt.z, -pt.r);
          return `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
        })
        .join(' ') + ' Z'
    );
  }, [stock.customStockPoly, worldToScreen]);

  const targetOdPathD =
    odPoly.length > 0
      ? odPoly
          .map((pt, idx) => {
            const s = worldToScreen(pt.z, pt.r);
            return `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
          })
          .join(' ')
      : '';

  const targetIdPathD =
    idPoly.length > 0
      ? idPoly
          .map((pt, idx) => {
            const s = worldToScreen(pt.z, pt.r);
            return `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
          })
          .join(' ')
      : '';

  const activePolysList = useMemo(
    () =>
      residualPolys && residualPolys.length > 0
        ? residualPolys.filter((p) => p.length > 2)
        : residualPoly && residualPoly.length > 2
        ? [residualPoly]
        : [],
    [residualPolys, residualPoly]
  );

  // Identify chucked polygon vs parted-off slugs (minimum Z sits inside chuck jaws)
  const chuckedPolyIdx = useMemo(() => {
    let bestIdx = 0;
    let bestMinZ = Infinity;
    activePolysList.forEach((poly, idx) => {
      const mz = poly.reduce((m, p) => Math.min(m, p.z), Infinity);
      if (mz < bestMinZ) {
        bestMinZ = mz;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }, [activePolysList]);

  const slugDropOffsetR = -Math.max(stock.od * 0.68, 28);
  const chuckedPolys = effectiveDropSlug
    ? activePolysList.filter((_, i) => i === chuckedPolyIdx)
    : activePolysList;
  const detachedSlugPolys =
    effectiveDropSlug && activePolysList.length > 1
      ? activePolysList.filter((_, i) => i !== chuckedPolyIdx)
      : [];

  const residualUpperD =
    chuckedPolys.length > 0
      ? chuckedPolys
          .map((poly) =>
            [
              ...poly.map((pt, idx) => {
                const s = worldToScreen(pt.z, pt.r);
                return `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
              }),
              'Z',
            ].join(' ')
          )
          .join(' ')
      : odPoly.length > 0
      ? [
          `M ${worldToScreen(odPoly[0].z, stock.id * 0.5).x.toFixed(1)} ${worldToScreen(
            odPoly[0].z,
            stock.id * 0.5
          ).y.toFixed(1)}`,
          ...odPoly.map((pt) => {
            const s = worldToScreen(pt.z, pt.r);
            return `L ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
          }),
          `L ${worldToScreen(
            odPoly[odPoly.length - 1].z,
            stock.id * 0.5
          ).x.toFixed(1)} ${worldToScreen(
            odPoly[odPoly.length - 1].z,
            stock.id * 0.5
          ).y.toFixed(1)}`,
          'Z',
        ].join(' ')
      : '';

  const residualMirrorD =
    chuckedPolys.length > 0
      ? chuckedPolys
          .map((poly) =>
            [
              ...poly.map((pt, idx) => {
                const s = worldToScreen(pt.z, -pt.r);
                return `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
              }),
              'Z',
            ].join(' ')
          )
          .join(' ')
      : odPoly.length > 0
      ? [
          `M ${worldToScreen(odPoly[0].z, -stock.id * 0.5).x.toFixed(1)} ${worldToScreen(
            odPoly[0].z,
            -stock.id * 0.5
          ).y.toFixed(1)}`,
          ...odPoly.map((pt) => {
            const s = worldToScreen(pt.z, -pt.r);
            return `L ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
          }),
          `L ${worldToScreen(
            odPoly[odPoly.length - 1].z,
            -stock.id * 0.5
          ).x.toFixed(1)} ${worldToScreen(
            odPoly[odPoly.length - 1].z,
            -stock.id * 0.5
          ).y.toFixed(1)}`,
          'Z',
        ].join(' ')
      : '';

  // Compute Rest-Material / Gouge Stock Diff Heatmap across axial Z when toggled on
  const stockDiffSamples = useMemo(() => {
    const mainPoly = machinedPolys ? machinedPolys[0] : activePolysList[chuckedPolyIdx] ?? chuckedPolys[0];
    if (!showDiff || !mainPoly || odPoly.length < 2) return [];
    const zMin = odPoly.reduce((m, p) => Math.min(m, p.z), 0);
    const zMax = Math.min(0, odPoly.reduce((m, p) => Math.max(m, p.z), 0));
    if (zMax - zMin < 0.5) return [];

    const samplePolyUpperR = (poly: Array<{ z: number; r: number }>, z: number): number | null => {
      let maxR = -Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        if ((a.z <= z && b.z >= z) || (b.z <= z && a.z >= z)) {
          const dz = b.z - a.z;
          const rAt = Math.abs(dz) > 1e-5 ? a.r + ((z - a.z) / dz) * (b.r - a.r) : Math.max(a.r, b.r);
          if (rAt > maxR) maxR = rAt;
        }
      }
      return maxR > -Infinity ? maxR : null;
    };

    const count = 64;
    const step = (zMax - zMin) / count;
    const out: Array<{ z0: number; z1: number; rActual: number; rTarget: number; diff: number }> = [];
    for (let i = 0; i < count; i++) {
      const zMid = zMin + (i + 0.5) * step;
      const rT = samplePolyUpperR(odPoly, zMid);
      const rA = samplePolyUpperR(mainPoly, zMid);
      if (rT !== null && rA !== null) {
        out.push({
          z0: zMin + i * step,
          z1: zMin + (i + 1) * step,
          rActual: rA,
          rTarget: rT,
          diff: rA - rT,
        });
      }
    }
    return out;
  }, [showDiff, machinedPolys, activePolysList, chuckedPolyIdx, chuckedPolys, odPoly]);

  let activeIdx = segments.length - 1;
  let localT = 1;
  if (segments.length > 0 && totalDuration > 0) {
    let acc = 0;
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
  }
  const visibleSegs = segments.slice(0, Math.max(1, activeIdx + 1));
  const activeSeg = segments[activeIdx];
  const resolvedActiveTool = useMemo(() => {
    if (activeSeg && tools && tools.length > 0) {
      return tools.find((t) => t.id === activeSeg.toolId) || activeTool || tools[0];
    }
    return activeTool || tools?.[0];
  }, [activeSeg, tools, activeTool]);

  // Live Metrology Probe at current cursor Z
  const liveProbe = useMemo(() => {
    if (!measureActive) return null;
    const polysForProbe = machinedPolys ?? (chuckedPolys.length > 0 ? chuckedPolys : activePolysList);
    return probeWorkpieceAtZ(mouseWorld.z, polysForProbe, odPoly, idPoly);
  }, [measureActive, mouseWorld.z, machinedPolys, chuckedPolys, activePolysList, odPoly, idPoly]);


  let curTipZ = 0;
  let curTipR = 0;
  if (activeSeg) {
    if (activeSeg.arc) {
      const ang = activeSeg.arc.startA + (activeSeg.arc.endA - activeSeg.arc.startA) * localT;
      curTipZ = activeSeg.arc.cz + activeSeg.arc.r * Math.cos(ang);
      curTipR = activeSeg.arc.cr + activeSeg.arc.r * Math.sin(ang);
    } else {
      curTipZ = activeSeg.from.z + (activeSeg.to.z - activeSeg.from.z) * localT;
      curTipR = (activeSeg.from.x + (activeSeg.to.x - activeSeg.from.x) * localT) * 0.5;
    }
  }

  // Dynamic grid step based on zoom level (supports sub-millimeter grid when zoomed into tool nose)
  const gridStepMm =
    [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200].find((st) => st * zoom >= 28) || 50;
  const viewZMin = Math.floor(screenToWorld(0, 0).z / gridStepMm) * gridStepMm;
  const viewZMax = Math.ceil(screenToWorld(width, 0).z / gridStepMm) * gridStepMm;
  const viewRMin = Math.floor(screenToWorld(0, height).r / gridStepMm) * gridStepMm;
  const viewRMax = Math.ceil(screenToWorld(0, 0).r / gridStepMm) * gridStepMm;

  const zTicks: number[] = [];
  const maxGridCount = 120;
  const zStepSafe =
    (viewZMax - viewZMin) / gridStepMm > maxGridCount
      ? (viewZMax - viewZMin) / maxGridCount
      : gridStepMm;
  for (let z = viewZMin; z <= viewZMax + zStepSafe * 0.1; z += zStepSafe) {
    zTicks.push(Number(z.toFixed(2)));
  }

  const rTicks: number[] = [];
  const rStepSafe =
    (viewRMax - viewRMin) / gridStepMm > maxGridCount
      ? (viewRMax - viewRMin) / maxGridCount
      : gridStepMm;
  for (let r = viewRMin; r <= viewRMax + rStepSafe * 0.1; r += rStepSafe) {
    rTicks.push(Number(r.toFixed(2)));
  }

  const focusToolTip = () => {
    const targetZoom = Math.max(zoom, 28);
    const nextOrig = {
      x: Math.round(width * 0.5 - curTipZ * targetZoom),
      y: Math.round(height * 0.55 + curTipR * targetZoom),
    };
    viewRef.current = { zoom: targetZoom, originX: nextOrig.x, originY: nextOrig.y };
    setZoom(targetZoom);
    setOriginPx(nextOrig);
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 w-full h-full bg-tc-s2 overflow-hidden select-none flex flex-col"
    >
      {/* Top 2D Picture Overlay Bar — Responsive to Pane Width so Toolbars Never Overlap */}
      {(() => {
        const isCompactBar = compactMode || width < 820;
        const showZoomSlider = !compactMode && width >= 960;
        return (
          <div className="absolute top-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none z-20">
            <div className="flex items-center gap-2 bg-tc-s1 border border-tc-b2 px-2.5 py-1 rounded-sm pointer-events-auto min-w-0 max-w-full overflow-hidden shadow-md">
              <span className="text-[11px] font-mono uppercase tracking-wider text-tc-amber font-semibold shrink-0 whitespace-nowrap">
                {isCompactBar
                  ? `2D (${turret === 'REAR' ? '+X' : '-X'})`
                  : `2D Profile (${turret === 'REAR' ? 'Rear Turret +X' : 'Front Turret -X'})`}
              </span>
              {resolvedActiveTool && (() => {
                const dispCode =
                  activeSeg?.tCode || `T${String(resolvedActiveTool.station).padStart(2, '0')}`;
                const setup = describeRearTurretToolSetup(resolvedActiveTool, turret);
                const runMCode = activeSeg?.spindleDir
                  ? activeSeg.spindleDir === 'CCW'
                    ? 'M04'
                    : 'M03'
                  : setup.mCode;
                return (
                  <>
                    <span className="text-tc-fg6 shrink-0">·</span>
                    <span
                      className="text-[11px] font-mono text-tc-sky font-semibold truncate max-w-[130px]"
                      title={`Active Tool: ${dispCode} — ${resolvedActiveTool.name} (${setup.detailLabel})`}
                    >
                      {isCompactBar ? dispCode : `${dispCode} ${resolvedActiveTool.name}`}
                    </span>
                    {!isCompactBar && (
                      <span
                        className={`px-1.5 py-0.5 rounded-xs border text-[10px] font-mono shrink-0 whitespace-nowrap ${
                          runMCode === 'M04'
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300'
                            : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                        }`}
                        title={setup.detailLabel}
                      >
                        {setup.mounting === 'INVERTED' ? 'Inv' : 'Face-Up'} · {runMCode}
                      </span>
                    )}
                  </>
                );
              })()}
              <span className="text-tc-fg6 shrink-0">·</span>
              <span className="text-[11px] font-mono tabular-nums text-tc-fg2 shrink-0 whitespace-nowrap">
                Z {toDisplayLen(mouseWorld.z, units).toFixed(units === 'INCH' ? 3 : 2)} · ØX{' '}
                {toDisplayLen(mouseWorld.xDia, units).toFixed(units === 'INCH' ? 3 : 2)}{' '}
                {lenUnitLabel(units)}
              </span>
              {onlyUpToSelected && !compactMode && width >= 1080 && (
                <>
                  <span className="text-tc-fg6 shrink-0">·</span>
                  <span className="text-[11px] font-mono text-tc-brass truncate">
                    Residual stock after selected block
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1 bg-tc-s1 border border-tc-b2 p-1 rounded-sm pointer-events-auto shadow-md shrink-0 whitespace-nowrap">
              <button
                type="button"
                onClick={() => setShowTargetOutline((v) => !v)}
                className={`px-2 py-1 text-[11px] font-mono rounded-sm transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  showTargetOutline
                    ? 'bg-[#ff80ab]/15 text-tc-pink border border-tc-pink/40'
                    : 'text-tc-fg5 hover:text-tc-fg1'
                }`}
                title="Toggle Finished Target Contour Outline"
              >
                Target
              </button>
              <button
                type="button"
                onClick={() => setShowDiff((v) => !v)}
                className={`px-2 py-1 text-[11px] font-mono rounded-sm transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  showDiff
                    ? 'bg-[#38bdf8]/20 text-tc-sky border border-tc-sky/50'
                    : 'text-tc-fg5 hover:text-tc-fg1'
                }`}
                title="Toggle Rest Material & Overcut/Gouge Deviation Heatmap"
              >
                {isCompactBar ? 'Diff' : 'Stock Diff'}
              </button>

              <div ref={layersMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setLayersMenuOpen((v) => !v)}
                  className={`px-2 py-1 text-[11px] font-mono rounded-sm transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                    layersMenuOpen
                      ? 'bg-[#f59e0b]/20 text-tc-amber border border-tc-amber/50'
                      : 'text-tc-fg3 hover:text-tc-fg1 hover:bg-tc-s5'
                  }`}
                  title="2D Cross-Section Display Layers (Rapids, Mirror, Toolholder, Slug Drop, Handles)"
                >
                  <Layers className="w-3 h-3 text-tc-amber" />
                  Layers
                  <ChevronDown className="w-3 h-3" />
                </button>
                {layersMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 z-30 w-48 bg-tc-s3 border border-tc-b3 rounded-sm shadow-2xl py-1 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => setShowRapids((v) => !v)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between text-tc-fg2 hover:bg-tc-s6 cursor-pointer"
                    >
                      <span>Rapid Moves</span>
                      {showRapids && <Check className="w-3.5 h-3.5 text-tc-orange" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMirror((v) => !v)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between text-tc-fg2 hover:bg-tc-s6 cursor-pointer"
                    >
                      <span>Far-Side Mirror</span>
                      {showMirror && <Check className="w-3.5 h-3.5 text-tc-amber" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowHolder((v) => !v)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between text-tc-fg2 hover:bg-tc-s6 cursor-pointer"
                    >
                      <span>Toolholder Body</span>
                      {showHolder && <Check className="w-3.5 h-3.5 text-tc-amber" />}
                    </button>
                    <button
                      type="button"
                      onClick={toggleDropSlug}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between text-tc-fg2 hover:bg-tc-s6 cursor-pointer"
                    >
                      <span>Part-Off Slug Drop</span>
                      {effectiveDropSlug && <Check className="w-3.5 h-3.5 text-tc-amber" />}
                    </button>
                    {stock.setupNumber === 2 && onToggleHideSlug && (
                      <button
                        type="button"
                        onClick={onToggleHideSlug}
                        aria-pressed={hideSlug}
                        className="w-full px-2.5 py-1.5 flex items-center justify-between text-tc-fg2 hover:bg-tc-s6 cursor-pointer"
                      >
                        <span>Hide Part-Off Slug</span>
                        {hideSlug && <Check className="w-3.5 h-3.5 text-tc-amber" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowHandles((v) => !v)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between text-tc-fg2 hover:bg-tc-s6 cursor-pointer"
                    >
                      <span>Draggable Handles</span>
                      {showHandles && <Check className="w-3.5 h-3.5 text-tc-emerald" />}
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setMeasureActive((v) => !v);
                  setCaliperPts([]);
                }}
                className={`px-2 py-1 text-[11px] font-mono rounded-sm transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                  measureActive
                    ? 'bg-[#22d3ee]/20 text-tc-cyan border border-tc-cyan/60'
                    : 'text-tc-fg5 hover:text-tc-fg1'
                }`}
                title="Toggle Precision Metrology Probe (±0.001mm OD/ID Excess & Gouge + 2-Click Point-to-Point Caliper)"
              >
                <Ruler className="w-3 h-3" />
                Measure
              </button>
              <div className="w-px h-4 bg-tc-s7 mx-0.5 shrink-0" />
              <button
                type="button"
                onClick={focusToolTip}
                className="px-2 py-1 text-[11px] font-mono text-tc-sky hover:bg-tc-s5 rounded-sm flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                title="Zoom & Center on Active Tool Tip"
              >
                <Crosshair className="w-3 h-3" />
                {isCompactBar ? 'Tip' : 'Tool Tip'}
              </button>
              <button
                type="button"
                onClick={() => zoomAtCenter(1.3)}
                className="p-1 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5 rounded-sm cursor-pointer shrink-0"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {showZoomSlider && (
                <input
                  type="range"
                  min={-90}
                  max={660}
                  value={Math.round(Math.log(zoom / 3.6) * 100)}
                  onChange={(e) => {
                    const targetZ = Number(
                      (3.6 * Math.exp(Number(e.target.value) / 100)).toFixed(3)
                    );
                    zoomAtCenter(targetZ / Math.max(0.1, viewRef.current.zoom));
                  }}
                  className="w-16 h-1 accent-[#f59e0b] cursor-pointer shrink-0"
                  title="Zoom Magnification Slider"
                />
              )}
              {!isCompactBar && (
                <span className="text-[10px] font-mono text-tc-fg4 px-1 tabular-nums min-w-[42px] text-center shrink-0">
                  {Math.round((zoom / 3.6) * 100)}%
                </span>
              )}
              <button
                type="button"
                onClick={() => zoomAtCenter(1 / 1.3)}
                className="p-1 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5 rounded-sm cursor-pointer shrink-0"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => fitView(width, height)}
                className="p-1 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5 rounded-sm cursor-pointer shrink-0"
                title="Fit View (or Double-Click Canvas)"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Interactive SVG Canvas (1:1 pixel viewBox) */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        onDoubleClick={() => fitView(width, height)}
        onMouseDown={(e) => {
          clickDownPosRef.current = { x: e.clientX, y: e.clientY };
          setIsDragging(true);
          setDragStart({
            x: e.clientX,
            y: e.clientY,
            origX: originPx.x,
            origY: originPx.y,
          });
        }}
        onMouseMove={handleMouseMove}
        onMouseUp={(e) => {
          const movedPx = Math.hypot(
            e.clientX - clickDownPosRef.current.x,
            e.clientY - clickDownPosRef.current.y
          );
          if (measureActive && !draggingHandleId && movedPx < 5 && e.button === 0) {
            const { sx, sy } = getLocalCursor(e.clientX, e.clientY);
            const w = screenToWorld(sx, sy);
            // Snap to machined outer/inner surface if cursor is within 6px of it
            const probe = probeWorkpieceAtZ(
              w.z,
              machinedPolys ?? (chuckedPolys.length > 0 ? chuckedPolys : activePolysList),
              odPoly,
              idPoly
            );
            let snappedR = w.r;
            if (probe.machinedOuterDia !== null) {
              const outR = (w.r >= 0 ? 1 : -1) * probe.machinedOuterDia * 0.5;
              if (Math.abs(w.r - outR) * zoom <= 7) snappedR = outR;
            }
            if (probe.machinedInnerDia !== null && probe.machinedInnerDia > 0.05) {
              const inR = (w.r >= 0 ? 1 : -1) * probe.machinedInnerDia * 0.5;
              if (Math.abs(w.r - inR) * zoom <= 7) snappedR = inR;
            }
            setCaliperPts((prev) =>
              prev.length >= 2 ? [{ z: w.z, r: snappedR }] : [...prev, { z: w.z, r: snappedR }]
            );
          }
          if (!measureActive && !draggingHandleId && movedPx < 4 && e.button === 0) {
            // Click on empty background clears Click-to-Machine selection
            setSelectedFeature(null);
          }
          setIsDragging(false);
          setDraggingHandleId(null);
        }}
        onContextMenu={(e) => {
          if (measureActive) {
            e.preventDefault();
            setCaliperPts([]);
          }
        }}
        onMouseLeave={() => {
          setIsDragging(false);
          setDraggingHandleId(null);
        }}
        className={`w-full h-full ${
          draggingHandleId
            ? 'cursor-grabbing'
            : isDragging
            ? 'cursor-grabbing'
            : 'cursor-crosshair'
        }`}
      >
        {/* Background Grid */}
        {zTicks.map((z, idx) => {
          const sx = worldToScreen(z, 0).x;
          return (
            <g key={`z-${z}`}>
              <line
                x1={sx}
                y1={0}
                x2={sx}
                y2={height}
                stroke={Math.abs(z) < 1e-4 ? '#ef4444' : isLight ? '#c2c9d6' : '#23252a'}
                strokeWidth={Math.abs(z) < 1e-4 ? 1.2 : 1}
                strokeOpacity={Math.abs(z) < 1e-4 ? 0.55 : 0.8}
              />
              {idx % 2 === 0 && (
                <text x={sx + 3} y={height - 10} fill={isLight ? '#555e70' : '#71717a'} className="text-[9px] font-mono">
                  Z{z}
                </text>
              )}
            </g>
          );
        })}

        {rTicks.map((r, idx) => {
          const sy = worldToScreen(0, r).y;
          return (
            <g key={`r-${r}`}>
              <line
                x1={0}
                y1={sy}
                x2={width}
                y2={sy}
                stroke={Math.abs(r) < 1e-4 ? (isLight ? '#d97706' : '#f59e0b') : isLight ? '#c2c9d6' : '#23252a'}
                strokeWidth={Math.abs(r) < 1e-4 ? 1.4 : 1}
                strokeDasharray={Math.abs(r) < 1e-4 ? '8 4' : undefined}
                strokeOpacity={Math.abs(r) < 1e-4 ? 0.85 : 0.8}
              />
              {r > 0 && idx % 2 === 0 && (
                <text x={10} y={sy - 3} fill={isLight ? '#555e70' : '#71717a'} className="text-[9px] font-mono">
                  Ø{Number((r * 2).toFixed(2))}
                </text>
              )}
            </g>
          );
        })}

        {/* Chuck Body & Stepped / Soft-Bored Jaws Honoring Jaw Grip Anchor */}
        {(() => {
          const chuckTopR = stock.chuckId === 'chuck_200_power'
            ? wh.chuckOuterR : Math.min(wh.chuckOuterR, stock.od * 0.5 + 34);
          const chuckTL = worldToScreen(wh.chuckBackZ, chuckTopR);
          const chuckBR = worldToScreen(wh.chuckFaceZ, wh.chuckBoreR);
          const chuckMirTL = worldToScreen(wh.chuckBackZ, -wh.chuckBoreR);
          const chuckMirBR = worldToScreen(wh.chuckFaceZ, -chuckTopR);

          const upperJawPts = wh.jawPolygon2D
            .map((pt) => {
              const s = worldToScreen(pt.z, pt.r);
              return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
            })
            .join(' ');

          const lowerJawPts = wh.jawPolygon2D
            .map((pt) => {
              const s = worldToScreen(pt.z, -pt.r);
              return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
            })
            .join(' ');

          const shoulderTop = worldToScreen(wh.shoulderZ, wh.gripR);
          const shoulderBot = worldToScreen(wh.shoulderZ, Math.max(0, wh.gripR - 7));
          const landEnd = worldToScreen(wh.clampLandEndZ, wh.gripR);
          const jawNoseTop = worldToScreen(wh.jawNoseZ, wh.gripR + 14);

          return (
            <g>
              {/* Chuck Body Cross-Section */}
              <rect
                x={chuckTL.x}
                y={chuckTL.y}
                width={Math.max(2, chuckBR.x - chuckTL.x)}
                height={Math.max(2, chuckBR.y - chuckTL.y)}
                fill={isLight ? '#b2bac8' : '#26282e'}
                fillOpacity="0.78"
                stroke={isLight ? '#646e80' : '#52555e'}
                strokeWidth="1.2"
              />
              {showMirror && (
                <rect
                  x={chuckMirTL.x}
                  y={chuckMirTL.y}
                  width={Math.max(2, chuckMirBR.x - chuckMirTL.x)}
                  height={Math.max(2, chuckMirBR.y - chuckMirTL.y)}
                  fill={isLight ? '#b2bac8' : '#26282e'}
                  fillOpacity="0.35"
                  stroke={isLight ? '#646e80' : '#52555e'}
                  strokeWidth="1"
                  strokeOpacity="0.45"
                />
              )}

              {/* Upper Stepped / Soft-Bored Jaw Polygon */}
              <polygon
                points={upperJawPts}
                fill={isLight ? '#8f99ab' : '#3d414a'}
                fillOpacity="0.82"
                stroke={isLight ? '#495160' : '#9ca3af'}
                strokeWidth="1.4"
              />

              {/* Lower Mirrored Stepped / Soft-Bored Jaw Polygon */}
              {showMirror && (
                <polygon
                  points={lowerJawPts}
                  fill={isLight ? '#8f99ab' : '#3d414a'}
                  fillOpacity="0.35"
                  stroke={isLight ? '#495160' : '#9ca3af'}
                  strokeWidth="1.1"
                  strokeOpacity="0.5"
                />
              )}

              {/* Active Step Shoulder & Clamping Land Highlight */}
              <polyline
                points={`${shoulderBot.x.toFixed(1)},${shoulderBot.y.toFixed(1)} ${shoulderTop.x.toFixed(
                  1
                )},${shoulderTop.y.toFixed(1)} ${landEnd.x.toFixed(1)},${landEnd.y.toFixed(1)}`}
                fill="none"
                stroke={isLight ? '#d97706' : '#f59e0b'}
                strokeWidth="2.2"
              />

              {/* Step Anchor Markers on Jaw */}
              {wh.stepAnchors2D.map((anc) => {
                const sp = worldToScreen(anc.z, anc.r);
                return (
                  <g key={anc.id}>
                    <circle
                      cx={sp.x}
                      cy={sp.y}
                      r={anc.active ? 3.6 : 2.2}
                      fill={anc.active ? '#f59e0b' : '#52555e'}
                      stroke={isLight ? '#eaedf2' : '#141517'}
                      strokeWidth="1"
                    />
                    {zoom > 1.8 && (
                      <text
                        x={sp.x + 3}
                        y={sp.y - 4}
                        fill={anc.active ? (isLight ? '#b45309' : '#f59e0b') : isLight ? '#495160' : '#a1a1aa'}
                        className="text-[8px] font-mono font-semibold"
                      >
                        {anc.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Jaw Nose Clamp Plane Witness Line at Z = -stock.stickout */}
              <line
                x1={worldToScreen(wh.jawNoseZ, 0).x}
                y1={jawNoseTop.y - 8}
                x2={worldToScreen(wh.jawNoseZ, 0).x}
                y2={worldToScreen(wh.jawNoseZ, 0).y}
                stroke={isLight ? '#d97706' : '#f59e0b'}
                strokeWidth="0.9"
                strokeDasharray="3 3"
                strokeOpacity="0.5"
              />

              <text
                x={chuckBR.x + 3}
                y={jawNoseTop.y - 10}
                fill={isLight ? '#b45309' : '#f59e0b'}
                className="text-[8.5px] font-mono font-semibold"
              >
                {wh.anchorLabel} (Z{toDisplayLen(wh.shoulderZ, units).toFixed(units === 'INCH' ? 3 : 1)}{lenUnitLabel(units)})
              </text>
            </g>
          );
        })()}

        {/* Grey Raw Stock Cross-Section (honoring customStockPoly for Op 20 Flipped blanks) */}
        {customStockUpperD ? (
          <path
            d={customStockUpperD}
            fill="#3d3f46"
            fillOpacity="0.18"
            stroke="#71717a"
            strokeWidth="1"
            strokeDasharray="4 3"
          />
        ) : (
          <rect
            x={stockTopLeft.x}
            y={stockTopLeft.y}
            width={Math.max(2, stockBottomRight.x - stockTopLeft.x)}
            height={Math.max(2, stockBottomRight.y - stockTopLeft.y)}
            fill="#3d3f46"
            fillOpacity="0.18"
            stroke="#71717a"
            strokeWidth="1"
            strokeDasharray="4 3"
          />
        )}

        {/* Faint Far-Side Mirror Below Spindle Axis */}
        {showMirror && (() => {
          const activeMat = getWorkMaterial(stock.materialId);
          return (
            <g opacity="0.38">
              {customStockMirrorD ? (
                <path
                  d={customStockMirrorD}
                  fill="#3d3f46"
                  fillOpacity="0.16"
                  stroke="#71717a"
                  strokeWidth="1"
                  strokeDasharray="4 3"
                />
              ) : (
                <rect
                  x={stockMirrorTopLeft.x}
                  y={stockMirrorTopLeft.y}
                  width={Math.max(2, stockMirrorBottomRight.x - stockMirrorTopLeft.x)}
                  height={Math.max(2, stockMirrorBottomRight.y - stockMirrorTopLeft.y)}
                  fill="#3d3f46"
                  fillOpacity="0.16"
                  stroke="#71717a"
                  strokeWidth="1"
                  strokeDasharray="4 3"
                />
              )}
              {residualMirrorD && (
                <path
                  d={residualMirrorD}
                  fill={activeMat.capColorHex}
                  fillOpacity="0.68"
                  stroke={activeMat.colorHex}
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
              )}
            </g>
          );
        })()}

        {/* Material Cross-Section Left After Selected Block / Live Cut */}
        {residualUpperD && (() => {
          const activeMat = getWorkMaterial(stock.materialId);
          return (
            <path
              d={residualUpperD}
              fill={activeMat.capColorHex}
              fillOpacity="0.78"
              stroke={activeMat.colorHex}
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          );
        })()}

        {/* Finished Target Part Outline + Interactive Click-to-Machine Feature Segments */}
        {showTargetOutline && targetOdPathD && (
          <path
            d={targetOdPathD}
            fill="none"
            stroke="#ff80ab"
            strokeWidth="1.8"
            strokeDasharray="5 3"
          />
        )}
        {showTargetOutline && targetIdPathD && (
          <path
            d={targetIdPathD}
            fill="none"
            stroke="#ff80ab"
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />
        )}
        {showTargetOutline &&
          !measureActive &&
          (['OD', 'ID'] as const).map((side) => {
            const prof = side === 'OD' ? odProfile : idProfile;
            if (prof.length < 2) return null;
            return prof.slice(1).map((v2, idx0) => {
              const segIdx = idx0 + 1;
              const v1 = prof[segIdx - 1];
              const p1 = worldToScreen(v1.z, v1.x * 0.5);
              const p2 = worldToScreen(v2.z, v2.x * 0.5);
              const key = `${side}_${segIdx}`;
              const isSelected =
                selectedFeature?.side === side &&
                segIdx >= selectedFeature.segStartIdx &&
                segIdx <= selectedFeature.segEndIdx;
              const isHovered = hoveredSegKey === key;
              return (
                <g key={key}>
                  {(isSelected || isHovered) && (
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={isSelected ? '#38bdf8' : '#fbbf24'}
                      strokeWidth={isSelected ? 4.2 : 3.2}
                      strokeLinecap="round"
                      pointerEvents="none"
                    />
                  )}
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke="transparent"
                    strokeWidth={11}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredSegKey(key)}
                    onMouseLeave={() => setHoveredSegKey((prev) => (prev === key ? null : prev))}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                    }}
                    onMouseUp={(e) => {
                      e.stopPropagation();
                      if (e.button !== 0) return;
                      if (e.shiftKey && selectedFeature && selectedFeature.side === side) {
                        const anchor = selectedFeature.segStartIdx;
                        setSelectedFeature(buildCanvasFeatureSelection(side, anchor, segIdx));
                      } else {
                        setSelectedFeature(buildCanvasFeatureSelection(side, segIdx, segIdx));
                      }
                    }}
                  />
                </g>
              );
            });
          })}

        {/* Rest Material & Gouge Heatmap Overlay (Stock Diff) */}
        {showDiff &&
          stockDiffSamples.map((s, idx) => {
            const color =
              s.diff < -0.06 ? '#ef4444' : Math.abs(s.diff) <= 0.06 ? '#10b981' : '#38bdf8';
            const rHi = Math.max(s.rActual, s.rTarget + 0.35);
            const rLo = Math.min(s.rActual, s.rTarget - 0.35);
            const tl = worldToScreen(s.z0, rHi);
            const br = worldToScreen(s.z1, Math.max(0, rLo));
            return (
              <rect
                key={`diff-${idx}`}
                x={tl.x}
                y={tl.y}
                width={Math.max(1.5, br.x - tl.x)}
                height={Math.max(2, br.y - tl.y)}
                fill={color}
                fillOpacity={Math.abs(s.diff) <= 0.06 ? 0.45 : 0.62}
              />
            );
          })}

        {/* Detached Part-Off Slug dropped into Part Catcher Tray */}
        {detachedSlugPolys.length > 0 && (() => {
          const activeMat = getWorkMaterial(stock.materialId);
          const trayTL = worldToScreen(-stock.length - 8, slugDropOffsetR + stock.od * 0.5 + 4);
          const trayBR = worldToScreen(12, slugDropOffsetR - stock.od * 0.5 - 6);
          return (
            <g>
              <rect
                x={trayTL.x}
                y={trayTL.y}
                width={Math.max(20, trayBR.x - trayTL.x)}
                height={Math.max(10, trayBR.y - trayTL.y)}
                fill={isLight ? '#cbd2df' : '#1b1c1f'}
                fillOpacity="0.65"
                stroke={isLight ? '#d97706' : '#f59e0b'}
                strokeWidth="1.1"
                strokeDasharray="4 2"
                rx="3"
              />
              {detachedSlugPolys.map((poly, sIdx) => {
                const slugD =
                  poly
                    .map((pt, pIdx) => {
                      const sp = worldToScreen(pt.z + 4, pt.r + slugDropOffsetR);
                      return `${pIdx === 0 ? 'M' : 'L'} ${sp.x.toFixed(1)} ${sp.y.toFixed(1)}`;
                    })
                    .join(' ') + ' Z';
                return (
                  <path
                    key={`slug-${sIdx}`}
                    d={slugD}
                    fill={activeMat.capColorHex}
                    fillOpacity="0.82"
                    stroke={isLight ? '#d97706' : '#f59e0b'}
                    strokeWidth="1.3"
                  />
                );
              })}
              <text
                x={trayTL.x + 5}
                y={trayBR.y - 4}
                fill={isLight ? '#b45309' : '#f59e0b'}
                className="text-[8.5px] font-mono"
              >
                PART CATCHER (PARTED-OFF SLUG)
              </text>
            </g>
          );
        })()}

        {/* 2D Live Center 60-degree Cone (when Tailstock enabled) */}
        {stock.useTailstock && (() => {
          const zContact = Math.min(0, stock.faceAllow);
          const coneR = Math.max(9, Math.min(15, stock.od * 0.22));
          const coneLen = coneR / Math.tan((30 * Math.PI) / 180);
          const apex = worldToScreen(zContact, 0);
          const topCorner = worldToScreen(zContact + coneLen, coneR);
          const botCorner = worldToScreen(zContact + coneLen, -coneR);
          const quillBR = worldToScreen(zContact + coneLen + 36, -coneR * 1.3);
          const quillTL = worldToScreen(zContact + coneLen, coneR * 1.3);
          return (
            <g>
              <rect
                x={quillTL.x}
                y={quillTL.y}
                width={Math.max(4, quillBR.x - quillTL.x)}
                height={Math.max(4, quillBR.y - quillTL.y)}
                fill="#35373e"
                stroke="#9ca3af"
                strokeWidth="1.2"
              />
              <polygon
                points={`${apex.x.toFixed(1)},${apex.y.toFixed(1)} ${topCorner.x.toFixed(1)},${topCorner.y.toFixed(1)} ${botCorner.x.toFixed(1)},${botCorner.y.toFixed(1)}`}
                fill="#d4d4d8"
                fillOpacity="0.88"
                stroke="#38bdf8"
                strokeWidth="1.2"
              />
              <text
                x={topCorner.x + 4}
                y={topCorner.y - 4}
                fill="#38bdf8"
                className="text-[8.5px] font-mono font-semibold"
              >
                LIVE CENTER
              </text>
            </g>
          );
        })()}

        {/* Toolpath Segments (Per-block colored cutting lines, arcs, peck ticks & orange dashed rapids) */}
        {visibleSegs.map((seg, idx) => {
          if (seg.type === 'RAPID' && !showRapids) return null;
          const p1 = worldToScreen(seg.from.z, seg.from.x * 0.5);
          const p2 = worldToScreen(seg.to.z, seg.to.x * 0.5);
          const isSelectedBlock = selectedOpId ? seg.opId === selectedOpId : true;
          const strokeColor = seg.collision
            ? '#ef4444'
            : toolpathMoveColor(seg.type, isLight);
          const sw = seg.collision
            ? 2.6
            : seg.type === 'RAPID'
            ? 1.1
            : isSelectedBlock
            ? 2.0
            : 1.25;
          const sop = seg.collision
            ? 1
            : seg.type === 'RAPID'
            ? 0.68
            : isSelectedBlock
            ? 0.98
            : 0.52;

          if (seg.arc) {
            const steps = 16;
            const pts: string[] = [];
            for (let s = 0; s <= steps; s++) {
              const ang = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * (s / steps);
              const sp = worldToScreen(
                seg.arc.cz + seg.arc.r * Math.cos(ang),
                seg.arc.cr + seg.arc.r * Math.sin(ang)
              );
              pts.push(`${s === 0 ? 'M' : 'L'} ${sp.x.toFixed(1)} ${sp.y.toFixed(1)}`);
            }
            return (
              <path
                key={idx}
                d={pts.join(' ')}
                fill="none"
                stroke={strokeColor}
                strokeWidth={sw}
                strokeOpacity={sop}
              />
            );
          }

          return (
            <g key={idx}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={strokeColor}
                strokeWidth={sw}
                strokeDasharray={seg.type === 'RAPID' ? '4 3' : undefined}
                strokeOpacity={sop}
              />
              {seg.type === 'DRILL' && (
                <line
                  x1={p2.x}
                  y1={p2.y - 2.2 * zoom}
                  x2={p2.x}
                  y2={p2.y + 2.2 * zoom}
                  stroke={strokeColor}
                  strokeWidth={sw}
                  strokeOpacity={sop}
                />
              )}
              {seg.type === 'GROOVE' && (
                <line
                  x1={p2.x - 0.55 * zoom}
                  y1={p2.y}
                  x2={p2.x + 0.55 * zoom}
                  y2={p2.y}
                  stroke={strokeColor}
                  strokeWidth={sw}
                  strokeOpacity={sop}
                />
              )}
            </g>
          );
        })}

        {/* Active Tool Nose & Holder Overlay at Current Sim Position */}
        {activeSeg && resolvedActiveTool && (() => {
          const geom = computeTool2DGeometry(resolvedActiveTool, 1.0, turret);
          const hasCollision = Boolean(activeSeg.collision);
          const toScreenPoints = (pts: Array<{ z: number; r: number }>) =>
            pts
              .map((pt) => {
                const sp = worldToScreen(curTipZ + pt.z, curTipR + pt.r);
                return `${sp.x.toFixed(1)},${sp.y.toFixed(1)}`;
              })
              .join(' ');

          const tipScreen = worldToScreen(curTipZ, curTipR);
          const screwScreen = geom.screwCenter
            ? worldToScreen(curTipZ + geom.screwCenter.z, curTipR + geom.screwCenter.r)
            : null;
          const insertColor =
            resolvedActiveTool.grade === 'H13A'
              ? '#d4d4d8'
              : resolvedActiveTool.grade === 'CBN7015'
              ? '#38bdf8'
              : '#eab308';

          return (
            <g>
              {/* 1. Steel Tool Holder Shank & Pocket */}
              {showHolder && (
                <polygon
                  points={toScreenPoints(geom.holderPolygon)}
                  fill={hasCollision ? '#7f1d1d' : '#2b2d33'}
                  fillOpacity="0.92"
                  stroke={hasCollision ? '#ef4444' : '#686b73'}
                  strokeWidth={hasCollision ? '1.8' : '1.2'}
                />
              )}
              {/* 2. Carbide Under-Shim */}
              {showHolder && geom.shimPolygon && (
                <polygon
                  points={toScreenPoints(geom.shimPolygon)}
                  fill="#18191c"
                  fillOpacity="0.92"
                  stroke="#52555e"
                  strokeWidth="0.9"
                />
              )}
              {/* 3. Carbide Insert(s) (Always Visible) */}
              <polygon
                points={toScreenPoints(geom.insertPolygon)}
                fill={hasCollision ? '#f87171' : insertColor}
                fillOpacity="0.95"
                stroke="#fef08a"
                strokeWidth="1.2"
              />
              {geom.extraInsertPolygons?.map((poly, idx) => (
                <polygon
                  key={idx}
                  points={toScreenPoints(poly)}
                  fill={hasCollision ? '#f87171' : insertColor}
                  fillOpacity="0.95"
                  stroke="#fef08a"
                  strokeWidth="1.15"
                />
              ))}
              {/* 4. Locking Screw(s) / Pin */}
              {showHolder && screwScreen && geom.screwRadius && (
                <circle
                  cx={screwScreen.x}
                  cy={screwScreen.y}
                  r={Math.max(1.8, geom.screwRadius * zoom)}
                  fill="#18191c"
                  stroke="#a1a1aa"
                  strokeWidth="0.9"
                />
              )}
              {showHolder &&
                geom.screwRadius &&
                geom.extraScrewCenters?.map((sc, idx) => {
                  const sp = worldToScreen(curTipZ + sc.z, curTipR + sc.r);
                  return (
                    <circle
                      key={`es_${idx}`}
                      cx={sp.x}
                      cy={sp.y}
                      r={Math.max(1.8, geom.screwRadius! * zoom)}
                      fill="#18191c"
                      stroke="#a1a1aa"
                      strokeWidth="0.9"
                    />
                  );
                })}
              {/* 5. Tool Nose Radius Circle (R = nr) & Imaginary Tool Nose Tangent Guides */}
              {(resolvedActiveTool.category === 'OD_TURN' || resolvedActiveTool.category === 'ID_BORE') &&
                geom.noseRadius > 0.05 &&
                (() => {
                  const nr = geom.noseRadius;
                  const isBore = resolvedActiveTool.category === 'ID_BORE';
                  const hand = resolvedActiveTool.hand || 'R';
                  const axialSign =
                    hand === 'N'
                      ? 0
                      : isBore
                      ? doesIdToolBackBore(resolvedActiveTool, turret)
                        ? -1
                        : 1
                      : doesExternalToolMirrorZ(resolvedActiveTool, turret)
                      ? -1
                      : 1;
                  const noseCenterScreen = worldToScreen(
                    curTipZ + axialSign * nr,
                    curTipR + (isBore ? -nr : nr)
                  );
                  const radPx = nr * zoom;
                  return radPx >= 3 ? (
                    <g>
                      {/* Tangent guide lines from Imaginary Tool Nose (0,0) to nose circle tangents */}
                      <line
                        x1={tipScreen.x}
                        y1={tipScreen.y}
                        x2={noseCenterScreen.x}
                        y2={tipScreen.y}
                        stroke="#22c55e"
                        strokeWidth="0.9"
                        strokeDasharray="2 1.5"
                        strokeOpacity="0.85"
                      />
                      <line
                        x1={tipScreen.x}
                        y1={tipScreen.y}
                        x2={tipScreen.x}
                        y2={noseCenterScreen.y}
                        stroke="#22c55e"
                        strokeWidth="0.9"
                        strokeDasharray="2 1.5"
                        strokeOpacity="0.85"
                      />
                      {/* Inscribed Nose Radius Circle (R = nr) */}
                      <circle
                        cx={noseCenterScreen.x}
                        cy={noseCenterScreen.y}
                        r={radPx}
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="1"
                        strokeDasharray="2.5 1.5"
                        strokeOpacity="0.9"
                      />
                      {/* Nose Circle Center Point */}
                      <circle
                        cx={noseCenterScreen.x}
                        cy={noseCenterScreen.y}
                        r="1.6"
                        fill="#38bdf8"
                      />
                    </g>
                  ) : null;
                })()}
              {/* 6. Imaginary Tool Nose Point Marker (Programmed G41/G42 Tip) */}
              <circle
                cx={tipScreen.x}
                cy={tipScreen.y}
                r="2.6"
                fill={hasCollision ? '#ef4444' : '#22c55e'}
                stroke="#ffffff"
                strokeWidth="0.9"
              />
              {activeSeg.collision && (
                <g transform={`translate(${tipScreen.x}, ${tipScreen.y - 18})`}>
                  <circle r="10" fill="#ef4444" fillOpacity="0.25" stroke="#ef4444" strokeWidth="1.5" />
                  <text
                    x="14"
                    y="4"
                    fill={isLight ? '#b91c1c' : '#fecaca'}
                    className="text-[10px] font-mono font-semibold"
                  >
                    ! {activeSeg.collision.message}
                  </text>
                </g>
              )}
            </g>
          );
        })()}

        {/* Verification Finding Markers */}
        {warnings.map((w, i) => {
          const wz = w.z ?? wh.jawNoseZ + 2;
          const wr = w.r ?? stock.od * 0.5;
          const markerPos = worldToScreen(wz, wr);
          return (
            <g key={i} transform={`translate(${markerPos.x + i * 14}, ${markerPos.y - 14})`}>
              <circle r="6" fill="#ff5a5a" fillOpacity="0.25" stroke="#ff5a5a" strokeWidth="1.5" />
              <line x1="-3" y1="-3" x2="3" y2="3" stroke="#ff5a5a" strokeWidth="1.5" />
              <line x1="-3" y1="3" x2="3" y2="-3" stroke="#ff5a5a" strokeWidth="1.5" />
            </g>
          );
        })}

        {/* Workpiece Z0 Datum Symbol */}
        {(() => {
          const z0 = worldToScreen(0, 0);
          const z0Col = isLight ? '#1e2430' : '#f8fafc';
          return (
            <g transform={`translate(${z0.x}, ${z0.y})`}>
              <circle r="5.5" fill="none" stroke={z0Col} strokeWidth="1.3" />
              <path d="M 0 0 L 5.5 0 A 5.5 5.5 0 0 0 0 -5.5 Z" fill={z0Col} />
              <path d="M 0 0 L -5.5 0 A 5.5 5.5 0 0 0 0 5.5 Z" fill={z0Col} />
            </g>
          );
        })()}

        {/* Per-Operation Axial & Radial Machining Region Window Overlay */}
        {selectedSelectionKind === 'BLOCK' &&
          selectedOp &&
          selectedOp.regionEnabled &&
          (selectedOp.type === 'OD_ROUGH' ||
            selectedOp.type === 'OD_FINISH' ||
            selectedOp.type === 'ID_ROUGH' ||
            selectedOp.type === 'ID_FINISH') &&
          (() => {
            const z1 = selectedOp.regionZStart ?? 2.0;
            const z2 = selectedOp.regionZEnd ?? -stock.length;
            const zLo = Math.min(z1, z2);
            const zHi = Math.max(z1, z2);
            const rMax = (selectedOp.regionXMax ?? stock.od + 6) * 0.5;
            const rMin = Math.max(0, (selectedOp.regionXMin ?? 0) * 0.5);
            const tl = worldToScreen(zLo, rMax);
            const br = worldToScreen(zHi, rMin);
            return (
              <g pointerEvents="none">
                <rect
                  x={tl.x}
                  y={tl.y}
                  width={Math.max(2, br.x - tl.x)}
                  height={Math.max(2, br.y - tl.y)}
                  fill="#22d3ee"
                  fillOpacity="0.06"
                  stroke="#22d3ee"
                  strokeWidth="1.2"
                  strokeDasharray="5 3"
                />
                <text
                  x={tl.x + 4}
                  y={tl.y + 11}
                  fill="#22d3ee"
                  className="text-[8.5px] font-mono font-semibold"
                >
                  CONTAINMENT REGION
                </text>
              </g>
            );
          })()}

        {/* Metrology Live Probe Hairline & 2-Click Caliper Vector */}
        {measureActive && (
          <g pointerEvents="none">
            {/* Live vertical Z probe hairline */}
            {(() => {
              const px = worldToScreen(mouseWorld.z, 0).x;
              const machR =
                liveProbe?.machinedOuterDia !== null && liveProbe?.machinedOuterDia !== undefined
                  ? liveProbe.machinedOuterDia * 0.5
                  : null;
              const targR =
                liveProbe?.targetOdDia !== null && liveProbe?.targetOdDia !== undefined
                  ? liveProbe.targetOdDia * 0.5
                  : null;
              return (
                <>
                  <line
                    x1={px}
                    y1={0}
                    x2={px}
                    y2={height}
                    stroke="#22d3ee"
                    strokeWidth="0.9"
                    strokeDasharray="3 3"
                    strokeOpacity="0.65"
                  />
                  {machR !== null && (
                    <circle
                      cx={px}
                      cy={worldToScreen(mouseWorld.z, machR).y}
                      r="3.2"
                      fill="#22d3ee"
                      stroke="#090a0c"
                      strokeWidth="1"
                    />
                  )}
                  {targR !== null && (
                    <circle
                      cx={px}
                      cy={worldToScreen(mouseWorld.z, targR).y}
                      r="2.8"
                      fill="#ff80ab"
                      stroke="#090a0c"
                      strokeWidth="1"
                    />
                  )}
                </>
              );
            })()}

            {/* Caliper Point A & Point B */}
            {caliperPts.length >= 1 && (() => {
              const a = caliperPts[0];
              const sa = worldToScreen(a.z, a.r);
              const b = caliperPts[1] ?? { z: mouseWorld.z, r: mouseWorld.r };
              const sb = worldToScreen(b.z, b.r);
              const corner = worldToScreen(b.z, a.r);
              return (
                <g>
                  {/* Orthogonal ΔZ and ΔR witness legs */}
                  <polyline
                    points={`${sa.x.toFixed(1)},${sa.y.toFixed(1)} ${corner.x.toFixed(1)},${corner.y.toFixed(1)} ${sb.x.toFixed(1)},${sb.y.toFixed(1)}`}
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="1"
                    strokeDasharray="3 2"
                    strokeOpacity="0.8"
                  />
                  {/* Direct Point-to-Point vector */}
                  <line
                    x1={sa.x}
                    y1={sa.y}
                    x2={sb.x}
                    y2={sb.y}
                    stroke="#22d3ee"
                    strokeWidth="1.8"
                  />
                  <circle cx={sa.x} cy={sa.y} r="4" fill="#22d3ee" stroke="#090a0c" strokeWidth="1.2" />
                  {caliperPts.length >= 2 && (
                    <circle cx={sb.x} cy={sb.y} r="4" fill="#f59e0b" stroke="#090a0c" strokeWidth="1.2" />
                  )}
                </g>
              );
            })()}
          </g>
        )}

        {/* Interactive Draggable On-Canvas Z, ØX & 2D Contour Vertex Handles */}
        {interactiveHandles.map((h) => {
          const isHovered = hoveredHandleId === h.id || draggingHandleId === h.id;
          const gripPos = worldToScreen(h.z, h.r);

          if (h.axis === 'VERTEX_2D') {
            const lblText = h.detailLabel;
            const badgeW = Math.max(64, lblText.length * 6.0 + 12);
            return (
              <g
                key={h.id}
                onMouseEnter={() => setHoveredHandleId(h.id)}
                onMouseLeave={() => setHoveredHandleId((prev) => (prev === h.id ? null : prev))}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  onBeginInteractiveEdit?.();
                  setDraggingHandleId(h.id);
                }}
                className="cursor-move"
                transform={`translate(${gripPos.x.toFixed(1)}, ${gripPos.y.toFixed(1)})`}
              >
                <circle r={9} fill="transparent" />
                <circle
                  r={isHovered ? 4.8 : 3.4}
                  fill={isHovered ? '#38bdf8' : isLight ? '#eaedf2' : '#141517'}
                  stroke={isHovered ? '#ffffff' : h.color}
                  strokeWidth={isHovered ? 1.8 : 1.4}
                />
                {isHovered && (
                  <g pointerEvents="none">
                    <rect
                      x={-badgeW * 0.5}
                      y={-25}
                      width={badgeW}
                      height={17}
                      rx={2}
                      fill={isLight ? '#eaedf2' : '#141517'}
                      stroke={isLight ? '#0369a1' : '#38bdf8'}
                      strokeWidth={1.2}
                    />
                    <text
                      x={0}
                      y={-13.5}
                      textAnchor="middle"
                      fill={isLight ? '#171a20' : '#ffffff'}
                      className="text-[9.5px] font-mono font-semibold tabular-nums"
                    >
                      {lblText}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          const lineP1 =
            h.axis === 'Z'
              ? worldToScreen(h.z, h.spanA)
              : worldToScreen(h.spanA, h.r);
          const lineP2 =
            h.axis === 'Z'
              ? worldToScreen(h.z, h.spanB)
              : worldToScreen(h.spanB, h.r);
          const lblText = isHovered ? h.detailLabel : h.shortTag;
          const badgeW = Math.max(48, lblText.length * 6.2 + 12);
          const isContourStep = h.id.startsWith('feat_');

          return (
            <g
              key={h.id}
              onMouseEnter={() => setHoveredHandleId(h.id)}
              onMouseLeave={() => setHoveredHandleId((prev) => (prev === h.id ? null : prev))}
              onMouseDown={(e) => {
                e.stopPropagation();
                onBeginInteractiveEdit?.();
                setDraggingHandleId(h.id);
              }}
              className={h.axis === 'Z' ? 'cursor-ew-resize' : 'cursor-ns-resize'}
            >
              {/* Limit Plane Witness Line */}
              <line
                x1={lineP1.x}
                y1={lineP1.y}
                x2={lineP2.x}
                y2={lineP2.y}
                stroke={h.color}
                strokeWidth={isHovered ? 2.2 : isContourStep ? 0 : 1.2}
                strokeDasharray="4 3"
                strokeOpacity={isHovered ? 0.95 : 0.65}
              />
              {!isContourStep && (
                <line
                  x1={lineP1.x}
                  y1={lineP1.y}
                  x2={lineP2.x}
                  y2={lineP2.y}
                  stroke="transparent"
                  strokeWidth={12}
                />
              )}
              {/* Grip Diamond & Readout Tag */}
              <g transform={`translate(${gripPos.x.toFixed(1)}, ${gripPos.y.toFixed(1)})`}>
                <circle r={9} fill="transparent" />
                <polygon
                  points={isContourStep ? '0,-4.5 4.5,0 0,4.5 -4.5,0' : '0,-6 6,0 0,6 -6,0'}
                  fill={isHovered ? h.color : isLight ? '#eaedf2' : '#141517'}
                  stroke={h.color}
                  strokeWidth="1.5"
                />
                {(!isContourStep || isHovered) && (
                  <>
                    <rect
                      x={h.axis === 'Z' ? -badgeW * 0.5 : 9}
                      y={h.axis === 'Z' ? -23 : -8.5}
                      width={badgeW}
                      height={16}
                      rx={2}
                      fill={isLight ? '#eaedf2' : '#141517'}
                      fillOpacity={0.94}
                      stroke={h.color}
                      strokeWidth={isHovered ? 1.4 : 0.9}
                    />
                    <text
                      x={h.axis === 'Z' ? 0 : 9 + badgeW * 0.5}
                      y={h.axis === 'Z' ? -12 : 2.5}
                      textAnchor="middle"
                      fill={isHovered ? (isLight ? '#171a20' : '#ffffff') : isLight ? '#1e2430' : h.color}
                      className="text-[9.5px] font-mono font-semibold tabular-nums pointer-events-none"
                    >
                      {lblText}
                    </text>
                  </>
                )}
              </g>
            </g>
          );
        })}
      </svg>

      {/* Click-to-Machine Contextual Feature Action Bar */}
      {selectedFeature && !compactMode && (() => {
        const dec = units === 'INCH' ? 4 : 2;
        const uLbl = lenUnitLabel(units);
        const matchingOps = ops.filter((o) => {
          if (!o.enabled || o.type === 'MACHINE_FN') return false;
          if (selectedFeature.kind === 'FACE' && o.type === 'FACE') return true;
          const oz1 = o.regionEnabled
            ? o.regionZStart ?? 2
            : o.zStart ?? o.startZ ?? 0;
          const oz2 = o.regionEnabled
            ? o.regionZEnd ?? -stock.length
            : o.zEnd ?? o.endZ ?? -stock.length;
          const oHi = Math.max(oz1, oz2);
          const oLo = Math.min(oz1, oz2);
          const zOverlap =
            Math.min(oHi, selectedFeature.zStart + 0.5) >=
            Math.max(oLo, selectedFeature.zEnd - 0.5);
          if (!zOverlap) return false;
          const isIdOp = o.type.startsWith('ID_') || o.type === 'DRILL' || o.type === 'TAP';
          return selectedFeature.side === 'ID' ? isIdOp : !isIdOp;
        });

        const quickButtons: Array<{ label: string; type: OperationType; accent?: boolean }> =
          selectedFeature.side === 'ID'
            ? [
                { label: '+ Drill Pilot', type: 'DRILL' },
                { label: '+ Rigid Tap', type: 'TAP', accent: true },
                { label: '+ ID Rough', type: 'ID_ROUGH', accent: true },
                { label: '+ ID Finish', type: 'ID_FINISH' },
                { label: '+ ID Groove', type: 'ID_GROOVE' },
                { label: '+ ID Thread', type: 'ID_THREAD' },
              ]
            : selectedFeature.kind === 'FACE'
            ? [
                { label: '+ Face Z0', type: 'FACE', accent: true },
                { label: '+ Center Drill', type: 'CENTER_DRILL' },
                { label: '+ Drill', type: 'DRILL' },
                { label: '+ Rigid Tap', type: 'TAP' },
              ]
            : selectedFeature.kind === 'GROOVE'
            ? [
                { label: '+ OD Groove', type: 'OD_GROOVE', accent: true },
                { label: '+ OD Finish', type: 'OD_FINISH' },
                { label: '+ Part Off', type: 'PART_OFF' },
              ]
            : [
                { label: '+ Straight Turn', type: 'STRAIGHT_TURN', accent: selectedFeature.kind === 'CYLINDER' },
                { label: '+ OD Rough', type: 'OD_ROUGH', accent: selectedFeature.kind !== 'CYLINDER' },
                { label: '+ OD Finish', type: 'OD_FINISH' },
                { label: '+ OD Groove', type: 'OD_GROOVE' },
                { label: '+ OD Thread', type: 'OD_THREAD' },
                { label: '+ Part Off', type: 'PART_OFF' },
              ];

        const canConstrainSelectedOp =
          Boolean(selectedOp && onUpdateOp) &&
          (selectedOp?.type === 'OD_ROUGH' ||
            selectedOp?.type === 'OD_FINISH' ||
            selectedOp?.type === 'ID_ROUGH' ||
            selectedOp?.type === 'ID_FINISH');

        return (
          <div className="absolute bottom-11 left-1/2 -translate-x-1/2 z-20 max-w-[94%] bg-tc-s1 border border-tc-sky/60 rounded-sm px-3 py-2 shadow-2xl font-mono text-[11px] text-tc-fg2 pointer-events-auto space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded-xs bg-[#38bdf8]/20 border border-tc-sky/50 text-tc-sky font-bold text-[10px]">
                  {selectedFeature.side} {selectedFeature.kind}
                  {selectedFeature.segEndIdx > selectedFeature.segStartIdx
                    ? ` (${selectedFeature.segEndIdx - selectedFeature.segStartIdx + 1} SEGS)`
                    : ''}
                </span>
                <span className="tabular-nums font-semibold text-tc-fg1">
                  Ø{toDisplayLen(selectedFeature.xMinDia, units).toFixed(dec)}
                  {Math.abs(selectedFeature.xMaxDia - selectedFeature.xMinDia) > 0.05
                    ? `..${toDisplayLen(selectedFeature.xMaxDia, units).toFixed(dec)}`
                    : ''}{' '}
                  {uLbl} · Z {toDisplayLen(selectedFeature.zStart, units).toFixed(dec)} →{' '}
                  {toDisplayLen(selectedFeature.zEnd, units).toFixed(dec)} (L{' '}
                  {toDisplayLen(selectedFeature.lengthZ, units).toFixed(dec)})
                </span>
                <span className="text-[9.5px] text-tc-fg4 whitespace-nowrap">
                  Shift+Click another segment for range
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedFeature(null)}
                className="p-0.5 text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
                title="Dismiss feature bar"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-tc-fg4 mr-0.5">Machine Feature:</span>
              {quickButtons.map((btn) => (
                <button
                  key={btn.type}
                  type="button"
                  onClick={() => onQuickMachineFeature?.(btn.type, selectedFeature)}
                  className={`px-2 py-0.5 rounded-xs border text-[10.5px] font-semibold cursor-pointer transition-colors ${
                    btn.accent
                      ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/60 text-amber-900 dark:text-amber-200'
                      : 'bg-tc-s4h hover:bg-tc-s6b border-tc-b3 text-tc-fg2'
                  }`}
                >
                  {btn.label}
                </button>
              ))}

              {canConstrainSelectedOp && selectedOp && (
                <button
                  type="button"
                  onClick={() => {
                    onBeginInteractiveEdit?.();
                    onUpdateOp?.(selectedOp.id, {
                      regionEnabled: true,
                      regionZStart: Number((selectedFeature.zStart + 0.8).toFixed(2)),
                      regionZEnd: Number((selectedFeature.zEnd - 0.4).toFixed(2)),
                    });
                  }}
                  className="px-2 py-0.5 rounded-xs bg-[#22d3ee]/20 hover:bg-[#22d3ee]/30 border border-tc-cyan/60 text-tc-cyan-soft text-[10.5px] font-semibold cursor-pointer"
                  title={`Constrain currently selected ${selectedOp.name} to this feature Z span`}
                >
                  Constrain &ldquo;{selectedOp.name}&rdquo; Here
                </button>
              )}
            </div>

            {matchingOps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-tc-b1 text-[10px]">
                <span className="text-tc-fg4">Active Ops on Feature:</span>
                {matchingOps.slice(0, 5).map((mo) => (
                  <button
                    key={mo.id}
                    type="button"
                    onClick={() => onSelectOp?.(mo.id)}
                    className={`px-1.5 py-0.5 rounded-xs border cursor-pointer ${
                      mo.id === selectedOpId
                        ? 'bg-[#38bdf8]/20 border-tc-sky text-tc-fg1'
                        : 'bg-tc-s4 border-tc-b2 text-tc-fg4 hover:text-tc-fg1'
                    }`}
                  >
                    {mo.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Floating Precision Metrology & Caliper Readout HUD (when Measure active) */}
      {measureActive && (
        <div
          className={`absolute ${
            width < 560 ? 'top-[72px]' : 'top-14'
          } left-2.5 z-20 w-[292px] bg-tc-s1 border border-tc-sky/50 rounded-sm p-2.5 text-[11px] font-mono text-tc-fg2 shadow-xl space-y-1.5 pointer-events-auto`}
        >
          <div className="flex items-center justify-between border-b border-tc-b1 pb-1.5">
            <span className="text-tc-sky font-semibold uppercase tracking-wider text-[10px] flex items-center gap-1.5">
              <Ruler className="w-3 h-3 shrink-0" />
              2D Metrology Probe ({lenUnitLabel(units)})
            </span>
            <div className="flex items-center gap-1">
              {caliperPts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCaliperPts([])}
                  className="px-1.5 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[10px] text-tc-fg3 cursor-pointer whitespace-nowrap"
                >
                  Clear Pts
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMeasureActive(false);
                  setCaliperPts([]);
                }}
                className="px-1.5 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-xs text-[10px] text-tc-fg4 hover:text-tc-fg1 cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
            </div>
          </div>

          {liveProbe && (
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums text-[10.5px]">
              <span className="text-tc-fg4">Station Z:</span>
              <span className="text-right text-tc-fg1">
                {toDisplayLen(liveProbe.z, units).toFixed(units === 'INCH' ? 4 : 3)} {lenUnitLabel(units)}
              </span>
              <span className="text-tc-fg4">Machined OD:</span>
              <span className="text-right text-tc-cyan">
                {liveProbe.machinedOuterDia !== null
                  ? `Ø${toDisplayLen(liveProbe.machinedOuterDia, units).toFixed(units === 'INCH' ? 4 : 3)}`
                  : '—'}
              </span>
              <span className="text-tc-fg4">Target OD:</span>
              <span className="text-right text-tc-pink">
                {liveProbe.targetOdDia !== null
                  ? `Ø${toDisplayLen(liveProbe.targetOdDia, units).toFixed(units === 'INCH' ? 4 : 3)}`
                  : '—'}
              </span>
              <span className="text-tc-fg4">OD Radial Excess:</span>
              <span
                className={`text-right font-semibold ${
                  liveProbe.odExcessMm === null
                    ? 'text-tc-fg5'
                    : liveProbe.odExcessMm < -0.005
                    ? 'text-tc-red'
                    : liveProbe.odExcessMm <= 0.02
                    ? 'text-tc-emerald'
                    : 'text-tc-sky'
                }`}
              >
                {liveProbe.odExcessMm !== null
                  ? `${liveProbe.odExcessMm >= 0 ? '+' : ''}${toDisplayLen(liveProbe.odExcessMm, units).toFixed(units === 'INCH' ? 4 : 3)} ${
                      liveProbe.odExcessMm < -0.005 ? 'GOUGE' : ''
                    }`
                  : '—'}
              </span>
              {liveProbe.machinedInnerDia !== null && liveProbe.machinedInnerDia > 0.05 && (
                <>
                  <span className="text-tc-fg4">Machined ID:</span>
                  <span className="text-right text-tc-cyan">
                    Ø{toDisplayLen(liveProbe.machinedInnerDia, units).toFixed(units === 'INCH' ? 4 : 3)}
                  </span>
                </>
              )}
              {liveProbe.idExcessMm !== null && (
                <>
                  <span className="text-tc-fg4">ID Radial Excess:</span>
                  <span
                    className={`text-right font-semibold ${
                      liveProbe.idExcessMm < -0.005
                        ? 'text-tc-red'
                        : liveProbe.idExcessMm <= 0.02
                        ? 'text-tc-emerald'
                        : 'text-tc-sky'
                    }`}
                  >
                    {liveProbe.idExcessMm >= 0 ? '+' : ''}
                    {toDisplayLen(liveProbe.idExcessMm, units).toFixed(units === 'INCH' ? 4 : 3)}
                  </span>
                </>
              )}
              {liveProbe.wallThicknessMm !== null && (
                <>
                  <span className="text-tc-fg4">Wall / Radius:</span>
                  <span className="text-right text-tc-amber-hi">
                    {toDisplayLen(liveProbe.wallThicknessMm, units).toFixed(units === 'INCH' ? 4 : 3)}{' '}
                    {lenUnitLabel(units)}
                  </span>
                </>
              )}
            </div>
          )}

          {/* 2-Click Caliper Measurement Readout */}
          <div className="pt-1 border-t border-tc-b1 text-[10px] tabular-nums">
            {caliperPts.length === 0 ? (
              <span className="text-tc-fg5">Click Point A on cross-section to start caliper</span>
            ) : (
              (() => {
                const a = caliperPts[0];
                const b = caliperPts[1] ?? { z: mouseWorld.z, r: mouseWorld.r };
                const dz = b.z - a.z;
                const dDia = (b.r - a.r) * 2;
                const dist = Math.hypot(dz, b.r - a.r);
                const angDeg = (Math.atan2(Math.abs(b.r - a.r), Math.abs(dz)) * 180) / Math.PI;
                return (
                  <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                    <span className="text-tc-fg4">
                      {caliperPts.length === 1 ? 'Live ΔZ (click Pt B):' : 'Caliper ΔZ:'}
                    </span>
                    <span className="text-right text-tc-fg1">
                      {dz >= 0 ? '+' : ''}
                      {toDisplayLen(dz, units).toFixed(units === 'INCH' ? 4 : 3)} {lenUnitLabel(units)}
                    </span>
                    <span className="text-tc-fg4">Caliper ΔØX:</span>
                    <span className="text-right text-tc-amber">
                      {dDia >= 0 ? '+' : ''}
                      {toDisplayLen(dDia, units).toFixed(units === 'INCH' ? 4 : 3)} {lenUnitLabel(units)}
                    </span>
                    <span className="text-tc-fg4">Direct Dist / Angle:</span>
                    <span className="text-right text-tc-cyan">
                      {toDisplayLen(dist, units).toFixed(units === 'INCH' ? 4 : 3)} · {angDeg.toFixed(2)}°
                    </span>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* Bottom Collapsible Color Legend & Optional 2D Simulation Transport Bar */}
      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-3 bg-tc-s1 border border-tc-b2 px-2.5 py-1 rounded-sm text-[10px] font-mono text-tc-fg4 pointer-events-auto shadow-md whitespace-nowrap">
          <button
            type="button"
            onClick={() => setLegendOpen((v) => !v)}
            className="flex items-center gap-1 text-tc-fg3 hover:text-tc-amber font-semibold uppercase tracking-wider cursor-pointer whitespace-nowrap shrink-0"
            title={legendOpen ? 'Collapse 2D color legend' : 'Expand 2D color legend'}
          >
            <span>Legend</span>
            {legendOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          </button>

          {legendOpen && (
            <>
              <span className="w-px h-3 bg-tc-s7 shrink-0" />
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 inline-block bg-tc-stock-sw border border-tc-b4" /> Raw Stock
              </span>
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 inline-block bg-[#a8946a] border border-[#d4c098]" /> Residual
              </span>
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-3 h-0.5 inline-block bg-[#ff80ab]" /> Target Contour
              </span>
              {TOOLPATH_LEGEND.map((entry) => (
                <span key={entry.key} className="flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="w-3 h-0.5 inline-block"
                    style={{ backgroundColor: toolpathColor(entry.key, isLight) }}
                  />{' '}
                  {entry.label}
                </span>
              ))}
              {showDiff && (
                <>
                  <span className="flex items-center gap-1.5 text-tc-sky whitespace-nowrap">
                    <span className="w-2.5 h-2.5 inline-block bg-[#38bdf8]" /> Rest (&gt;+0.06)
                  </span>
                  <span className="flex items-center gap-1.5 text-tc-emerald whitespace-nowrap">
                    <span className="w-2.5 h-2.5 inline-block bg-[#10b981]" /> On-Size
                  </span>
                  <span className="flex items-center gap-1.5 text-tc-red whitespace-nowrap">
                    <span className="w-2.5 h-2.5 inline-block bg-[#ef4444]" /> Gouge
                  </span>
                </>
              )}
            </>
          )}
        </div>

        {showTransportBar && onTogglePlay && (
          <div className="flex items-center gap-1.5 bg-tc-s4/95 border border-tc-b2 px-2.5 py-1 rounded-sm pointer-events-auto min-w-[340px] flex-1 max-w-[650px]">
            <button
              type="button"
              onClick={onTogglePlay}
              className="px-2.5 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              title={simPlaying ? 'Pause Simulation' : 'Play Simulation'}
            >
              {simPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {simPlaying ? 'Pause' : 'Simulate'}
            </button>
            {onStepSegment && (
              <>
                <button
                  type="button"
                  onClick={() => onStepSegment(-1)}
                  className="p-1 bg-tc-s5 hover:bg-tc-s7 text-tc-fg1 rounded border border-tc-b3 cursor-pointer shrink-0"
                  title="Previous Toolpath Move"
                >
                  <SkipBack className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onStepSegment(1)}
                  className="p-1 bg-tc-s5 hover:bg-tc-s7 text-tc-fg1 rounded border border-tc-b3 cursor-pointer shrink-0"
                  title="Next Toolpath Move"
                >
                  <SkipForward className="w-3 h-3" />
                </button>
              </>
            )}
            {onResetSim && (
              <button
                type="button"
                onClick={onResetSim}
                className="p-1 bg-tc-s5 hover:bg-tc-s7 text-tc-fg1 rounded border border-tc-b3 cursor-pointer shrink-0"
                title="Reset to Start"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
            {onScrub && (
              <div className="flex-1 min-w-[85px] flex items-center">
                <input
                  type="range"
                  min={0}
                  max={1000}
                  value={totalDuration > 0 ? Math.round((simProgress / totalDuration) * 1000) : 0}
                  onChange={(e) => onScrub((Number(e.target.value) / 1000) * totalDuration)}
                  className="w-full accent-amber-500 cursor-pointer h-1.5 bg-tc-s5 rounded-lg"
                  aria-label="2D simulation timeline scrubber"
                />
              </div>
            )}
            {activeSeg && (activeSeg.powerKw ?? 0) > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-xs border text-[10px] font-mono tabular-nums shrink-0 ${
                  (activeSeg.spindleLoadPct ?? 0) > 100
                    ? 'bg-red-500/15 dark:bg-red-950/60 border-red-500/60 text-red-700 dark:text-red-300'
                    : (activeSeg.spindleLoadPct ?? 0) > 75
                    ? 'bg-amber-500/15 dark:bg-amber-950/60 border-amber-500/50 text-amber-800 dark:text-amber-300'
                    : 'bg-tc-s1 border-tc-b2 text-tc-emerald-hi'
                }`}
                title={`Instantaneous Kienzle Cutting Power: ${(activeSeg.powerKw ?? 0).toFixed(2)} kW · MRR: ${(activeSeg.mrrCm3Min ?? 0).toFixed(1)} cm³/min`}
              >
                {(activeSeg.powerKw ?? 0).toFixed(1)}kW · {Math.round(activeSeg.spindleLoadPct ?? 0)}%
              </span>
            )}
            {onSpeedChange && (
              <select
                value={simSpeed}
                onChange={(e) => onSpeedChange(Number(e.target.value))}
                className="bg-tc-s1 border border-tc-b2 rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-tc-fg1 shrink-0"
                aria-label="2D simulation speed multiplier"
              >
                <option value={0.5}>0.5x</option>
                <option value={1}>1.0x</option>
                <option value={2.5}>2.5x</option>
                <option value={6}>6.0x</option>
                <option value={15}>15.0x</option>
              </select>
            )}
            <span
              className="text-[11px] font-mono tabular-nums text-tc-fg4 whitespace-nowrap shrink-0 pl-0.5"
              title="Estimated total machining cycle time"
            >
              Cycle {Math.floor(Math.round(totalDuration) / 60)}m{' '}
              {String(Math.round(totalDuration) % 60).padStart(2, '0')}s
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
