import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Maximize2,
  Move,
  PenTool,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import { IsoTool, ToolHolderGeometryConfig } from '../types/cam';
import {
  computeTool2DGeometry,
  getDefaultHolderGeometryParams,
  Vec2D,
} from '../utils/toolGeometry';
import { formatDisplayLen, lenUnitLabel, toDisplayLen, UnitSystem } from '../utils/units';
import { NumericInput } from './NumericInput';
import { useTheme } from '../context/ThemeContext';

interface ToolholderEditorModalProps {
  isOpen: boolean;
  tool: IsoTool | null;
  units: UnitSystem;
  onClose: () => void;
  onSave: (
    toolId: string,
    nextShankMm: number,
    nextHolderGeometry: ToolHolderGeometryConfig | undefined
  ) => void;
}

interface ResolvedHolderConfig {
  mode: 'PARAMETRIC' | 'CUSTOM_POLYGON';
  shankSizeMm: number;
  shankLengthMm: number;
  holderThicknessMm: number;
  neckReachMm: number;
  axialOffsetZMm: number;
  radialOffsetRMm: number;
  insertOffsetZMm: number;
  insertOffsetRMm: number;
  extraInsertOffsets: Array<{ z: number; r: number }>;
  tipOffsetZMm: number;
  tipOffsetRMm: number;
  customPolygon?: Array<{ z: number; r: number }>;
}

const SVG_W = 680;
const SVG_H = 440;

function round2(n: number): number {
  const r = Number(n.toFixed(2));
  return Object.is(r, -0) ? 0 : r;
}

function buildInitialConfig(tool: IsoTool): ResolvedHolderConfig {
  const defs = getDefaultHolderGeometryParams(tool);
  const hg = tool.holderGeometry;
  if (!hg) {
    return {
      mode: 'PARAMETRIC',
      shankSizeMm: defs.shankSizeMm,
      shankLengthMm: defs.shankLengthMm,
      holderThicknessMm: defs.holderThicknessMm,
      neckReachMm: defs.neckReachMm,
      axialOffsetZMm: 0,
      radialOffsetRMm: 0,
      insertOffsetZMm: 0,
      insertOffsetRMm: 0,
      extraInsertOffsets: [],
      tipOffsetZMm: 0,
      tipOffsetRMm: 0,
    };
  }
  return {
    mode: hg.mode || 'PARAMETRIC',
    shankSizeMm:
      hg.shankSizeMm !== undefined && Number.isFinite(hg.shankSizeMm)
        ? hg.shankSizeMm
        : defs.shankSizeMm,
    shankLengthMm:
      hg.shankLengthMm !== undefined && Number.isFinite(hg.shankLengthMm)
        ? hg.shankLengthMm
        : defs.shankLengthMm,
    holderThicknessMm:
      hg.holderThicknessMm !== undefined && Number.isFinite(hg.holderThicknessMm)
        ? hg.holderThicknessMm
        : defs.holderThicknessMm,
    neckReachMm:
      hg.neckReachMm !== undefined && Number.isFinite(hg.neckReachMm)
        ? hg.neckReachMm
        : defs.neckReachMm,
    axialOffsetZMm:
      hg.axialOffsetZMm !== undefined && Number.isFinite(hg.axialOffsetZMm)
        ? hg.axialOffsetZMm
        : 0,
    radialOffsetRMm:
      hg.radialOffsetRMm !== undefined && Number.isFinite(hg.radialOffsetRMm)
        ? hg.radialOffsetRMm
        : 0,
    insertOffsetZMm:
      hg.insertOffsetZMm !== undefined && Number.isFinite(hg.insertOffsetZMm)
        ? hg.insertOffsetZMm
        : 0,
    insertOffsetRMm:
      hg.insertOffsetRMm !== undefined && Number.isFinite(hg.insertOffsetRMm)
        ? hg.insertOffsetRMm
        : 0,
    extraInsertOffsets: (hg.extraInsertOffsets || []).map((o) => ({
      z: Number.isFinite(o.z) ? o.z : 0,
      r: Number.isFinite(o.r) ? o.r : 0,
    })),
    tipOffsetZMm:
      hg.tipOffsetZMm !== undefined && Number.isFinite(hg.tipOffsetZMm)
        ? hg.tipOffsetZMm
        : 0,
    tipOffsetRMm:
      hg.tipOffsetRMm !== undefined && Number.isFinite(hg.tipOffsetRMm)
        ? hg.tipOffsetRMm
        : 0,
    customPolygon: hg.customPolygon
      ? hg.customPolygon.map((pt) => ({ z: pt.z, r: pt.r }))
      : undefined,
  };
}

