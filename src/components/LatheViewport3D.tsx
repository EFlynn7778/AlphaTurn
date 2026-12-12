import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Check,
  ChevronDown,
  Crosshair,
  Droplets,
  Layers,
  Link2,
  Pause,
  RotateCcw,
  RotateCw,
  Ruler,
  Square,
  Wind,
  X,
} from 'lucide-react';
import { computeWorkholdingGeometry, getWorkMaterial } from '../data/latheData';
import {
  describeRearTurretToolSetup,
  resolveRearTurretToolMounting,
} from '../data/presets';
import {
  probeWorkpieceAtZ,
  resolveProfile,
  WorkpieceProbeSample,
} from '../engine/camEngine';
import {
  CamWarning,
  IsoTool,
  ProfileVertex,
  StockConfig,
  ToolpathSegment,
} from '../types/cam';
import {
  computeColletChuckHalfProfile,
  computeTool2DGeometry,
  nominalIsoInsertThickness,
  resolveLaydownThreadInsert,
  resolveUDrillShankDims,
  Vec2D,
} from '../utils/toolGeometry';
import { formatDisplayLen, lenUnitLabel, toDisplayLen } from '../utils/units';
import { useTheme } from '../context/ThemeContext';
import { toolpathMoveColor } from '../utils/toolpathColors';
import { createKitagawaJawGeometry } from '../utils/kitagawaJawGeometry';
import { isSoftwareRenderer, mapTurnedSurfaceUVs } from '../utils/viewportMaterials';

export interface PickedJawFeature3D {
  gripMode: 'OUTSIDE' | 'INSIDE';
  diaMm: number;
  zStartMm: number;
  zEndMm: number;
  depthMm: number;
  label: string;
}

export interface ActiveMCodeState {
  spindle: 'M03' | 'M04' | 'M05';
  coolant: 'M08' | 'M07' | 'M88' | 'M09';
  rigidTapSync: boolean;
  tailstockEngaged: boolean;
  progStatus: 'M00' | 'M01' | 'M02' | 'M30' | null;
}

interface LatheViewport3DProps {
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  residualPoly?: Array<{ z: number; r: number }>;
  residualPolys?: Array<Array<{ z: number; r: number }>>;
  machinedPolys?: Array<Array<{ z: number; r: number }>>;
  segments: ToolpathSegment[];
  tools: IsoTool[];
  warnings: CamWarning[];
  activeLineLabel?: string;
  activeMCodes?: ActiveMCodeState;
  units?: 'MM' | 'INCH';
  turret?: 'REAR' | 'FRONT';
  dropSlug?: boolean;
  onToggleDropSlug?: () => void;
  hideSlug?: boolean;
  onToggleHideSlug?: () => void;
  simPlaying: boolean;
  simProgress: number;
  totalDuration: number;
  simSpeed?: number;
  onTogglePlay?: () => void;
  onResetSim?: () => void;
  onStepSegment?: (dir: 1 | -1) => void;
  onScrub?: (newProgress: number) => void;
  onSpeedChange?: (speed: number) => void;
  onActiveSegmentChange?: (segIdx: number, gcodeIdx: number) => void;
  jawPickMode?: boolean;
  onPickJawFeature?: (feature: PickedJawFeature3D) => void;
  onCancelJawPickMode?: () => void;
}

// Pre-allocated math helpers at module scope to avoid GC in render loop & pointer raycasts
const _targetCamPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();
const _dummyObj = new THREE.Object3D();
const _raycaster = new THREE.Raycaster();
const _ndcMouse = new THREE.Vector2();
const _cutawayPlaneXZ = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
const _planeHitPt = new THREE.Vector3();

let _cachedTurnedBumpMap: THREE.CanvasTexture | null = null;
function getLatheTurnedBumpMap(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (_cachedTurnedBumpMap) return _cachedTurnedBumpMap;
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (let y = 0; y < canvas.height; y++) {
    const wave = Math.sin((y / canvas.height) * Math.PI * 8) * 22;
    const v = Math.max(0, Math.min(255, Math.round(128 + wave)));
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, canvas.width, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  _cachedTurnedBumpMap = tex;
  return tex;
}

let cachedHardwareBumpMap: THREE.CanvasTexture | null = null;
function getHardwareBumpMap(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedHardwareBumpMap) return cachedHardwareBumpMap;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 80; i++) {
    const x = (i * 47) % 128;
    const y = (i * 73) % 128;
    ctx.fillStyle = i % 2 ? '#8b8b8b' : '#747474';
    ctx.fillRect(x, y, 4 + (i % 5) * 3, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  cachedHardwareBumpMap = texture;
  return texture;
}

function enableObjectShadows(group: THREE.Group): void {
  group.traverse((object) => {
    if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
}

function styleToolEdges(group: THREE.Group, realistic: boolean): void {
  group.traverse((object) => {
    if (object instanceof THREE.Line && object.material instanceof THREE.LineBasicMaterial) {
      const material = object.material;
      if (material.userData.normalOpacity === undefined) {
        material.userData.normalOpacity = material.opacity;
      }
      material.opacity = material.userData.normalOpacity * (realistic ? 0.4 : 1);
    }
  });
}

/**
 * Extrudes a 2D polygon defined in (z, r) coordinates into 3D space:
 * - polygon `pt.z` -> Three.js +Z (axial Z: + right toward tailstock, - left toward chuck)
 * - polygon `pt.r` -> Three.js +Y (radial R: + upward away from spindle centerline)
 * - extrusion thickness -> Three.js X (spanning strictly from xTop to xBottom, where xTop = 0 is the workpiece centerline plane)
 */
function createExtrudedPlaneZYMesh(
  pts: Vec2D[],
  xTop: number,
  xBottom: number,
  material: THREE.Material,
  bevel?: { thickness: number; size: number; segments?: number }
): THREE.Mesh {
  const shape = new THREE.Shape();
  pts.forEach((pt, idx) => {
    if (idx === 0) shape.moveTo(pt.z, pt.r);
    else shape.lineTo(pt.z, pt.r);
  });
  shape.closePath();

  const totalDepth = Math.max(0.1, xBottom - xTop);
  const bt = bevel ? Math.min(bevel.thickness, totalDepth * 0.16) : 0;
  const depth = Math.max(0.08, totalDepth - 2 * bt);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: Boolean(bevel && bt > 0.01),
    bevelThickness: bt,
    bevelSize: bevel ? Math.min(bevel.size, totalDepth * 0.16) : 0,
    bevelSegments: bevel?.segments ?? 2,
  });
  // rotateY(-90deg) maps shape.x -> +Z, shape.y -> +Y, and extrusion [-bt..depth+bt] -> [-(depth+bt)..+bt] along X.
  // Translating by (xBottom - bt) maps X strictly to [xTop, xBottom].
  geo.rotateY(-Math.PI * 0.5);
  geo.translate(xBottom - bt, 0, 0);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

/**
 * Sutherland-Hodgman 2D polygon clipper keeping points where `evalFn(pt) >= 0`.
 */
function clipPolygon2D(pts: Vec2D[], evalFn: (pt: Vec2D) => number): Vec2D[] {
  if (pts.length < 3) return [];
  const out: Vec2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    const prev = pts[(i + pts.length - 1) % pts.length];
    const curVal = evalFn(cur);
    const prevVal = evalFn(prev);
    const curIn = curVal >= -1e-6;
    const prevIn = prevVal >= -1e-6;
    if (curIn !== prevIn) {
      const denom = prevVal - curVal;
      const t = Math.abs(denom) > 1e-9 ? prevVal / denom : 0.5;
      out.push({
        z: prev.z + (cur.z - prev.z) * t,
        r: prev.r + (cur.r - prev.r) * t,
      });
    }
    if (curIn) {
      out.push(cur);
    }
  }
  return out;
}

/**
 * Samples the vertical [bot, top] radial span of a 2D polygon at axial coordinate `zQuery`.
 */
function samplePolygonSpanAtZ(
  pts: Vec2D[],
  zQuery: number,
  fallbackBot: number,
  fallbackTop: number
): { bot: number; top: number } {
  let minR = Infinity;
  let maxR = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if ((a.z <= zQuery && b.z >= zQuery) || (b.z <= zQuery && a.z >= zQuery)) {
      const dz = b.z - a.z;
      if (Math.abs(dz) < 1e-6) {
        minR = Math.min(minR, a.r, b.r);
        maxR = Math.max(maxR, a.r, b.r);
      } else {
        const t = Math.max(0, Math.min(1, (zQuery - a.z) / dz));
        const r = a.r + t * (b.r - a.r);
        minR = Math.min(minR, r);
        maxR = Math.max(maxR, r);
      }
    }
  }
  if (!Number.isFinite(minR) || !Number.isFinite(maxR)) {
    return { bot: fallbackBot, top: fallbackTop };
  }
  return { bot: minR, top: maxR };
}

function smoothStep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Builds a watertight, crease-aware 3D cylindrical boring bar head with a 5-axis milled
 * (-X, +Y) chip-evacuation gash, recessed insert pocket backing, conical nose relief,
 * and smooth ramp into the full 360° round boring bar shank centered at X = 0.
 */
function createSculptedBoringHeadGeometry(opts: {
  envelopePoly: Vec2D[];
  zSign: 1 | -1;
  /** -1 = chip gash & insert pocket face -X_three (toward operator, M04 Face-Up); +1 = pocket & gash face +X_three (into rear bed, M03 Inverted) */
  pocketSign?: 1 | -1;
  frontU: number;
  pocketWallEndU: number;
  gashEndU: number;
  neckEndU: number;
  barTopR: number;
  barBotR: number;
  chipFloorY: number;
  insThick: number;
}): THREE.BufferGeometry {
  const {
    envelopePoly,
    zSign,
    pocketSign = -1,
    frontU,
    pocketWallEndU,
    gashEndU,
    neckEndU,
    barTopR,
    barBotR,
    chipFloorY,
    insThick,
  } = opts;
  const barCenterY = (barTopR + barBotR) * 0.5;
  const barR = Math.max(3, (barTopR - barBotR) * 0.5);
  const frontBevelEndU = Math.min(pocketWallEndU, frontU + Math.max(2.4, barR * 0.42));

  interface StationSpec {
    u: number;
    z: number;
    inPocket: boolean;
    rampT: number;
  }

  const rawStations: StationSpec[] = [];
  const pEnd = Math.max(frontU + 0.5, pocketWallEndU);
  const gEnd = Math.max(pEnd + 0.4, gashEndU);
  const nEnd = Math.max(gEnd + 0.8, neckEndU);

  const nPocket = 7;
  for (let i = 0; i <= nPocket; i++) {
    const u = frontU + ((pEnd - 0.015 - frontU) * i) / nPocket;
    rawStations.push({ u, z: zSign * u, inPocket: true, rampT: 0 });
  }
  const nGash = 4;
  for (let i = 0; i <= nGash; i++) {
    const u = pEnd + 0.015 + ((gEnd - (pEnd + 0.015)) * i) / nGash;
    rawStations.push({ u, z: zSign * u, inPocket: false, rampT: 0 });
  }
  const nRamp = 8;
  for (let i = 1; i <= nRamp; i++) {
    const frac = i / nRamp;
    const u = gEnd + (nEnd - gEnd) * frac;
    rawStations.push({ u, z: zSign * u, inPocket: false, rampT: smoothStep01(frac) });
  }

  // Sort strictly ascending in Three.js +Z so outward quad winding is identical for RH, N, and LH
  rawStations.sort((a, b) => a.z - b.z);

  const N_ARC_SIDE = 12;
  const N_STRIP1 = N_ARC_SIDE * 2 + 1; // 25 pts around curved cylinder (-X -> -Y -> +X)

  interface StationLoops {
    z: number;
    strip1: [number, number][]; // 25 pts
    strip2: [number, number][]; // 2 pts (top land)
    strip3: [number, number][]; // 2 pts (vertical pocket/gash wall)
    strip4: [number, number][]; // 2 pts (horizontal chip shelf)
    capRing: [number, number][]; // deduplicated CCW polygon for end caps
  }

  const stations: StationLoops[] = rawStations.map((st) => {
    const span = samplePolygonSpanAtZ(envelopePoly, st.z, barBotR, barTopR);
    const clampedBot = Math.max(barBotR, Math.min(barCenterY + barR * 0.25, span.bot));
    const clampedTop = Math.max(clampedBot + 0.9, Math.min(-0.85, span.top));
    const yBot = clampedBot + (barBotR - clampedBot) * st.rampT;
    const yTopPlus = clampedTop + (barTopR - clampedTop) * st.rampT;

    const bevelFrac = smoothStep01((st.u - frontU) / Math.max(0.5, frontBevelEndU - frontU));
    const noseTopY = Math.min(barTopR, yTopPlus);
    const coneCenterY = (noseTopY + yBot) * 0.5;
    const coneR = Math.max(insThick + 0.75, (noseTopY - yBot) * 0.5);
    const localCenterY = coneCenterY + (barCenterY - coneCenterY) * bevelFrac;
    const localR = coneR + (barR - coneR) * bevelFrac;
    const localBotY = localCenterY - localR;

    const pocketShelf = Math.max(localBotY + 0.6, Math.min(yTopPlus - 0.3, chipFloorY));
    const yTopMinus = pocketShelf + (yTopPlus - pocketShelf) * st.rampT;
    const xStep = (st.inPocket ? insThick : 0) * (1 - st.rampT);

    const xArc = (y: number) => {
      const dy = y - localCenterY;
      return Math.sqrt(Math.max(0, localR * localR - dy * dy));
    };
    const minPlusX = (xStep + 0.75) * (1 - st.rampT);
    const xPlus = (y: number) =>
      Math.max(minPlusX * smoothStep01((y - localBotY) / Math.max(0.8, localR)), xArc(y));

    const sinMinus = Math.max(-1, Math.min(1, (yTopMinus - localCenterY) / Math.max(0.5, localR)));
    const thetaTopMinus = Math.asin(sinMinus);

    const strip1: [number, number][] = [];
    for (let k = 0; k <= N_ARC_SIDE; k++) {
      const t = k / N_ARC_SIDE;
      const theta = thetaTopMinus + t * (-Math.PI * 0.5 - thetaTopMinus);
      const x = -localR * Math.cos(theta);
      const y = localCenterY + localR * Math.sin(theta);
      strip1.push([x, y]);
    }
    for (let k = 1; k <= N_ARC_SIDE; k++) {
      const s = k / N_ARC_SIDE;
      const ang = -Math.PI * 0.5 + s * Math.PI;
      const frac = (Math.sin(ang) + 1) * 0.5;
      const y = localBotY + frac * (yTopPlus - localBotY);
      const x = xPlus(y);
      strip1.push([x, y]);
    }

    const pTopOuter = strip1[strip1.length - 1];
    const pTopInner: [number, number] = [xStep, yTopPlus];
    const pCornerInner: [number, number] = [xStep, yTopMinus];
    const pShelfOuter = strip1[0];

    const strip2: [number, number][] = [pTopOuter, pTopInner];
    const strip3: [number, number][] = [pTopInner, pCornerInner];
    const strip4: [number, number][] = [pCornerInner, pShelfOuter];

    const rawCap: [number, number][] = [...strip1, pTopInner, pCornerInner];
    const capRing: [number, number][] = [];
    for (const pt of rawCap) {
      const prev = capRing[capRing.length - 1];
      if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-3) {
        capRing.push(pt);
      }
    }
    if (
      capRing.length > 2 &&
      Math.hypot(
        capRing[0][0] - capRing[capRing.length - 1][0],
        capRing[0][1] - capRing[capRing.length - 1][1]
      ) <= 1e-3
    ) {
      capRing.pop();
    }

    return { z: st.z, strip1, strip2, strip3, strip4, capRing };
  });

  const positions: number[] = [];
  const indices: number[] = [];

  const emitStrip = (getter: (st: StationLoops) => [number, number][], ptsPerRow: number) => {
    const baseVert = positions.length / 3;
    for (let i = 0; i < stations.length; i++) {
      const row = getter(stations[i]);
      const z = stations[i].z;
      for (let k = 0; k < ptsPerRow; k++) {
        positions.push(row[k][0], row[k][1], z);
      }
    }
    for (let i = 0; i < stations.length - 1; i++) {
      const r0 = baseVert + i * ptsPerRow;
      const r1 = baseVert + (i + 1) * ptsPerRow;
      for (let k = 0; k < ptsPerRow - 1; k++) {
        const a = r0 + k;
        const b = r0 + k + 1;
        const c = r1 + k + 1;
        const d = r1 + k;
        indices.push(a, b, c, a, c, d);
      }
    }
  };

  emitStrip((s) => s.strip1, N_STRIP1);
  emitStrip((s) => s.strip2, 2);
  emitStrip((s) => s.strip3, 2);
  emitStrip((s) => s.strip4, 2);

  const emitCap = (ring: [number, number][], z: number, normalPlusZ: boolean) => {
    if (ring.length < 3) return;
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const baseVert = positions.length / 3;
    for (const [x, y] of ring) {
      positions.push(x, y, z);
    }
    for (const [i0, i1, i2] of tris) {
      if (normalPlusZ) {
        indices.push(baseVert + i0, baseVert + i1, baseVert + i2);
      } else {
        indices.push(baseVert + i0, baseVert + i2, baseVert + i1);
      }
    }
  };

  emitCap(stations[0].capRing, stations[0].z, false);
  emitCap(stations[stations.length - 1].capRing, stations[stations.length - 1].z, true);

  // When pocketSign === +1 (Standard RH boring bar on Slant-Bed Rear Turret under M03 CW:
  // pocket & chip gash face +X_three away from operator), mirror X -> -X and flip triangle winding
  // so outward surface normals remain 100% watertight and right-handed!
  if (pocketSign === 1) {
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = -positions[i];
    }
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = tmp;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const isSoftwareGl = (() => {
  if (typeof document === 'undefined') return false;
  const gl = document.createElement('canvas').getContext('webgl2', {
    powerPreference: 'high-performance',
  });
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return isSoftwareRenderer(gpu);
})();

export const LatheViewport3D: React.FC<LatheViewport3DProps> = ({
  stock,
  odProfile,
  idProfile,
  residualPoly,
  residualPolys,
  machinedPolys,
  segments,
  tools,
  warnings,
  activeMCodes,
  units = 'MM',
  turret = 'REAR',
  dropSlug,
  onToggleDropSlug,
  hideSlug,
  onToggleHideSlug,
  simPlaying,
  simProgress,
  totalDuration,
  onActiveSegmentChange,
  jawPickMode = false,
  onPickJawFeature,
  onCancelJawPickMode,
}) => {
  const { isLight } = useTheme();
  const isLightRef = useRef<boolean>(isLight);
  isLightRef.current = isLight;
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);
  const [cutaway, setCutaway] = useState(true);
  const [liveCut, setLiveCut] = useState(true);
  const [showStock, setShowStock] = useState(true);
  const [realisticView, setRealisticView] = useState(false);
  const [renderBackend, setRenderBackend] = useState('Detecting WebGL renderer');
  const [showToolpaths, setShowToolpaths] = useState(true);
  const [showChuck, setShowChuck] = useState(true);
  const [spinChuck, setSpinChuck] = useState(false);
  const [showHolder, setShowHolder] = useState(true);
  const [showMCodes, setShowMCodes] = useState(true);
  const [localDropSlug, setLocalDropSlug] = useState(false);
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [measureMode, setMeasureMode] = useState(false);
  const [hoveredJawFeature, setHoveredJawFeature] = useState<PickedJawFeature3D | null>(null);
  const [hoverProbe3D, setHoverProbe3D] = useState<{
    z: number;
    r: number;
    worldX: number;
    worldY: number;
    sample: WorkpieceProbeSample;
  } | null>(null);
  const [caliperPtA, setCaliperPtA] = useState<{
    z: number;
    r: number;
    x: number;
    y: number;
  } | null>(null);
  const [caliperPtB, setCaliperPtB] = useState<{
    z: number;
    r: number;
    x: number;
    y: number;
  } | null>(null);

  const effectiveDropSlug = dropSlug ?? localDropSlug;
  const toggleDropSlug = onToggleDropSlug ?? (() => setLocalDropSlug((v) => !v));

  const onActiveSegmentChangeRef = useRef(onActiveSegmentChange);
  onActiveSegmentChangeRef.current = onActiveSegmentChange;
  const onCancelJawPickModeRef = useRef(onCancelJawPickMode);
  onCancelJawPickModeRef.current = onCancelJawPickMode;

  // Mutable refs for Three.js objects & animation loop
  const sceneRef = useRef<THREE.Scene | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const shadowFloorRef = useRef<THREE.Mesh | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const clMatRef = useRef<THREE.LineDashedMaterial | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const spindleIndicatorGroupRef = useRef<THREE.Group | null>(null);
  const chuckGroupRef = useRef<THREE.Group | null>(null);
  const stockGroupRef = useRef<THREE.Group | null>(null);
  const partGroupRef = useRef<THREE.Group | null>(null);
  const toolpathsGroupRef = useRef<THREE.Group | null>(null);
  const toolHolderGroupRef = useRef<THREE.Group | null>(null);
  const measureGroupRef = useRef<THREE.Group | null>(null);
  const showHolderRef = useRef<boolean>(true);
  const simPlayingRef = useRef<boolean>(simPlaying);
  simPlayingRef.current = simPlaying;
  const spinChuckRef = useRef<boolean>(spinChuck);
  spinChuckRef.current = spinChuck;
  const activeSpindleDirRef = useRef<'CW' | 'CCW' | 'OFF'>('CW');
  const activeTrailLineRef = useRef<THREE.Line | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});
  const cameraTransitionActiveRef = useRef(false);
  const builtToolIdRef = useRef<string | null>(null);
  const lastActiveSegRef = useRef<number>(-1);
  const lastSpindleIndDirRef = useRef<string>('');
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const clearThreeGroup = (grp: THREE.Group) => {
    while (grp.children.length > 0) {
      const child = grp.children.pop()!;
      if (child instanceof THREE.Group) {
        clearThreeGroup(child);
      }
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
        else mesh.material.dispose();
      }
    }
  };

  // Build composite multi-part 3D ISO Tool Holder & Insert mesh
  // CRITICAL SLANT-BED REAR-TURRET KINEMATICS:
  // - On a Slant-Bed Rear Turret ('REAR', cutting at +Y above spindle centerline):
  //   - 'INVERTED' (standard RH/Neutral tools under M03 CW): cutting rake face lies at X = 0 with outward
  //     normal +X_three (away from operator, into oncoming M03 metal), and steel shank backing spans [-effThickness, 0].
  //   - 'FACE_UP' (M04 CCW tools): cutting rake face lies at X = 0 facing -X_three (toward operator),
  //     and steel shank backing spans [0, +effThickness].
  const buildToolAssembly = useCallback((tool: IsoTool, activeTurret: 'REAR' | 'FRONT') => {
    const grp = toolHolderGroupRef.current;
    if (!grp) return;
    const hg = tool.holderGeometry;
    const hgKey = hg ? JSON.stringify(hg) : 'std';
    const effMounting = resolveRearTurretToolMounting(tool, activeTurret);
    // Does the cutting rake face point toward +X_three (away from operator)?
    // On REAR turret: INVERTED => +X_three (M03 CW), FACE_UP => -X_three (M04 CCW).
    // On FRONT turret: FACE_UP => -X_three, INVERTED => +X_three.
    const rakeFacesPlusX =
      activeTurret === 'REAR' ? effMounting === 'INVERTED' : effMounting === 'INVERTED';
    const extSpan = (dNear: number, dFar: number): [number, number] =>
      rakeFacesPlusX ? [-dFar, -dNear] : [dNear, dFar];

    const cacheKey = `v15_${activeTurret}_${effMounting}_${tool.id}_${tool.category}_${tool.shape}_${tool.hand || 'R'}_${tool.tip}_${tool.kr}_${tool.ic}_${tool.nr}_${tool.shank}_${tool.drillLength ?? ''}_${tool.drillType ?? ''}_${tool.tapPitchMm ?? ''}_${tool.centerDrillPilotDia ?? ''}_${tool.centerDrillAngleDeg ?? ''}_${tool.uDrillInsertIc ?? ''}_${tool.uDrillFlangeDia ?? ''}_${tool.uDrillPointAngleDeg ?? ''}_${tool.grade}_${hgKey}`;
    if (builtToolIdRef.current === cacheKey && grp.children.length > 0) return;
    builtToolIdRef.current = cacheKey;
    clearThreeGroup(grp);
    const tipOffZ = hg?.tipOffsetZMm ?? 0;
    const tipOffR = hg?.tipOffsetRMm ?? 0;

    const shankMat = new THREE.MeshStandardMaterial({
      color: 0x303238,
      metalness: 0.65,
      roughness: 0.48,
      bumpMap: getHardwareBumpMap(),
      bumpScale: 0.015,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shimMat = new THREE.MeshStandardMaterial({
      color: 0x252629,
      metalness: 0.7,
      roughness: 0.55,
    });
    const insertMat = new THREE.MeshStandardMaterial({
      color: tool.grade === 'H13A' ? 0x9b9da0 : tool.grade === 'CBN7015' ? 0x556b74 : 0xb69a43,
      metalness: 0.75,
      roughness: 0.32,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const insertEdgeMat = new THREE.LineBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.85,
    });
    const holderEdgeMat = new THREE.LineBasicMaterial({
      color: 0x71717a,
      transparent: true,
      opacity: 0.55,
    });

    const s = Math.max(5, hg?.shankSizeMm ?? tool.shank ?? 25);
    const effThickness = Math.max(3, hg?.holderThicknessMm ?? s);
    const isCustomHolder = hg?.mode === 'CUSTOM_POLYGON' && (hg.customPolygon?.length ?? 0) >= 3;
    const geom = computeTool2DGeometry(tool, 1.0, activeTurret);

    const addHolderObjects = (...objs: THREE.Object3D[]) => {
      objs.forEach((obj) => {
        obj.userData.isToolHolder = true;
        obj.visible = showHolderRef.current;
        grp.add(obj);
      });
    };

    if (geom.category === 'DRILL') {
      const d = Math.max(2, tool.ic || 14);
      const halfD = d * 0.5;
      const isUDrill =
        tool.drillType === 'U_DRILL' ||
        (tool.category === 'DRILL' && tool.shape === 'W');
      const isCenterDrill =
        !isUDrill &&
        tool.centerDrillPilotDia !== undefined &&
        tool.centerDrillPilotDia > 0 &&
        tool.centerDrillPilotDia < d;
      const pilotHalfD = isCenterDrill
        ? Math.max(0.5, tool.centerDrillPilotDia! * 0.5)
        : halfD;
      const tipLen = isUDrill
        ? Math.max(0.8, halfD / Math.tan(((Math.max(120, Math.min(176, tool.uDrillPointAngleDeg ?? 140)) * 0.5) * Math.PI) / 180))
        : pilotHalfD / Math.tan((59 * Math.PI) / 180);
      const pilotFluteLen = isCenterDrill ? Math.max(1.2, pilotHalfD * 2.1) : 0;
      const csHalfRad = (((tool.centerDrillAngleDeg || 60) * 0.5) * Math.PI) / 180;
      const csConeLen = isCenterDrill
        ? Math.max(0.5, (halfD - pilotHalfD) / Math.tan(csHalfRad))
        : 0;
      const defaultDrillLen = isUDrill
        ? Math.max(40, d * 3)
        : isCenterDrill
        ? 50
        : Math.max(58, d * 4.2);
      const totalDrillLen = Math.max(
        tipLen + pilotFluteLen + csConeLen + 8,
        tool.drillLength ?? defaultDrillLen
      );
      const coneEndZ = tipLen + pilotFluteLen + csConeLen;
      const bodyLen = Math.max(4, totalDrillLen - coneEndZ);
      const holderStartZ = totalDrillLen;

      if (isUDrill) {
        // 1A. Authentic 2-Flute Indexable U-Drill Steel Body + Open Milled Insert Pockets + ISO 9766 Flange Collar
        const insIc = tool.uDrillInsertIc ?? 7.94;
        const insThick = nominalIsoInsertThickness(tool.insert) ?? (insIc >= 12 ? 4.76 : insIc >= 9 ? 3.97 : insIc >= 7 ? 3.18 : 2.38);
        const bodyR = Math.max(insThick + 2.2, halfD * 0.95);
        const coreR = Math.max(2.0, bodyR * 0.3);
        const uShank = resolveUDrillShankDims(tool, s);
        const flangeR = Math.max(halfD + 2.5, uShank.flangeDiaMm * 0.5);
        const collarLen = Math.max(3, hg?.neckReachMm ?? uShank.flangeThickMm);
        const uShankR = Math.max(5, s * 0.5);
        const uShankLen = Math.max(collarLen + 12, hg?.shankLengthMm ?? uShank.shankLengthMm);

        // Compute pocketBackZ in unshifted assembly space (subtract -tipOffZ so U-drill steel body aligns cleanly before shifting by -tipOffZ)
        const maxPeriphZ = Math.max(...geom.insertPolygon.map((p) => p.z + tipOffZ));
        const maxCenterZ = geom.extraInsertPolygons?.[0]
          ? Math.max(...geom.extraInsertPolygons[0].map((p) => p.z + tipOffZ))
          : maxPeriphZ;
        const pocketBackZ = Math.max(maxPeriphZ, maxCenterZ) + 0.6;
        const fluteEndZ = Math.max(pocketBackZ + 6, totalDrillLen - 2.2);

        const fluteStartDeg = (-22 * Math.PI) / 180;
        const fluteOppStartDeg = (158 * Math.PI) / 180;
        const sinF = Math.sin(fluteStartDeg);
        const cosF = Math.cos(fluteStartDeg);

        // Main 2-flute cross-section behind the insert pockets (open chip flutes at (-X,+Y) and (+X,-Y))
        const mainFluteShape = new THREE.Shape();
        mainFluteShape.moveTo(0, bodyR);
        mainFluteShape.lineTo(0, coreR);
        mainFluteShape.quadraticCurveTo(-coreR * 1.15, coreR * 0.9, -cosF * bodyR, -sinF * bodyR);
        mainFluteShape.absarc(0, 0, bodyR, fluteOppStartDeg, Math.PI * 1.5, false);
        mainFluteShape.lineTo(0, -coreR);
        mainFluteShape.quadraticCurveTo(coreR * 1.15, -coreR * 0.9, cosF * bodyR, sinF * bodyR);
        mainFluteShape.absarc(0, 0, bodyR, fluteStartDeg, Math.PI * 0.5, false);
        mainFluteShape.closePath();

        const mainFluteGeo = new THREE.ExtrudeGeometry(mainFluteShape, {
          depth: Math.max(4, fluteEndZ - pocketBackZ),
          bevelEnabled: false,
          curveSegments: 20,
        });
        mainFluteGeo.translate(0, 0, pocketBackZ);
        mainFluteGeo.computeVertexNormals();
        const mainFluteMesh = new THREE.Mesh(mainFluteGeo, shankMat);
        const mainFluteEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(mainFluteGeo, 26),
          holderEdgeMat
        );

        // Milled front pocket seat Land #1 (X >= +insThick): backs Peripheral WCMX insert cleanly without overlap
        const seatX = Math.min(insThick, bodyR * 0.65);
        const alphaTop = Math.acos(Math.max(-0.98, Math.min(0.98, seatX / bodyR)));
        const yTopSeat = Math.sin(alphaTop) * bodyR;
        const periphLandStartZ = Math.min(pocketBackZ - 2, tipLen + insIc * 0.28);

        const periphLandShape = new THREE.Shape();
        periphLandShape.moveTo(seatX, yTopSeat);
        periphLandShape.lineTo(seatX, -coreR * 0.45);
        periphLandShape.quadraticCurveTo(coreR * 1.15, -coreR * 0.9, cosF * bodyR, sinF * bodyR);
        periphLandShape.absarc(0, 0, bodyR, fluteStartDeg, alphaTop, false);
        periphLandShape.closePath();

        const periphLandGeo = new THREE.ExtrudeGeometry(periphLandShape, {
          depth: Math.max(1.5, pocketBackZ - periphLandStartZ),
          bevelEnabled: false,
          curveSegments: 16,
        });
        periphLandGeo.translate(0, 0, periphLandStartZ);
        periphLandGeo.computeVertexNormals();
        const periphLandMesh = new THREE.Mesh(periphLandGeo, shankMat);
        const periphLandEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(periphLandGeo, 26),
          holderEdgeMat
        );

        // Milled front pocket seat Land #2 (X <= -insThick): backs Central WCMX insert cleanly without overlap
        const centerLandStartZ = Math.min(pocketBackZ - 2, insIc * 0.34);
        const centerLandShape = new THREE.Shape();
        centerLandShape.moveTo(-seatX, -yTopSeat);
        centerLandShape.lineTo(-seatX, coreR * 0.45);
        centerLandShape.quadraticCurveTo(-coreR * 1.15, coreR * 0.9, -cosF * bodyR, -sinF * bodyR);
        centerLandShape.absarc(0, 0, bodyR, fluteOppStartDeg, Math.PI + alphaTop, false);
        centerLandShape.closePath();

        const centerLandGeo = new THREE.ExtrudeGeometry(centerLandShape, {
          depth: Math.max(1.5, pocketBackZ - centerLandStartZ),
          bevelEnabled: false,
          curveSegments: 16,
        });
        centerLandGeo.translate(0, 0, centerLandStartZ);
        centerLandGeo.computeVertexNormals();
        const centerLandMesh = new THREE.Mesh(centerLandGeo, shankMat);
        const centerLandEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(centerLandGeo, 26),
          holderEdgeMat
        );

        // ISO 9766 flanged shank: flange collar, then the cylindrical clamping shank (no collet chuck)
        const collarPts: THREE.Vector2[] = [
          new THREE.Vector2(0, fluteEndZ - 0.5),
          new THREE.Vector2(bodyR, fluteEndZ - 0.5),
          new THREE.Vector2(Math.min(bodyR, s * 0.5) * 0.9, totalDrillLen),
          new THREE.Vector2(flangeR, totalDrillLen + 2),
          new THREE.Vector2(flangeR, totalDrillLen + 2 + collarLen),
          new THREE.Vector2(uShankR, totalDrillLen + 3.5 + collarLen),
          new THREE.Vector2(uShankR, totalDrillLen + uShankLen),
          new THREE.Vector2(0, totalDrillLen + uShankLen),
        ];
        const collarGeo = new THREE.LatheGeometry(collarPts, 36);
        collarGeo.rotateX(Math.PI * 0.5);
        collarGeo.computeVertexNormals();
        const collarMesh = new THREE.Mesh(collarGeo, shankMat);
        const collarEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(collarGeo, 28),
          holderEdgeMat
        );

        // Internal through-coolant outlet holes on the two land front faces
        const coolantR = Math.max(0.65, bodyR * 0.085);
        const coolantGeo = new THREE.CylinderGeometry(coolantR, coolantR, 1.0, 12);
        coolantGeo.rotateX(Math.PI * 0.5);
        const coolant1 = new THREE.Mesh(coolantGeo, shimMat);
        coolant1.position.set(seatX + (bodyR - seatX) * 0.55, bodyR * 0.16, periphLandStartZ + 0.15);
        const coolant2 = new THREE.Mesh(coolantGeo, shimMat);
        coolant2.position.set(-(seatX + (bodyR - seatX) * 0.55), -bodyR * 0.16, centerLandStartZ + 0.15);

        [
          mainFluteMesh,
          mainFluteEdges,
          periphLandMesh,
          periphLandEdges,
          centerLandMesh,
          centerLandEdges,
          collarMesh,
          collarEdges,
          coolant1,
          coolant2,
        ].forEach((obj) => {
          obj.position.y -= tipOffR;
          obj.position.z -= tipOffZ;
          grp.add(obj);
        });

        // 1B. Two Staggered W-Type 80° Trigon Carbide Inserts (unobstructed in open flute pockets)
        // Peripheral insert: rake face at X=0 facing -X (camera), thickness extending into +X seat
        const insertBevel = { thickness: 0.14, size: 0.11, segments: 2 };
        const periphMesh = createExtrudedPlaneZYMesh(
          geom.insertPolygon,
          0,
          insThick,
          insertMat,
          insertBevel
        );
        const periphEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(periphMesh.geometry, 26),
          insertEdgeMat
        );
        grp.add(periphMesh, periphEdges);

        // Central insert: 180°-opposed flute — rake face at X=0 facing +X, thickness extending into -X seat
        if (geom.extraInsertPolygons) {
          geom.extraInsertPolygons.forEach((extraPoly) => {
            const cMesh = createExtrudedPlaneZYMesh(
              extraPoly,
              -insThick,
              0,
              insertMat,
              insertBevel
            );
            const cEdges = new THREE.LineSegments(
              new THREE.EdgesGeometry(cMesh.geometry, 26),
              insertEdgeMat
            );
            grp.add(cMesh, cEdges);
          });
        }

        // Torx clamp screws seated cleanly in both WCMX insert counterbores
        const screwHeadMat = new THREE.MeshStandardMaterial({
          color: 0x1e2026,
          metalness: 0.85,
          roughness: 0.28,
        });
        const addTorxScrew = (sc: Vec2D, dirSign: 1 | -1) => {
          const screwHeadR = Math.max(0.95, geom.screwRadius ?? insIc * 0.16);
          const screwLen = insThick + 1.4;
          const screwGeo = new THREE.CylinderGeometry(screwHeadR, screwHeadR, screwLen, 16);
          screwGeo.rotateZ(Math.PI * 0.5);
          const screwMesh = new THREE.Mesh(screwGeo, screwHeadMat);
          screwMesh.position.set(dirSign * (screwLen * 0.5 - 0.04), sc.r, sc.z);

          const torxGeo = new THREE.CylinderGeometry(screwHeadR * 0.52, screwHeadR * 0.48, 0.35, 6);
          torxGeo.rotateZ(Math.PI * 0.5);
          const torxMesh = new THREE.Mesh(torxGeo, shimMat);
          torxMesh.position.set(-dirSign * 0.04, sc.r, sc.z);
          grp.add(screwMesh, torxMesh);
        };

        if (geom.screwCenter) {
          addTorxScrew(geom.screwCenter, 1);
        }
        geom.extraScrewCenters?.forEach((sc) => {
          addTorxScrew(sc, -1);
        });
      } else {
        // 1. Revolved 118° drill point, 60° combined center drill, or serrated V-thread rigid tap centered on X=0, Y=0
        const isTap = tool.drillType === 'TAP';
        let drillProfilePts: THREE.Vector2[];
        if (isTap) {
          const pitch = Math.max(0.5, tool.tapPitchMm ?? 1.5);
          const minorR = Math.max(halfD * 0.62, halfD - 0.541 * pitch);
          const chamferLen = 2.5 * pitch;
          const threadLen = Math.min(
            Math.max(chamferLen + 4 * pitch, totalDrillLen * 0.58),
            Math.max(14, 13 * pitch)
          );
          const numTeeth = Math.max(4, Math.min(18, Math.floor(threadLen / pitch)));
          const neckR = minorR * 0.9;
          drillProfilePts = [new THREE.Vector2(0, 0), new THREE.Vector2(minorR * 0.85, 0)];
          for (let i = 0; i < numTeeth; i++) {
            const zRoot0 = i * pitch;
            const zCrest = (i + 0.5) * pitch;
            const zRoot1 = (i + 1) * pitch;
            const leadFrac = Math.min(1, zCrest / Math.max(0.1, chamferLen));
            const crestR = minorR + (halfD - minorR) * leadFrac;
            if (i === 0) {
              drillProfilePts.push(new THREE.Vector2(minorR, zRoot0 + pitch * 0.12));
            }
            drillProfilePts.push(new THREE.Vector2(crestR, zCrest));
            drillProfilePts.push(new THREE.Vector2(minorR, zRoot1));
          }
          const threadEndZ = numTeeth * pitch;
          drillProfilePts.push(
            new THREE.Vector2(neckR, threadEndZ + 1.2),
            new THREE.Vector2(neckR, holderStartZ),
            new THREE.Vector2(0, holderStartZ)
          );
        } else if (isCenterDrill) {
          drillProfilePts = [
            new THREE.Vector2(0, 0),
            new THREE.Vector2(pilotHalfD, tipLen),
            new THREE.Vector2(pilotHalfD, tipLen + pilotFluteLen),
            new THREE.Vector2(halfD, coneEndZ),
            new THREE.Vector2(halfD, coneEndZ + bodyLen * 0.88),
            new THREE.Vector2(halfD * 0.94, coneEndZ + bodyLen * 0.9),
            new THREE.Vector2(halfD * 0.94, holderStartZ),
            new THREE.Vector2(0, holderStartZ),
          ];
        } else {
          drillProfilePts = [
            new THREE.Vector2(0, 0),
            new THREE.Vector2(halfD, tipLen),
            new THREE.Vector2(halfD, tipLen + bodyLen * 0.88),
            new THREE.Vector2(halfD * 0.94, tipLen + bodyLen * 0.9),
            new THREE.Vector2(halfD * 0.94, holderStartZ),
            new THREE.Vector2(0, holderStartZ),
          ];
        }
        const drillGeo = new THREE.LatheGeometry(drillProfilePts, 40);
        drillGeo.rotateX(Math.PI * 0.5);
        drillGeo.computeVertexNormals();
        const drillMesh = new THREE.Mesh(drillGeo, insertMat);
        const drillEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(drillGeo, 28),
          insertEdgeMat
        );

        drillMesh.position.set(0, -tipOffR, -tipOffZ);
        drillEdges.position.set(0, -tipOffR, -tipOffZ);

        grp.add(drillMesh, drillEdges);
      }

      if (isCustomHolder) {
        const customMesh = createExtrudedPlaneZYMesh(
          geom.holderPolygon,
          -effThickness * 0.5,
          effThickness * 0.5,
          shankMat
        );
        const customEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(customMesh.geometry, 24),
          holderEdgeMat
        );
        addHolderObjects(customMesh, customEdges);
      } else if (!isUDrill) {
        // 2. Revolved ER collet chuck: standard ER nut and chuck body (same profile as the 2D outline)
        const colletBaseZ = holderStartZ + (hg?.axialOffsetZMm ?? 0) - tipOffZ;
        const colletHalf = computeColletChuckHalfProfile(tool, colletBaseZ, halfD);
        const holderProfilePts: THREE.Vector2[] = [
          ...colletHalf.map((p) => new THREE.Vector2(p.r, p.z)),
          new THREE.Vector2(0, colletHalf[colletHalf.length - 1].z),
        ];
        const colletGeo = new THREE.LatheGeometry(holderProfilePts, 40);
        colletGeo.rotateX(Math.PI * 0.5);
        colletGeo.computeVertexNormals();
        const colletMesh = new THREE.Mesh(colletGeo, shankMat);
        colletMesh.position.y -= tipOffR;
        const colletEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(colletGeo, 28),
          holderEdgeMat
        );
        colletEdges.position.y -= tipOffR;

        addHolderObjects(colletMesh, colletEdges);
      }
    } else if (geom.category === 'ID_BORE') {
      const barD = Math.max(5, hg?.shankSizeMm ?? tool.shank ?? 16);
      const effBarThick = Math.max(4, hg?.holderThicknessMm ?? barD * 0.9);
      const rawInsThick =
        (tool.ic || 9.525) >= 12 ? 3.97 : (tool.ic || 9.525) <= 5.6 ? 1.98 : (tool.ic || 9.525) <= 7 ? 2.38 : 3.18;
      const insThick =
        tool.shape === 'TH'
          ? resolveLaydownThreadInsert(tool).thickness
          : nominalIsoInsertThickness(tool.insert) ?? rawInsThick;
      // Cylindrical boring bar shank ALWAYS extends in +Z (toward the rear turret)!
      const zSign: 1 | -1 = 1;
      // Pocket & chip gash face +X_three (away from operator, M03 Inverted) or -X_three (toward operator, M04 Face-Up)
      const pocketSign: 1 | -1 = rakeFacesPlusX ? 1 : -1;
      const [insX0, insX1] = extSpan(0, insThick);

      // 1. Positive-rake boring insert: cutting rake face strictly on X = 0 cutting plane
      const insBevel = { thickness: 0.1, size: 0.08, segments: 2 };
      const insMesh = createExtrudedPlaneZYMesh(
        geom.insertPolygon,
        insX0,
        insX1,
        insertMat,
        insBevel
      );
      const insEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(insMesh.geometry, 24),
        insertEdgeMat
      );
      grp.add(insMesh, insEdges);

      // 2. Flush counterbored Torx locking screw + dark socket recess inside insert
      const darkHardwareMat = new THREE.MeshStandardMaterial({
        color: 0x1a1c21,
        metalness: 0.78,
        roughness: 0.36,
      });
      if (geom.screwCenter) {
        const sRad = Math.max(0.85, geom.screwRadius || 1.3);
        const screwLen = insThick + 1.8;
        const screw = new THREE.Mesh(
          new THREE.CylinderGeometry(sRad, sRad * 0.88, screwLen, 18),
          darkHardwareMat
        );
        screw.rotation.z = Math.PI * 0.5;
        screw.position.set(
          -pocketSign * (0.03 + screwLen * 0.5),
          geom.screwCenter.r,
          geom.screwCenter.z
        );

        const torxSocket = new THREE.Mesh(
          new THREE.CylinderGeometry(sRad * 0.52, sRad * 0.52, 0.35, 6),
          shimMat
        );
        torxSocket.rotation.z = Math.PI * 0.5;
        torxSocket.position.set(-pocketSign * 0.18, geom.screwCenter.r, geom.screwCenter.z);
        addHolderObjects(screw, torxSocket);
      }

      if (isCustomHolder) {
        const halfW = effBarThick * 0.5;
        const [cbX0, cbX1] = extSpan(insThick, Math.max(insThick + 1.5, halfW));
        const customBackMesh = createExtrudedPlaneZYMesh(
          geom.holderPolygon,
          cbX0,
          cbX1,
          shankMat
        );
        const customBackEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(customBackMesh.geometry, 24),
          holderEdgeMat
        );
        addHolderObjects(customBackMesh, customBackEdges);
      } else {
        const holderPts = geom.holderPolygon;
        const bodyPts = geom.holderBodyPolygon || geom.holderPolygon;
        const holderUs = holderPts.map((p) => zSign * p.z);
        const barEndU = Math.max(28, ...holderUs);
        const frontU = Math.max(-8.0, Math.min(...holderUs));

        // Sample cylindrical shank bounds [barBotR, barTopR] near the rear of the boring bar
        const rearSampleZ = zSign * Math.max(frontU + 14, barEndU * 0.78);
        const rearSpan = samplePolygonSpanAtZ(holderPts, rearSampleZ, -2 - barD, -2);
        const barTopR = rearSpan.top;
        const barBotR = rearSpan.bot;
        const barCenterY = (barTopR + barBotR) * 0.5;
        const actualBarR = Math.max(2.5, (barTopR - barBotR) * 0.5);

        const insUs = geom.insertPolygon.map((p) => zSign * p.z);
        const maxInsU = Math.max(2, ...insUs);
        const minInsR = Math.min(...geom.insertPolygon.map((p) => p.r));

        // Chip gash floor sits cleanly below the insert pocket while staying near the bar center
        const chipFloorY = Math.max(
          barCenterY - actualBarR * 0.46,
          Math.min(barCenterY + actualBarR * 0.18, minInsR - 0.35)
        );

        const pocketWallEndU = Math.min(barEndU - 10, maxInsU + 1.8);
        const nominalNeckU = Math.max(
          pocketWallEndU + 2.6,
          Math.min(barEndU * 0.45, hg?.neckReachMm ?? Math.max(10, barD * 1.05))
        );
        const gashEndU = Math.min(barEndU - 7, nominalNeckU);
        const neckEndU = Math.min(barEndU - 2.5, gashEndU + Math.max(4.5, actualBarR * 0.85));

        // 3A. Precision Milled V-Pocket Locating Shoulder (strictly inside cylinder)
        let shoulderPoly = clipPolygon2D(bodyPts, (p) => pocketWallEndU - zSign * p.z);
        shoulderPoly = clipPolygon2D(shoulderPoly, (p) => p.r - chipFloorY);
        if (shoulderPoly.length >= 3) {
          const shoulderMesh = createExtrudedPlaneZYMesh(
            shoulderPoly,
            insX0,
            insX1,
            shankMat
          );
          const shoulderEdges = new THREE.LineSegments(
            new THREE.EdgesGeometry(shoulderMesh.geometry, 28),
            holderEdgeMat
          );
          addHolderObjects(shoulderMesh, shoulderEdges);
        }

        // 3B. Sculpted 5-Axis Cylindrical Boring Head (+X/+Y gash for M03 Inverted RH, -X/+Y gash for M04 Face-Up LH)
        const headGeo = createSculptedBoringHeadGeometry({
          envelopePoly: holderPts,
          zSign,
          pocketSign,
          frontU,
          pocketWallEndU,
          gashEndU,
          neckEndU,
          barTopR,
          barBotR,
          chipFloorY,
          insThick,
        });
        const headMesh = new THREE.Mesh(headGeo, shankMat);
        const headEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(headGeo, 28),
          holderEdgeMat
        );
        addHolderObjects(headMesh, headEdges);

        // 3C. Internal Through-Coolant Outlet Port on the Gash Ramp Aimed at the Cutting Tip
        const coolantNozzleR = Math.max(0.55, actualBarR * 0.095);
        const coolantGeo = new THREE.CylinderGeometry(coolantNozzleR, coolantNozzleR, 0.9, 14);
        coolantGeo.rotateX(Math.PI * 0.5);
        const coolantPort = new THREE.Mesh(coolantGeo, darkHardwareMat);
        coolantPort.position.set(
          pocketSign * actualBarR * 0.34,
          chipFloorY + (barTopR - chipFloorY) * 0.42,
          zSign * (gashEndU + (neckEndU - gashEndU) * 0.42)
        );
        addHolderObjects(coolantPort);

        // 4. Solid Ground Cylindrical Steel Boring Bar Shank — Centered on X = 0!
        const shaftLen = Math.max(4, barEndU - neckEndU);
        const shaftGeo = new THREE.CylinderGeometry(actualBarR, actualBarR, shaftLen, 36);
        shaftGeo.rotateX(Math.PI * 0.5);
        const shaftMesh = new THREE.Mesh(shaftGeo, shankMat);
        shaftMesh.position.set(0, barCenterY, zSign * (neckEndU + barEndU) * 0.5);
        const shaftEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(shaftGeo, 30),
          holderEdgeMat
        );
        shaftEdges.position.copy(shaftMesh.position);
        addHolderObjects(shaftMesh, shaftEdges);

        // 5. Rear Turret Split-Sleeve Boring Bar Holder & Clamping Collar (outside bore behind barEndU)
        const sleeveMat = new THREE.MeshStandardMaterial({
          color: 0x202329,
          metalness: 0.88,
          roughness: 0.28,
        });
        const sleeveR = Math.max(actualBarR + 5.0, actualBarR * 1.52);
        const flangeR = sleeveR + 4.2;
        const u0 = barEndU - 0.5;
        const sleeveAxial = [
          { r: actualBarR * 0.98, z: u0 },
          { r: sleeveR * 0.85, z: u0 + 1.4 },
          { r: sleeveR, z: u0 + 3.2 },
          { r: sleeveR, z: u0 + 17.5 },
          { r: sleeveR * 0.92, z: u0 + 18.5 },
          { r: sleeveR * 0.92, z: u0 + 20.5 },
          { r: flangeR, z: u0 + 21.8 },
          { r: flangeR, z: u0 + 30.0 },
          { r: 0, z: u0 + 30.0 },
        ];
        const sleevePts = sleeveAxial.map((pt) => new THREE.Vector2(pt.r, pt.z));
        const sleeveGeo = new THREE.LatheGeometry(sleevePts, 36);
        sleeveGeo.rotateX(Math.PI * 0.5);
        sleeveGeo.computeVertexNormals();
        const sleeveMesh = new THREE.Mesh(sleeveGeo, sleeveMat);
        sleeveMesh.position.set(0, barCenterY, 0);
        const sleeveEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(sleeveGeo, 30),
          holderEdgeMat
        );
        sleeveEdges.position.copy(sleeveMesh.position);

        // Two radial clamping set-screws on top of the split-bushing sleeve
        const clampScrewR = Math.max(1.6, actualBarR * 0.22);
        const clampScrewGeo = new THREE.CylinderGeometry(clampScrewR, clampScrewR, 2.4, 12);
        const clampScrew1 = new THREE.Mesh(clampScrewGeo, darkHardwareMat);
        clampScrew1.position.set(0, barCenterY + sleeveR - 0.6, u0 + 7.5);
        const clampScrew2 = new THREE.Mesh(clampScrewGeo, darkHardwareMat);
        clampScrew2.position.set(0, barCenterY + sleeveR - 0.6, u0 + 13.5);

        addHolderObjects(sleeveMesh, sleeveEdges, clampScrew1, clampScrew2);
      }
    } else if (geom.category === 'GROOVE') {
      const insThick = 4.5;
      const jawHeight = Math.min(6, Math.max(3, effThickness * 0.22));
      const [insX0, insX1] = extSpan(0, insThick);
      const [seatX0, seatX1] = extSpan(insThick, effThickness);
      const [fullX0, fullX1] = extSpan(0, effThickness);

      // 1. Grooving / Parting carbide insert: cutting rake face strictly at X = 0
      const insMesh = createExtrudedPlaneZYMesh(
        geom.insertPolygon,
        insX0,
        insX1,
        insertMat
      );
      const insEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(insMesh.geometry, 24),
        insertEdgeMat
      );
      grp.add(insMesh, insEdges);

      if (isCustomHolder) {
        const customMesh = createExtrudedPlaneZYMesh(
          geom.holderBodyPolygon || geom.holderPolygon,
          fullX0,
          fullX1,
          shankMat
        );
        const customEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(customMesh.geometry, 24),
          holderEdgeMat
        );
        addHolderObjects(customMesh, customEdges);
      } else {
        // 2. One-piece holder (MGEH / CoroCut 1-2): blade seat behind the insert, then the blade,
        //    head and square shank as a single solid at full shank height.
        const seatMesh = createExtrudedPlaneZYMesh(geom.holderPolygon, seatX0, seatX1, shankMat);
        addHolderObjects(seatMesh);
        const bodyMesh = createExtrudedPlaneZYMesh(
          geom.holderBodyPolygon || geom.holderPolygon,
          fullX0,
          fullX1,
          shankMat
        );
        const bodyEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(bodyMesh.geometry, 24),
          holderEdgeMat
        );
        addHolderObjects(bodyMesh, bodyEdges);

        // 3. Upper clamp jaw on the rake-face side, pinching the insert behind its cutting edge
        if (geom.clampJawPolygon) {
          const [jawX0, jawX1] = extSpan(-jawHeight, 0);
          const jawMesh = createExtrudedPlaneZYMesh(geom.clampJawPolygon, jawX0, jawX1, shankMat);
          const jawEdges = new THREE.LineSegments(
            new THREE.EdgesGeometry(jawMesh.geometry, 24),
            holderEdgeMat
          );
          addHolderObjects(jawMesh, jawEdges);
        }

        // 4. Single clamp screw through the jaw into the head
        if (geom.screwCenter) {
          const screwR = geom.screwRadius || 2.6;
          const screwLen = jawHeight + 4;
          const screw = new THREE.Mesh(
            new THREE.CylinderGeometry(screwR, screwR, screwLen, 18),
            shimMat
          );
          screw.rotation.z = Math.PI * 0.5;
          const [screwX0, screwX1] = extSpan(-jawHeight - 0.05, 4);
          screw.position.set((screwX0 + screwX1) * 0.5, geom.screwCenter.r, geom.screwCenter.z);
          addHolderObjects(screw);
        }
      }
    } else if (geom.category === 'FACE_GROOVE') {
      const insThick = 4.5;
      const [insX0, insX1] = extSpan(0, insThick);
      const [seatX0, seatX1] = extSpan(insThick, effThickness);
      const [fullX0, fullX1] = extSpan(0, effThickness);

      const insMesh = createExtrudedPlaneZYMesh(geom.insertPolygon, insX0, insX1, insertMat);
      const insEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(insMesh.geometry, 24),
        insertEdgeMat
      );
      grp.add(insMesh, insEdges);

      if (!isCustomHolder) {
        // Blade seat behind the insert; the blade and shank are one solid (no separate shank block)
        const pocketMesh = createExtrudedPlaneZYMesh(geom.holderPolygon, seatX0, seatX1, shankMat);
        addHolderObjects(pocketMesh);
      }
      const bodyMesh = createExtrudedPlaneZYMesh(
        geom.holderBodyPolygon || geom.holderPolygon,
        fullX0,
        fullX1,
        shankMat
      );
      const bodyEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(bodyMesh.geometry, 24),
        holderEdgeMat
      );
      addHolderObjects(bodyMesh, bodyEdges);
    } else {
      // OD_TURN & THREAD ISO External Tool Holders (CNMG, DNMG, VNMG, WNMG, TNMG, SNMG, RCMT, 16ER/16EL AG60)
      const icVal = tool.ic || 12.7;
      const insThick =
        tool.shape === 'TH'
          ? resolveLaydownThreadInsert(tool).thickness
          : nominalIsoInsertThickness(tool.insert) ?? (icVal >= 12 ? 4.76 : 3.97);
      const shimThick = 3.18;
      const pocketDepth = Math.min(insThick + shimThick, Math.max(1, effThickness - 0.5));
      const [insX0, insX1] = extSpan(0, insThick);
      const [shimX0, shimX1] = extSpan(insThick, pocketDepth);
      const [floorX0, floorX1] = extSpan(pocketDepth, effThickness);
      const [fullX0, fullX1] = extSpan(0, effThickness);

      // 1. Indexable Carbide Insert: rake face strictly at X = 0 (+X_three normal when Inverted M03, -X_three when Face-Up M04)
      const insBevel = { thickness: 0.12, size: 0.09, segments: 2 };
      const insMesh = createExtrudedPlaneZYMesh(
        geom.insertPolygon,
        insX0,
        insX1,
        insertMat,
        insBevel
      );
      const insEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(insMesh.geometry, 24),
        insertEdgeMat
      );
      grp.add(insMesh, insEdges);

      // 2. Carbide Under-Shim directly behind the insert rake seat
      if (geom.shimPolygon && pocketDepth > insThick + 0.2) {
        const shimMesh = createExtrudedPlaneZYMesh(
          geom.shimPolygon,
          shimX0,
          shimX1,
          shimMat
        );
        addHolderObjects(shimMesh);
      }

      if (isCustomHolder) {
        const customMesh = createExtrudedPlaneZYMesh(
          geom.holderBodyPolygon || geom.holderPolygon,
          fullX0,
          fullX1,
          shankMat
        );
        const customEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(customMesh.geometry, 24),
          holderEdgeMat
        );
        addHolderObjects(customMesh, customEdges);
      } else {
        // 3. Recessed Tool Holder Pocket Backing Seat (behind insert & shim; visible from operator side when Inverted!)
        const pocketFloorMesh = createExtrudedPlaneZYMesh(
          geom.holderPolygon,
          floorX0,
          floorX1,
          shankMat
        );
        const pocketFloorEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(pocketFloorMesh.geometry, 24),
          holderEdgeMat
        );
        addHolderObjects(pocketFloorMesh, pocketFloorEdges);

        // 4. Full-Height ISO Tool Holder Body & Square Shank behind the insert pocket shoulders
        if (geom.holderBodyPolygon) {
          const holderBodyMesh = createExtrudedPlaneZYMesh(
            geom.holderBodyPolygon,
            fullX0,
            fullX1,
            shankMat
          );
          const holderEdges = new THREE.LineSegments(
            new THREE.EdgesGeometry(holderBodyMesh.geometry, 24),
            holderEdgeMat
          );
          addHolderObjects(holderBodyMesh, holderEdges);
        }
      }

      // 5. Flush Center Locking Screw / Lever Pin entering from the rake face side
      if (geom.screwCenter) {
        const screwR = geom.screwRadius || 2.1;
        const screwLen = Math.min(effThickness, pocketDepth + 3);
        const screw = new THREE.Mesh(
          new THREE.CylinderGeometry(screwR, screwR, screwLen, 18),
          shimMat
        );
        screw.rotation.z = Math.PI * 0.5;
        const screwXSign = rakeFacesPlusX ? -1 : 1;
        screw.position.set(
          screwXSign * (0.05 + screwLen * 0.5),
          geom.screwCenter.r,
          geom.screwCenter.z
        );
        addHolderObjects(screw);
      }
    }
  }, []);

  // Synchronize toolholder visibility
  useEffect(() => {
    showHolderRef.current = showHolder;
    const grp = toolHolderGroupRef.current;
    if (grp) {
      grp.traverse((obj) => {
        if (obj.userData?.isToolHolder) {
          obj.visible = showHolder;
        }
      });
    }
    requestRenderRef.current();
  }, [showHolder]);

  useEffect(() => {
    if (toolHolderGroupRef.current) styleToolEdges(toolHolderGroupRef.current, realisticView);
    requestRenderRef.current();
  }, [realisticView]);

  // Synchronize 3D viewport backdrop, fog, hemisphere fill, and reference grid with active theme
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const bgHex = isLight ? 0xd8dde5 : 0x16171a;
    scene.background = new THREE.Color(bgHex);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.setHex(bgHex);
    }
    if (hemiLightRef.current) {
      hemiLightRef.current.color.setHex(isLight ? 0xf2f5fa : 0xe4e4e7);
      hemiLightRef.current.groundColor.setHex(isLight ? 0x8e97a8 : 0x18181b);
      hemiLightRef.current.intensity = isLight ? 0.85 : 0.65;
    }
    if (clMatRef.current) {
      clMatRef.current.color.setHex(isLight ? 0x5c6678 : 0x52555e);
    }
    if (gridRef.current) {
      scene.remove(gridRef.current);
      gridRef.current.geometry.dispose();
      if (Array.isArray(gridRef.current.material)) {
        gridRef.current.material.forEach((m) => m.dispose());
      } else {
        gridRef.current.material.dispose();
      }
    }
    const nextGrid = new THREE.GridHelper(
      280,
      28,
      isLight ? 0x9aa4b5 : 0x32353c,
      isLight ? 0xbfc7d4 : 0x23252a
    );
    nextGrid.position.set(0, gridRef.current?.position.y ?? -52, -30);
    scene.add(nextGrid);
    gridRef.current = nextGrid;
    requestRenderRef.current();
  }, [isLight]);

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const initLight = isLightRef.current;
    const bgHex = initLight ? 0xd8dde5 : 0x16171a;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.0014);
    sceneRef.current = scene;

    const w = container.clientWidth || 900;
    const h = container.clientHeight || 600;
    container.parentElement?.style.setProperty('--viewport-height', `${h}px`);
    const camera = new THREE.PerspectiveCamera(38, w / h, 0.5, 2500);
    // Operator view from -X so that -Z (Chuck) is on the LEFT and +Z (Tailstock/Turret) is on the RIGHT
    camera.position.set(-135, 80, 58);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    const gl = renderer.getContext();
    const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = rendererInfo
      ? String(gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL))
      : '';
    const actualSoftwareGl = rendererName ? isSoftwareRenderer(rendererName) : isSoftwareGl;
    setRenderBackend(
      rendererName
        ? `${actualSoftwareGl ? 'Software' : 'Hardware'} WebGL: ${rendererName}`
        : 'WebGL renderer details unavailable; hardware acceleration is requested'
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(actualSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !actualSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.setSize(w, h, false);
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Studio Environment Map via RoomEnvironment + PMREMGenerator
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const studio = new RoomEnvironment();
    const panelGeometry = new THREE.PlaneGeometry(12, 6);
    const panelMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(4, 3.9, 3.7),
      side: THREE.DoubleSide,
    });
    const panel = new THREE.Mesh(panelGeometry, panelMaterial);
    panel.position.set(-11, 8, 0);
    panel.rotation.y = Math.PI / 2;
    studio.add(panel);
    const topPanel = new THREE.Mesh(panelGeometry, panelMaterial);
    topPanel.position.set(0, 16, -2);
    topPanel.rotation.x = Math.PI / 2;
    studio.add(topPanel);
    scene.environment = pmremGenerator.fromScene(studio, 0.04).texture;
    studio.dispose();
    pmremGenerator.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !actualSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0, -28);
    controlsRef.current = controls;

    // Cancel camera preset transition if user grabs OrbitControls
    const onControlStart = () => {
      cameraTransitionActiveRef.current = false;
    };
    controls.addEventListener('start', onControlStart);

    // 3-Point Warm/Cool Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(
      initLight ? 0xf2f5fa : 0xe4e4e7,
      initLight ? 0x8e97a8 : 0x18181b,
      initLight ? 0.85 : 0.65
    );
    scene.add(hemiLight);
    hemiLightRef.current = hemiLight;

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
    keyLight.position.set(-135, 175, 85);
    if (!actualSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.camera.left = -120;
      keyLight.shadow.camera.right = 120;
      keyLight.shadow.camera.top = 120;
      keyLight.shadow.camera.bottom = -120;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.far = 1500;
    }
    scene.add(keyLight);
    keyLightRef.current = keyLight;

    const rimLight = new THREE.DirectionalLight(0xd4d4d8, 0.55);
    rimLight.position.set(120, -65, -75);
    scene.add(rimLight);

    // Ground Reference Grid
    const grid = new THREE.GridHelper(
      280,
      28,
      initLight ? 0x9aa4b5 : 0x32353c,
      initLight ? 0xbfc7d4 : 0x23252a
    );
    grid.position.set(0, -52, -30);
    scene.add(grid);
    gridRef.current = grid;
    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(3000, 3000),
      new THREE.ShadowMaterial({ opacity: 0.2, depthWrite: false })
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = -52.1;
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);
    shadowFloorRef.current = shadowFloor;

    // Spindle Centerline & Coordinate Axes (+Z blue axial, +X green radial)
    const clGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, -150),
      new THREE.Vector3(0, 0, 55),
    ]);
    const clMat = new THREE.LineDashedMaterial({
      color: initLight ? 0x5c6678 : 0x52555e,
      dashSize: 4,
      gapSize: 3,
    });
    clMatRef.current = clMat;
    const clLine = new THREE.Line(clGeo, clMat);
    clLine.computeLineDistances();
    scene.add(clLine);

    scene.add(
      new THREE.ArrowHelper(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(0, 0, 0),
        36,
        0x38bdf8,
        4.5,
        2.2
      )
    );
    scene.add(
      new THREE.ArrowHelper(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0, 0),
        36,
        0x22c55e,
        4.5,
        2.2
      )
    );

    const spindleIndicatorGroup = new THREE.Group();
    const chuckGroup = new THREE.Group();
    const stockGroup = new THREE.Group();
    const partGroup = new THREE.Group();
    const toolpathsGroup = new THREE.Group();
    const toolHolderGroup = new THREE.Group();
    const measureGroup = new THREE.Group();
    spindleIndicatorGroupRef.current = spindleIndicatorGroup;
    chuckGroupRef.current = chuckGroup;
    stockGroupRef.current = stockGroup;
    partGroupRef.current = partGroup;
    toolpathsGroupRef.current = toolpathsGroup;
    toolHolderGroupRef.current = toolHolderGroup;
    measureGroupRef.current = measureGroup;
    scene.add(
      spindleIndicatorGroup,
      chuckGroup,
      stockGroup,
      partGroup,
      toolpathsGroup,
      toolHolderGroup,
      measureGroup
    );

    const trailGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 0),
    ]);
    const activeTrailLine = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({ color: 0xffffff })
    );
    activeTrailLineRef.current = activeTrailLine;
    scene.add(activeTrailLine);

    // Software WebGL safe on-demand render scheduler
    // CRITICAL: Never call renderer.setSize() inside ResizeObserver directly before paint,
    // because mutating canvas.width / canvas.height clears the WebGL drawing buffer to black!
    // Instead, record pending dimensions and apply renderer.setSize(..., false) synchronously
    // inside requestAnimationFrame immediately before renderer.render(scene, camera).
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let currentWidth = w;
    let currentHeight = h;
    let pendingWidth = w;
    let pendingHeight = h;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        renderDirty = false;
        const dt = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;

        if (pendingWidth !== currentWidth || pendingHeight !== currentHeight) {
          currentWidth = pendingWidth;
          currentHeight = pendingHeight;
          camera.aspect = currentWidth / currentHeight;
          camera.updateProjectionMatrix();
          renderer.setSize(currentWidth, currentHeight, false);
        }

        if (cameraTransitionActiveRef.current) {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, 7, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, 7, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, 7, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetLookAt.x, 7, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetLookAt.y, 7, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetLookAt.z, 7, dt);
          if (
            camera.position.distanceToSquared(_targetCamPos) < 0.25 &&
            controls.target.distanceToSquared(_targetLookAt) < 0.25
          ) {
            cameraTransitionActiveRef.current = false;
          } else {
            renderDirty = true;
          }
        }

        if (controls.enableDamping) {
          if (controls.update()) {
            // Damping still settling
          }
        } else {
          controls.update();
        }

        // Smooth visual chuck rotation during active simulation playback (when Chuck Spin is enabled):
        // M03 Forward CW (+rotation.z) brings top of workpiece (+Y) toward operator (-X_three)!
        // M04 Reverse CCW (-rotation.z) spins top of workpiece away from operator (+X_three)!
        if (
          simPlayingRef.current &&
          spinChuckRef.current &&
          chuckGroupRef.current &&
          activeSpindleDirRef.current !== 'OFF'
        ) {
          const spinSign = activeSpindleDirRef.current === 'CCW' ? -1 : 1;
          chuckGroupRef.current.rotation.z =
            (chuckGroupRef.current.rotation.z + spinSign * dt * 8.5) % (Math.PI * 2);
          renderDirty = true;
        }

        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (actualSoftwareGl) afterDraw(done);
        else done();
      });
    }

    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);

    const ro = new ResizeObserver(() => {
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (cw > 0 && ch > 0 && (cw !== pendingWidth || ch !== pendingHeight)) {
        container.parentElement?.style.setProperty('--viewport-height', `${ch}px`);
        pendingWidth = cw;
        pendingHeight = ch;
        requestRender();
      }
    });
    ro.observe(container);

    // Keyboard shortcut: 'M' to toggle 3D metrology probe, Escape to close Layers menu
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA' ||
        document.activeElement?.tagName === 'SELECT'
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'm') {
        setHoverProbe3D((prev) => (prev === null ? prev : null));
        setMeasureMode((prev) => !prev);
      } else if (e.key === 'Escape') {
        setLayersMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      renderBusy = false;
    };
    const onContextRestored = () => {
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    requestRender();

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
      ro.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', requestRender);
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      scene.environment?.dispose();
      shadowFloor.geometry.dispose();
      (shadowFloor.material as THREE.Material).dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Synchronize chuck spin toggle & wake render loop when playback starts
  useEffect(() => {
    if (!spinChuck && chuckGroupRef.current) {
      chuckGroupRef.current.rotation.z = 0;
    }
    requestRenderRef.current();
  }, [spinChuck, simPlaying]);

  // Rebuild static 3D Lathe Chuck, Stock Envelope, and Toolpath Lines ONLY when setup or segments change
  useEffect(() => {
    const chuckGroup = chuckGroupRef.current;
    const stockGroup = stockGroupRef.current;
    const toolpathsGroup = toolpathsGroupRef.current;
    if (!chuckGroup || !stockGroup || !toolpathsGroup) return;

    clearThreeGroup(chuckGroup);
    clearThreeGroup(stockGroup);
    clearThreeGroup(toolpathsGroup);
    lastSpindleIndDirRef.current = '';

    const stockR = stock.od * 0.5;
    const wh = computeWorkholdingGeometry(stock);
    const chuckFaceZ = wh.chuckFaceZ;
    const chuckR = wh.chuckOuterR;
    const floorY = -Math.max(52, chuckR + 4, stockR + 4);
    if (gridRef.current) gridRef.current.position.y = floorY;
    if (shadowFloorRef.current) shadowFloorRef.current.position.y = floorY - 0.1;
    if (keyLightRef.current) {
      const extent = Math.max(150, stock.length + chuckR);
      const shadowCamera = keyLightRef.current.shadow.camera;
      shadowCamera.left = -extent;
      shadowCamera.right = extent;
      shadowCamera.top = extent;
      shadowCamera.bottom = -extent;
      shadowCamera.updateProjectionMatrix();
    }
    const chuckBodyLen = Math.max(30, wh.chuckFaceZ - wh.chuckBackZ);
    const isB208 = wh.chuckId === 'chuck_200_power';
    const isKitagawaHard = stock.jawsId === 'jaws_kitagawa_hb08a1';
    const isKitagawaSoft = stock.jawsId === 'jaws_kitagawa_sb08b1';
    const isSoftJaws =
      stock.jawsId === 'jaws_soft_bored' || isKitagawaSoft || stock.jawAnchor === 'bore_pocket';
    const isCustomJaws =
      Boolean(stock.customJawProfile) &&
      (stock.jawsId === 'jaws_custom' ||
        stock.jawsId === stock.customJawProfile?.id ||
        stock.jawAnchor === 'custom_profile');

    // 1. COMPOSITE 3-JAW LATHE CHUCK + STEPPED / SOFT-BORED / CUSTOM JAWS HONORING JAW ANCHOR
    const bodyMat = new THREE.MeshStandardMaterial({
      color: isB208 ? 0x707783 : 0x35373e,
      metalness: 0.82,
      roughness: 0.4,
      bumpMap: getHardwareBumpMap(),
      bumpScale: 0.012,
    });
    const backplateMat = new THREE.MeshStandardMaterial({
      color: 0x222429,
      metalness: 0.75,
      roughness: 0.52,
    });
    const jawMat = new THREE.MeshStandardMaterial({
      color: isSoftJaws || isCustomJaws ? 0x767c89 : 0x63666f,
      metalness: 0.88,
      roughness: isSoftJaws || isCustomJaws ? 0.42 : 0.34,
      bumpMap: getHardwareBumpMap(),
      bumpScale: 0.018,
    });
    const jawEdgeMat = new THREE.LineBasicMaterial({
      color: 0x9ca3af,
      transparent: true,
      opacity: realisticView ? 0.18 : 0.45,
    });
    const boltMat = new THREE.MeshStandardMaterial({
      color: 0x16171a,
      metalness: 0.8,
      roughness: 0.4,
    });

    // Revolved annulus leaves a real through-hole instead of painting a recess on a solid cylinder.
    const bodyGeo = new THREE.LatheGeometry([
      new THREE.Vector2(wh.chuckBoreR, -chuckBodyLen),
      new THREE.Vector2(chuckR - 2, -chuckBodyLen),
      new THREE.Vector2(chuckR, -chuckBodyLen + 2),
      new THREE.Vector2(chuckR, -2),
      new THREE.Vector2(chuckR - 2, 0),
      new THREE.Vector2(wh.chuckBoreR, 0),
      new THREE.Vector2(wh.chuckBoreR, -chuckBodyLen),
    ], 96);
    bodyGeo.rotateX(Math.PI * 0.5);
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.position.set(0, 0, chuckFaceZ);
    chuckGroup.add(bodyMesh);

    // Part 2: Stepped Spindle Backplate Flange
    if (!isB208) {
      const backGeo = new THREE.CylinderGeometry(chuckR * 1.05, chuckR * 1.05, 12, 48);
      backGeo.rotateX(Math.PI * 0.5);
      const backMesh = new THREE.Mesh(backGeo, backplateMat);
      backMesh.position.set(0, 0, wh.chuckBackZ - 6);
      chuckGroup.add(backMesh);
    }

    // Part 3: Center Thru-Hole Recess Ring
    const ringGeo = new THREE.RingGeometry(
      wh.chuckBoreR,
      isB208 ? 33 : Math.max(wh.chuckBoreR + 4, stockR + 6),
      36
    );
    const ringMesh = new THREE.Mesh(ringGeo, backplateMat);
    ringMesh.position.set(0, 0, chuckFaceZ + 0.15);
    chuckGroup.add(ringMesh);

    // The 2D centre section remains straight; Kitagawa lands are circular across the jaw width.
    const jawShape = new THREE.Shape();
    wh.jawPolygon2D.forEach((pt, idx) => {
      if (idx === 0) jawShape.moveTo(pt.z, pt.r);
      else jawShape.lineTo(pt.z, pt.r);
    });
    jawShape.closePath();

    const baseJawGeo = isKitagawaHard || isKitagawaSoft
      ? createKitagawaJawGeometry(wh)
      : new THREE.ExtrudeGeometry(jawShape, {
      depth: wh.jawWidthMm,
      bevelEnabled: wh.jawPolygon2D.length <= 24,
      bevelThickness: 0.35,
      bevelSize: 0.3,
      bevelSegments: 2,
    });
    if (!isKitagawaHard && !isKitagawaSoft) {
      baseJawGeo.translate(0, 0, -wh.jawWidthMm * 0.5);
      baseJawGeo.rotateY(-Math.PI * 0.5);
    }

    // Part 4 & 5: 3 Radial Jaw Master Ways + 3 Extruded Stepped/Bored Jaws gripping the workpiece on wh.shoulderZ
    for (let j = 0; j < 3; j++) {
      const ang = (j * Math.PI * 2) / 3 + Math.PI / 6;
      const wayLen = Math.max(20, chuckR - wh.chuckBoreR - 4);
      const way = new THREE.Mesh(
        new THREE.BoxGeometry(isB208 ? 37 : wh.jawWidthMm * 0.82, wayLen, 4),
        backplateMat
      );
      const rWay = wh.chuckBoreR + wayLen * 0.5;
      way.position.set(Math.cos(ang) * rWay, Math.sin(ang) * rWay, chuckFaceZ - 1);
      way.rotation.z = ang - Math.PI * 0.5;
      chuckGroup.add(way);

      if (isB208) {
        const key = new THREE.Mesh(new THREE.BoxGeometry(14, wayLen, 3), jawMat);
        key.position.copy(way.position);
        key.position.z = chuckFaceZ;
        key.rotation.copy(way.rotation);
        chuckGroup.add(key);
      }

      const jawGeoInstance = baseJawGeo.clone();
      const jawMesh = new THREE.Mesh(jawGeoInstance, jawMat);
      jawMesh.rotation.z = ang - Math.PI * 0.5;
      chuckGroup.add(jawMesh);

      const jawEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(jawGeoInstance.clone(), 28),
        jawEdgeMat.clone()
      );
      jawEdges.rotation.z = ang - Math.PI * 0.5;
      chuckGroup.add(jawEdges);

      if (isKitagawaHard || isKitagawaSoft) {
        const baseR = Math.min(...wh.jawPolygon2D.map((point) => point.r));
        const unboredBaseR = isKitagawaSoft && stock.stockRunsThrough ? baseR - 9 : baseR;
        const offsets = isKitagawaHard ? [44, 69] : [46, 71];
        for (const offset of offsets) {
          const radius = unboredBaseR + offset;
          const z = isKitagawaHard && offset < 49 ? chuckFaceZ + 40 : wh.jawNoseZ;
          const seat = new THREE.Mesh(new THREE.RingGeometry(5.77, 9.5, 32), jawMat);
          seat.position.set(Math.cos(ang) * radius, Math.sin(ang) * radius, z + 0.05);
          chuckGroup.add(seat);
          const socket = new THREE.Mesh(new THREE.CircleGeometry(5.77, 6), backplateMat);
          socket.position.copy(seat.position);
          socket.position.z += 0.02;
          chuckGroup.add(socket);
        }
      }
    }
    baseJawGeo.dispose();
    jawEdgeMat.dispose();

    // Active Jaw Step Shoulder Witness Ring (subtle amber ring at Z = wh.shoulderZ, R = wh.gripR)
    const anchorRingGeo = new THREE.RingGeometry(
      Math.max(1, wh.gripR - 1.2),
      wh.gripR + 0.35,
      48
    );
    const anchorRingMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
    });
    const anchorRingMesh = new THREE.Mesh(anchorRingGeo, anchorRingMat);
    anchorRingMesh.position.set(0, 0, wh.shoulderZ + 0.08);
    chuckGroup.add(anchorRingMesh);

    // Part 6: 6 Socket Head Cap Bolts via InstancedMesh
    const boltGeo = new THREE.CylinderGeometry(isB208 ? 9 : 2.8, isB208 ? 9 : 2.8, 3, 32);
    boltGeo.rotateX(Math.PI * 0.5);
    const boltsInst = new THREE.InstancedMesh(boltGeo, boltMat, 6);
    for (let b = 0; b < 6; b++) {
      const bAng = isB208
        ? Math.floor(b / 2) * Math.PI * 2 / 3 + Math.PI / 6 + (b % 2 === 0 ? Math.PI / 4 : 5 * Math.PI / 12)
        : (b * Math.PI * 2) / 6;
      const rBolt = isB208 ? 66.7 : chuckR * 0.78;
      _dummyObj.position.set(
        Math.cos(bAng) * rBolt,
        Math.sin(bAng) * rBolt,
        chuckFaceZ - (isB208 ? 1.6 : -1)
      );
      _dummyObj.rotation.set(0, 0, 0);
      _dummyObj.scale.setScalar(1);
      _dummyObj.updateMatrix();
      boltsInst.setMatrixAt(b, _dummyObj.matrix);
      if (isB208) {
        const seat = new THREE.Mesh(new THREE.RingGeometry(5.77, 10, 32), jawMat);
        seat.position.set(Math.cos(bAng) * rBolt, Math.sin(bAng) * rBolt, chuckFaceZ + 0.03);
        chuckGroup.add(seat);
        const socket = new THREE.Mesh(new THREE.CircleGeometry(5.77, 6), boltMat);
        socket.position.set(Math.cos(bAng) * rBolt, Math.sin(bAng) * rBolt, chuckFaceZ + 0.05);
        chuckGroup.add(socket);
      }
    }
    boltsInst.instanceMatrix.needsUpdate = true;
    boltsInst.computeBoundingSphere();
    chuckGroup.add(boltsInst);
    chuckGroup.visible = showChuck;

    // 2. TRANSLUCENT STOCK BAR ENVELOPE (Supports both Bar Stock and Op 20 Flipped Custom Blank)
    const activeMat = getWorkMaterial(stock.materialId);
    const stockShellMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(activeMat.stockColorHex),
      transparent: true,
      opacity: realisticView ? 0.045 : 0.13,
      roughness: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const stockWireMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(activeMat.stockColorHex),
      transparent: true,
      opacity: realisticView ? 0.12 : 0.34,
    });

    if (stock.customStockPoly && stock.customStockPoly.length >= 3) {
      const stockPhiLength = cutaway ? Math.PI * 1.5 : Math.PI * 2;
      const stockPhiStart = cutaway ? -Math.PI * 0.5 : 0;
      const customPts: THREE.Vector2[] = stock.customStockPoly.map(
        (pt) => new THREE.Vector2(Math.max(0, pt.r), pt.z)
      );
      if (
        customPts.length >= 3 &&
        customPts[0].distanceTo(customPts[customPts.length - 1]) > 1e-4
      ) {
        customPts.push(customPts[0].clone());
      }
      const stkGeo = new THREE.LatheGeometry(customPts, 48, stockPhiStart, stockPhiLength);
      stkGeo.rotateX(Math.PI * 0.5);
      const stkMesh = new THREE.Mesh(stkGeo, stockShellMat);
      stkMesh.renderOrder = 2;
      const stkEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(stkGeo, 22),
        stockWireMat
      );
      stockGroup.add(stkMesh, stkEdges);
      if (cutaway) {
        const vertOutline = new THREE.BufferGeometry().setFromPoints(
          customPts.map((v) => new THREE.Vector3(0, v.x, v.y))
        );
        stockGroup.add(new THREE.Line(vertOutline, stockWireMat));
      }
    } else {
      const stockLen = Math.max(4, stock.faceAllow - wh.barBackZ);
      const stkGeo = new THREE.CylinderGeometry(stockR, stockR, stockLen, 44, 1, false);
      stkGeo.rotateX(Math.PI * 0.5);
      const stkMesh = new THREE.Mesh(stkGeo, stockShellMat);
      stkMesh.renderOrder = 2;
      stkMesh.position.set(0, 0, (stock.faceAllow + wh.barBackZ) * 0.5);

      const stkEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.CylinderGeometry(stockR, stockR, stockLen, 24)),
        stockWireMat
      );
      stkEdges.rotation.x = Math.PI * 0.5;
      stkEdges.position.copy(stkMesh.position);
      stockGroup.add(stkMesh, stkEdges);
    }
    stockGroup.visible = showStock;

    // 3. COLOR-CODED 3D TOOLPATHS (colors match the simulation legend by move type)
    const buckets: Record<string, { color: string; isRapid: boolean; coords: number[] }> = {};
    segments.forEach((seg) => {
      const isRapid = seg.type === 'RAPID';
      const colorHex = toolpathMoveColor(seg.type, isLight);
      const key = `${isRapid ? 'RAPID' : 'CUT'}_${colorHex}`;
      if (!buckets[key]) buckets[key] = { color: colorHex, isRapid, coords: [] };
      if (seg.arc) {
        const steps = 16;
        for (let i = 0; i < steps; i++) {
          const a0 = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * (i / steps);
          const a1 = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * ((i + 1) / steps);
          buckets[key].coords.push(
            0,
            seg.arc.cr + seg.arc.r * Math.sin(a0),
            seg.arc.cz + seg.arc.r * Math.cos(a0),
            0,
            seg.arc.cr + seg.arc.r * Math.sin(a1),
            seg.arc.cz + seg.arc.r * Math.cos(a1)
          );
        }
      } else {
        buckets[key].coords.push(
          0,
          seg.from.x * 0.5,
          seg.from.z,
          0,
          seg.to.x * 0.5,
          seg.to.z
        );
        if (seg.type === 'DRILL') {
          buckets[key].coords.push(0, -2.2, seg.to.z, 0, 2.2, seg.to.z);
        } else if (seg.type === 'GROOVE') {
          buckets[key].coords.push(
            0,
            seg.to.x * 0.5,
            seg.to.z - 0.55,
            0,
            seg.to.x * 0.5,
            seg.to.z + 0.55
          );
        }
      }
    });

    Object.values(buckets).forEach(({ color, isRapid, coords }) => {
      if (coords.length === 0) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color(color),
        transparent: isRapid,
        opacity: isRapid ? 0.45 : 0.94,
      });
      toolpathsGroup.add(new THREE.LineSegments(geo, mat));
    });
    toolpathsGroup.visible = showToolpaths;

    enableObjectShadows(chuckGroup);
    requestRenderRef.current();
  }, [stock, segments, cutaway, showStock, showToolpaths, showChuck, turret, isLight, realisticView]);

  // Rebuild dynamic Revolved Workpiece (partGroup) when target contours or live Dexel cross-sections update
  useEffect(() => {
    const partGroup = partGroupRef.current;
    if (!partGroup) return;
    clearThreeGroup(partGroup);

    const stockR = stock.od * 0.5;
    const activeMat = getWorkMaterial(stock.materialId);

    // FINISHED OR IN-PROCESS REVOLVED PART (Multi-Island LatheGeometry with Creased Hard Edges & Solid-Capped 3/4 Cutaway)
    const rawPolysToRender: Array<Array<{ z: number; r: number }>> = [];

    if (liveCut && residualPolys && residualPolys.length > 0) {
      for (const poly of residualPolys) {
        if (poly && poly.length >= 3) {
          rawPolysToRender.push(poly);
        }
      }
    } else if (liveCut && residualPoly && residualPoly.length >= 3) {
      rawPolysToRender.push(residualPoly);
    }

    if (rawPolysToRender.length === 0 && !(liveCut && residualPolys)) {
      const targetPts: Array<{ z: number; r: number }> = [];
      const odPoly = resolveProfile(odProfile).poly;
      const idPoly = resolveProfile(idProfile).poly;

      if (odPoly.length >= 2) {
        const firstOd = odPoly[0];
        const lastOd = odPoly[odPoly.length - 1];

        if (idPoly.length >= 2) {
          const firstId = idPoly[0];
          const lastId = idPoly[idPoly.length - 1];
          const isBlindBore = lastId.z > lastOd.z + 0.2 && stock.id <= 0.05;

          // Trace ID bore from back to front
          for (let i = idPoly.length - 1; i >= 0; i--) {
            targetPts.push({ r: Math.max(0.01, idPoly[i].r), z: idPoly[i].z });
          }
          // Connect front ID to front OD
          odPoly.forEach((p) => targetPts.push({ r: Math.max(0.01, p.r), z: p.z }));

          if (isBlindBore) {
            targetPts.push({ r: 0, z: lastOd.z });
            targetPts.push({ r: 0, z: lastId.z });
          } else {
            targetPts.push({ r: Math.max(0.01, lastId.r), z: lastOd.z });
          }
          targetPts.push({
            r: Math.max(0.01, isBlindBore ? lastId.r : firstId.r),
            z: isBlindBore ? lastId.z : idPoly[idPoly.length - 1].z,
          });
        } else {
          targetPts.push({ r: 0, z: firstOd.z });
          odPoly.forEach((p) => targetPts.push({ r: Math.max(0, p.r), z: p.z }));
          targetPts.push({ r: 0, z: lastOd.z });
          targetPts.push({ r: 0, z: firstOd.z });
        }
      }
      if (targetPts.length >= 3) {
        rawPolysToRender.push(targetPts);
      }
    }

    if (rawPolysToRender.length > 0) {
      const phiLength = cutaway ? Math.PI * 1.5 : Math.PI * 2;
      const phiStart = cutaway ? -Math.PI * 0.5 : 0;
      const turnedBump = getLatheTurnedBumpMap();
      const partMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(activeMat.viewportColorHex),
        metalness: activeMat.metalness,
        roughness: activeMat.roughness,
        clearcoat: activeMat.clearcoat,
        clearcoatRoughness: 0.18,
        bumpMap: turnedBump,
        bumpScale: 0.015,
        side: THREE.DoubleSide,
      });

      const capMat = new THREE.MeshBasicMaterial({
        color: isLight ? 0xd1d7e0 : 0x303744,
        side: THREE.DoubleSide,
        // Bias only the filled wall depth so coplanar toolpaths remain visible.
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const horizontalCapMat = capMat.clone();
      horizontalCapMat.color.setHex(isLight ? 0xbcc5d2 : 0x242b36);

      const outlineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
      const creaseCosThreshold = Math.cos((18 * Math.PI) / 180);

      // Identify the chuck-anchored workpiece (minimum Z vertex closest to jaws); other polys are detached cutoff slugs
      let chuckedIdx = 0;
      let lowestMinZ = Infinity;
      rawPolysToRender.forEach((poly, idx) => {
        const polyMinZ = poly.reduce((m, pt) => Math.min(m, pt.z), Infinity);
        if (polyMinZ < lowestMinZ) {
          lowestMinZ = polyMinZ;
          chuckedIdx = idx;
        }
      });
      const hasDetachedSlug = liveCut && effectiveDropSlug && rawPolysToRender.length > 1;
      const catcherDropY = -Math.max(stockR + 18, 34);

      if (hasDetachedSlug) {
        const trayMat = new THREE.MeshStandardMaterial({
          color: 0x26282e,
          metalness: 0.7,
          roughness: 0.45,
          transparent: true,
          opacity: 0.88,
        });
        const trayEdgeMat = new THREE.LineBasicMaterial({ color: 0xf59e0b });
        const trayW = Math.max(44, stockR * 2.2);
        const trayL = Math.max(46, stock.length * 0.75);
        const trayZCenter = -stock.length * 0.35;
        const trayFloor = new THREE.Mesh(new THREE.BoxGeometry(trayW, 2.5, trayL), trayMat);
        trayFloor.position.set(0, catcherDropY - Math.max(12, stockR * 0.85), trayZCenter);
        const trayEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(trayFloor.geometry),
          trayEdgeMat
        );
        trayEdges.position.copy(trayFloor.position);
        const lipGeo = new THREE.BoxGeometry(trayW, 8, 2);
        const lipFront = new THREE.Mesh(lipGeo, trayMat);
        lipFront.position.set(
          0,
          trayFloor.position.y + 4,
          trayZCenter + trayL * 0.5 - 1
        );
        trayFloor.userData.nonWorkpiece = true;
        lipFront.userData.nonWorkpiece = true;
        partGroup.add(trayFloor, trayEdges, lipFront);
      }

      rawPolysToRender.forEach((poly, polyIdx) => {
        // Deduplicate consecutive identical points and ensure closed loop
        const cleanSectionPts: Array<{ r: number; z: number }> = [];
        for (const p of poly) {
          const clamped = { r: Math.max(0, p.r), z: p.z };
          const prev = cleanSectionPts[cleanSectionPts.length - 1];
          if (!prev || Math.hypot(clamped.r - prev.r, clamped.z - prev.z) > 1e-4) {
            cleanSectionPts.push(clamped);
          }
        }
        if (cleanSectionPts.length < 3) return;

        const firstPt = cleanSectionPts[0];
        const lastPt = cleanSectionPts[cleanSectionPts.length - 1];
        if (Math.hypot(firstPt.r - lastPt.r, firstPt.z - lastPt.z) > 1e-4) {
          cleanSectionPts.push({ r: firstPt.r, z: firstPt.z });
        }

        // Duplicate sharp corner vertices (> 18 deg turn angle) so LatheGeometry computes
        // crisp hard-edge normals on shoulders, grooves, threads & insert imprints while keeping smooth normals on arcs/fillets
        const lathePts: THREE.Vector2[] = [];
        for (let i = 0; i < cleanSectionPts.length; i++) {
          const cur = cleanSectionPts[i];
          lathePts.push(new THREE.Vector2(cur.r, cur.z));
          if (i > 0 && i < cleanSectionPts.length - 1) {
            const prev = cleanSectionPts[i - 1];
            const next = cleanSectionPts[i + 1];
            const dz1 = cur.z - prev.z;
            const dr1 = cur.r - prev.r;
            const dz2 = next.z - cur.z;
            const dr2 = next.r - cur.r;
            const len1 = Math.hypot(dz1, dr1);
            const len2 = Math.hypot(dz2, dr2);
            if (len1 > 1e-4 && len2 > 1e-4) {
              const cosAngle = (dz1 * dz2 + dr1 * dr2) / (len1 * len2);
              if (cosAngle < creaseCosThreshold) {
                lathePts.push(new THREE.Vector2(cur.r, cur.z));
              }
            }
          }
        }

        const isDetachedSlug =
          liveCut && effectiveDropSlug && rawPolysToRender.length > 1 && polyIdx !== chuckedIdx;
        const targetContainer = isDetachedSlug ? new THREE.Group() : partGroup;
        if (isDetachedSlug) {
          targetContainer.position.set(0, catcherDropY, 6);
          targetContainer.rotation.x = 0.24;
          partGroup.add(targetContainer);
        }

        const partGeo = new THREE.LatheGeometry(lathePts, 72, phiStart, phiLength);
        mapTurnedSurfaceUVs(partGeo);
        partGeo.rotateX(Math.PI * 0.5);
        const partMesh = new THREE.Mesh(partGeo, partMat);
        targetContainer.add(partMesh);

        if (cutaway) {
          const capPts = cleanSectionPts.slice();
          if (
            capPts.length > 2 &&
            Math.hypot(
              capPts[0].r - capPts[capPts.length - 1].r,
              capPts[0].z - capPts[capPts.length - 1].z
            ) < 1e-3
          ) {
            capPts.pop();
          }

          if (capPts.length >= 3) {
            const sectionShape = new THREE.Shape();
            capPts.forEach((pt, idx) => {
              if (idx === 0) sectionShape.moveTo(pt.z, pt.r);
              else sectionShape.lineTo(pt.z, pt.r);
            });
            sectionShape.closePath();

            // Cutaway Cap 1: Vertical XZ cutting plane at (0, +r, z) (phi = +PI, normal = -X)
            const capGeoVertical = new THREE.ShapeGeometry(sectionShape);
            capGeoVertical.rotateY(-Math.PI * 0.5);
            capGeoVertical.computeVertexNormals();
            targetContainer.add(new THREE.Mesh(capGeoVertical, capMat));

            // Cutaway Cap 2: Horizontal plane at (-r, 0, z) (phi = -PI/2, normal = +Y)
            const capGeoHorizontal = new THREE.ShapeGeometry(sectionShape);
            capGeoHorizontal.rotateY(-Math.PI * 0.5);
            capGeoHorizontal.rotateZ(Math.PI * 0.5);
            const idxAttr = capGeoHorizontal.getIndex();
            if (idxAttr) {
              const arr = idxAttr.array;
              for (let i = 0; i < arr.length; i += 3) {
                const tmp = arr[i + 1];
                arr[i + 1] = arr[i + 2];
                arr[i + 2] = tmp;
              }
              idxAttr.needsUpdate = true;
            }
            capGeoHorizontal.computeVertexNormals();
            targetContainer.add(new THREE.Mesh(capGeoHorizontal, horizontalCapMat));
          }

          // Crisp section boundary outlines on both cutaway faces
          const secPtsVert = cleanSectionPts.map((v) => new THREE.Vector3(0, v.r, v.z));
          const secGeoVert = new THREE.BufferGeometry().setFromPoints(secPtsVert);
          targetContainer.add(new THREE.Line(secGeoVert, outlineMat));

          const secPtsHoriz = cleanSectionPts.map((v) => new THREE.Vector3(-v.r, 0, v.z));
          const secGeoHoriz = new THREE.BufferGeometry().setFromPoints(secPtsHoriz);
          targetContainer.add(new THREE.Line(secGeoHoriz, outlineMat));
        }
      });
    }

    // 3B. TAILSTOCK LIVE CENTER ASSEMBLY (when stock.useTailstock is enabled)
    if (stock.useTailstock) {
      const zContact = Math.min(0, stock.faceAllow);
      const coneR = Math.max(9, Math.min(16, stockR * 0.45));
      const coneLen = coneR / Math.tan((30 * Math.PI) / 180);
      const centerMat = new THREE.MeshStandardMaterial({
        color: 0xd4d4d8,
        metalness: 0.9,
        roughness: 0.2,
      });
      const quillMat = new THREE.MeshStandardMaterial({
        color: 0x3b3e47,
        metalness: 0.8,
        roughness: 0.35,
      });

      const coneGeo = new THREE.CylinderGeometry(coneR, 0.4, coneLen, 32);
      coneGeo.rotateX(Math.PI * 0.5);
      const coneMesh = new THREE.Mesh(coneGeo, centerMat);
      coneMesh.position.set(0, 0, zContact + coneLen * 0.5);

      const collarGeo = new THREE.CylinderGeometry(coneR * 1.25, coneR * 1.25, 14, 32);
      collarGeo.rotateX(Math.PI * 0.5);
      const collarMesh = new THREE.Mesh(collarGeo, quillMat);
      collarMesh.position.set(0, 0, zContact + coneLen + 7);

      const bodyTailMat = new THREE.MeshStandardMaterial({
        color: stock.chuckId === 'chuck_200_power' ? 0x2d323b : 0x35373e,
        metalness: 0.85,
        roughness: 0.28,
      });
      const quillGeo = new THREE.CylinderGeometry(coneR * 1.6, coneR * 1.6, 38, 32);
      quillGeo.rotateX(Math.PI * 0.5);
      const quillMesh = new THREE.Mesh(quillGeo, bodyTailMat);
      quillMesh.position.set(0, 0, zContact + coneLen + 33);

      const coneEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(coneGeo, 25),
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 })
      );
      coneEdges.position.copy(coneMesh.position);

      coneMesh.userData.nonWorkpiece = true;
      collarMesh.userData.nonWorkpiece = true;
      quillMesh.userData.nonWorkpiece = true;
      partGroup.add(coneMesh, coneEdges, collarMesh, quillMesh);
    }

    enableObjectShadows(partGroup);
    requestRenderRef.current();
  }, [stock, odProfile, idProfile, residualPoly, residualPolys, cutaway, liveCut, effectiveDropSlug, isLight]);

  // Derive active tool pose & DRO purely during render (avoids scheduling nested passive state updates on 60fps simulation ticks)
  const simPose = useMemo(() => {
    const defaultTool = tools[0];
    const defaultSetup = defaultTool
      ? describeRearTurretToolSetup(defaultTool, turret)
      : { mCode: 'M03' as const, spindleDir: 'CW' as const, shortBadge: 'Inv · M03' };

    if (segments.length === 0) {
      return {
        hasSegments: false as const,
        activeIdx: 0,
        seg: undefined,
        curX: 0,
        curZ: 0,
        tool: defaultTool,
        spindleDir: defaultSetup.spindleDir,
        dro: {
          x: 0,
          z: 0,
          toolCode: 'T0101',
          rpm: 0,
          spindleCode: defaultSetup.mCode,
          mountBadge: defaultSetup.shortBadge,
          feed: 'RAPID',
          mode: 'G00 RAPID',
          isRapid: true,
          collisionMsg: null as string | null,
        },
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
    let curX: number;
    let curZ: number;
    if (seg.arc) {
      const ang = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * localT;
      curZ = seg.arc.cz + seg.arc.r * Math.cos(ang);
      curX = (seg.arc.cr + seg.arc.r * Math.sin(ang)) * 2;
    } else {
      curX = seg.from.x + (seg.to.x - seg.from.x) * localT;
      curZ = seg.from.z + (seg.to.z - seg.from.z) * localT;
    }

    const tool = tools.find((t) => t.id === seg.toolId) || tools[0];
    const tNum = tool ? String(seg.toolStation ?? tool.station).padStart(2, '0') : '01';
    const setupInfo = tool
      ? describeRearTurretToolSetup(tool, turret)
      : { mCode: 'M03' as const, spindleDir: 'CW' as const, shortBadge: 'Inv · M03' };
    const spindleDir: 'CW' | 'CCW' = seg.spindleDir || setupInfo.spindleDir;
    const spindleCode = spindleDir === 'CCW' ? 'M04' : 'M03';

    return {
      hasSegments: true as const,
      activeIdx,
      seg,
      curX,
      curZ,
      tool,
      spindleDir,
      dro: {
        x: curX,
        z: curZ,
        toolCode: seg.tCode || `T${tNum}${tNum}`,
        rpm: seg.rpm || 0,
        spindleCode,
        mountBadge: setupInfo.shortBadge,
        feed: seg.type === 'RAPID' ? 'RAPID' : `F${toDisplayLen(seg.feed || 0, units).toFixed(units === 'INCH' ? 4 : 2)}`,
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
        collisionMsg: seg.collision ? seg.collision.message : null,
      },
    };
  }, [segments, simProgress, tools, turret, units]);

  const droState = simPose.dro;

  const effectiveMCodes: ActiveMCodeState = useMemo(() => {
    if (activeMCodes) return activeMCodes;
    const isStopped = !simPose.hasSegments || (simPose.dro.rpm ?? 0) <= 0;
    return {
      spindle: isStopped ? 'M05' : simPose.spindleDir === 'CCW' ? 'M04' : 'M03',
      coolant: isStopped ? 'M09' : 'M08',
      rigidTapSync: Boolean(simPose.tool?.drillType === 'TAP' && !simPose.dro.isRapid),
      tailstockEngaged: Boolean(stock.useTailstock),
      progStatus: null,
    };
  }, [activeMCodes, simPose, stock.useTailstock]);

  // Synchronize 3D Tool Assembly, 8-Station Rear Turret Carrier, & M03/M04 Spindle Rotation Arrow with simPose
  useEffect(() => {
    const resolvedDir: 'CW' | 'CCW' | 'OFF' =
      effectiveMCodes.spindle === 'M05'
        ? 'OFF'
        : effectiveMCodes.spindle === 'M04'
        ? 'CCW'
        : 'CW';
    activeSpindleDirRef.current = resolvedDir;

    // Update 3D M03 / M04 Curved Spindle Direction Arrow above the Chuck Flange
    if (spindleIndicatorGroupRef.current) {
      const wh = computeWorkholdingGeometry(stock);
      const arrowDir = resolvedDir === 'OFF' ? simPose.spindleDir : resolvedDir;
      const indKey = `${arrowDir}_${wh.chuckOuterR.toFixed(1)}_${wh.chuckBackZ.toFixed(1)}_${showChuck}`;
      spindleIndicatorGroupRef.current.visible = showChuck && resolvedDir !== 'OFF';
      if (lastSpindleIndDirRef.current !== indKey) {
        lastSpindleIndDirRef.current = indKey;
        clearThreeGroup(spindleIndicatorGroupRef.current);
        const isCcw = arrowDir === 'CCW';
        const arrowColor = isCcw ? 0xf59e0b : 0x10b981;
        const arcMat = new THREE.MeshBasicMaterial({ color: arrowColor });
        const rInd = wh.chuckOuterR + 8.5;
        const zInd = wh.chuckBackZ - 1.5;
        // Arc spanning across top of spindle (+Y): M03 CW points toward -X_three (operator); M04 CCW points toward +X_three
        const startPhi = Math.PI * 0.28;
        const arcSweep = Math.PI * 0.44;
        const torusGeo = new THREE.TorusGeometry(rInd, 1.05, 10, 28, arcSweep);
        const torusMesh = new THREE.Mesh(torusGeo, arcMat);
        torusMesh.position.set(0, 0, zInd);
        torusMesh.rotation.z = startPhi;

        const tipPhi = isCcw ? startPhi : startPhi + arcSweep;
        const coneGeo = new THREE.ConeGeometry(2.8, 7.0, 14);
        const coneMesh = new THREE.Mesh(coneGeo, arcMat);
        coneMesh.position.set(
          Math.cos(tipPhi) * rInd,
          Math.sin(tipPhi) * rInd,
          zInd
        );
        // Tangent direction at tipPhi: (+PI/2 for +phi M03 toward -X, -PI/2 for -phi M04 toward +X)
        coneMesh.rotation.z = isCcw ? tipPhi + Math.PI : tipPhi;
        spindleIndicatorGroupRef.current.add(torusMesh, coneMesh);
      }
    }

    if (!simPose.hasSegments || !simPose.seg) {
      if (simPose.tool && toolHolderGroupRef.current) {
        buildToolAssembly(simPose.tool, turret);
        enableObjectShadows(toolHolderGroupRef.current);
        styleToolEdges(toolHolderGroupRef.current, realisticView);
        toolHolderGroupRef.current.position.set(0, stock.od * 0.5 + 14, 15);
      }
      requestRenderRef.current();
      return;
    }
    const { activeIdx, seg, curX, curZ, tool } = simPose;

    if (tool && toolHolderGroupRef.current) {
      buildToolAssembly(tool, turret);
      enableObjectShadows(toolHolderGroupRef.current);
      styleToolEdges(toolHolderGroupRef.current, realisticView);
      const curR = tool.category === 'DRILL' ? 0 : curX * 0.5;
      toolHolderGroupRef.current.position.set(0, curR, curZ);

      // Tint tool holder red if active segment has a collision
      const hasCollision = Boolean(seg.collision);
      toolHolderGroupRef.current.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.material instanceof THREE.MeshStandardMaterial) {
          mesh.material.emissive.setHex(hasCollision ? 0xdc2626 : 0x000000);
          mesh.material.emissiveIntensity = hasCollision ? 0.55 : 0;
        }
      });
    }

    if (activeTrailLineRef.current) {
      activeTrailLineRef.current.geometry.setFromPoints([
        new THREE.Vector3(0, seg.from.x * 0.5, seg.from.z),
        new THREE.Vector3(0, curX * 0.5, curZ),
      ]);
    }

    if (activeIdx !== lastActiveSegRef.current) {
      lastActiveSegRef.current = activeIdx;
      onActiveSegmentChangeRef.current?.(activeIdx, seg.gcodeIdx);
    }

    requestRenderRef.current();
  }, [simPose, effectiveMCodes.spindle, buildToolAssembly, turret, stock, showChuck, realisticView]);

  const moveCameraToPreset = (preset: 'ISO' | 'XZ' | 'FRONT') => {
    if (preset === 'ISO') {
      _targetCamPos.set(-135, 80, 58);
      _targetLookAt.set(0, 4, -28);
    } else if (preset === 'XZ') {
      _targetCamPos.set(-180, 14, -28);
      _targetLookAt.set(0, 12, -28);
    } else {
      _targetCamPos.set(-25, 26, 135);
      _targetLookAt.set(0, 0, -20);
    }
    cameraTransitionActiveRef.current = true;
    requestRenderRef.current();
  };

  const fitChuckView = () => {
    const camera = cameraRef.current;
    const chuck = chuckGroupRef.current;
    if (!camera || !chuck) return;
    const bounds = new THREE.Box3().setFromObject(chuck);
    if (stockGroupRef.current) bounds.union(new THREE.Box3().setFromObject(stockGroupRef.current));
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const halfVerticalFov = THREE.MathUtils.degToRad(camera.fov * 0.5);
    const halfHorizontalFov = Math.atan(Math.tan(halfVerticalFov) * camera.aspect);
    const distance = sphere.radius * 1.1 / Math.sin(Math.min(halfVerticalFov, halfHorizontalFov));
    _targetLookAt.copy(sphere.center);
    _targetCamPos.copy(new THREE.Vector3(-135, 80, 86).normalize().multiplyScalar(distance).add(sphere.center));
    cameraTransitionActiveRef.current = true;
    requestRenderRef.current();
  };

  useEffect(() => {
    if (!layersMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(e.target as Node)) {
        setLayersMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [layersMenuOpen]);

  // Resolved target contours + active workpiece cross-section polygons for 3D metrology probe
  const resolvedOdPoly = useMemo(() => resolveProfile(odProfile).poly, [odProfile]);
  const resolvedIdPoly = useMemo(() => resolveProfile(idProfile).poly, [idProfile]);
  const activeProbePolys = useMemo(() => {
    const out: Array<Array<{ z: number; r: number }>> = [];
    if (liveCut && machinedPolys) {
      return machinedPolys.filter((poly) => poly.length >= 3);
    } else if (liveCut && residualPolys && residualPolys.length > 0) {
      for (const poly of residualPolys) {
        if (poly && poly.length >= 3) out.push(poly);
      }
    } else if (liveCut && residualPoly && residualPoly.length >= 3) {
      out.push(residualPoly);
    }
    return out;
  }, [liveCut, residualPoly, residualPolys, machinedPolys]);

  // Helper to raycast 3D workpiece meshes (or XZ cutaway plane fallback) without per-event allocations
  const raycastWorkpiece3D = useCallback(
    (clientX: number, clientY: number) => {
      const container = canvasMountRef.current;
      const camera = cameraRef.current;
      const partGroup = partGroupRef.current;
      if (!container || !camera || !partGroup) return null;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      _ndcMouse.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      _raycaster.setFromCamera(_ndcMouse, camera);

      const candidateMeshes: THREE.Object3D[] = [];
      partGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && !obj.userData.nonWorkpiece) {
          candidateMeshes.push(obj);
        }
      });

      const hits = _raycaster.intersectObjects(candidateMeshes, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        const hitZ = pt.z;
        const hitR = Math.hypot(pt.x, pt.y);
        const sample = probeWorkpieceAtZ(
          hitZ,
          activeProbePolys,
          resolvedOdPoly,
          resolvedIdPoly
        );
        return {
          z: hitZ,
          r: hitR,
          worldX: pt.x,
          worldY: pt.y,
          sample,
        };
      }

      // Fallback: intersect vertical XZ cutaway plane (x = 0) if inside workpiece axial/radial envelope
      if (_raycaster.ray.intersectPlane(_cutawayPlaneXZ, _planeHitPt)) {
        const hitZ = _planeHitPt.z;
        const hitR = Math.max(0, _planeHitPt.y);
        if (
          hitZ >= -stock.length - 40 &&
          hitZ <= stock.faceAllow + 12 &&
          hitR <= stock.od * 0.65
        ) {
          const sample = probeWorkpieceAtZ(
            hitZ,
            activeProbePolys,
            resolvedOdPoly,
            resolvedIdPoly
          );
          return {
            z: hitZ,
            r: hitR,
            worldX: 0,
            worldY: hitR,
            sample,
          };
        }
      }
      return null;
    },
    [activeProbePolys, resolvedOdPoly, resolvedIdPoly, stock.length, stock.faceAllow, stock.od]
  );

  // Resolve snapped cylindrical OD or ID feature on the 3D workpiece for Soft-Jaw Boring Picker
  const snapHitToJawFeature = useCallback(
    (hit: {
      z: number;
      r: number;
      worldX: number;
      worldY: number;
      sample: WorkpieceProbeSample;
    }): PickedJawFeature3D => {
      const fl = (mm: number) => formatDisplayLen(mm, units);
      const uL = lenUnitLabel(units);
      const idDia = hit.sample.machinedInnerDia ?? hit.sample.targetIdDia;
      const odDia = hit.sample.machinedOuterDia ?? hit.sample.targetOdDia ?? stock.od;
      const rId = idDia !== null && idDia > 1 ? idDia * 0.5 : null;
      const rOd = Math.max(2, odDia * 0.5);

      const preferInside =
        rId !== null && Math.abs(hit.r - rId) < Math.abs(hit.r - rOd) * 0.9;

      const extractSteps = (poly: Array<{ z: number; r: number }>, mode: 'OUTSIDE' | 'INSIDE') => {
        const steps: PickedJawFeature3D[] = [];
        for (let i = 1; i < poly.length; i++) {
          const p1 = poly[i - 1];
          const p2 = poly[i];
          const dz = Math.abs(p1.z - p2.z);
          const dr = Math.abs(p1.r - p2.r);
          // Cylindrical or near-cylindrical axial step (<= 8 deg taper, >= 2mm axial span)
          if (dz >= 2.0 && dr <= dz * 0.15) {
            const zHi = Math.max(p1.z, p2.z);
            const zLo = Math.min(p1.z, p2.z);
            const avgDia = Math.round((p1.r + p2.r) * 1000) / 1000;
            if (avgDia >= 2.0) {
              steps.push({
                gripMode: mode,
                diaMm: avgDia,
                zStartMm: zHi,
                zEndMm: zLo,
                depthMm: Math.max(4, Math.min(32, Math.round(dz * 10) / 10)),
                label: `${mode === 'INSIDE' ? 'ID Bore' : 'OD Cylinder'} Ø${fl(avgDia)}${uL} (Z${fl(zHi)} to Z${fl(zLo)})`,
              });
            }
          }
        }
        return steps;
      };

      const candidates = preferInside
        ? extractSteps(resolvedIdPoly, 'INSIDE')
        : extractSteps(resolvedOdPoly, 'OUTSIDE');

      // Find step containing hit.z (with 2.5mm tolerance), or closest cylindrical step
      let best: PickedJawFeature3D | null = null;
      let bestScore = Infinity;
      for (const c of candidates) {
        const inZ = hit.z <= c.zStartMm + 2.5 && hit.z >= c.zEndMm - 2.5;
        const zDist = inZ
          ? 0
          : Math.min(Math.abs(hit.z - c.zStartMm), Math.abs(hit.z - c.zEndMm));
        const rDist = Math.abs(hit.r - c.diaMm * 0.5);
        const score = zDist * 2.5 + rDist;
        if (score < bestScore && zDist < 12) {
          bestScore = score;
          best = c;
        }
      }
      if (best) return best;

      // Fallback: snap to probed machined/raw diameter at hit.z
      if (preferInside && rId !== null) {
        const dia = Math.round(rId * 2 * 1000) / 1000;
        const zTop = Math.min(0, Math.max(hit.z + 6, -2));
        const zBot = Math.min(zTop - 6, hit.z - 8);
        const span = Math.max(5, Math.min(25, Math.round(Math.abs(zTop - zBot) * 10) / 10));
        return {
          gripMode: 'INSIDE',
          diaMm: dia,
          zStartMm: zTop,
          zEndMm: zTop - span,
          depthMm: span,
          label: `ID Bore Ø${fl(dia)}${uL} @ Z${fl(hit.z)}`,
        };
      }

      const minContourZ =
        resolvedOdPoly.length > 0
          ? resolvedOdPoly.reduce((m, p) => Math.min(m, p.z), 0)
          : -stock.stickout * 0.5;
      if (hit.z < minContourZ - 1.5) {
        const rawSpan = Math.max(6, Math.min(28, Math.round(Math.abs(minContourZ - -stock.stickout) * 0.8 * 10) / 10));
        return {
          gripMode: 'OUTSIDE',
          diaMm: stock.od,
          zStartMm: minContourZ,
          zEndMm: minContourZ - rawSpan,
          depthMm: rawSpan,
          label: `Raw Bar Stock OD Ø${fl(stock.od)}${uL}`,
        };
      }

      const dia = Math.round(rOd * 2 * 1000) / 1000;
      const zHi = Math.min(0, hit.z + 6);
      const zLo = hit.z - 8;
      return {
        gripMode: 'OUTSIDE',
        diaMm: dia,
        zStartMm: zHi,
        zEndMm: zLo,
        depthMm: 14,
        label: `OD Surface Ø${fl(dia)}${uL} @ Z${fl(hit.z)}`,
      };
    },
    [resolvedOdPoly, resolvedIdPoly, stock.od, stock.stickout, units]
  );

  // Escape key cancels jawPickMode cleanly (ref-stabilized so App simulation renders never re-fire this effect)
  useEffect(() => {
    if (!jawPickMode) {
      setHoveredJawFeature((prev) => (prev === null ? prev : null));
      return;
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onCancelJawPickModeRef.current?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jawPickMode]);

  const handleCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!measureMode && !jawPickMode) return;
      const hit = raycastWorkpiece3D(e.clientX, e.clientY);
      if (jawPickMode) {
        setHoveredJawFeature(hit ? snapHitToJawFeature(hit) : null);
      }
      if (measureMode) {
        setHoverProbe3D(hit);
      }
    },
    [measureMode, jawPickMode, raycastWorkpiece3D, snapHitToJawFeature]
  );

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((!measureMode && !jawPickMode) || e.button !== 0) return;
      pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    },
    [measureMode, jawPickMode]
  );

  const handleCanvasPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((!measureMode && !jawPickMode) || e.button !== 0 || !pointerDownPosRef.current) return;
      const dist = Math.hypot(
        e.clientX - pointerDownPosRef.current.x,
        e.clientY - pointerDownPosRef.current.y
      );
      pointerDownPosRef.current = null;
      if (dist > 4) return; // Orbit drag, not a feature pick / metrology click

      const hit = raycastWorkpiece3D(e.clientX, e.clientY);
      if (!hit) return;

      if (jawPickMode) {
        const picked = snapHitToJawFeature(hit);
        onPickJawFeature?.(picked);
        return;
      }

      const pt = { z: hit.z, r: hit.r, x: hit.worldX, y: hit.worldY };
      if (!caliperPtA || (caliperPtA && caliperPtB)) {
        setCaliperPtA(pt);
        setCaliperPtB(null);
      } else {
        setCaliperPtB(pt);
      }
    },
    [
      measureMode,
      jawPickMode,
      raycastWorkpiece3D,
      snapHitToJawFeature,
      onPickJawFeature,
      caliperPtA,
      caliperPtB,
    ]
  );

  // Sync 3D probe sphere + radial witness + 2-point caliper markers + 3D Soft-Jaw Feature Sleeve in measureGroup
  useEffect(() => {
    const grp = measureGroupRef.current;
    if (!grp) return;
    clearThreeGroup(grp);

    if (jawPickMode && hoveredJawFeature) {
      const rFeat = Math.max(1, hoveredJawFeature.diaMm * 0.5);
      const zStart = hoveredJawFeature.zStartMm;
      const zEnd = hoveredJawFeature.zEndMm;
      const span = Math.max(1.5, Math.abs(zStart - zEnd));
      const zMid = (zStart + zEnd) * 0.5;
      const isInside = hoveredJawFeature.gripMode === 'INSIDE';
      const accentHex = isInside ? 0x38bdf8 : 0xf59e0b;

      // Glowing 360-degree cylindrical clamping sleeve around the snapped feature
      const cylGeo = new THREE.CylinderGeometry(rFeat + (isInside ? -0.08 : 0.12), rFeat + (isInside ? -0.08 : 0.12), span, 56, 1, true);
      cylGeo.rotateX(Math.PI * 0.5);
      const cylMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const cylMesh = new THREE.Mesh(cylGeo, cylMat);
      cylMesh.position.set(0, 0, zMid);
      cylMesh.renderOrder = 14;
      grp.add(cylMesh);

      // Front & Back Seat Shoulder Rings
      const ringInner = isInside ? Math.max(0.4, rFeat - 2.2) : rFeat;
      const ringOuter = isInside ? rFeat : rFeat + 2.6;
      const frontRingGeo = new THREE.RingGeometry(ringInner, ringOuter, 56);
      const frontRingMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const frontRing = new THREE.Mesh(frontRingGeo, frontRingMat);
      frontRing.position.set(0, 0, zStart);
      frontRing.renderOrder = 15;
      grp.add(frontRing);

      const seatRingGeo = new THREE.RingGeometry(ringInner, ringOuter + 1.2, 56);
      const seatRingMat = new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const seatRing = new THREE.Mesh(seatRingGeo, seatRingMat);
      seatRing.position.set(0, 0, zEnd);
      seatRing.renderOrder = 16;
      grp.add(seatRing);

      requestRenderRef.current();
      return;
    }

    if (!measureMode) {
      requestRenderRef.current();
      return;
    }

    const markerRadius = Math.max(0.45, Math.min(1.15, stock.od * 0.016));

    if (hoverProbe3D) {
      const probeGeo = new THREE.SphereGeometry(markerRadius, 16, 12);
      const probeMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        depthTest: false,
      });
      const probeMesh = new THREE.Mesh(probeGeo, probeMat);
      probeMesh.renderOrder = 12;
      probeMesh.position.set(hoverProbe3D.worldX, hoverProbe3D.worldY, hoverProbe3D.z);
      grp.add(probeMesh);

      const radialLineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, hoverProbe3D.z),
        new THREE.Vector3(hoverProbe3D.worldX, hoverProbe3D.worldY, hoverProbe3D.z),
      ]);
      const radialLineMat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.75,
        depthTest: false,
      });
      const radialLine = new THREE.Line(radialLineGeo, radialLineMat);
      radialLine.renderOrder = 11;
      grp.add(radialLine);
    }

    const endPt =
      caliperPtB ??
      (caliperPtA && hoverProbe3D
        ? {
            z: hoverProbe3D.z,
            r: hoverProbe3D.r,
            x: hoverProbe3D.worldX,
            y: hoverProbe3D.worldY,
          }
        : null);

    if (caliperPtA) {
      const ptAMesh = new THREE.Mesh(
        new THREE.SphereGeometry(markerRadius * 1.15, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false })
      );
      ptAMesh.renderOrder = 13;
      ptAMesh.position.set(caliperPtA.x, caliperPtA.y, caliperPtA.z);
      grp.add(ptAMesh);
    }

    if (caliperPtA && endPt) {
      const ptBMesh = new THREE.Mesh(
        new THREE.SphereGeometry(markerRadius * 1.15, 16, 12),
        new THREE.MeshBasicMaterial({
          color: caliperPtB ? 0xfbbf24 : 0xfde68a,
          depthTest: false,
        })
      );
      ptBMesh.renderOrder = 13;
      ptBMesh.position.set(endPt.x, endPt.y, endPt.z);
      grp.add(ptBMesh);

      const chordGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(caliperPtA.x, caliperPtA.y, caliperPtA.z),
        new THREE.Vector3(endPt.x, endPt.y, endPt.z),
      ]);
      const chordLine = new THREE.Line(
        chordGeo,
        new THREE.LineBasicMaterial({ color: 0xf59e0b, depthTest: false })
      );
      chordLine.renderOrder = 12;
      grp.add(chordLine);
    }

    requestRenderRef.current();
  }, [measureMode, jawPickMode, hoveredJawFeature, hoverProbe3D, caliperPtA, caliperPtB, stock.od]);

  const uLbl = lenUnitLabel(units);
  const dec = units === 'INCH' ? 4 : 3;

  const sceneLayerItems: Array<{
    key: string;
    label: string;
    hint: string;
    active: boolean;
    onToggle: () => void;
  }> = [
    {
      key: 'realisticView',
      label: 'Realistic Surface View',
      hint: 'Soften stock and hardware outlines',
      active: realisticView,
      onToggle: () => setRealisticView((v) => !v),
    },
    {
      key: 'liveCut',
      label: 'Live Dexel Cut',
      hint: 'Real-time material subtraction',
      active: liveCut,
      onToggle: () => setLiveCut((v) => !v),
    },
    {
      key: 'cutaway',
      label: '3/4 Section Cutaway',
      hint: 'Expose internal bore & wall',
      active: cutaway,
      onToggle: () => setCutaway((v) => !v),
    },
    {
      key: 'stock',
      label: 'Raw Stock Envelope',
      hint: 'Translucent unmachined bar',
      active: showStock,
      onToggle: () => setShowStock((v) => !v),
    },
    {
      key: 'toolpaths',
      label: '3D Toolpath Lines',
      hint: 'Color-coded feeds & rapids',
      active: showToolpaths,
      onToggle: () => setShowToolpaths((v) => !v),
    },
    {
      key: 'holder',
      label: 'Toolholder Shank',
      hint: 'Keep insert visible when off',
      active: showHolder,
      onToggle: () => setShowHolder((v) => !v),
    },
    {
      key: 'chuck',
      label: '3-Jaw Chuck & Jaws',
      hint: 'Workholding assembly',
      active: showChuck,
      onToggle: () => setShowChuck((v) => !v),
    },
    {
      key: 'spinChuck',
      label: 'Chuck Spin (M03/M04)',
      hint: 'Rotate chuck during playback',
      active: spinChuck,
      onToggle: () => setSpinChuck((v) => !v),
    },
    {
      key: 'dropSlug',
      label: 'Part-Off Slug Drop',
      hint: 'Drop severed part into tray',
      active: effectiveDropSlug,
      onToggle: toggleDropSlug,
    },
    ...(stock.setupNumber === 2 && onToggleHideSlug ? [{
      key: 'hideSlug',
      label: 'Hide Part-Off Slug',
      hint: 'Hide separated rear-side waste',
      active: Boolean(hideSlug),
      onToggle: onToggleHideSlug,
    }] : []),
    {
      key: 'mCodes',
      label: 'M-Code Status Strip',
      hint: 'Spindle, coolant & sync indicators',
      active: showMCodes,
      onToggle: () => setShowMCodes((v) => !v),
    },
  ];

  return (
    <div className="relative flex-1 w-full h-full bg-tc-s2 overflow-hidden select-none">
      {/* Isolated WebGL Canvas Container */}
      <div
        ref={canvasMountRef}
        onPointerMove={handleCanvasPointerMove}
        onPointerDown={handleCanvasPointerDown}
        onPointerUp={handleCanvasPointerUp}
        onPointerLeave={() => {
          if (measureMode) setHoverProbe3D(null);
          if (jawPickMode) setHoveredJawFeature(null);
        }}
        className={`w-full h-full block ${measureMode || jawPickMode ? 'cursor-crosshair' : ''}`}
      />

      {/* Interactive 3D Soft-Jaw Feature Picker Banner */}
      {jawPickMode && (
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-3.5 py-2 rounded-sm bg-tc-s2 border border-amber-500/70 shadow-xl font-mono text-[11px] pointer-events-auto">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
            <div>
              <div className="text-[10.5px] font-bold tracking-wider uppercase text-amber-800 dark:text-amber-300">
                Select Clamping Feature on 3D Model
              </div>
              {hoveredJawFeature ? (
                <div className="text-[11px] text-tc-fg1 tabular-nums">
                  <span
                    className={
                      hoveredJawFeature.gripMode === 'INSIDE'
                        ? 'text-tc-sky font-semibold'
                        : 'text-amber-800 dark:text-amber-300 font-semibold'
                    }
                  >
                    {hoveredJawFeature.gripMode === 'INSIDE' ? 'ID Expansion' : 'OD Pocket'}
                  </span>{' '}
                  · Ø{toDisplayLen(hoveredJawFeature.diaMm, units).toFixed(dec)} {uLbl} · Seat{' '}
                  {toDisplayLen(hoveredJawFeature.depthMm, units).toFixed(dec)} {uLbl} (Z
                  {toDisplayLen(hoveredJawFeature.zStartMm, units).toFixed(1)} → Z
                  {toDisplayLen(hoveredJawFeature.zEndMm, units).toFixed(1)})
                </div>
              ) : (
                <div className="text-[10.5px] text-tc-fg4">
                  Hover any OD cylinder or ID bore step on the 3D workpiece and click to bore jaws to size
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onCancelJawPickMode?.()}
            className="px-2 py-1 rounded-xs bg-tc-s6 hover:bg-tc-s7 border border-tc-b3 text-[10px] text-tc-fg2 cursor-pointer shrink-0"
          >
            Cancel (Esc)
          </button>
        </div>
      )}

      {/* Compact Top-Right Camera Presets, Metrology & Scene Layers Toolbar (Zero backdrop-filter over WebGL) */}
      <div
        ref={layersMenuRef}
        className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5 pointer-events-auto"
      >
        <div className="flex items-center bg-tc-s4 p-0.5 rounded-sm border border-tc-b2 shadow-md">
          <button
            type="button"
            onClick={() => moveCameraToPreset('ISO')}
            className="px-2 py-1 text-[11px] font-mono text-tc-fg3 hover:text-tc-fg1 hover:bg-tc-s6 rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Isometric 3D Operator Camera"
          >
            ISO
          </button>
          <button
            type="button"
            onClick={() => moveCameraToPreset('XZ')}
            className="px-2 py-1 text-[11px] font-mono text-tc-fg3 hover:text-tc-fg1 hover:bg-tc-s6 rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Orthographic-Style XZ Lathe Plane Camera"
          >
            XZ
          </button>
          <button
            type="button"
            onClick={() => moveCameraToPreset('FRONT')}
            className="px-2 py-1 text-[11px] font-mono text-tc-fg3 hover:text-tc-fg1 hover:bg-tc-s6 rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Front Spindle Face (+Z) Camera"
          >
            Front
          </button>
          <button
            type="button"
            onClick={fitChuckView}
            className="px-2 py-1 text-[11px] font-mono text-tc-fg3 hover:text-tc-fg1 hover:bg-tc-s6 rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Fit the complete chuck, jaws and stock in the 3D view"
          >
            Fit Chuck
          </button>
        </div>

        <div className="flex items-center bg-tc-s4 p-0.5 rounded-sm border border-tc-b2 shadow-md gap-0.5">
          <button
            type="button"
            onClick={() => setLiveCut((v) => !v)}
            className={`px-2 py-1 text-[11px] font-mono rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              liveCut
                ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
            title="Toggle Real-Time Dexel Material Subtraction vs. Target Solid"
          >
            Live Cut
          </button>

          <button
            type="button"
            onClick={() => {
              if (measureMode) setHoverProbe3D(null);
              setMeasureMode(!measureMode);
            }}
            className={`px-2 py-1 text-[11px] font-mono rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1 ${
              measureMode
                ? 'bg-[#38bdf8]/20 text-tc-sky'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
            title="Toggle 3D Metrology Probe & 2-Click Caliper (M)"
          >
            <Ruler className="w-3 h-3" />
            Measure
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setLayersMenuOpen((v) => !v)}
              className={`px-2 py-1 text-[11px] font-mono rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1 ${
                layersMenuOpen
                  ? 'bg-[#f59e0b]/20 text-tc-amber'
                  : 'text-tc-fg3 hover:text-tc-fg1 hover:bg-tc-s6'
              }`}
              title="Configure 3D Scene Visibility & Simulation Layers"
            >
              <Layers className="w-3 h-3 text-tc-amber" />
              Layers
              <ChevronDown className="w-3 h-3" />
            </button>

            {layersMenuOpen && (
              <div
                className="absolute right-0 top-full mt-1.5 w-60 overflow-y-auto bg-tc-s3 border border-tc-b2 rounded-sm shadow-2xl py-1.5 z-30"
                style={{ maxHeight: 'max(100px, calc(var(--viewport-height, 400px) - 55px))' }}
              >
                <div className="px-2.5 pb-1 mb-1 border-b border-tc-b1 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                  <span>3D Scene Layers</span>
                  <button
                    type="button"
                    onClick={() => setLayersMenuOpen(false)}
                    className="text-tc-fg5 hover:text-tc-fg1 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <div className="px-2.5 pb-1 text-[10px] font-mono text-tc-fg4 break-words" title={renderBackend}>
                  {renderBackend}
                </div>
                {sceneLayerItems.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={item.onToggle}
                    aria-pressed={item.active}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-tc-s5 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-tc-fg2 truncate">
                        {item.label}
                      </div>
                      <div className="text-[10px] text-tc-fg5 truncate">{item.hint}</div>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                        item.active
                          ? 'bg-[#f59e0b] border-tc-amber text-[#141517]'
                          : 'bg-tc-s1 border-tc-b3 text-transparent'
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[2.5]" />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified 3D Metrology Probe & 2-Click Caliper Solid HUD Card */}
      {measureMode && (
        <div className="absolute top-2.5 left-2.5 z-20 w-[296px] bg-tc-s1 border border-tc-sky/50 rounded-sm p-2.5 shadow-xl font-mono tabular-nums text-[11px] text-tc-fg2 pointer-events-auto">
          <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-tc-b1">
            <span className="flex items-center gap-1.5 text-tc-sky font-semibold">
              <Ruler className="w-3.5 h-3.5" />
              3D Metrology Probe
            </span>
            <div className="flex items-center gap-1">
              {(caliperPtA || caliperPtB) && (
                <button
                  type="button"
                  onClick={() => {
                    setCaliperPtA(null);
                    setCaliperPtB(null);
                  }}
                  className="px-1.5 py-0.5 rounded-xs bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-[10px] text-tc-fg3 cursor-pointer"
                >
                  Clear Pts
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMeasureMode(false);
                  setHoverProbe3D(null);
                }}
                className="px-1.5 py-0.5 rounded-xs bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-[10px] text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {hoverProbe3D ? (
            <div className="space-y-1 text-[10.5px]">
              <div className="flex justify-between">
                <span className="text-tc-fg4">Station Z / Hit ØX</span>
                <span className="text-tc-fg1 font-semibold">
                  Z {toDisplayLen(hoverProbe3D.z, units).toFixed(dec)} · Ø
                  {toDisplayLen(hoverProbe3D.r * 2, units).toFixed(dec)} {uLbl}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-tc-fg4">Machined / Target OD</span>
                <span>
                  <span className="text-tc-sky">
                    {hoverProbe3D.sample.machinedOuterDia !== null
                      ? `Ø${toDisplayLen(hoverProbe3D.sample.machinedOuterDia, units).toFixed(dec)}`
                      : '—'}
                  </span>
                  <span className="text-tc-fg5"> / </span>
                  <span className="text-tc-pink">
                    {hoverProbe3D.sample.targetOdDia !== null
                      ? `Ø${toDisplayLen(hoverProbe3D.sample.targetOdDia, units).toFixed(dec)}`
                      : '—'}
                  </span>
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-tc-fg4">OD Radial Excess</span>
                {hoverProbe3D.sample.odExcessMm !== null ? (
                  <span
                    className={`font-semibold ${
                      hoverProbe3D.sample.odExcessMm < -0.005
                        ? 'text-red-600 dark:text-red-400'
                        : Math.abs(hoverProbe3D.sample.odExcessMm) <= 0.02
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {hoverProbe3D.sample.odExcessMm >= 0 ? '+' : ''}
                    {toDisplayLen(hoverProbe3D.sample.odExcessMm, units).toFixed(dec)} {uLbl}{' '}
                    {hoverProbe3D.sample.odExcessMm < -0.005
                      ? 'GOUGE'
                      : Math.abs(hoverProbe3D.sample.odExcessMm) <= 0.02
                      ? 'ON-SIZE'
                      : 'STOCK'}
                  </span>
                ) : (
                  <span className="text-tc-fg5">Outside target Z</span>
                )}
              </div>
              {hoverProbe3D.sample.wallThicknessMm !== null && (
                <div className="flex justify-between">
                  <span className="text-tc-fg4">Bore ID / Wall</span>
                  <span className="text-tc-fg3">
                    {hoverProbe3D.sample.machinedInnerDia !== null
                      ? `Ø${toDisplayLen(hoverProbe3D.sample.machinedInnerDia, units).toFixed(dec)}`
                      : '—'}{' '}
                    · W {toDisplayLen(hoverProbe3D.sample.wallThicknessMm, units).toFixed(dec)} {uLbl}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-tc-fg4 text-[10px] py-0.5">
              Hover part to inspect Z, ØX, &amp; radial excess. Click 2 points for 3D caliper.
            </div>
          )}

          {caliperPtA && (() => {
            const pt2 =
              caliperPtB ??
              (hoverProbe3D
                ? {
                    z: hoverProbe3D.z,
                    r: hoverProbe3D.r,
                    x: hoverProbe3D.worldX,
                    y: hoverProbe3D.worldY,
                  }
                : null);
            if (!pt2) {
              return (
                <div className="mt-1.5 pt-1.5 border-t border-tc-b1 text-[10px] text-amber-800 dark:text-amber-300">
                  Pt A anchored at Z {toDisplayLen(caliperPtA.z, units).toFixed(dec)}, Ø
                  {toDisplayLen(caliperPtA.r * 2, units).toFixed(dec)} — click Pt B.
                </div>
              );
            }
            const dz = pt2.z - caliperPtA.z;
            const dr = pt2.r - caliperPtA.r;
            const distZR = Math.hypot(dz, dr);
            const dist3D = Math.hypot(pt2.x - caliperPtA.x, pt2.y - caliperPtA.y, dz);
            const angleDeg = (Math.atan2(Math.abs(dr), Math.abs(dz)) * 180) / Math.PI;
            return (
              <div className="mt-1.5 pt-1.5 border-t border-tc-b1 space-y-0.5 text-[10px]">
                <div className="flex justify-between text-amber-800 dark:text-amber-300 font-semibold">
                  <span>{caliperPtB ? '2-Pt Caliper Locked' : '2-Pt Caliper (Live)'}</span>
                  <span>{angleDeg.toFixed(2)}°</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-tc-fg4">ΔZ / ΔØX</span>
                  <span>
                    {dz >= 0 ? '+' : ''}
                    {toDisplayLen(dz, units).toFixed(dec)} / {dr * 2 >= 0 ? '+' : ''}
                    {toDisplayLen(dr * 2, units).toFixed(dec)} {uLbl}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-tc-fg4">Profile / 3D Dist</span>
                  <span className="text-tc-sky">
                    {toDisplayLen(distZR, units).toFixed(dec)} / {toDisplayLen(dist3D, units).toFixed(dec)} {uLbl}
                  </span>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Compact Bottom-Left Active M-Code Annunciators (Zero backdrop-filter over WebGL) */}
      {showMCodes && (
        <div
          className="absolute bottom-2.5 left-2.5 z-20 flex items-center gap-1.5 font-mono tabular-nums text-[10px] pointer-events-auto"
          aria-label="Active CNC M-Code Status"
        >
          {/* 1. Spindle Modal Group: M03 CW / M04 CCW / M05 OFF */}
          <div
            className={`h-6 w-[74px] px-1.5 rounded-xs border flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              effectiveMCodes.spindle === 'M03'
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-800 dark:text-emerald-300 font-semibold'
                : effectiveMCodes.spindle === 'M04'
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-300 font-semibold'
                : 'bg-tc-s1 border-tc-b1 text-tc-fg5'
            }`}
            title={
              effectiveMCodes.spindle === 'M03'
                ? `M03 Active — Spindle Forward CW (${droState.rpm} RPM)`
                : effectiveMCodes.spindle === 'M04'
                ? `M04 Active — Spindle Reverse CCW (${droState.rpm} RPM)`
                : 'M05 Active — Spindle Stopped'
            }
          >
            {effectiveMCodes.spindle === 'M03' ? (
              <RotateCw className="w-3 h-3 shrink-0" />
            ) : effectiveMCodes.spindle === 'M04' ? (
              <RotateCcw className="w-3 h-3 shrink-0" />
            ) : (
              <Square className="w-2.5 h-2.5 shrink-0" />
            )}
            <span>
              {effectiveMCodes.spindle === 'M03'
                ? 'M03 CW'
                : effectiveMCodes.spindle === 'M04'
                ? 'M04 CCW'
                : 'M05 OFF'}
            </span>
          </div>

          {/* 2. Coolant Modal Group: M08 FLOOD / M07 MIST / M88 TSC / M09 OFF */}
          <div
            className={`h-6 w-[84px] px-1.5 rounded-xs border flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              effectiveMCodes.coolant === 'M08'
                ? 'bg-sky-500/15 border-sky-500/50 text-sky-800 dark:text-sky-300 font-semibold'
                : effectiveMCodes.coolant === 'M07'
                ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-800 dark:text-cyan-300 font-semibold'
                : effectiveMCodes.coolant === 'M88'
                ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-800 dark:text-indigo-300 font-semibold'
                : 'bg-tc-s1 border-tc-b1 text-tc-fg5'
            }`}
            title={
              effectiveMCodes.coolant === 'M08'
                ? 'M08 Active — Flood Coolant ON'
                : effectiveMCodes.coolant === 'M07'
                ? 'M07 Active — Mist Coolant ON'
                : effectiveMCodes.coolant === 'M88'
                ? 'M88 Active — Thru-Spindle High-Pressure Coolant ON'
                : 'M09 Active — Coolant OFF'
            }
          >
            {effectiveMCodes.coolant === 'M07' ? (
              <Wind className="w-3 h-3 shrink-0" />
            ) : (
              <Droplets
                className={`w-3 h-3 shrink-0 ${
                  effectiveMCodes.coolant === 'M09' ? 'opacity-45' : ''
                }`}
              />
            )}
            <span>
              {effectiveMCodes.coolant === 'M08'
                ? 'M08 FLOOD'
                : effectiveMCodes.coolant === 'M07'
                ? 'M07 MIST'
                : effectiveMCodes.coolant === 'M88'
                ? 'M88 TSC'
                : 'M09 OFF'}
            </span>
          </div>

          {/* 3. Rigid Tapping Synchronization: M29 SYNC */}
          <div
            className={`h-6 w-[74px] px-1.5 rounded-xs border flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              effectiveMCodes.rigidTapSync
                ? 'bg-violet-500/15 border-violet-500/55 text-violet-800 dark:text-violet-300 font-semibold'
                : 'bg-tc-s1 border-tc-b1 text-tc-fg6'
            }`}
            title={
              effectiveMCodes.rigidTapSync
                ? 'M29 Rigid Tapping Synchronization Active — Feed locked to spindle encoder'
                : 'M29 Rigid Tapping Sync Inactive'
            }
          >
            <Link2 className="w-3 h-3 shrink-0" />
            <span>M29 SYNC</span>
          </div>

          {/* 4. Tailstock Quill Engaged (M21) */}
          {effectiveMCodes.tailstockEngaged && (
            <div
              className="h-6 px-2 rounded-xs border bg-teal-500/15 border-teal-500/45 text-teal-800 dark:text-teal-300 font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
              title="M21 Active — Tailstock Live Center Quill Engaged"
            >
              <span>M21 QUILL</span>
            </div>
          )}

          {/* 5. Program Stop / Optional Stop / End (M00 / M01 / M02 / M30) */}
          {effectiveMCodes.progStatus && (
            <div
              className={`h-6 px-2 rounded-xs border font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
                effectiveMCodes.progStatus === 'M00'
                  ? 'bg-red-500/20 border-red-500/60 text-red-700 dark:text-red-300'
                  : effectiveMCodes.progStatus === 'M01'
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-800 dark:text-amber-300'
                  : 'bg-tc-s5 border-tc-b4 text-tc-fg3'
              }`}
              title={
                effectiveMCodes.progStatus === 'M00'
                  ? 'M00 Program Stop Active'
                  : effectiveMCodes.progStatus === 'M01'
                  ? 'M01 Optional Stop Reached'
                  : `${effectiveMCodes.progStatus} Program End & Rewind`
              }
            >
              <Pause className="w-2.5 h-2.5 shrink-0" />
              <span>
                {effectiveMCodes.progStatus === 'M00'
                  ? 'M00 STOP'
                  : effectiveMCodes.progStatus === 'M01'
                  ? 'M01 OPT'
                  : `${effectiveMCodes.progStatus} END`}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