export const ToolholderEditorModal: React.FC<ToolholderEditorModalProps> = ({
  isOpen,
  tool,
  units,
  onClose,
  onSave,
}) => {
  const { isLight } = useTheme();
  const lenScale = units === 'INCH' ? 1 / 25.4 : 1;
  const uLen = lenUnitLabel(units);

  const [config, setConfig] = useState<ResolvedHolderConfig>(() =>
    tool
      ? buildInitialConfig(tool)
      : {
          mode: 'PARAMETRIC',
          shankSizeMm: 25,
          shankLengthMm: 72,
          holderThicknessMm: 25,
          neckReachMm: 18,
          axialOffsetZMm: 0,
          radialOffsetRMm: 0,
          insertOffsetZMm: 0,
          insertOffsetRMm: 0,
          extraInsertOffsets: [],
          tipOffsetZMm: 0,
          tipOffsetRMm: 0,
        }
  );
  const [selectedVertexIdx, setSelectedVertexIdx] = useState<number | null>(null);
  const [activeDragKind, setActiveDragKind] = useState<
    'NONE' | 'INSERT' | 'EXTRA_INSERT' | 'TIP'
  >('NONE');
  const [activeExtraIdx, setActiveExtraIdx] = useState<number>(0);
  const [snapMm, setSnapMm] = useState<number>(units === 'INCH' ? 0.635 : 0.5);
  const [zoom, setZoom] = useState<number>(4.5);
  const [pan, setPan] = useState<{ z: number; r: number }>({ z: 12, r: 24 });

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStateRef = useRef<
    | { kind: 'VERTEX'; idx: number; tipZ: number; tipR: number }
    | {
        kind: 'INSERT';
        startWorldZ: number;
        startWorldR: number;
        startInsZ: number;
        startInsR: number;
      }
    | {
        kind: 'EXTRA_INSERT';
        idx: number;
        startWorldZ: number;
        startWorldR: number;
        startInsZ: number;
        startInsR: number;
      }
    | {
        kind: 'TIP';
        startClientX: number;
        startClientY: number;
        startTipZ: number;
        startTipR: number;
        startPanZ: number;
        startPanR: number;
      }
    | { kind: 'PAN'; startClientX: number; startClientY: number; startPanZ: number; startPanR: number }
    | null
  >(null);

  const draftTool = useMemo<IsoTool | null>(() => {
    if (!tool) return null;
    return {
      ...tool,
      shank: Math.max(6, config.shankSizeMm),
      holderGeometry: config,
    };
  }, [tool, config]);

  const geom = useMemo(() => {
    if (!draftTool) return null;
    return computeTool2DGeometry(draftTool, 1.0);
  }, [draftTool]);

  const fitCanvasToGeometry = useCallback(
    (targetTool: IsoTool, targetConfig: ResolvedHolderConfig) => {
      const g = computeTool2DGeometry(
        {
          ...targetTool,
          shank: Math.max(6, targetConfig.shankSizeMm),
          holderGeometry: targetConfig,
        },
        1.0
      );
      const pts: Vec2D[] = [
        ...g.holderPolygon,
        ...g.insertPolygon,
        ...(g.shimPolygon || []),
        { z: 0, r: 0 },
      ];
      let minZ = Infinity;
      let maxZ = -Infinity;
      let minR = Infinity;
      let maxR = -Infinity;
      for (const p of pts) {
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
        if (p.r < minR) minR = p.r;
        if (p.r > maxR) maxR = p.r;
      }
      const spanZ = Math.max(20, maxZ - minZ);
      const spanR = Math.max(20, maxR - minR);
      const nextZoom = Math.max(
        1.2,
        Math.min(18, Math.min((SVG_W * 0.74) / spanZ, (SVG_H * 0.74) / spanR))
      );
      setZoom(nextZoom);
      setPan({ z: (minZ + maxZ) * 0.5, r: (minR + maxR) * 0.5 });
    },
    []
  );

  // Initialize state whenever modal opens or tool switches
  useEffect(() => {
    if (!isOpen || !tool) return;
    const initCfg = buildInitialConfig(tool);
    setConfig(initCfg);
    setSelectedVertexIdx(null);
    fitCanvasToGeometry(tool, initCfg);
  }, [isOpen, tool, fitCanvasToGeometry]);

  const seedPolygonFromParametric = (cfg: ResolvedHolderConfig): Vec2D[] => {
    if (!tool) return [];
    const paramGeom = computeTool2DGeometry(
      {
        ...tool,
        shank: Math.max(6, cfg.shankSizeMm),
        holderGeometry: { ...cfg, mode: 'PARAMETRIC', tipOffsetZMm: 0, tipOffsetRMm: 0 },
      },
      1.0
    );
    const src = paramGeom.holderBodyPolygon || paramGeom.holderPolygon;
    return src.map((p) => ({ z: round2(p.z), r: round2(p.r) }));
  };

  const handleSwitchMode = (nextMode: 'PARAMETRIC' | 'CUSTOM_POLYGON') => {
    if (nextMode === config.mode) return;
    if (nextMode === 'CUSTOM_POLYGON') {
      const existing =
        config.customPolygon && config.customPolygon.length >= 3
          ? config.customPolygon
          : seedPolygonFromParametric(config);
      setConfig((prev) => ({
        ...prev,
        mode: 'CUSTOM_POLYGON',
        customPolygon: existing,
      }));
      setSelectedVertexIdx(0);
    } else {
      setConfig((prev) => ({
        ...prev,
        mode: 'PARAMETRIC',
      }));
      setSelectedVertexIdx(null);
    }
  };

  const handleReseedFromIso = () => {
    const seeded = seedPolygonFromParametric(config);
    setConfig((prev) => ({
      ...prev,
      mode: 'CUSTOM_POLYGON',
      customPolygon: seeded,
    }));
    setSelectedVertexIdx(0);
    if (tool) {
      fitCanvasToGeometry(tool, { ...config, mode: 'CUSTOM_POLYGON', customPolygon: seeded });
    }
  };

  const handleResetToStandard = () => {
    if (!tool) return;
    const defs = getDefaultHolderGeometryParams(tool);
    const resetCfg: ResolvedHolderConfig = {
      mode: 'PARAMETRIC',
      shankSizeMm: defs.shankSizeMm,
      shankLengthMm: defs.shankLengthMm,
      holderThicknessMm: defs.holderThicknessMm,
      neckReachMm: defs.neckReachMm,
      axialOffsetZMm: 0,
      radialOffsetRMm: 0,
      insertOffsetZMm: 0,
      insertOffsetRMm: 0,
      extraInsertOffsets: [],
      tipOffsetZMm: 0,
      tipOffsetRMm: 0,
      customPolygon: undefined,
    };
    setConfig(resetCfg);
    setSelectedVertexIdx(null);
    setActiveDragKind('NONE');
    fitCanvasToGeometry(tool, resetCfg);
  };

  // World <-> SVG Screen helpers
  const worldToScreen = useCallback(
    (z: number, r: number) => ({
      x: SVG_W * 0.5 + (z - pan.z) * zoom,
      y: SVG_H * 0.5 - (r - pan.r) * zoom,
    }),
    [pan, zoom]
  );

  const clientToWorldRaw = useCallback(
    (clientX: number, clientY: number): Vec2D => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return { z: 0, r: 0 };
      const sx = ((clientX - rect.left) / rect.width) * SVG_W;
      const sy = ((clientY - rect.top) / rect.height) * SVG_H;
      return {
        z: pan.z + (sx - SVG_W * 0.5) / zoom,
        r: pan.r - (sy - SVG_H * 0.5) / zoom,
      };
    },
    [pan, zoom]
  );

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Vec2D => {
      const raw = clientToWorldRaw(clientX, clientY);
      let z = raw.z;
      let r = raw.r;
      if (snapMm > 0) {
        z = Math.round(z / snapMm) * snapMm;
        r = Math.round(r / snapMm) * snapMm;
      }
      return { z: round2(z), r: round2(r) };
    },
    [clientToWorldRaw, snapMm]
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleMouseMove = (e: MouseEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      if (ds.kind === 'PAN') {
        const rect = svgRef.current?.getBoundingClientRect();
        const scaleX = rect && rect.width > 0 ? SVG_W / rect.width : 1;
        const scaleY = rect && rect.height > 0 ? SVG_H / rect.height : 1;
        const dz = ((e.clientX - ds.startClientX) * scaleX) / zoom;
        const dr = ((e.clientY - ds.startClientY) * scaleY) / zoom;
        setPan({ z: ds.startPanZ - dz, r: ds.startPanR + dr });
        return;
      }
      if (ds.kind === 'VERTEX') {
        const w = clientToWorld(e.clientX, e.clientY);
        setConfig((prev) => {
          const pts = prev.customPolygon ? [...prev.customPolygon] : [];
          if (ds.idx < 0 || ds.idx >= pts.length) return prev;
          pts[ds.idx] = {
            z: round2(w.z + ds.tipZ),
            r: round2(w.r + ds.tipR),
          };
          return { ...prev, customPolygon: pts };
        });
        return;
      }
      if (ds.kind === 'INSERT') {
        const w = clientToWorldRaw(e.clientX, e.clientY);
        let nextZ = ds.startInsZ + (w.z - ds.startWorldZ);
        let nextR = ds.startInsR + (w.r - ds.startWorldR);
        if (snapMm > 0) {
          nextZ = Math.round(nextZ / snapMm) * snapMm;
          nextR = Math.round(nextR / snapMm) * snapMm;
        }
        setConfig((prev) => ({
          ...prev,
          insertOffsetZMm: round2(Math.max(-80, Math.min(80, nextZ))),
          insertOffsetRMm: round2(Math.max(-60, Math.min(60, nextR))),
        }));
        return;
      }
      if (ds.kind === 'EXTRA_INSERT') {
        const w = clientToWorldRaw(e.clientX, e.clientY);
        let nextZ = ds.startInsZ + (w.z - ds.startWorldZ);
        let nextR = ds.startInsR + (w.r - ds.startWorldR);
        if (snapMm > 0) {
          nextZ = Math.round(nextZ / snapMm) * snapMm;
          nextR = Math.round(nextR / snapMm) * snapMm;
        }
        setConfig((prev) => {
          const nextArr = [...prev.extraInsertOffsets];
          while (nextArr.length <= ds.idx) nextArr.push({ z: 0, r: 0 });
          nextArr[ds.idx] = {
            z: round2(Math.max(-80, Math.min(80, nextZ))),
            r: round2(Math.max(-60, Math.min(60, nextR))),
          };
          return { ...prev, extraInsertOffsets: nextArr };
        });
        return;
      }
      if (ds.kind === 'TIP') {
        const rect = svgRef.current?.getBoundingClientRect();
        const scaleX = rect && rect.width > 0 ? SVG_W / rect.width : 1;
        const scaleY = rect && rect.height > 0 ? SVG_H / rect.height : 1;
        const rawDz = ((e.clientX - ds.startClientX) * scaleX) / zoom;
        const rawDr = -((e.clientY - ds.startClientY) * scaleY) / zoom;
        let nextTipZ = Math.max(-80, Math.min(80, ds.startTipZ + rawDz));
        let nextTipR = Math.max(-60, Math.min(60, ds.startTipR + rawDr));
        if (snapMm > 0) {
          nextTipZ = Math.round(nextTipZ / snapMm) * snapMm;
          nextTipR = Math.round(nextTipR / snapMm) * snapMm;
        }
        nextTipZ = round2(nextTipZ);
        nextTipR = round2(nextTipR);
        const appliedDz = nextTipZ - ds.startTipZ;
        const appliedDr = nextTipR - ds.startTipR;
        // Compensate pan by -appliedDelta so tool & inserts remain stationary on screen while TIP crosshair moves under cursor
        setPan({ z: ds.startPanZ - appliedDz, r: ds.startPanR - appliedDr });
        setConfig((prev) => ({
          ...prev,
          tipOffsetZMm: nextTipZ,
          tipOffsetRMm: nextTipR,
        }));
      }
    };
    const handleMouseUp = () => {
      dragStateRef.current = null;
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isOpen, zoom, snapMm, clientToWorld, clientToWorldRaw]);

  const handleWheelZoom = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const sx = ((e.clientX - rect.left) / rect.width) * SVG_W;
    const sy = ((e.clientY - rect.top) / rect.height) * SVG_H;
    const worldZBefore = pan.z + (sx - SVG_W * 0.5) / zoom;
    const worldRBefore = pan.r - (sy - SVG_H * 0.5) / zoom;
    const nextZoom = Math.max(0.8, Math.min(300, zoom * factor));
    setZoom(nextZoom);
    setPan({
      z: worldZBefore - (sx - SVG_W * 0.5) / nextZoom,
      r: worldRBefore + (sy - SVG_H * 0.5) / nextZoom,
    });
  };

  const handleInsertVertexAtEdge = (edgeIdx: number) => {
    const pts = config.customPolygon || [];
    if (pts.length < 3) return;
    const nextIdx = (edgeIdx + 1) % pts.length;
    const mid: Vec2D = {
      z: round2((pts[edgeIdx].z + pts[nextIdx].z) * 0.5),
      r: round2((pts[edgeIdx].r + pts[nextIdx].r) * 0.5),
    };
    const nextPts = [...pts.slice(0, edgeIdx + 1), mid, ...pts.slice(edgeIdx + 1)];
    setConfig((prev) => ({ ...prev, customPolygon: nextPts }));
    setSelectedVertexIdx(edgeIdx + 1);
  };

  const handleDeleteVertex = (idx: number) => {
    const pts = config.customPolygon || [];
    if (pts.length <= 3) return;
    const nextPts = pts.filter((_, i) => i !== idx);
    setConfig((prev) => ({ ...prev, customPolygon: nextPts }));
    setSelectedVertexIdx((prevSel) => {
      if (prevSel === null) return null;
      if (prevSel === idx) return Math.min(idx, nextPts.length - 1);
      if (prevSel > idx) return prevSel - 1;
      return prevSel;
    });
  };

  const handleUpdateVertex = (idx: number, patch: Partial<Vec2D>) => {
    setConfig((prev) => {
      const pts = prev.customPolygon ? [...prev.customPolygon] : [];
      if (idx < 0 || idx >= pts.length) return prev;
      pts[idx] = {
        z: patch.z !== undefined ? round2(patch.z) : pts[idx].z,
        r: patch.r !== undefined ? round2(patch.r) : pts[idx].r,
      };
      return { ...prev, customPolygon: pts };
    });
  };

  // Compute collision-critical metrics matching camEngine.ts
  const metrics = useMemo(() => {
    if (!geom) return { minZ: 0, maxZ: 0, maxRDrop: 0, minR: 0, maxR: 0 };
    const pts = [...geom.holderPolygon, ...geom.insertPolygon];
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minR = Infinity;
    let maxR = -Infinity;
    for (const p of pts) {
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      if (p.r < minR) minR = p.r;
      if (p.r > maxR) maxR = p.r;
    }
    const maxRDrop = Math.max(0, ...pts.map((p) => -p.r));
    return { minZ, maxZ, maxRDrop, minR, maxR };
  }, [geom]);

  // Quick Tool Tip preset positions (in assembly coordinates so they track repositioned inserts cleanly)
  const tipPresets = useMemo(() => {
    if (!tool) return [];
    const asmGeom = computeTool2DGeometry(
      {
        ...tool,
        shank: Math.max(6, config.shankSizeMm),
        holderGeometry: { ...config, tipOffsetZMm: 0, tipOffsetRMm: 0 },
      },
      1.0
    );
    const poly = asmGeom.insertPolygon;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minR = Infinity;
    let maxR = -Infinity;
    let odPt = poly[0] || { z: 0, r: 0 };
    for (const p of poly) {
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      if (p.r < minR) minR = p.r;
      if (p.r > maxR) {
        maxR = p.r;
        odPt = p;
      }
    }
    const centerPt = asmGeom.screwCenter || {
      z: (minZ + maxZ) * 0.5,
      r: (minR + maxR) * 0.5,
    };
    const insDz = config.insertOffsetZMm;
    const insDr = config.insertOffsetRMm;
    const isUDrillLocal =
      tool.drillType === 'U_DRILL' || (tool.category === 'DRILL' && tool.shape === 'W');

    const presets: Array<{ label: string; z: number; r: number }> = [
      { label: 'ISO Origin (0,0)', z: 0, r: 0 },
    ];

    if (tool.category === 'FACE_GROOVE') {
      presets.push(
        { label: 'Inner Edge', z: round2(minZ), r: round2(minR) },
        { label: 'Groove Center', z: round2(minZ), r: round2((minR + maxR) * 0.5) },
        { label: 'Outer Edge', z: round2(minZ), r: round2(maxR) }
      );
    } else if (tool.category === 'GROOVE' || (tool.category !== 'ID_BORE' && tool.shape === 'G')) {
      presets.push(
        { label: 'Left Corner', z: round2(minZ), r: round2(minR) },
        { label: 'Center Edge', z: round2((minZ + maxZ) * 0.5), r: round2(minR) },
        { label: 'Right Corner', z: round2(maxZ), r: round2(minR) }
      );
    } else if (tool.category === 'ID_BORE' && tool.shape === 'G') {
      presets.push(
        { label: 'Left Corner', z: round2(minZ), r: round2(maxR) },
        { label: 'Center Edge', z: round2((minZ + maxZ) * 0.5), r: round2(maxR) },
        { label: 'Right Corner', z: round2(maxZ), r: round2(maxR) }
      );
    } else if (isUDrillLocal) {
      presets.push(
        { label: 'Peripheral OD', z: round2(odPt.z), r: round2(odPt.r) },
        { label: 'Periph Screw', z: round2(centerPt.z), r: round2(centerPt.r) }
      );
    } else {
      if (Math.abs(insDz) >= 0.01 || Math.abs(insDr) >= 0.01) {
        presets.push({ label: 'Moved Nose', z: round2(insDz), r: round2(insDr) });
      }
      presets.push({ label: 'Insert Center', z: round2(centerPt.z), r: round2(centerPt.r) });
    }
    return presets;
  }, [tool, config]);

  const handleSave = () => {
    if (!tool) return;
    const defs = getDefaultHolderGeometryParams(tool);
    const hasExtraOffsets = config.extraInsertOffsets.some(
      (o) => Math.abs(o.z) >= 0.01 || Math.abs(o.r) >= 0.01
    );
    const isDefaultParametric =
      config.mode === 'PARAMETRIC' &&
      Math.abs(config.shankSizeMm - defs.shankSizeMm) < 0.01 &&
      Math.abs(config.shankLengthMm - defs.shankLengthMm) < 0.01 &&
      Math.abs(config.holderThicknessMm - defs.holderThicknessMm) < 0.01 &&
      Math.abs(config.neckReachMm - defs.neckReachMm) < 0.01 &&
      Math.abs(config.axialOffsetZMm) < 0.01 &&
      Math.abs(config.radialOffsetRMm) < 0.01 &&
      Math.abs(config.insertOffsetZMm) < 0.01 &&
      Math.abs(config.insertOffsetRMm) < 0.01 &&
      Math.abs(config.tipOffsetZMm) < 0.01 &&
      Math.abs(config.tipOffsetRMm) < 0.01 &&
      !hasExtraOffsets;

    const finalConfig: ToolHolderGeometryConfig | undefined = isDefaultParametric
      ? undefined
      : {
          mode: config.mode,
          shankSizeMm: round2(config.shankSizeMm),
          shankLengthMm: round2(config.shankLengthMm),
          holderThicknessMm: round2(config.holderThicknessMm),
          neckReachMm: round2(config.neckReachMm),
          axialOffsetZMm: round2(config.axialOffsetZMm),
          radialOffsetRMm: round2(config.radialOffsetRMm),
          insertOffsetZMm: round2(config.insertOffsetZMm),
          insertOffsetRMm: round2(config.insertOffsetRMm),
          extraInsertOffsets: hasExtraOffsets
            ? config.extraInsertOffsets.map((o) => ({ z: round2(o.z), r: round2(o.r) }))
            : undefined,
          tipOffsetZMm: round2(config.tipOffsetZMm),
          tipOffsetRMm: round2(config.tipOffsetRMm),
          customPolygon:
            config.mode === 'CUSTOM_POLYGON' && config.customPolygon
              ? config.customPolygon.map((pt) => ({ z: round2(pt.z), r: round2(pt.r) }))
              : undefined,
        };
    onSave(tool.id, round2(Math.max(6, config.shankSizeMm)), finalConfig);
    onClose();
  };

  if (!isOpen || !tool || !geom) return null;

  const isInternal = tool.category === 'ID_BORE';
  const isDrill = tool.category === 'DRILL' || tool.shape === 'DR';
  const isUDrill =
    tool.drillType === 'U_DRILL' || (tool.category === 'DRILL' && tool.shape === 'W');
  const customPts = config.customPolygon || [];
  const defs = getDefaultHolderGeometryParams(tool);

  const toPolyPointsAttr = (pts: Vec2D[]) =>
    pts
      .map((p) => {
        const s = worldToScreen(p.z, p.r);
        return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
      })
      .join(' ');

  const originScreen = worldToScreen(0, 0);
  const gridStepMm = zoom >= 7 ? 5 : zoom >= 3 ? 10 : 20;
  const minWorldZ = pan.z - (SVG_W * 0.5) / zoom;
  const maxWorldZ = pan.z + (SVG_W * 0.5) / zoom;
  const minWorldR = pan.r - (SVG_H * 0.5) / zoom;
  const maxWorldR = pan.r + (SVG_H * 0.5) / zoom;

  const zLines: number[] = [];
  for (
    let z = Math.floor(minWorldZ / gridStepMm) * gridStepMm;
    z <= maxWorldZ;
    z += gridStepMm
  ) {
    zLines.push(z);
  }
  const rLines: number[] = [];
  for (
    let r = Math.floor(minWorldR / gridStepMm) * gridStepMm;
    r <= maxWorldR;
    r += gridStepMm
  ) {
    rLines.push(r);
  }

  const insertFill =
    tool.grade === 'H13A' ? '#d4d4d8' : tool.grade === 'CBN7015' ? '#38bdf8' : '#eab308';

  const defsForLabel =
    tool.category === 'ID_BORE'
      ? 'Boring Bar Diameter / Height'
      : tool.category === 'DRILL'
      ? 'Collet Nut Ø Equivalent'
      : tool.category === 'FACE_GROOVE'
      ? 'Shank Radial Width'
      : 'Shank Width / Size';

  const lengthLabel =
    tool.category === 'ID_BORE'
      ? 'Overall Bar Reach Length'
      : tool.category === 'DRILL'
      ? 'Collet / Chuck Body Length'
      : tool.category === 'FACE_GROOVE'
      ? 'Rear Shank Length (Z)'
      : 'Overall Shank Height (R)';

  const neckLabel =
    tool.category === 'DRILL'
      ? 'Collet Nut Nose Length'
      : tool.category === 'ID_BORE'
      ? 'Reduced Head Neck Reach'
      : 'Blade / Neck Relief Reach';

  return (
    <div className="fixed inset-0 z-50 bg-black/45 dark:bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-6xl h-[88vh] bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="px-4 py-3 border-b border-tc-b2 bg-tc-s2 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-tc-fg1">
                Tool & Insert Geometry Editor
              </h3>
              <span className="text-xs font-mono text-tc-amber">
                T{String(tool.station).padStart(2, '0')} · {tool.holder}
              </span>
              <span className="text-xs font-mono text-tc-fg5">{tool.category}</span>
            </div>
            <p className="text-[11px] text-tc-fg4 mt-0.5">
              Drag inserts to reposition them (shape-locked), drag the green TIP datum to set the cutting origin, or customize the holder envelope. Syncs live to 3D, 2D, and collision checks.
            </p>
            <p className="text-[11px] text-tc-amber mt-0.5">
              Geometry is schematic, not a manufacturer model. Verify insert dimensions, holder fit, and all clearances against the actual tooling.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetToStandard}
              className="px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs font-mono text-tc-fg3 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title={`Restore approximate defaults (Shank ${formatDisplayLen(defs.shankSizeMm, units)}${uLen}, L ${formatDisplayLen(defs.shankLengthMm, units)}${uLen})`}
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset to Defaults
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
              aria-label="Close Tool & Insert Geometry Editor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode & Telemetry Bar */}
        <div className="px-4 py-2 border-b border-tc-b2 bg-tc-s1 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleSwitchMode('PARAMETRIC')}
              className={`px-3 py-1 text-xs font-mono rounded-sm border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                config.mode === 'PARAMETRIC'
                  ? 'bg-[#f59e0b] text-[#141517] border-tc-amber font-semibold'
                  : 'bg-tc-s4 text-tc-fg4 border-tc-b2 hover:text-tc-fg1'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" /> Parametric Dimensions
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('CUSTOM_POLYGON')}
              className={`px-3 py-1 text-xs font-mono rounded-sm border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                config.mode === 'CUSTOM_POLYGON'
                  ? 'bg-[#38bdf8] text-[#141517] border-tc-sky font-semibold'
                  : 'bg-tc-s4 text-tc-fg4 border-tc-b2 hover:text-tc-fg1'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" /> Custom 2D Polygon
            </button>
          </div>

          {/* Quiet tabular telemetry */}
          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono tabular-nums text-tc-fg4">
            <span>
              Tip Datum: <strong className="text-tc-emerald-hi">({formatDisplayLen(config.tipOffsetZMm, units)}, {formatDisplayLen(config.tipOffsetRMm, units)}){uLen}</strong>
            </span>
            <span>
              Min Z: <strong className="text-tc-fg2">{formatDisplayLen(metrics.minZ, units)}{uLen}</strong>
            </span>
            <span>
              Max R Drop: <strong className="text-tc-fg2">{formatDisplayLen(metrics.maxRDrop, units)}{uLen}</strong>
            </span>
            <span>
              Vertices: <strong className="text-tc-fg2">{geom.holderPolygon.length}</strong>
            </span>
          </div>
        </div>

        {/* Main Workspace: Interactive 2D CAD Canvas (Left) + Controls (Right) */}
        <div className="flex-1 grid grid-cols-12 overflow-hidden">
          {/* Left: Interactive 2D Tool Profile Viewport */}
          <div className="col-span-7 bg-tc-s0 border-r border-tc-b2 flex flex-col overflow-hidden">
            {/* Canvas Toolbar */}
            <div className="px-3 py-1.5 border-b border-tc-b1 bg-tc-s2 flex items-center justify-between gap-2 text-[11px] font-mono">
              <div className="flex items-center gap-3 text-tc-fg4">
                <span className="flex items-center gap-1">
                  <Move className="w-3 h-3 text-tc-fg5" /> Drag insert or green TIP · Drag bg to pan
                </span>
                {config.mode === 'CUSTOM_POLYGON' && (
                  <span className="text-tc-sky">Drag vertices · + splits edge</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1">
                  <span className="text-tc-fg5">Snap:</span>
                  {(units === 'INCH' ? [0, 0.635, 1.27, 2.54] : [0, 0.5, 1, 2]).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSnapMm(val)}
                      className={`px-1.5 py-0.5 rounded-sm border cursor-pointer ${
                        snapMm === val
                          ? 'bg-tc-s6b border-tc-sky text-tc-sky'
                          : 'bg-tc-s4 border-tc-b2 text-tc-fg4 hover:text-tc-fg1'
                      }`}
                    >
                      {val === 0 ? 'Off' : `${toDisplayLen(val, units)}${uLen}`}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => fitCanvasToGeometry(tool, config)}
                  className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-fg3 flex items-center gap-1 cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" /> Fit
                </button>
              </div>
            </div>

            {/* SVG CAD Viewport */}
            <div className="flex-1 relative overflow-hidden">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className="w-full h-full block select-none cursor-grab active:cursor-grabbing"
                onWheel={handleWheelZoom}
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget || (e.target as SVGElement).dataset.bg === '1') {
                    dragStateRef.current = {
                      kind: 'PAN',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      startPanZ: pan.z,
                      startPanR: pan.r,
                    };
                  }
                }}
              >
                <rect x="0" y="0" width={SVG_W} height={SVG_H} fill={isLight ? '#d8dde5' : '#111215'} data-bg="1" />

                {/* Minor / Major Grid */}
                {zLines.map((z) => {
                  const sx = worldToScreen(z, 0).x;
                  const isZero = Math.abs(z) < 1e-4;
                  return (
                    <line
                      key={`zg_${z}`}
                      x1={sx}
                      y1={0}
                      x2={sx}
                      y2={SVG_H}
                      stroke={isZero ? (isLight ? '#7a8496' : '#3b3f4a') : isLight ? '#c4cbd7' : '#1b1d22'}
                      strokeWidth={isZero ? 1.2 : 1}
                      strokeDasharray={isZero ? '4 3' : undefined}
                      data-bg="1"
                    />
                  );
                })}
                {rLines.map((r) => {
                  const sy = worldToScreen(0, r).y;
                  const isZero = Math.abs(r) < 1e-4;
                  return (
                    <line
                      key={`rg_${r}`}
                      x1={0}
                      y1={sy}
                      x2={SVG_W}
                      y2={sy}
                      stroke={isZero ? (isLight ? '#7a8496' : '#3b3f4a') : isLight ? '#c4cbd7' : '#1b1d22'}
                      strokeWidth={isZero ? 1.2 : 1}
                      strokeDasharray={isZero ? '4 3' : undefined}
                      data-bg="1"
                    />
                  );
                })}

                {/* Workpiece Reference Envelope */}
                {!isDrill &&
                  (isInternal ? (
                    <rect
                      x={0}
                      y={0}
                      width={SVG_W}
                      height={Math.max(0, originScreen.y)}
                      fill={isLight ? '#aeb6c4' : '#23262e'}
                      fillOpacity="0.28"
                      data-bg="1"
                    />
                  ) : (
                    <rect
                      x={0}
                      y={Math.min(SVG_H, Math.max(0, originScreen.y))}
                      width={SVG_W}
                      height={Math.max(0, SVG_H - Math.min(SVG_H, originScreen.y))}
                      fill={isLight ? '#aeb6c4' : '#23262e'}
                      fillOpacity="0.28"
                      data-bg="1"
                    />
                  ))}

                {/* Holder Body Polygon */}
                <polygon
                  points={toPolyPointsAttr(geom.holderPolygon)}
                  fill="#2b2d33"
                  fillOpacity="0.88"
                  stroke={config.mode === 'CUSTOM_POLYGON' ? '#38bdf8' : '#8e929c'}
                  strokeWidth={config.mode === 'CUSTOM_POLYGON' ? 1.8 : 1.5}
                  strokeLinejoin="round"
                  data-bg="1"
                />

                {/* Carbide Shim (Reference) */}
                {geom.shimPolygon && (
                  <polygon
                    points={toPolyPointsAttr(geom.shimPolygon)}
                    fill="#18191c"
                    stroke="#52555e"
                    strokeWidth="1"
                    pointerEvents="none"
                  />
                )}

                {/* Indexable Carbide Insert(s) (Shape-Locked, Repositionable) */}
                <polygon
                  points={toPolyPointsAttr(geom.insertPolygon)}
                  fill={insertFill}
                  fillOpacity={activeDragKind === 'INSERT' ? '1' : '0.92'}
                  stroke={activeDragKind === 'INSERT' ? '#ffffff' : '#fef08a'}
                  strokeWidth={activeDragKind === 'INSERT' ? '2' : '1.4'}
                  strokeLinejoin="round"
                  className="cursor-move"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    const w = clientToWorldRaw(e.clientX, e.clientY);
                    setActiveDragKind('INSERT');
                    dragStateRef.current = {
                      kind: 'INSERT',
                      startWorldZ: w.z,
                      startWorldR: w.r,
                      startInsZ: config.insertOffsetZMm,
                      startInsR: config.insertOffsetRMm,
                    };
                  }}
                />
                {geom.extraInsertPolygons?.map((poly, idx) => {
                  const isSelExtra = activeDragKind === 'EXTRA_INSERT' && activeExtraIdx === idx;
                  const curOff = config.extraInsertOffsets[idx] || { z: 0, r: 0 };
                  return (
                    <polygon
                      key={idx}
                      points={toPolyPointsAttr(poly)}
                      fill={insertFill}
                      fillOpacity={isSelExtra ? '1' : '0.92'}
                      stroke={isSelExtra ? '#ffffff' : '#fef08a'}
                      strokeWidth={isSelExtra ? '2' : '1.3'}
                      strokeLinejoin="round"
                      className="cursor-move"
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        const w = clientToWorldRaw(e.clientX, e.clientY);
                        setActiveDragKind('EXTRA_INSERT');
                        setActiveExtraIdx(idx);
                        dragStateRef.current = {
                          kind: 'EXTRA_INSERT',
                          idx,
                          startWorldZ: w.z,
                          startWorldR: w.r,
                          startInsZ: curOff.z,
                          startInsR: curOff.r,
                        };
                      }}
                    />
                  );
                })}

                {/* Locking Screw(s) */}
                {geom.screwCenter && geom.screwRadius && (
                  <g pointerEvents="none">
                    <circle
                      cx={worldToScreen(geom.screwCenter.z, geom.screwCenter.r).x}
                      cy={worldToScreen(geom.screwCenter.z, geom.screwCenter.r).y}
                      r={Math.max(2.5, geom.screwRadius * zoom)}
                      fill="#18191c"
                      stroke="#a1a1aa"
                      strokeWidth="1"
                    />
                  </g>
                )}
                {geom.screwRadius &&
                  geom.extraScrewCenters?.map((sc, idx) => (
                    <g key={`es_${idx}`} pointerEvents="none">
                      <circle
                        cx={worldToScreen(sc.z, sc.r).x}
                        cy={worldToScreen(sc.z, sc.r).y}
                        r={Math.max(2.5, geom.screwRadius! * zoom)}
                        fill="#18191c"
                        stroke="#a1a1aa"
                        strokeWidth="1"
                      />
                    </g>
                  ))}

                {/* Custom Polygon Vertex & Edge Midpoint Handles */}
                {config.mode === 'CUSTOM_POLYGON' &&
                  customPts.map((pt, idx) => {
                    const datumPt = {
                      z: pt.z - config.tipOffsetZMm,
                      r: pt.r - config.tipOffsetRMm,
                    };
                    const nextPt = customPts[(idx + 1) % customPts.length];
                    const midScreen = worldToScreen(
                      (pt.z + nextPt.z) * 0.5 - config.tipOffsetZMm,
                      (pt.r + nextPt.r) * 0.5 - config.tipOffsetRMm
                    );
                    const s = worldToScreen(datumPt.z, datumPt.r);
                    const isSel = selectedVertexIdx === idx;
                    return (
                      <g key={`v_${idx}`}>
                        {/* Midpoint insert handle */}
                        <g
                          className="cursor-pointer opacity-70 hover:opacity-100"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleInsertVertexAtEdge(idx);
                          }}
                        >
                          <circle
                            cx={midScreen.x}
                            cy={midScreen.y}
                            r={5}
                            fill={isLight ? '#eaedf2' : '#16171a'}
                            stroke={isLight ? '#646e80' : '#52555e'}
                            strokeWidth="1"
                          />
                          <line
                            x1={midScreen.x - 2.5}
                            y1={midScreen.y}
                            x2={midScreen.x + 2.5}
                            y2={midScreen.y}
                            stroke={isLight ? '#343b47' : '#a1a1aa'}
                            strokeWidth="1"
                          />
                          <line
                            x1={midScreen.x}
                            y1={midScreen.y - 2.5}
                            x2={midScreen.x}
                            y2={midScreen.y + 2.5}
                            stroke={isLight ? '#343b47' : '#a1a1aa'}
                            strokeWidth="1"
                          />
                        </g>

                        {/* Draggable vertex */}
                        <circle
                          cx={s.x}
                          cy={s.y}
                          r={isSel ? 6.5 : 5}
                          fill={isSel ? '#f59e0b' : '#38bdf8'}
                          stroke={isLight ? '#eaedf2' : '#111215'}
                          strokeWidth="1.5"
                          className="cursor-move"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            setSelectedVertexIdx(idx);
                            dragStateRef.current = {
                              kind: 'VERTEX',
                              idx,
                              tipZ: config.tipOffsetZMm,
                              tipR: config.tipOffsetRMm,
                            };
                          }}
                        />
                        {isSel && (
                          <text
                            x={s.x + 9}
                            y={s.y - 8}
                            fill={isLight ? '#b45309' : '#f59e0b'}
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            #{idx + 1} ({formatDisplayLen(datumPt.z, units)}, {formatDisplayLen(datumPt.r, units)})
                          </text>
                        )}
                      </g>
                    );
                  })}

                {/* Interactive Cutting Tip Datum Handle TIP (0, 0) */}
                <g
                  className="cursor-crosshair"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setActiveDragKind('TIP');
                    dragStateRef.current = {
                      kind: 'TIP',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      startTipZ: config.tipOffsetZMm,
                      startTipR: config.tipOffsetRMm,
                      startPanZ: pan.z,
                      startPanR: pan.r,
                    };
                  }}
                >
                  <circle cx={originScreen.x} cy={originScreen.y} r={13} fill="transparent" />
                  <line
                    x1={originScreen.x - 10}
                    y1={originScreen.y}
                    x2={originScreen.x + 10}
                    y2={originScreen.y}
                    stroke={isLight ? '#15803d' : '#4ade80'}
                    strokeWidth="1.2"
                  />
                  <line
                    x1={originScreen.x}
                    y1={originScreen.y - 10}
                    x2={originScreen.x}
                    y2={originScreen.y + 10}
                    stroke={isLight ? '#15803d' : '#4ade80'}
                    strokeWidth="1.2"
                  />
                  <circle
                    cx={originScreen.x}
                    cy={originScreen.y}
                    r={activeDragKind === 'TIP' ? 6 : 4.8}
                    fill="#22c55e"
                    stroke="#ffffff"
                    strokeWidth="1.4"
                  />
                  <text
                    x={originScreen.x + 11}
                    y={originScreen.y + 14}
                    fill={isLight ? '#15803d' : '#4ade80'}
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    TIP (0, 0)
                  </text>
                </g>
              </svg>

              {/* Axis Legend Overlay */}
              <div className="pointer-events-none absolute bottom-2 left-3 text-[10px] font-mono text-tc-fg5 flex items-center gap-3">
                <span>-Z ← Spindle / Chuck</span>
                <span>+Z → Turret</span>
                <span>{isInternal ? '+R ↑ Bore Wall' : '+R ↑ Holder Body'}</span>
              </div>
            </div>
          </div>

          {/* Right: Insert Position, Tool Tip Datum, & Holder Controls */}
          <div className="col-span-5 bg-tc-s3 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* 1. Insert Reposition (Shape Locked) */}
              <div className="bg-tc-s1 border border-tc-b1 rounded-sm p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-tc-b1 pb-1.5">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-tc-amber flex items-center gap-1.5">
                    <Move className="w-3.5 h-3.5" />
                    {isUDrill ? 'W-Insert Positions (Shape Locked)' : 'Insert Position (Shape Locked)'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        insertOffsetZMm: 0,
                        insertOffsetRMm: 0,
                        extraInsertOffsets: [],
                      }))
                    }
                    className="px-1.5 py-0.5 bg-tc-s4 hover:bg-tc-s6 border border-tc-b2 rounded-sm text-[10px] font-mono text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
                  >
                    Zero Inserts
                  </button>
                </div>

                <div>
                  {isUDrill && (
                    <div className="text-[10px] font-mono text-tc-fg4 mb-1">
                      Peripheral W-Insert Offset
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-mono text-tc-fg5 mb-0.5">
                        Insert ΔZ ({uLen})
                      </label>
                      <NumericInput
                        value={config.insertOffsetZMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            insertOffsetZMm: Math.max(-80, Math.min(80, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-tc-fg5 mb-0.5">
                        Insert ΔR ({uLen})
                      </label>
                      <NumericInput
                        value={config.insertOffsetRMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            insertOffsetRMm: Math.max(-60, Math.min(60, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                  </div>
                </div>

                {geom.extraInsertPolygons?.map((_, idx) => {
                  const off = config.extraInsertOffsets[idx] || { z: 0, r: 0 };
                  return (
                    <div key={`ex_ctrl_${idx}`} className="pt-1.5 border-t border-tc-b1">
                      <div className="text-[10px] font-mono text-tc-fg4 mb-1">
                        {isUDrill ? 'Central W-Insert Offset' : `Secondary Insert #${idx + 2}`}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-mono text-tc-fg5 mb-0.5">
                            Center ΔZ ({uLen})
                          </label>
                          <NumericInput
                            value={off.z}
                            scale={lenScale}
                            onChangeValue={(val) =>
                              setConfig((prev) => {
                                const nextArr = [...prev.extraInsertOffsets];
                                while (nextArr.length <= idx) nextArr.push({ z: 0, r: 0 });
                                nextArr[idx] = {
                                  ...nextArr[idx],
                                  z: Math.max(-80, Math.min(80, val)),
                                };
                                return { ...prev, extraInsertOffsets: nextArr };
                              })
                            }
                            className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-tc-fg5 mb-0.5">
                            Center ΔR ({uLen})
                          </label>
                          <NumericInput
                            value={off.r}
                            scale={lenScale}
                            onChangeValue={(val) =>
                              setConfig((prev) => {
                                const nextArr = [...prev.extraInsertOffsets];
                                while (nextArr.length <= idx) nextArr.push({ z: 0, r: 0 });
                                nextArr[idx] = {
                                  ...nextArr[idx],
                                  r: Math.max(-60, Math.min(60, val)),
                                };
                                return { ...prev, extraInsertOffsets: nextArr };
                              })
                            }
                            className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 2. Tool Tip Datum Position */}
              <div className="bg-tc-s1 border border-tc-b1 rounded-sm p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-tc-b1 pb-1.5">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-tc-emerald-hi flex items-center gap-1.5">
                    <Crosshair className="w-3.5 h-3.5" /> Tool Tip Position (Datum 0, 0)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        tipOffsetZMm: 0,
                        tipOffsetRMm: 0,
                      }))
                    }
                    className="px-1.5 py-0.5 bg-tc-s4 hover:bg-tc-s6 border border-tc-b2 rounded-sm text-[10px] font-mono text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
                  >
                    Reset (0, 0)
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono text-tc-fg5 mb-0.5">
                      Tip Z ({uLen})
                    </label>
                    <NumericInput
                      value={config.tipOffsetZMm}
                      scale={lenScale}
                      onChangeValue={(val) =>
                        setConfig((prev) => ({
                          ...prev,
                          tipOffsetZMm: Math.max(-80, Math.min(80, val)),
                        }))
                      }
                      className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-tc-fg5 mb-0.5">
                      Tip R ({uLen})
                    </label>
                    <NumericInput
                      value={config.tipOffsetRMm}
                      scale={lenScale}
                      onChangeValue={(val) =>
                        setConfig((prev) => ({
                          ...prev,
                          tipOffsetRMm: Math.max(-60, Math.min(60, val)),
                        }))
                      }
                      className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                </div>

                {tipPresets.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {tipPresets.map((preset) => {
                      const isActive =
                        Math.abs(config.tipOffsetZMm - preset.z) < 0.02 &&
                        Math.abs(config.tipOffsetRMm - preset.r) < 0.02;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              tipOffsetZMm: preset.z,
                              tipOffsetRMm: preset.r,
                            }))
                          }
                          className={`px-2 py-1 rounded-sm border text-[10px] font-mono cursor-pointer ${
                            isActive
                              ? 'bg-[#22c55e]/20 border-tc-emerald-hi text-tc-emerald-hi'
                              : 'bg-tc-s4 border-tc-b2 text-tc-fg3 hover:border-tc-emerald-hi/60'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {config.mode === 'PARAMETRIC' ? (
                <>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-tc-fg4 border-b border-tc-b1 pb-1.5">
                    Parametric Envelope Dimensions ({uLen})
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-mono text-tc-fg4 mb-1">
                        {defsForLabel} ({uLen})
                      </label>
                      <NumericInput
                        value={config.shankSizeMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            shankSizeMm: Math.max(5, Math.min(120, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-mono text-tc-fg4 mb-1">
                        3D Extrusion Depth ({uLen})
                      </label>
                      <NumericInput
                        value={config.holderThicknessMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            holderThicknessMm: Math.max(4, Math.min(120, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-mono text-tc-fg4 mb-1">
                        {lengthLabel} ({uLen})
                      </label>
                      <NumericInput
                        value={config.shankLengthMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            shankLengthMm: Math.max(12, Math.min(260, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-mono text-tc-fg4 mb-1">
                        {neckLabel} ({uLen})
                      </label>
                      <NumericInput
                        value={config.neckReachMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            neckReachMm: Math.max(4, Math.min(120, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-mono text-tc-fg4 mb-1">
                        Axial Offset ΔZ ({uLen})
                      </label>
                      <NumericInput
                        value={config.axialOffsetZMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            axialOffsetZMm: Math.max(-80, Math.min(80, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-mono text-tc-fg4 mb-1">
                        Radial Offset ΔR ({uLen})
                      </label>
                      <NumericInput
                        value={config.radialOffsetRMm}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          setConfig((prev) => ({
                            ...prev,
                            radialOffsetRMm: Math.max(-60, Math.min(60, val)),
                          }))
                        }
                        className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                  </div>

                  {/* Quick Sliders */}
                  <div className="bg-tc-s1 border border-tc-b1 rounded-sm p-3 space-y-2.5">
                    <div className="text-[10px] font-mono uppercase text-tc-fg5">
                      Live Envelope Tuning
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] font-mono text-tc-fg4 mb-1">
                        <span>Shank Size</span>
                        <span className="text-tc-fg2">
                          {formatDisplayLen(config.shankSizeMm, units)}{uLen}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={64}
                        step={0.5}
                        value={config.shankSizeMm}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, shankSizeMm: Number(e.target.value) }))
                        }
                        className="w-full accent-[#f59e0b]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] font-mono text-tc-fg4 mb-1">
                        <span>Shank Length / Height</span>
                        <span className="text-tc-fg2">
                          {formatDisplayLen(config.shankLengthMm, units)}{uLen}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={16}
                        max={160}
                        step={1}
                        value={config.shankLengthMm}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            shankLengthMm: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-[#f59e0b]"
                      />
                    </div>
                  </div>

                  {/* Convert to Polygon Action */}
                  <div className="bg-tc-s1 border border-tc-b1 rounded-sm p-3 space-y-2">
                    <div className="text-xs font-medium text-tc-fg2">
                      Need relief cuts, stepped necks, or custom clearances?
                    </div>
                    <p className="text-[11px] text-tc-fg5">
                      Convert these dimensions into a custom 2D polygon to drag vertices and add relief chamfers directly on the profile.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleSwitchMode('CUSTOM_POLYGON')}
                      className="w-full px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/60 rounded-sm text-xs font-mono text-tc-sky flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <PenTool className="w-3.5 h-3.5" /> Convert Shape to Editable Polygon
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between border-b border-tc-b1 pb-1.5">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-tc-sky">
                      Custom 2D Polygon Vertices ({customPts.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleReseedFromIso}
                      className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-fg3 cursor-pointer"
                    >
                      Re-seed from ISO
                    </button>
                  </div>

                  {/* 3D Thickness in Custom Mode */}
                  <div>
                    <label className="block text-[11px] font-mono text-tc-fg4 mb-1">
                      3D Extrusion Depth ({uLen})
                    </label>
                    <NumericInput
                      value={config.holderThicknessMm}
                      scale={lenScale}
                      onChangeValue={(val) =>
                        setConfig((prev) => ({
                          ...prev,
                          holderThicknessMm: Math.max(4, Math.min(120, val)),
                        }))
                      }
                      className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-2.5 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>

                  {/* Add Vertex Action */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-tc-fg5 font-mono">
                      Coordinates relative to tip (0, 0)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const baseIdx =
                          selectedVertexIdx !== null && selectedVertexIdx < customPts.length
                            ? selectedVertexIdx
                            : 0;
                        handleInsertVertexAtEdge(baseIdx);
                      }}
                      className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-sky flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Split Selected Edge
                    </button>
                  </div>

                  {/* Coordinate Table */}
                  <div className="border border-tc-b1 rounded-sm overflow-hidden bg-tc-s1">
                    <div className="grid grid-cols-12 gap-1 px-2 py-1.5 bg-tc-s4 border-b border-tc-b1 text-[10px] font-mono uppercase text-tc-fg5">
                      <div className="col-span-2">#</div>
                      <div className="col-span-4">Z ({uLen})</div>
                      <div className="col-span-4">R ({uLen})</div>
                      <div className="col-span-2 text-right">Del</div>
                    </div>
                    <div className="max-h-[260px] overflow-y-auto divide-y divide-tc-b1">
                      {customPts.map((pt, idx) => {
                        const isSel = selectedVertexIdx === idx;
                        const datumZ = round2(pt.z - config.tipOffsetZMm);
                        const datumR = round2(pt.r - config.tipOffsetRMm);
                        return (
                          <div
                            key={idx}
                            onClick={() => setSelectedVertexIdx(idx)}
                            className={`grid grid-cols-12 gap-1 px-2 py-1 items-center text-xs font-mono ${
                              isSel ? 'bg-[#f59e0b]/10' : 'hover:bg-tc-s4h'
                            }`}
                          >
                            <div
                              className={`col-span-2 text-[11px] ${
                                isSel ? 'text-tc-amber font-bold' : 'text-tc-fg5'
                              }`}
                            >
                              P{idx + 1}
                            </div>
                            <div className="col-span-4">
                              <NumericInput
                                value={datumZ}
                                scale={lenScale}
                                onChangeValue={(val) =>
                                  handleUpdateVertex(idx, { z: val + config.tipOffsetZMm })
                                }
                                className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-1.5 py-0.5 text-[11px] font-mono text-tc-fg1"
                              />
                            </div>
                            <div className="col-span-4">
                              <NumericInput
                                value={datumR}
                                scale={lenScale}
                                onChangeValue={(val) =>
                                  handleUpdateVertex(idx, { r: val + config.tipOffsetRMm })
                                }
                                className="w-full bg-tc-s0 border border-tc-b2 rounded-sm px-1.5 py-0.5 text-[11px] font-mono text-tc-fg1"
                              />
                            </div>
                            <div className="col-span-2 flex justify-end">
                              <button
                                type="button"
                                disabled={customPts.length <= 3}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteVertex(idx);
                                }}
                                className="p-1 text-tc-fg5 hover:text-red-700 dark:hover:text-red-400 disabled:opacity-30 cursor-pointer"
                                title="Delete vertex (min 3)"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-tc-b2 bg-tc-s2 flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] font-mono text-tc-fg5">
            Syncs to: 3D Simulation · 2D Cross-Section · Collision Guard · Tool Station T{String(tool.station).padStart(2, '0')}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs font-mono text-tc-fg3 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs font-mono cursor-pointer"
            >
              Apply to Tool
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
