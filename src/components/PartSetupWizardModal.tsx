import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Compass,
  Plus,
  Trash2,
  Wand2,
  Wrench,
  X,
  Pencil,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { DEFAULT_POST, TOOL_CATALOG, doesExternalToolMirrorZ, doesIdToolBackBore } from '../data/presets';
import {
  computeWorkholdingGeometry,
  parseThreadDesignation,
  SHIPPED_POSTS,
  threadPresetGroups,
  WORK_MATERIALS,
} from '../data/latheData';
import { maxProfileDiameterInZRange, resolveProfile } from '../engine/camEngine';
import {
  CamOperation,
  CornerTreatment,
  CustomJawProfile,
  DncMachineProfile,
  IsoTool,
  PostConfig,
  ProfileVertex,
  ShopMachineProfile,
  StockConfig,
  ToolCategory,
} from '../types/cam';
import { ContourSketchEditor } from './ContourSketchEditor';
import { CustomJawDrawerModal } from './CustomJawDrawerModal';
import { CadImportModal } from './CadImportModal';
import { exportProfilesToDxf, parseDxfToProfileVertices } from '../utils/dxfIo';
import { minimumDrillableId, selectPilotDrill, unreviewedWizardBlockers } from '../utils/wizardToolPlanning';
import { findBackTurningSegments } from '../utils/toolGeometry';
import { NumericInput } from './NumericInput';
import { applyCuttingData, type CuttingDataOverride } from '../app/shopSettings';
import { cssUnitLabel, toDisplayCss } from '../utils/units';
import { ToolIsoDiagram } from './ToolIsoDiagram';
import { formatStationTCode } from './TurretDiskWidget';
import {
  WizardRoleKey,
  WizardToolConfigurator,
  WizardToolRoleItem,
} from './WizardToolConfigurator';

function buildOdVerticesFromSteps(
  steps: WizardOdStep[],
  barOd: number,
  includeBarShoulder = false
): ProfileVertex[] {
  const clean = steps.map((s) => ({
    ...s,
    dia: Math.max(2, Number(s.dia) || 10),
    length: Math.max(0.5, Number(s.length) || 5),
    edgeSize: Math.max(0, Number(s.edgeSize) || 0),
  }));
  const verts: ProfileVertex[] = [];
  let zCursor = 0;
  clean.forEach((step, idx) => {
    verts.push({
      type: 'LINE',
      x: step.dia,
      z: Number(zCursor.toFixed(4)),
      arcR: 0,
      corner: step.frontEdge,
      cr: step.frontEdge === 'NONE' ? 0 : step.edgeSize,
    });
    zCursor -= step.length;
    const nextStep = clean[idx + 1];
    verts.push({
      type: 'LINE',
      x: step.dia,
      z: Number(zCursor.toFixed(4)),
      arcR: 0,
      corner: 'NONE',
      cr: 0,
    });
    if (!nextStep && includeBarShoulder && barOd > step.dia + 0.1) {
      verts.push({
        type: 'LINE',
        x: barOd,
        z: Number(zCursor.toFixed(4)),
        arcR: 0,
        corner: 'NONE',
        cr: 0,
      });
    }
  });
  return verts;
}

export function getWizardGrooveGeometry(
  profile: ProfileVertex[],
  distance: number,
  grooveWidth: number,
  toolWidth: number
) {
  const zStart = -Math.max(1, Number(distance) || 12);
  const width = Math.max(0.5, Number(grooveWidth) || 3);
  const cutWidth = Math.max(width, Math.max(0.5, toolWidth || 3));
  const cornerBreak = 0.3;
  const resolved = resolveProfile(profile);
  const profileDia = maxProfileDiameterInZRange(
    resolved,
    zStart - cutWidth - cornerBreak,
    zStart + cornerBreak
  );
  const profileBound = resolved.segments.reduce(
    (max, segment) => Math.max(max, segment.r1 * 2, segment.r2 * 2,
      segment.arc ? (segment.arc.cr + segment.arc.r) * 2 : 0),
    0
  );
  return { zStart, width, cornerBreak, profileDia, profileBound };
}

export interface WizardOdStep {
  id: string;
  dia: number;
  length: number;
  frontEdge: CornerTreatment;
  edgeSize: number;
}

export interface WizardBuildPayload {
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  ops: CamOperation[];
  tools: IsoTool[];
  postConfig: PostConfig;
  dncMachine?: DncMachineProfile;
  units: 'MM' | 'INCH';
  saveToLibrary: boolean;
}

interface PartSetupWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentStock: StockConfig;
  currentUnits: 'MM' | 'INCH';
  currentPostConfig: PostConfig;
  tools: IsoTool[];
  cuttingDataOverrides: CuttingDataOverride[];
  machineProfiles: ShopMachineProfile[];
  customJawProfiles?: CustomJawProfile[];
  onSaveCustomJaw?: (profile: CustomJawProfile) => void;
  onApplyWizard: (payload: WizardBuildPayload) => void;
}

const MATERIAL_STEP = 0;
const DRAWING_STEP = 1;
const STEP_TITLES = [
  '1. Material & Stock',
  '2. Part Drawing',
  '3. Features',
  '4. Tools',
  '5. Review & Build',
];

const METRIC_ROUND_BARS_MM = [
  6, 8, 10, 12, 14, 15, 16, 18, 20, 22, 25, 28, 30, 32, 35, 38, 40, 42, 45, 50,
  52, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150, 160, 180,
  200, 220, 250, 280, 300,
];

function computeRecommendedStock(params: {
  maxPartOdMm: number;
  partLengthMm: number;
  faceAllowMm: number;
  usePartOff: boolean;
  cutoffKerfMm: number;
  units: 'MM' | 'INCH';
}): { barOd: number; barId: number; stickout: number; barLength: number } {
  const maxOd = Math.max(4, Number(params.maxPartOdMm) || 20);
  const partLen = Math.max(1, Number(params.partLengthMm) || 20);
  const faceAllow = Math.max(0, Number(params.faceAllowMm) || 0);
  const kerf = params.usePartOff ? Math.max(1.5, Number(params.cutoffKerfMm) || 3.0) : 0;

  if (params.units === 'INCH') {
    const maxOdIn = maxOd / 25.4;
    const odAllowIn = maxOdIn <= 1.0 ? 0.08 : maxOdIn <= 3.0 ? 0.125 : 0.1875;
    const minCleanOdIn = Math.max(0.25, maxOdIn + odAllowIn);
    const odStepIn = minCleanOdIn <= 2.0 ? 0.125 : minCleanOdIn <= 4.0 ? 0.25 : 0.5;
    const barOdIn = Math.ceil((minCleanOdIn - 1e-6) / odStepIn) * odStepIn;

    const rawStickoutIn = (partLen + kerf) / 25.4 + 0.35;
    const stickoutIn = Math.ceil((rawStickoutIn - 1e-6) * 8) / 8;

    const minGripIn = Math.max(1.25, barOdIn * 0.55);
    const rawBarLenIn = stickoutIn + faceAllow / 25.4 + minGripIn;
    const barLengthIn = Math.ceil((rawBarLenIn - 1e-6) * 4) / 4;

    return {
      barOd: Number((barOdIn * 25.4).toFixed(4)),
      barId: 0,
      stickout: Number((stickoutIn * 25.4).toFixed(4)),
      barLength: Number((barLengthIn * 25.4).toFixed(4)),
    };
  }

  const odAllowMm = maxOd <= 25 ? 2.0 : maxOd <= 80 ? 3.0 : 4.5;
  const minCleanOdMm = maxOd + odAllowMm;
  const matchedBar = METRIC_ROUND_BARS_MM.find((d) => d >= minCleanOdMm - 1e-6);
  const barOd = matchedBar ?? Math.ceil(minCleanOdMm / 10) * 10;

  const stickout = Math.ceil((partLen + kerf + 9.0) / 2) * 2;
  const minGripMm = Math.max(30, barOd * 0.55);
  const barLength = Math.ceil((stickout + faceAllow + minGripMm) / 5) * 5;

  return {
    barOd,
    barId: 0,
    stickout,
    barLength,
  };
}

const STARTER_ARCHETYPES: Array<{
  id: string;
  name: string;
  summary: string;
  barOd: number;
  barId: number;
  barLength: number;
  stickout: number;
  faceAllow: number;
  steps: Array<Omit<WizardOdStep, 'id'>>;
  holeMode: 'NONE' | 'DRILL_ONLY' | 'DRILL_AND_BORE';
  holeDia: number;
  holeThrough: boolean;
  holeDepth: number;
  useGroove: boolean;
  grooveDistFromFront: number;
  grooveWidth: number;
  grooveDia: number;
  useThread: boolean;
  threadSpec: string;
  threadStartFromFront: number;
  threadLength: number;
  usePartOff: boolean;
}> = [
  {
    id: 'stepped_shaft',
    name: 'Stepped Drive Shaft',
    summary: 'Three turned diameters with chamfers and cutoff.',
    barOd: 52,
    barId: 0,
    barLength: 105,
    stickout: 72,
    faceAllow: 1.0,
    steps: [
      { dia: 24, length: 18, frontEdge: 'CHAMFER', edgeSize: 1.5 },
      { dia: 36, length: 22, frontEdge: 'CHAMFER', edgeSize: 1.0 },
      { dia: 48, length: 18, frontEdge: 'RADIUS', edgeSize: 1.5 },
    ],
    holeMode: 'NONE',
    holeDia: 12,
    holeThrough: false,
    holeDepth: 25,
    useGroove: false,
    grooveDistFromFront: 14.5,
    grooveWidth: 3.0,
    grooveDia: 20,
    useThread: false,
    threadSpec: 'M24 x 3.0',
    threadStartFromFront: 1.5,
    threadLength: 13.5,
    usePartOff: true,
  },
  {
    id: 'threaded_pin',
    name: 'Threaded Bearing Pin',
    summary: 'M20 external thread with undercut neck and larger shoulder.',
    barOd: 42,
    barId: 0,
    barLength: 96,
    stickout: 64,
    faceAllow: 1.0,
    steps: [
      { dia: 20, length: 22, frontEdge: 'CHAMFER', edgeSize: 1.5 },
      { dia: 34, length: 24, frontEdge: 'RADIUS', edgeSize: 1.0 },
    ],
    holeMode: 'NONE',
    holeDia: 10,
    holeThrough: false,
    holeDepth: 15,
    useGroove: true,
    grooveDistFromFront: 18.5,
    grooveWidth: 3.0,
    grooveDia: 16.5,
    useThread: true,
    threadSpec: 'M20 x 2.5',
    threadStartFromFront: 1.0,
    threadLength: 18.0,
    usePartOff: true,
  },
  {
    id: 'flanged_bushing',
    name: 'Flanged Bushing / Collar',
    summary: 'Two OD steps, center drill, finish-bored ID hole, and cutoff.',
    barOd: 64,
    barId: 0,
    barLength: 92,
    stickout: 60,
    faceAllow: 1.0,
    steps: [
      { dia: 42, length: 22, frontEdge: 'CHAMFER', edgeSize: 1.0 },
      { dia: 58, length: 14, frontEdge: 'CHAMFER', edgeSize: 1.0 },
    ],
    holeMode: 'DRILL_AND_BORE',
    holeDia: 26,
    holeThrough: true,
    holeDepth: 36,
    useGroove: false,
    grooveDistFromFront: 18,
    grooveWidth: 3.0,
    grooveDia: 38,
    useThread: false,
    threadSpec: 'M16 x 2.0',
    threadStartFromFront: 1.0,
    threadLength: 16,
    usePartOff: true,
  },
];

function findToolId(
  tools: IsoTool[],
  predicate: (t: IsoTool) => boolean,
  fallbackIndex = 0
): string {
  return tools.find(predicate)?.id || tools[fallbackIndex]?.id || 't1';
}

export const PartSetupWizardModal: React.FC<PartSetupWizardModalProps> = ({
  isOpen,
  onClose,
  currentStock,
  currentUnits,
  currentPostConfig,
  tools,
  cuttingDataOverrides,
  machineProfiles,
  customJawProfiles = [],
  onSaveCustomJaw,
  onApplyWizard,
}) => {
  const [stepIdx, setStepIdx] = useState<number>(MATERIAL_STEP);
  const [approvedBlockers, setApprovedBlockers] = useState<Record<string, string>>({});

  // Step 2: Part Drawing Identity & Units
  const [projectTitle, setProjectTitle] = useState<string>('Guided Turned Part');
  const [progNum, setProgNum] = useState<string>('O1020');
  const [wizardUnits, setWizardUnits] = useState<'MM' | 'INCH'>(currentUnits || 'MM');

  // Step 1: Material, Stock & Controller
  const [autoRecommendStock, setAutoRecommendStock] = useState<boolean>(true);
  const [postKey, setPostKey] = useState<string>(currentPostConfig.id || 'fanuc_0i');
  const [selectedMachineProfileId, setSelectedMachineProfileId] = useState('');
  const [profilePostOverride, setProfilePostOverride] = useState<PostConfig | null>(null);
  const [machineName, setMachineName] = useState(currentStock.machineName);
  const [maxSpindleRpm, setMaxSpindleRpm] = useState(currentStock.maxSpindleRpm);
  const [spindlePowerDraft, setSpindlePowerDraft] = useState(
    String(currentStock.spindlePowerKw ?? '')
  );
  const [materialId, setMaterialId] = useState<string>(currentStock.materialId || 'steel_4140');
  const [barOd, setBarOd] = useState<number>(52);
  const [barId, setBarId] = useState<number>(0);
  const [barLength, setBarLength] = useState<number>(105);
  const [stickout, setStickout] = useState<number>(70);
  const [jawsId, setJawsId] = useState<string>(currentStock.jawsId || 'jaws_outside_stepped');
  const [customJawProfile, setCustomJawProfile] = useState<CustomJawProfile | undefined>(() =>
    currentStock.customJawProfile
      ? {
          ...currentStock.customJawProfile,
          vertices: currentStock.customJawProfile.vertices.map((v) => ({ ...v })),
        }
      : undefined
  );
  const [customJawModalOpen, setCustomJawModalOpen] = useState<boolean>(false);

  // Step 2: Outside Steps OR Regular Contours & Sketch CAD Editor
  const [odSteps, setOdSteps] = useState<WizardOdStep[]>([]);
  const [shapeEntryMode, setShapeEntryMode] = useState<'STEPS' | 'DRAW'>('STEPS');
  const [sketchEditorOpen, setSketchEditorOpen] = useState<boolean>(false);
  const [wizardContourName, setWizardContourName] = useState<string>('Part Profile');
  const [drawnOdVertices, setDrawnOdVertices] = useState<ProfileVertex[]>([]);
  const [drawnIdVertices, setDrawnIdVertices] = useState<ProfileVertex[]>([]);
  const sketchFileInputRef = useRef<HTMLInputElement | null>(null);
  const dxfReaderRef = useRef<FileReader | null>(null);
  const [cadImportFile, setCadImportFile] = useState<File | null>(null);

  // Step 3: Features
  const [faceAllow, setFaceAllow] = useState<number>(1.0);
  const [holeMode, setHoleMode] = useState<'NONE' | 'DRILL_ONLY' | 'DRILL_AND_BORE'>('NONE');
  const [holeDia, setHoleDia] = useState<number>(22);
  const [holeThrough, setHoleThrough] = useState<boolean>(true);
  const [holeDepth, setHoleDepth] = useState<number>(30);
  const [boreChamfer, setBoreChamfer] = useState<number>(1.0);

  const [useGroove, setUseGroove] = useState<boolean>(false);
  const [grooveDistFromFront, setGrooveDistFromFront] = useState<number>(14.5);
  const [grooveWidth, setGrooveWidth] = useState<number>(3.0);
  const [grooveDia, setGrooveDia] = useState<number>(20);

  const [useThread, setUseThread] = useState<boolean>(false);
  const [threadSpec, setThreadSpec] = useState<string>('M20 x 2.5');
  const [threadStartFromFront, setThreadStartFromFront] = useState<number>(1.0);
  const [threadLength, setThreadLength] = useState<number>(18.0);

  const [usePartOff, setUsePartOff] = useState<boolean>(true);
  const [saveToLibrary, setSaveToLibrary] = useState<boolean>(true);

  // Step 4: Tool Selection per machining role (plus working turret list if user adds from catalog)
  const [wizardTools, setWizardTools] = useState<IsoTool[]>(() => tools.map((t) => ({ ...t })));
  const getRecommendedDefaults = (toolList: IsoTool[]) => ({
    face: findToolId(
      toolList,
      (t) => t.category === 'OD_TURN' && (t.shape === 'C' || t.shape === 'W'),
      0
    ),
    odRough: findToolId(
      toolList,
      (t) => t.category === 'OD_TURN' && (t.shape === 'C' || t.shape === 'W'),
      0
    ),
    odFinish: findToolId(
      toolList,
      (t) => t.category === 'OD_TURN' && (t.shape === 'V' || t.shape === 'D'),
      0
    ),
    drill: findToolId(toolList, (t) => t.category === 'DRILL', 0),
    bore: findToolId(
      toolList,
      (t) => t.category === 'ID_BORE' && t.shape !== 'TH' && t.shape !== 'G',
      0
    ),
    groove: findToolId(
      toolList,
      (t) => t.category === 'GROOVE' && !t.name.toLowerCase().includes('part'),
      0
    ),
    thread: findToolId(toolList, (t) => t.category === 'THREAD', 0),
    partOff: findToolId(
      toolList,
      (t) =>
        t.id === 't9' ||
        (t.category === 'GROOVE' && t.name.toLowerCase().includes('part')) ||
        t.category === 'GROOVE',
      0
    ),
  });

  const [faceToolId, setFaceToolId] = useState<string>(() => getRecommendedDefaults(tools).face);
  const [odRoughToolId, setOdRoughToolId] = useState<string>(
    () => getRecommendedDefaults(tools).odRough
  );
  const [odFinishToolId, setOdFinishToolId] = useState<string>(
    () => getRecommendedDefaults(tools).odFinish
  );
  const [drillToolId, setDrillToolId] = useState<string>(() => getRecommendedDefaults(tools).drill);
  const [drillManuallySelected, setDrillManuallySelected] = useState(false);
  const [boreToolId, setBoreToolId] = useState<string>(() => getRecommendedDefaults(tools).bore);
  const [boreManuallySelected, setBoreManuallySelected] = useState(false);
  const [grooveToolId, setGrooveToolId] = useState<string>(
    () => getRecommendedDefaults(tools).groove
  );
  const [threadToolId, setThreadToolId] = useState<string>(
    () => getRecommendedDefaults(tools).thread
  );
  const [partOffToolId, setPartOffToolId] = useState<string>(
    () => getRecommendedDefaults(tools).partOff
  );
  const [showAllToolRoles, setShowAllToolRoles] = useState<boolean>(false);
  const [selectedWizardRoleKey, setSelectedWizardRoleKey] =
    useState<WizardRoleKey>('odRough');

  const resetToolsToRecommended = (sourceList: IsoTool[] = wizardTools) => {
    const rec = getRecommendedDefaults(sourceList);
    setFaceToolId(rec.face);
    setOdRoughToolId(rec.odRough);
    setOdFinishToolId(rec.odFinish);
    setDrillManuallySelected(false);
    setBoreManuallySelected(false);
    setGrooveToolId(rec.groove);
    setThreadToolId(rec.thread);
    setPartOffToolId(rec.partOff);
  };

  const updateWizardTool = (toolId: string, patch: Partial<IsoTool>) => {
    if (toolId === drillToolId) setDrillManuallySelected(true);
    if (toolId === boreToolId) setBoreManuallySelected(true);
    setWizardTools((prev) => prev.map((t) => (t.id === toolId ? { ...t, ...patch } : t)));
  };

  const applyMachineProfile = (profileId: string) => {
    const profile = machineProfiles.find((item) => item.id === profileId);
    setSelectedMachineProfileId(profile?.id ?? '');
    setProfilePostOverride(profile ? structuredClone(profile.postConfig) : null);
    if (profile) {
      const shippedMatch = Object.values(SHIPPED_POSTS).find(
        (post) => post.dialect === profile.postConfig.dialect
      );
      setPostKey(shippedMatch?.id ?? DEFAULT_POST.id ?? 'fanuc_0i');
      setMachineName(profile.machineName);
      setMaxSpindleRpm(profile.maxSpindleRpm);
      setSpindlePowerDraft(String(profile.spindlePowerKw ?? ''));
      setWizardUnits(profile.postConfig.units);
      const cloned = structuredClone(profile.tools);
      setWizardTools(cloned);
      const recommended = getRecommendedDefaults(cloned);
      setFaceToolId(recommended.face);
      setOdRoughToolId(recommended.odRough);
      setOdFinishToolId(recommended.odFinish);
      setDrillToolId(recommended.drill);
      setBoreToolId(recommended.bore);
      setGrooveToolId(recommended.groove);
      setThreadToolId(recommended.thread);
      setPartOffToolId(recommended.partOff);
      setDrillManuallySelected(false);
      setBoreManuallySelected(false);
    } else {
      setProfilePostOverride(null);
      setPostKey(currentPostConfig.id || 'fanuc_0i');
      setMachineName(currentStock.machineName);
      setMaxSpindleRpm(currentStock.maxSpindleRpm);
      setSpindlePowerDraft(String(currentStock.spindlePowerKw ?? ''));
      setWizardUnits(currentUnits || 'MM');
      const cloned = structuredClone(tools);
      setWizardTools(cloned);
      resetToolsToRecommended(cloned);
    }
  };

  // The wizard stays mounted between openings; clear its drawing while hidden.
  React.useLayoutEffect(() => {
    if (isOpen) return;
    dxfReaderRef.current?.abort();
    setStepIdx(MATERIAL_STEP);
    setOdSteps([]);
    setDrawnOdVertices([]);
    setDrawnIdVertices([]);
    setShapeEntryMode('STEPS');
    setSketchEditorOpen(false);
    setCadImportFile(null);
    setHoleMode('NONE');
    setUseGroove(false);
    setUseThread(false);
  }, [isOpen]);

  React.useEffect(() => {
    if (isOpen) {
      setApprovedBlockers({});
      setAutoRecommendStock(true);
      setDrillManuallySelected(false);
      setBoreManuallySelected(false);
      setCustomJawModalOpen(false);
      setWizardUnits(currentUnits || 'MM');
      setPostKey(currentPostConfig.id || 'fanuc_0i');
      setSelectedMachineProfileId('');
      setProfilePostOverride(null);
      setMachineName(currentStock.machineName);
      setMaxSpindleRpm(currentStock.maxSpindleRpm);
      setSpindlePowerDraft(String(currentStock.spindlePowerKw ?? ''));
      setMaterialId(currentStock.materialId || 'steel_4140');
      setJawsId(currentStock.jawsId || 'jaws_outside_stepped');
      setCustomJawProfile(
        currentStock.customJawProfile
          ? {
              ...currentStock.customJawProfile,
              vertices: currentStock.customJawProfile.vertices.map((v) => ({ ...v })),
            }
          : undefined
      );
      const cloned = tools.map((t) => ({ ...t }));
      const t8Tool = cloned.find((t) => t.id === 't8');
      const t9Tool = cloned.find((t) => t.id === 't9');
      if (t9Tool && t9Tool.station === 9 && t8Tool && t8Tool.station === 8) {
        t9Tool.station = 8;
        t8Tool.station = 9;
      }
      setWizardTools(cloned);
      const rec = getRecommendedDefaults(cloned);
      setFaceToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.face));
      setOdRoughToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.odRough));
      setOdFinishToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.odFinish));
      setDrillToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.drill));
      setBoreToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.bore));
      setGrooveToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.groove));
      setThreadToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.thread));
      setPartOffToolId((prev) => (cloned.some((t) => t.id === prev) ? prev : rec.partOff));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const lenScale = wizardUnits === 'INCH' ? 1 / 25.4 : 1;
  const uLen = wizardUnits === 'INCH' ? 'in' : 'mm';
  const disp = (mm: number) => {
    const val = mm * lenScale;
    return Number(val.toFixed(wizardUnits === 'INCH' ? 3 : 1));
  };

  const selectedMat = useMemo(
    () => WORK_MATERIALS.find((m) => m.id === materialId) || WORK_MATERIALS[0],
    [materialId]
  );

  const parsedThread = useMemo(() => parseThreadDesignation(threadSpec), [threadSpec]);

  const useCustomDrawnShape = shapeEntryMode === 'DRAW' && drawnOdVertices.length >= 2;

  const activeOdProfile = useMemo<ProfileVertex[]>(() => {
    if (useCustomDrawnShape) {
      return drawnOdVertices.map((v) => ({ ...v }));
    }
    return buildOdVerticesFromSteps(odSteps, barOd, true);
  }, [useCustomDrawnShape, drawnOdVertices, odSteps, barOd]);
  const hasOdProfile = activeOdProfile.length >= 2;

  const grooveGeometry = useMemo(() => {
    const defaults = getRecommendedDefaults(wizardTools);
    const tool = wizardTools.find((t) => t.id === grooveToolId)
      ?? wizardTools.find((t) => t.id === defaults.groove);
    return getWizardGrooveGeometry(activeOdProfile, grooveDistFromFront, grooveWidth, tool?.ic || 3);
  }, [activeOdProfile, grooveDistFromFront, grooveWidth, grooveToolId, wizardTools]);

  const totalPartLength = useMemo(() => {
    if (useCustomDrawnShape) {
      const zs = drawnOdVertices.map((v) => v.z);
      const maxZ = Math.max(0, ...zs);
      const minZ = Math.min(0, ...zs);
      return Number(Math.max(1, maxZ - minZ).toFixed(3));
    }
    return Number(
      odSteps.reduce((acc, s) => acc + Math.max(0.5, Number(s.length) || 0), 0).toFixed(3)
    );
  }, [useCustomDrawnShape, drawnOdVertices, odSteps]);

  const maxStepDia = useMemo(() => {
    if (useCustomDrawnShape) {
      return drawnOdVertices.reduce((m, v) => Math.max(m, Number(v.x) || 0), 0);
    }
    return odSteps.reduce((m, s) => Math.max(m, Number(s.dia) || 0), 0);
  }, [useCustomDrawnShape, drawnOdVertices, odSteps]);

  const minStepDia = useMemo(() => {
    if (useCustomDrawnShape) {
      const posDias = drawnOdVertices.map((v) => Number(v.x) || 0).filter((x) => x > 0.5);
      return posDias.length > 0 ? Math.min(...posDias) : 50;
    }
    return odSteps.reduce((m, s) => Math.min(m, Number(s.dia) || 999), odSteps[0]?.dia || 50);
  }, [useCustomDrawnShape, drawnOdVertices, odSteps]);

  const wizardDrilling = useMemo(() => {
    const customId = useCustomDrawnShape && drawnIdVertices.length >= 2;
    const boring = customId || holeMode === 'DRILL_AND_BORE';
    const minimumId = customId ? minimumDrillableId(drawnIdVertices) : holeDia;
    const target = minimumId ?? 0;
    const needsDrill = customId ? target <= 0 || barId < target - 0.5 : holeMode !== 'NONE';
    const profileDepth = customId ? Math.max(0, ...drawnIdVertices.map((v) => -v.z)) : 0;
    const through = customId
      ? profileDepth >= totalPartLength - 0.01 && drawnIdVertices[drawnIdVertices.length - 1].x > 0.5
      : holeThrough;
    const depth = customId
      ? profileDepth + (through ? (usePartOff ? 3 : 2) : 0)
      : holeThrough ? totalPartLength + (usePartOff ? 3 : 2) : Math.max(2, Number(holeDepth) || 15);
    const maxDiameter = boring ? Math.max(0, target - 0.5) : target;
    return { customId, boring, target, needsDrill, through, depth, maxDiameter };
  }, [useCustomDrawnShape, drawnIdVertices, holeMode, holeDia, barId, totalPartLength, holeThrough, holeDepth, usePartOff]);

  const fittingDrills = useMemo(
    () => wizardTools.filter((tool) => tool.ic > barId + 0.5),
    [wizardTools, barId]
  );
  const recommendedDrill = useMemo(
    () => selectPilotDrill(fittingDrills, wizardDrilling.maxDiameter, wizardDrilling.depth, !wizardDrilling.boring),
    [fittingDrills, wizardDrilling]
  );
  const recommendedCatalogDrill = useMemo(
    () => selectPilotDrill(
      TOOL_CATALOG.filter((tool) => tool.ic > barId + 0.5),
      wizardDrilling.maxDiameter,
      wizardDrilling.depth,
      !wizardDrilling.boring
    ),
    [wizardDrilling, barId]
  );
  React.useEffect(() => {
    if (isOpen && wizardDrilling.needsDrill && !drillManuallySelected && recommendedDrill) {
      setDrillToolId(recommendedDrill.id);
    }
  }, [isOpen, wizardDrilling.needsDrill, drillManuallySelected, recommendedDrill]);

  const selectedDrill = wizardTools.find((tool) => tool.id === drillToolId);
  const selectedDrillFits = Boolean(selectedDrill && selectPilotDrill(
    [selectedDrill].filter((tool) => tool.ic > barId + 0.5),
    wizardDrilling.maxDiameter,
    wizardDrilling.depth,
    !wizardDrilling.boring
  ));
  const drillNeedsReview = wizardDrilling.needsDrill && !selectedDrillFits;
  const actualPilotDia = Math.max(barId, wizardDrilling.needsDrill && selectedDrill ? selectedDrill.ic : 0);
  const selectedMachineProfile = machineProfiles.find(
    (profile) => profile.id === selectedMachineProfileId
  );
  const activeWizardPost =
    profilePostOverride || SHIPPED_POSTS[postKey] || DEFAULT_POST;
  const turret = activeWizardPost.turret;
  const boreFits = (tool: Pick<IsoTool, 'category' | 'shape' | 'hand' | 'tip' | 'mounting' | 'shank'>) =>
    tool.category === 'ID_BORE' && tool.shape !== 'G' && tool.shape !== 'TH' &&
    !doesIdToolBackBore(tool, turret) && tool.shank > 0 && tool.shank < actualPilotDia;
  const recommendedBore = wizardTools.filter(boreFits).sort((a, b) => b.shank - a.shank)[0];
  const suggestedCatalogBore = TOOL_CATALOG.filter(boreFits).sort((a, b) => b.shank - a.shank)[0];
  React.useEffect(() => {
    if (isOpen && wizardDrilling.boring && !boreManuallySelected && recommendedBore) {
      setBoreToolId(recommendedBore.id);
    }
  }, [isOpen, wizardDrilling.boring, boreManuallySelected, recommendedBore]);
  const selectedBore = wizardTools.find((tool) => tool.id === boreToolId);
  const boreNeedsReview = wizardDrilling.boring && (!selectedBore || !boreFits(selectedBore));
  const stockBoreTooLarge = wizardDrilling.boring && wizardDrilling.target > 0 &&
    barId > wizardDrilling.target + 0.001;
  const backTurningFeatures = useMemo(
    () => findBackTurningSegments(resolveProfile(activeOdProfile).poly, wizardTools.find((t) => t.id === odFinishToolId), turret),
    [activeOdProfile, wizardTools, odFinishToolId, turret]
  );
  const backTurnTool = useMemo(() => {
    const turret = activeWizardPost.turret;
    const installed = wizardTools.filter((tool) =>
      tool.category === 'OD_TURN' && doesExternalToolMirrorZ(tool, turret)
    );
    const catalog = TOOL_CATALOG.filter((tool) =>
      tool.category === 'OD_TURN' && doesExternalToolMirrorZ(tool, turret)
    );
    const best = (candidates: typeof catalog) =>
      candidates.find((tool) => tool.shape === 'V') ?? candidates.find((tool) => tool.shape === 'D') ?? candidates[0];
    return best(installed) ?? best(catalog);
  }, [wizardTools, activeWizardPost]);
  const backTurnGrooveRecommendation = useMemo(() => {
    if (!backTurningFeatures.length) return undefined;
    // X-direction roughing steps from the deep end of the region, so either hand of grooving tool works.
    const matches = (tool: Pick<IsoTool, 'category' | 'name'>) =>
      tool.category === 'GROOVE' && !tool.name.toLowerCase().includes('part');
    const installed = wizardTools.find(matches);
    const catalog = TOOL_CATALOG.find(matches);
    return installed
      ? { tool: installed, installed: true }
      : catalog
      ? { tool: catalog, installed: false }
      : undefined;
  }, [backTurningFeatures.length, wizardTools]);

  const cutoffBladeWidth = useMemo(() => {
    const t = wizardTools.find((x) => x.id === partOffToolId) || wizardTools.find((x) => x.category === 'GROOVE');
    return t?.ic || 3.0;
  }, [wizardTools, partOffToolId]);

  const requiredStickout = useMemo(() => {
    const clearance = 5.0;
    return Number(
      (totalPartLength + (usePartOff ? cutoffBladeWidth : 0) + clearance).toFixed(1)
    );
  }, [totalPartLength, usePartOff, cutoffBladeWidth]);

  const recommendedStock = useMemo(
    () =>
      computeRecommendedStock({
        maxPartOdMm: maxStepDia,
        partLengthMm: totalPartLength,
        faceAllowMm: faceAllow,
        usePartOff,
        cutoffKerfMm: cutoffBladeWidth,
        units: wizardUnits,
      }),
    [maxStepDia, totalPartLength, faceAllow, usePartOff, cutoffBladeWidth, wizardUnits]
  );

  // Keep raw stock dimensions synced to part drawing recommendations until manually overridden
  React.useEffect(() => {
    if (!autoRecommendStock) return;
    setBarOd((prev) => (prev === recommendedStock.barOd ? prev : recommendedStock.barOd));
    setBarId((prev) => (prev === recommendedStock.barId ? prev : recommendedStock.barId));
    setStickout((prev) => (prev === recommendedStock.stickout ? prev : recommendedStock.stickout));
    setBarLength((prev) => (prev === recommendedStock.barLength ? prev : recommendedStock.barLength));
  }, [
    autoRecommendStock,
    recommendedStock.barOd,
    recommendedStock.barId,
    recommendedStock.stickout,
    recommendedStock.barLength,
  ]);

  const applyRecommendedStock = () => {
    setAutoRecommendStock(true);
    setBarOd(recommendedStock.barOd);
    setBarId(recommendedStock.barId);
    setStickout(recommendedStock.stickout);
    setBarLength(recommendedStock.barLength);
  };

  const applyStarterArchetype = (archId: string) => {
    const arch = STARTER_ARCHETYPES.find((a) => a.id === archId);
    if (!arch) return;
    const mappedSteps = arch.steps.map((s, idx) => ({ ...s, id: `ws_${idx + 1}` }));
    setProjectTitle(arch.name);
    setOdSteps(mappedSteps);
    setDrawnOdVertices(buildOdVerticesFromSteps(mappedSteps, arch.barOd, false));
    setDrawnIdVertices([]);
    setShapeEntryMode('STEPS');
    setFaceAllow(arch.faceAllow);
    setHoleMode(arch.holeMode);
    setHoleDia(arch.holeDia);
    setHoleThrough(arch.holeThrough);
    setHoleDepth(arch.holeDepth);
    setUseGroove(arch.useGroove);
    setGrooveDistFromFront(arch.grooveDistFromFront);
    setGrooveWidth(arch.grooveWidth);
    setGrooveDia(arch.grooveDia);
    setUseThread(arch.useThread);
    setThreadSpec(arch.threadSpec);
    setThreadStartFromFront(arch.threadStartFromFront);
    setThreadLength(arch.threadLength);
    setUsePartOff(arch.usePartOff);
  };

  // Safety checks & guided warnings
  const advisories = useMemo(() => {
    const list: Array<{
      level: 'warn' | 'tip';
      text: string;
      actionLabel?: string;
      onFix?: () => void;
      blocker?: { id: string; approvable: boolean };
    }> = [];
    if (drillNeedsReview) {
      const station = Array.from({ length: 24 }, (_, i) => i + 1)
        .find((number) => !wizardTools.some((tool) => tool.station === number));
      list.push({
        level: 'warn',
        blocker: {
          id: 'drill',
          approvable: Boolean(selectedDrill && selectedDrill.category === 'DRILL' &&
            selectedDrill.drillType !== 'CENTER' && selectedDrill.drillType !== 'TAP' &&
            selectedDrill.centerDrillPilotDia === undefined && Number.isFinite(selectedDrill.ic) && selectedDrill.ic >= 2),
        },
        text: wizardDrilling.maxDiameter < 2
          ? 'The ID contour reaches the centerline or is too small for a supported pilot drill. Review the bore and drill depth manually.'
          : `The selected drill (${selectedDrill?.name ?? 'none'}, Ø${disp(selectedDrill?.ic ?? 0)} ${uLen}) does not fit the planned ${wizardDrilling.boring ? 'pilot' : 'hole'} (maximum Ø${disp(wizardDrilling.maxDiameter)} ${uLen}) or lacks reach.${recommendedCatalogDrill ? ` Catalog suggestion: ${recommendedCatalogDrill.name}. Verify the actual tool and station.` : ' No suitable catalog drill was found.'}`,
        actionLabel: recommendedCatalogDrill && station ? 'Review and add suggested drill' : undefined,
        onFix: recommendedCatalogDrill && station ? () => {
          const next: IsoTool = {
            ...recommendedCatalogDrill,
            id: `wiz_drill_${Date.now().toString(36)}_${station}`,
            station,
            offsetNumber: 0,
            toolbox: 'Standard Slant-Bed Turret',
          };
          setWizardTools((prev) => [...prev, next]);
          setDrillToolId(next.id);
          setDrillManuallySelected(true);
          setSelectedWizardRoleKey('drill');
          setStepIdx(3);
        } : undefined,
      });
    }
    if (wizardDrilling.customId && !wizardDrilling.through) {
      list.push({
        level: 'warn',
        text: 'The drawn ID appears blind. Drill point depth is not full-diameter depth; verify the drill point, bottom clearance, and boring reach before machining.',
      });
    }
    if (stockBoreTooLarge) {
      list.push({
        level: 'warn',
        blocker: { id: 'stockBore', approvable: true },
        text: `The starting stock bore Ø${disp(barId)} ${uLen} exceeds the smallest finished ID Ø${disp(wizardDrilling.target)} ${uLen}. Material cannot be added back; change the stock or contour.`,
      });
    }
    if (backTurningFeatures.length) {
      const alreadyAvailable = backTurnTool && wizardTools.some((tool) =>
        tool.holder === backTurnTool.holder && tool.insert === backTurnTool.insert &&
        doesExternalToolMirrorZ(tool, (SHIPPED_POSTS[postKey] || DEFAULT_POST).turret)
      );
      const selectedGrooveTool = wizardTools.find((tool) => tool.id === grooveToolId);
      const grooveApproachMatches = selectedGrooveTool?.category === 'GROOVE';
      const station = Array.from({ length: 24 }, (_, i) => i + 1)
        .find((number) => !wizardTools.some((tool) => tool.station === number));
      list.push({
        level: 'warn',
        text: `OD geometry near Z${disp(backTurningFeatures[0].z)} ${uLen} is too steep for the selected forward turning tool. The wizard keeps normal OD roughing and adds an X-direction roughing block (G72 on FANUC 0T and 0i posts when eligible) that clears what the turning tool leaves there.${grooveApproachMatches ? ` It uses grooving tool ${selectedGrooveTool.holder} (${selectedGrooveTool.insert}).` : backTurnGrooveRecommendation ? ` Select the ${backTurnGrooveRecommendation.installed ? 'available' : 'suggested catalog'} grooving tool ${backTurnGrooveRecommendation.tool.holder} (${backTurnGrooveRecommendation.tool.insert}) to generate those paths.` : ' No OD grooving tool is available, so no X-direction roughing will be generated.'}${backTurnTool ? ` ${alreadyAvailable ? 'Available' : 'Suggested'} +Z finishing tool: ${backTurnTool.holder} (${backTurnTool.insert}); verify installation, orientation and clearance.` : ' No +Z turning tool is available.'} Verify the blade reach and the complete insert and holder clearance before machining.`,
        actionLabel: !grooveApproachMatches && backTurnGrooveRecommendation
          ? backTurnGrooveRecommendation.installed
            ? 'Select available grooving tool'
            : station !== undefined
            ? 'Review and add grooving tool'
            : undefined
          : backTurnTool && !alreadyAvailable && station !== undefined
          ? 'Review and add suggested +Z tool'
          : undefined,
        onFix: !grooveApproachMatches && backTurnGrooveRecommendation
          ? () => {
            if (backTurnGrooveRecommendation.installed) {
              const installedTool = wizardTools.find((candidate) =>
                candidate.holder === backTurnGrooveRecommendation.tool.holder &&
                candidate.insert === backTurnGrooveRecommendation.tool.insert &&
                candidate.hand === backTurnGrooveRecommendation.tool.hand
              );
              if (installedTool) setGrooveToolId(installedTool.id);
            } else if (station !== undefined) {
              const next: IsoTool = {
                ...backTurnGrooveRecommendation.tool,
                id: `wiz_radial_${Date.now().toString(36)}_${station}`,
                station,
                offsetNumber: 0,
                toolbox: 'Standard Slant-Bed Turret',
              };
              setWizardTools((prev) => [...prev, next]);
              setGrooveToolId(next.id);
            }
            setSelectedWizardRoleKey('groove');
            setStepIdx(3);
          }
          : backTurnTool && !alreadyAvailable && station !== undefined ? () => {
          setWizardTools((prev) => [...prev, {
            ...backTurnTool,
            id: `wiz_back_${Date.now().toString(36)}_${station}`,
            station,
            offsetNumber: 0,
            toolbox: 'Standard Slant-Bed Turret',
          }]);
        } : undefined,
      });
    }
    if (maxStepDia > barOd) {
      list.push({
        level: 'warn',
        text: `Largest turned step (Ø${disp(maxStepDia)} ${uLen}) is bigger than raw Bar OD (Ø${disp(barOd)} ${uLen}).`,
        actionLabel: `Use Recommended Ø${disp(recommendedStock.barOd)} ${uLen}`,
        onFix: () => setBarOd(recommendedStock.barOd),
      });
    }
    if (stickout < requiredStickout) {
      list.push({
        level: 'warn',
        text: `Stick-out (${disp(stickout)} ${uLen}) leaves too little clearance before the chuck jaws for a ${disp(totalPartLength)} ${uLen} part${usePartOff ? ' + cutoff blade' : ''}.`,
        actionLabel: `Extend Stick-out to ${disp(recommendedStock.stickout)} ${uLen}`,
        onFix: () => {
          const nextStick = Math.max(recommendedStock.stickout, Number((requiredStickout + 4).toFixed(1)));
          setStickout(nextStick);
          if (barLength < nextStick + 25) {
            setBarLength(Math.max(recommendedStock.barLength, Number((nextStick + 30).toFixed(1))));
          }
        },
      });
    }
    if (barLength < stickout + 20) {
      list.push({
        level: 'warn',
        text: `Raw bar length (${disp(barLength)} ${uLen}) needs at least ${disp(20)} ${uLen} extra inside the chuck jaws to grip safely.`,
        actionLabel: 'Add Safe Chuck Grip Length',
        onFix: () => setBarLength(Math.max(recommendedStock.barLength, Number((stickout + 30).toFixed(1)))),
      });
    }
    if (holeMode !== 'NONE' && holeDia >= minStepDia - 3) {
      list.push({
        level: 'warn',
        text: `Center hole (Ø${disp(holeDia)} ${uLen}) leaves a thin wall against your smallest OD step (Ø${disp(minStepDia)} ${uLen}).`,
      });
    }
    const frontDia = useCustomDrawnShape
      ? drawnOdVertices.find((v) => v.x > 0.5)?.x ?? maxStepDia
      : odSteps[0]?.dia;
    if (useGroove && grooveGeometry.profileDia === undefined) {
      list.push({
        level: 'warn',
        text: 'OD groove or its tool clearance extends beyond the defined OD profile. Check its position, width, and tool before machining.',
      });
    }
    if (useGroove && grooveGeometry.profileDia !== undefined && grooveDia >= grooveGeometry.profileDia - 0.4) {
      const safeGrooveDia = Math.max(4, Number((grooveGeometry.profileDia - 3.5).toFixed(1)));
      list.push({
        level: 'warn',
        text: `OD groove bottom (Ø${disp(grooveDia)} ${uLen}) is not smaller than the OD at the groove (Ø${disp(grooveGeometry.profileDia)} ${uLen}).`,
        actionLabel: `Set Groove Ø to Ø${disp(safeGrooveDia)} ${uLen}`,
        onFix: () => setGrooveDia(safeGrooveDia),
      });
    }
    if (useThread && parsedThread && frontDia !== undefined && Math.abs(frontDia - parsedThread.majorDia) > 0.25) {
      list.push({
        level: 'tip',
        text: `Thread ${threadSpec} expects an outer diameter of Ø${disp(parsedThread.majorDia)} ${uLen}, while the front OD is Ø${disp(frontDia)} ${uLen}.`,
        actionLabel: useCustomDrawnShape ? undefined : `Match Step 1 to Ø${disp(parsedThread.majorDia)} ${uLen}`,
        onFix: useCustomDrawnShape
          ? undefined
          : () =>
              setOdSteps((prev) =>
                prev.map((s, idx) => (idx === 0 ? { ...s, dia: parsedThread.majorDia } : s))
              ),
      });
    }
    if (wizardDrilling.boring) {
      if (boreNeedsReview || (selectedBore && selectedBore.shank >= actualPilotDia - 0.8)) {
        const nextStation = Array.from({ length: 24 }, (_, i) => i + 1)
          .find((number) => !wizardTools.some((tool) => tool.station === number));
        list.push({
          level: 'warn',
          blocker: boreNeedsReview ? {
            id: 'bore',
            approvable: Boolean(selectedBore && selectedBore.category === 'ID_BORE' &&
              selectedBore.shape !== 'G' && selectedBore.shape !== 'TH' &&
              Number.isFinite(selectedBore.shank) && selectedBore.shank > 0),
          } : undefined,
          text: `Selected boring bar (${selectedBore?.holder ?? 'none'}, Ø${disp(selectedBore?.shank ?? 0)} ${uLen} shank) may not clear the actual Ø${disp(actualPilotDia)} ${uLen} pilot or may be oriented for back-boring. Verify insert and holder clearance, projection, direction and bore access.`,
          actionLabel: boreNeedsReview && suggestedCatalogBore && nextStation !== undefined
            ? `Review and add Ø${disp(suggestedCatalogBore.shank)} ${uLen} boring bar` : undefined,
          onFix: boreNeedsReview && suggestedCatalogBore && nextStation !== undefined
            ? () => {
                  const newTool: IsoTool = {
                    id: `wiz_t_${Date.now().toString(36)}_${nextStation}`,
                    station: nextStation,
                    offsetNumber: 0,
                    toolbox: 'Standard Slant-Bed Turret',
                    ...suggestedCatalogBore,
                  };
                  setWizardTools((prev) => [...prev, newTool]);
                  setBoreToolId(newTool.id);
                  setBoreManuallySelected(true);
                  setSelectedWizardRoleKey('bore');
                  setStepIdx(3);
              }
            : undefined,
        });
      }
    }
    if (stickout / Math.max(1, barOd) > 3.5) {
      list.push({
        level: 'tip',
        text: `Part stick-out is ${(stickout / Math.max(1, barOd)).toFixed(1)}× the bar diameter (L:D > 3.5). Tailstock live-center support is recommended on the real machine.`,
      });
    }
    return list;
  }, [
    maxStepDia,
    barOd,
    stickout,
    requiredStickout,
    recommendedStock,
    barLength,
    totalPartLength,
    usePartOff,
    holeMode,
    holeDia,
    minStepDia,
    useGroove,
    grooveDia,
    grooveGeometry,
    useThread,
    parsedThread,
    odSteps,
    useCustomDrawnShape,
    drawnOdVertices,
    threadSpec,
    boreToolId,
    wizardTools,
    drillNeedsReview,
    selectedDrill,
    wizardDrilling,
    recommendedCatalogDrill,
    backTurningFeatures,
    backTurnTool,
    backTurnGrooveRecommendation,
    grooveToolId,
    boreNeedsReview,
    selectedBore,
    actualPilotDia,
    suggestedCatalogBore,
    stockBoreTooLarge,
    postKey,
    uLen,
  ]);

  // Build exact AlphaTurn output state from wizard inputs
  const generatedPlan = useMemo(() => {
    const odProfile: ProfileVertex[] = activeOdProfile.map((v) => ({ ...v }));

    // Build ID ProfileVertex chain from finish boring OR custom ID contour drawn in Contours & Sketch
    const hasCustomSketchedId = useCustomDrawnShape && drawnIdVertices.length >= 2;
    const effectiveHoleDepth = holeThrough
      ? Number((totalPartLength + (usePartOff ? 3 : 2)).toFixed(2))
      : Math.max(2, Number(holeDepth) || 15);
    const idProfile: ProfileVertex[] = hasCustomSketchedId
      ? drawnIdVertices.map((v) => ({ ...v }))
      : holeMode === 'DRILL_AND_BORE'
      ? [
          {
            type: 'LINE',
            x: Number((holeDia + Math.max(0, boreChamfer) * 2).toFixed(3)),
            z: 0,
            arcR: 0,
            corner: boreChamfer > 0 ? 'CHAMFER' : 'NONE',
            cr: boreChamfer > 0 ? boreChamfer : 0,
          },
          {
            type: 'LINE',
            x: holeDia,
            z: -effectiveHoleDepth,
            arcR: 0,
            corner: 'NONE',
            cr: 0,
          },
        ]
      : [];

    // Use tools chosen by the user in Step 4 (falling back safely if missing)
    const defaults = getRecommendedDefaults(wizardTools);
    const resolveChosen = (chosenId: string, fallbackId: string) =>
      wizardTools.some((t) => t.id === chosenId) ? chosenId : fallbackId;

    const faceTool = resolveChosen(faceToolId, defaults.face);
    const roughTurnTool = resolveChosen(odRoughToolId, defaults.odRough);
    const finishTurnTool = resolveChosen(odFinishToolId, defaults.odFinish);
    const grooveTool = resolveChosen(grooveToolId, defaults.groove);
    const partOffTool = resolveChosen(partOffToolId, defaults.partOff);
    const threadTool = resolveChosen(threadToolId, defaults.thread);
    const drillTool = resolveChosen(drillToolId, defaults.drill);
    const boreTool = resolveChosen(boreToolId, defaults.bore);

    const ops: CamOperation[] = [];

    // 1. Face Front Z0
    if (faceAllow > 0) {
      ops.push({
        id: 'wiz_face',
        enabled: true,
        type: 'FACE',
        name: 'Face Front Z0',
        toolId: faceTool,
        spindleMode: 'CSS',
        maxRpm: 2800,
        coolant: 'FLOOD',
        docZ: 1.0,
        startZ: faceAllow,
        endZ: 0,
        startDia: barOd,
        targetDia: barId,
        overtravelMm: 1.5,
      });
    }

    // 2. Center Drill (before boring, sketched ID bore on solid bar, or standalone hole)
    if (wizardDrilling.needsDrill) {
      const drillDia = wizardTools.find((tool) => tool.id === drillTool)?.ic ?? 0;
      ops.push({
        id: 'wiz_drill',
        enabled: true,
        type: 'DRILL',
        name: `Peck Drill Ø${disp(drillDia)}${uLen}`,
        toolId: drillTool,
        spindleMode: 'CSS',
        maxRpm: 1600,
        coolant: 'FLOOD',
        startDia: drillDia,
        maxDrillDiameter: wizardDrilling.maxDiameter,
        startZ: 2.0,
        endZ: -wizardDrilling.depth,
        peck: 4.0,
        dwell: 0.2,
        drillMode: 'PECK',
        depthToFullDia: wizardDrilling.through,
      });
    }

    // 3. OD Rough Turning
    ops.push({
      id: 'wiz_od_rough',
      enabled: true,
      type: 'OD_ROUGH',
      name: 'OD Contour Roughing',
      toolId: roughTurnTool,
      side: 'OUTSIDE',
      spindleMode: 'CSS',
      maxRpm: 2800,
      coolant: 'FLOOD',
      doc: 1.8,
      allowX: 0.4,
      allowZ: 0.15,
      retract: 1.0,
      roughStyle: 'standard',
      gougeProtect: true,
    });

    const radialGrooveTool = wizardTools.find(
      (candidate) => candidate.id === grooveTool && candidate.category === 'GROOVE'
    );
    if (backTurningFeatures.length > 0 && radialGrooveTool) {
      ops.push({
        id: 'wiz_od_radial_rough',
        enabled: true,
        type: 'OD_RADIAL_ROUGH',
        name: 'X-Direction OD Roughing (Back-Turn Regions)',
        toolId: radialGrooveTool.id,
        spindleMode: 'CSS',
        maxRpm: 1800,
        coolant: 'FLOOD',
        // Same allowance as OD roughing, so only what the turning tool could not reach is cut.
        allowX: 0.4,
        allowZ: 0.15,
        minFreeAngleDeg: 2,
        retract: 0.8,
        radialRegionMode: 'AUTO',
        radialStepMm: 0,
        radialAxialStepMm: Math.max(0.2, radialGrooveTool.ic * 0.75),
        cycle: 'AUTO',
      });
    }

    // 4. OD Finish Turning
    ops.push({
      id: 'wiz_od_finish',
      enabled: true,
      type: 'OD_FINISH',
      name: 'OD Contour Finishing',
      toolId: finishTurnTool,
      side: 'OUTSIDE',
      spindleMode: 'CSS',
      maxRpm: 3400,
      coolant: 'FLOOD',
      tnrComp: 'G42',
      tnrCompMode: 'COMPUTER',
    });

    // 5. ID Bore Rough & Finish (if Drill + Bore OR custom sketched ID contour)
    if (holeMode === 'DRILL_AND_BORE' || hasCustomSketchedId) {
      const pilotDia = Math.max(barId, wizardDrilling.needsDrill ? (wizardTools.find((tool) => tool.id === drillTool)?.ic ?? 0) : 0);
      ops.push({
        id: 'wiz_id_rough',
        enabled: true,
        type: 'ID_ROUGH',
        name: hasCustomSketchedId ? 'ID Bore Rough (Sketched)' : `ID Bore Rough Ø${disp(holeDia)}${uLen}`,
        toolId: boreTool,
        side: 'INSIDE',
        spindleMode: 'CSS',
        maxRpm: 2400,
        coolant: 'FLOOD',
        doc: 0.8,
        allowX: 0.25,
        allowZ: 0.1,
        retract: 0.8,
        pilotDia,
      });
      ops.push({
        id: 'wiz_id_finish',
        enabled: true,
        type: 'ID_FINISH',
        name: hasCustomSketchedId ? 'ID Bore Finish (Sketched)' : `ID Bore Finish Ø${disp(holeDia)}${uLen}`,
        toolId: boreTool,
        side: 'INSIDE',
        spindleMode: 'CSS',
        maxRpm: 2800,
        coolant: 'FLOOD',
        tnrComp: 'G41',
        tnrCompMode: 'COMPUTER',
      });
    }

    // 6. OD Groove
    if (useGroove) {
      const { zStart, width: w, cornerBreak, profileDia, profileBound } = grooveGeometry;
      ops.push({
        id: 'wiz_od_groove',
        enabled: true,
        type: 'OD_GROOVE',
        name: `OD Groove W${disp(w)}${uLen} @ Ø${disp(grooveDia)}${uLen}`,
        toolId: grooveTool,
        spindleMode: 'CSS',
        maxRpm: 1800,
        coolant: 'FLOOD',
        zStart,
        zEnd: Number((zStart - w).toFixed(3)),
        width: w,
        startDia: profileDia ?? Math.max(barOd, maxStepDia, profileBound),
        targetDia: grooveDia,
        peck: 1.5,
        dwell: 0.3,
        stepPct: 75,
        cornerBreakMm: cornerBreak,
      });
    }

    // 7. External Threading
    if (useThread && parsedThread) {
      const zS = -Math.max(0, Number(threadStartFromFront) || 0);
      const tLen = Math.max(3, Number(threadLength) || 15);
      ops.push({
        id: 'wiz_od_thread',
        enabled: true,
        type: 'OD_THREAD',
        name: `Thread ${threadSpec}`,
        toolId: threadTool,
        spindleMode: 'RPM',
        coolant: 'FLOOD',
        threadDesignation: threadSpec,
        majorDia: parsedThread.majorDia,
        pitch: parsedThread.pitch,
        zStart: zS,
        zEnd: Number((zS - tLen).toFixed(3)),
        passes: 7,
        springPasses: 2,
        firstDepth: parsedThread.firstCut,
        minDepth: 0.05,
        compoundAngleDeg: 29.5,
        angle: parsedThread.angle,
      });
    }

    // 8. Part-Off / Cutoff
    if (usePartOff) {
      const zCut = Number((-totalPartLength - cutoffBladeWidth).toFixed(3));
      const endDia = holeMode !== 'NONE' ? Math.max(0, holeDia - 2) : barId > 0 ? Math.max(0, barId - 2) : 0;
      ops.push({
        id: 'wiz_part_off',
        enabled: true,
        type: 'PART_OFF',
        name: 'Part-Off / Cutoff Finished Piece',
        toolId: partOffTool,
        spindleMode: 'CSS',
        maxRpm: 1800,
        coolant: 'FLOOD',
        zCut,
        startDia: barOd + 1,
        endDia,
        peck: 2.0,
        dwell: 0.2,
        cornerBreakMm: 0.4,
      });
    }

    const chosenPost = profilePostOverride || SHIPPED_POSTS[postKey] || DEFAULT_POST;
    const postConfig: PostConfig = {
      ...chosenPost,
      progNum: progNum.trim() || 'O1020',
      units: wizardUnits,
    };

    const isCustomJawSelected = Boolean(
      customJawProfile && (jawsId === customJawProfile.id || jawsId === 'jaws_custom')
    );

    const stock: StockConfig = {
      ...currentStock,
      projectTitle: projectTitle.trim() || 'Guided Turned Part',
      materialId,
      od: barOd,
      id: barId,
      length: barLength,
      stickout,
      stockRunsThrough: false,
      faceAllow,
      matFactor: selectedMat.matFactor,
      jawsId,
      jawAnchor: isCustomJawSelected
        ? 'custom_profile'
        : jawsId === 'jaws_soft_bored' || jawsId === 'jaws_kitagawa_sb08b1'
        ? 'bore_pocket'
        : jawsId === 'jaws_kitagawa_hb08a1'
        ? 'nose_grip'
        : currentStock.jawAnchor === 'custom_profile' || currentStock.jawAnchor === 'bore_pocket'
        ? 'step_1_shoulder'
        : currentStock.jawAnchor,
      customJawProfile: isCustomJawSelected && customJawProfile
        ? {
            ...customJawProfile,
            vertices: customJawProfile.vertices.map((v) => ({ ...v })),
          }
        : undefined,
      machineName,
      maxSpindleRpm,
      spindlePowerKw: Number(spindlePowerDraft) > 0 ? Number(spindlePowerDraft) : undefined,
      gripMode: 'OUTSIDE',
      useTailstock: stickout / Math.max(1, barOd) > 3.5,
    };

    return {
      stock,
      odProfile,
      idProfile,
      ops: applyCuttingData(ops, selectedMat, wizardTools, cuttingDataOverrides).map((op) => ({
        ...op,
        ...(op.type === 'MACHINE_FN'
          ? {}
          : { maxRpm: Math.min(op.maxRpm ?? maxSpindleRpm, maxSpindleRpm) }),
      })),
      tools: wizardTools,
      postConfig,
      dncMachine: selectedMachineProfile?.dncMachine
        ? structuredClone(selectedMachineProfile.dncMachine)
        : undefined,
    };
  }, [
    activeOdProfile,
    odSteps,
    barOd,
    barId,
    barLength,
    stickout,
    faceAllow,
    useCustomDrawnShape,
    drawnIdVertices,
    holeMode,
    holeDia,
    holeThrough,
    holeDepth,
    boreChamfer,
    totalPartLength,
    usePartOff,
    useGroove,
    grooveGeometry,
    grooveDia,
    useThread,
    parsedThread,
    threadSpec,
    threadStartFromFront,
    threadLength,
    cutoffBladeWidth,
    wizardTools,
    faceToolId,
    odRoughToolId,
    odFinishToolId,
    drillToolId,
    boreToolId,
    grooveToolId,
    threadToolId,
    partOffToolId,
    selectedMat,
    cuttingDataOverrides,
    postKey,
    profilePostOverride,
    selectedMachineProfile,
    machineName,
    maxSpindleRpm,
    spindlePowerDraft,
    progNum,
    wizardUnits,
    currentStock,
    projectTitle,
    materialId,
    jawsId,
    customJawProfile,
    wizardDrilling,
    backTurningFeatures,
  ]);

  const planRevision = useMemo(() => JSON.stringify(generatedPlan), [generatedPlan]);
  React.useEffect(() => setApprovedBlockers({}), [planRevision]);
  const pendingBlockers = unreviewedWizardBlockers(
    advisories.flatMap((advisory) => advisory.blocker ? [advisory.blocker] : []),
    approvedBlockers,
    planRevision
  );

  const wizardLiveStock: StockConfig = useMemo(() => {
    const isCustomJawSelected = Boolean(
      customJawProfile && (jawsId === customJawProfile.id || jawsId === 'jaws_custom')
    );
    return {
      ...currentStock,
      projectTitle: projectTitle.trim() || currentStock.projectTitle,
      od: Math.max(4, Number(barOd) || 50),
      id: Math.max(0, Number(barId) || 0),
      length: Math.max(totalPartLength + 10, Number(barLength) || 100),
      stickout: Math.max(totalPartLength + 2, Number(stickout) || 70),
      stockRunsThrough: false,
      faceAllow: Math.max(0, Number(faceAllow) || 0),
      materialId,
      jawsId,
      jawAnchor: isCustomJawSelected
        ? 'custom_profile'
        : jawsId === 'jaws_soft_bored' || jawsId === 'jaws_kitagawa_sb08b1'
        ? 'bore_pocket'
        : jawsId === 'jaws_kitagawa_hb08a1'
        ? 'nose_grip'
        : currentStock.jawAnchor === 'custom_profile' || currentStock.jawAnchor === 'bore_pocket'
        ? 'step_1_shoulder'
        : currentStock.jawAnchor,
      customJawProfile: isCustomJawSelected ? customJawProfile : undefined,
    };
  }, [
    currentStock,
    projectTitle,
    barOd,
    barId,
    totalPartLength,
    barLength,
    stickout,
    faceAllow,
    materialId,
    jawsId,
    customJawProfile,
  ]);

  const handleWizardDxfFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (/\.(step|stp|iges|igs)$/i.test(file.name)) {
      setCadImportFile(file);
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    dxfReaderRef.current?.abort();
    dxfReaderRef.current = reader;
    reader.onloadend = () => {
      if (dxfReaderRef.current === reader) dxfReaderRef.current = null;
    };
    reader.onload = () => {
      const txt = String(reader.result || '');
      const parsed = parseDxfToProfileVertices(txt);
      if (parsed.odVertices && parsed.odVertices.length >= 2) {
        setDrawnOdVertices(parsed.odVertices);
        setShapeEntryMode('DRAW');
      } else if (parsed.vertices.length >= 2) {
        setDrawnOdVertices(parsed.vertices);
        setShapeEntryMode('DRAW');
      }
      if (parsed.idVertices && parsed.idVertices.length >= 2) {
        setDrawnIdVertices(parsed.idVertices);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleWizardExportDxf = () => {
    const dxfContent = exportProfilesToDxf(activeOdProfile, drawnIdVertices, wizardLiveStock);
    const blob = new Blob([dxfContent], { type: 'application/dxf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(projectTitle || 'wizard_part')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .toLowerCase()}_profile.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const wizardToolRoles: WizardToolRoleItem[] = useMemo(
    () => [
      {
        key: 'face',
        label: 'Front Facing',
        shortLabel: 'Facing',
        hint: '80° rhombic (C) or trigon (W) roughing insert recommended for rigid face cleanup.',
        active: faceAllow > 0,
        value: faceToolId,
        onChange: setFaceToolId,
        recommendedPred: (t: IsoTool) => t.category === 'OD_TURN',
        catalogCats: ['OD_TURN'] as ToolCategory[],
      },
      {
        key: 'odRough',
        label: 'OD Rough Turning',
        shortLabel: 'OD Rough',
        hint: 'Heavy 80° C-insert or W-trigon insert removes bulk bar stock.',
        active: true,
        value: odRoughToolId,
        onChange: setOdRoughToolId,
        recommendedPred: (t: IsoTool) => t.category === 'OD_TURN',
        catalogCats: ['OD_TURN'] as ToolCategory[],
      },
      {
        key: 'odFinish',
        label: 'OD Finish Turning',
        shortLabel: 'OD Finish',
        hint: '35° (V) or 55° (D) profiling insert reaches into corners, chamfers, and shoulders cleanly.',
        active: true,
        value: odFinishToolId,
        onChange: setOdFinishToolId,
        recommendedPred: (t: IsoTool) => t.category === 'OD_TURN',
        catalogCats: ['OD_TURN'] as ToolCategory[],
      },
      {
        key: 'drill',
        label: 'Center / Peck Drilling',
        shortLabel: 'Drilling',
        hint: 'Solid carbide drill or WCMX indexable U-drill opens the center hole on X0.',
        active:
          holeMode !== 'NONE' ||
          (useCustomDrawnShape && drawnIdVertices.length >= 2 && barId === 0),
        value: drillToolId,
        onChange: (id: string) => { setDrillManuallySelected(true); setDrillToolId(id); },
        recommendedPred: (t: IsoTool) => t.category === 'DRILL',
        catalogCats: ['DRILL'] as ToolCategory[],
      },
      {
        key: 'bore',
        label: 'Internal Boring Bar (ID)',
        shortLabel: 'ID Bore',
        hint: 'Positive-relief CCMT/DCMT/VBMT insert auto-matches a boring bar that clears your hole ID.',
        active:
          holeMode === 'DRILL_AND_BORE' ||
          (useCustomDrawnShape && drawnIdVertices.length >= 2),
        value: boreToolId,
        onChange: (id: string) => { setBoreManuallySelected(true); setBoreToolId(id); },
        recommendedPred: (t: IsoTool) =>
          t.category === 'ID_BORE' && t.shape !== 'TH' && t.shape !== 'G',
        catalogCats: ['ID_BORE'] as ToolCategory[],
      },
      {
        key: 'groove',
        label: 'External OD Grooving',
        shortLabel: 'OD Groove',
        hint: backTurningFeatures.length
          ? 'Grooving insert used for X-direction roughing of the region the turning tool cannot reach.'
          : 'Radial grooving insert cuts relief necks and retaining ring slots.',
        active: useGroove || backTurningFeatures.length > 0,
        value: grooveToolId,
        onChange: setGrooveToolId,
        recommendedPred: (t: IsoTool) => t.category === 'GROOVE',
        catalogCats: ['GROOVE'] as ToolCategory[],
      },
      {
        key: 'thread',
        label: 'External Threading',
        shortLabel: 'Threading',
        hint: '60°/55° laydown threading insert synchronized to spindle RPM.',
        active: useThread,
        value: threadToolId,
        onChange: setThreadToolId,
        recommendedPred: (t: IsoTool) => t.category === 'THREAD',
        catalogCats: ['THREAD'] as ToolCategory[],
      },
      {
        key: 'partOff',
        label: 'Part-Off / Cutoff Blade',
        shortLabel: 'Part-Off',
        hint: 'Cutoff insert width sets the kerf and stick-out clearance automatically.',
        active: usePartOff,
        value: partOffToolId,
        onChange: setPartOffToolId,
        recommendedPred: (t: IsoTool) => t.category === 'GROOVE',
        catalogCats: ['GROOVE'] as ToolCategory[],
      },
    ],
    [
      faceAllow,
      faceToolId,
      odRoughToolId,
      odFinishToolId,
      holeMode,
      useCustomDrawnShape,
      drawnIdVertices.length,
      barId,
      drillToolId,
      boreToolId,
      useGroove,
      backTurningFeatures,
      grooveToolId,
      useThread,
      threadToolId,
      usePartOff,
      partOffToolId,
    ]
  );

  const focusedWizardRole = useMemo(() => {
    const visible = wizardToolRoles.filter((r) => showAllToolRoles || r.active);
    return (
      visible.find((r) => r.key === selectedWizardRoleKey) ||
      visible[0] ||
      wizardToolRoles[0]
    );
  }, [wizardToolRoles, showAllToolRoles, selectedWizardRoleKey]);

  const focusedWizardTool = useMemo(
    () =>
      wizardTools.find((t) => t.id === focusedWizardRole?.value) || wizardTools[0],
    [wizardTools, focusedWizardRole]
  );

  if (!isOpen) return null;

  // Live SVG Cross-Section Coordinate Mapping
  const svgW = 460;
  const svgH = 260;
  const whPreview = computeWorkholdingGeometry(wizardLiveStock);
  const zMin = Math.min(
    -Math.max(wizardLiveStock.stickout + 18, totalPartLength + 20),
    whPreview.barBackZ - 8
  );
  const zMax = Math.max(12, faceAllow + 10);
  const rMax = Math.max(barOd / 2, maxStepDia / 2, 16) + 10;

  const padL = 28;
  const padR = 28;
  const mapZ = (z: number) => padL + ((z - zMin) / (zMax - zMin)) * (svgW - padL - padR);
  const mapY = (r: number) => svgH / 2 - (r / rMax) * (svgH * 0.41);
  const centerY = svgH / 2;

  // Resolve exact OD polygon (honoring arcs, chamfers, corner radii, tapers, or grooves)
  const odPolyPts = resolveProfile(activeOdProfile).poly;

  const boreHalfR = holeMode !== 'NONE' ? Math.max(0, holeDia * 0.5) : 0;
  const firstZ = odPolyPts[0]?.z ?? 0;
  const lastZ = odPolyPts[odPolyPts.length - 1]?.z ?? -totalPartLength;

  const upperSectionPts = [
    `${mapZ(firstZ).toFixed(1)},${mapY(boreHalfR).toFixed(1)}`,
    ...odPolyPts.map((p) => `${mapZ(p.z).toFixed(1)},${mapY(p.r).toFixed(1)}`),
    `${mapZ(lastZ).toFixed(1)},${mapY(boreHalfR).toFixed(1)}`,
  ].join(' ');

  const lowerSectionPts = [
    `${mapZ(firstZ).toFixed(1)},${mapY(-boreHalfR).toFixed(1)}`,
    ...odPolyPts.map((p) => `${mapZ(p.z).toFixed(1)},${mapY(-p.r).toFixed(1)}`),
    `${mapZ(lastZ).toFixed(1)},${mapY(-boreHalfR).toFixed(1)}`,
  ].join(' ');

  const fullPartSvgPolygon = [
    `${mapZ(firstZ).toFixed(1)},${centerY.toFixed(1)}`,
    ...odPolyPts.map((p) => `${mapZ(p.z).toFixed(1)},${mapY(p.r).toFixed(1)}`),
    `${mapZ(lastZ).toFixed(1)},${centerY.toFixed(1)}`,
    ...[...odPolyPts].reverse().map((p) => `${mapZ(p.z).toFixed(1)},${mapY(-p.r).toFixed(1)}`),
  ].join(' ');

  const jawZ = whPreview.jawNoseZ;
  const partOffZ = -totalPartLength;
  const grooveZ1 = -grooveDistFromFront;
  const grooveZ2 = -(grooveDistFromFront + grooveWidth);
  const grooveR = Math.max(1, grooveDia / 2);

  return (
    <div className="fixed inset-0 z-50 bg-black/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <input
        ref={sketchFileInputRef}
        type="file"
        accept=".dxf,.step,.stp,.iges,.igs"
        onChange={handleWizardDxfFileChange}
        className="hidden"
      />

      {cadImportFile && (
        <CadImportModal
          file={cadImportFile}
          stock={wizardLiveStock}
          units={wizardUnits}
          onClose={() => setCadImportFile(null)}
          onImport={(od, id) => {
            setDrawnOdVertices(od);
            if (id) setDrawnIdVertices(id);
            setShapeEntryMode('DRAW');
            setCadImportFile(null);
          }}
        />
      )}

      {sketchEditorOpen ? (
        <div className="w-[96vw] max-w-[1600px] h-[92vh] bg-tc-s1 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden">
          <div className="px-4 py-2.5 bg-tc-s2 border-b border-tc-b2 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <Wand2 className="w-4 h-4 text-tc-amber shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-tc-fg1 flex items-center gap-2">
                  <span>Guided Part Wizard</span>
                  <span className="text-tc-fg6">/</span>
                  <span className="text-tc-sky">Contours &amp; Sketch CAD Editor</span>
                </div>
                <div className="text-[11px] font-mono text-tc-fg4 truncate tabular-nums">
                  {projectTitle} · Part Ø{disp(maxStepDia)} × L{disp(totalPartLength)} {uLen} · Stock Ø{disp(barOd)} · Edits sync automatically to the wizard
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={odSteps.length === 0}
                onClick={() => {
                  setDrawnOdVertices(buildOdVerticesFromSteps(odSteps, barOd, false));
                }}
                className="px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg3 flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                title="Replace current sketch with geometry from Step Builder Table"
              >
                <RotateCcw className="w-3.5 h-3.5 text-tc-sky" />
                Load Steps into Sketch
              </button>
              <button
                type="button"
                onClick={() => {
                  setShapeEntryMode('DRAW');
                  setSketchEditorOpen(false);
                }}
                className="px-3.5 py-1.5 bg-[#10b981] hover:bg-[#34d399] text-[#052e16] font-semibold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Done — Return to Wizard
              </button>
            </div>
          </div>

          <ContourSketchEditor
            contourName={wizardContourName}
            onContourNameChange={setWizardContourName}
            odProfile={drawnOdVertices}
            idProfile={drawnIdVertices}
            stock={wizardLiveStock}
            units={wizardUnits}
            onUpdateOdProfile={(next) => {
              setDrawnOdVertices(next);
              setShapeEntryMode('DRAW');
            }}
            onUpdateIdProfile={(next) => {
              setDrawnIdVertices(next);
              setShapeEntryMode('DRAW');
            }}
            onOpenImportDxf={() => sketchFileInputRef.current?.click()}
            onExportDxf={handleWizardExportDxf}
          />
        </div>
      ) : (
      <div className="w-full max-w-6xl max-h-[92vh] bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-tc-s2 border-b border-tc-b2 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Wand2 className="w-4 h-4 text-tc-amber shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-tc-fg1 tracking-tight">
                Guided Part &amp; Toolpath Wizard
              </h2>
              <p className="text-[11px] text-tc-fg4">
                Choose your material and stock, then add your part drawing — AlphaTurn recommends bar dimensions and builds features, tooling, and G-code.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s6 rounded-sm cursor-pointer"
            aria-label="Close Guided Wizard"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper Bar */}
        <div className="px-5 py-2.5 bg-tc-s1 border-b border-tc-b2 grid grid-cols-5 gap-2">
          {STEP_TITLES.map((title, idx) => {
            const active = stepIdx === idx;
            const done = stepIdx > idx;
            return (
              <button
                key={title}
                type="button"
                disabled={idx > DRAWING_STEP && !hasOdProfile}
                onClick={() => setStepIdx(idx)}
                className={`px-3 py-1.5 rounded-sm border text-left text-xs font-medium flex items-center justify-between transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  active
                    ? 'bg-tc-s6 border-tc-amber text-tc-fg1'
                    : done
                    ? 'bg-tc-s4 border-tc-emerald/50 text-tc-fg2'
                    : 'bg-tc-s2 border-tc-b2 text-tc-fg4 hover:text-tc-fg2'
                }`}
              >
                <span className="truncate">{title}</span>
                {done && <Check className="w-3.5 h-3.5 text-tc-emerald shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Split Body: Left Form Steps | Right Live Cross-Section Preview */}
        <div className="flex-1 grid grid-cols-12 overflow-hidden min-h-0">
          {/* Left Form Pane */}
          <div className="col-span-7 overflow-y-auto p-5 space-y-4 border-r border-tc-b2">
            {stepIdx === DRAWING_STEP && (
              <div className="space-y-3.5">
                {/* Part Drawing Identity, Program Number, and Print Units */}
                <div className="grid grid-cols-12 gap-3">
                  <div className="col-span-6">
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Part Drawing Name
                    </label>
                    <input
                      type="text"
                      value={projectTitle}
                      onChange={(e) => setProjectTitle(e.target.value)}
                      className="w-full bg-tc-s1 border border-tc-b3 focus:border-tc-amber focus:outline-none rounded-sm px-2.5 py-1.5 text-xs text-tc-fg1"
                    />
                  </div>
                  <div className="col-span-3">
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Program #
                    </label>
                    <input
                      type="text"
                      value={progNum}
                      onChange={(e) => setProgNum(e.target.value.toUpperCase())}
                      className="w-full bg-tc-s1 border border-tc-b3 focus:border-tc-amber focus:outline-none rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-amber"
                    />
                  </div>
                  <div className="col-span-3">
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Drawing Units
                    </label>
                    <div className="grid grid-cols-2 bg-tc-s1 border border-tc-b3 rounded-sm p-0.5 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => setWizardUnits('MM')}
                        className={`py-1 rounded-xs cursor-pointer whitespace-nowrap ${
                          wizardUnits === 'MM'
                            ? 'bg-[#f59e0b] text-[#141517] font-bold'
                            : 'text-tc-fg4'
                        }`}
                      >
                        MM
                      </button>
                      <button
                        type="button"
                        onClick={() => setWizardUnits('INCH')}
                        className={`py-1 rounded-xs cursor-pointer whitespace-nowrap ${
                          wizardUnits === 'INCH'
                            ? 'bg-[#38bdf8] text-[#141517] font-bold'
                            : 'text-tc-fg4'
                        }`}
                      >
                        INCH
                      </button>
                    </div>
                  </div>
                </div>

                {/* Quick-Load Starter Part Drawings */}
                <div className="flex items-center justify-between gap-2 text-[11px] bg-tc-s1 border border-tc-b2 rounded-sm px-3 py-2">
                  <span className="text-tc-fg4 shrink-0">Starter Prints:</span>
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {STARTER_ARCHETYPES.map((arch) => (
                      <button
                        key={arch.id}
                        type="button"
                        onClick={() => applyStarterArchetype(arch.id)}
                        title={arch.summary}
                        className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 hover:border-tc-amber/60 rounded-sm text-[11px] text-tc-fg2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        {arch.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mode Toggle: Step Builder Table vs. Regular Contours & Sketch CAD */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="inline-flex bg-tc-s1 border border-tc-b2 rounded-sm p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setShapeEntryMode('STEPS')}
                        className={`px-3 py-1 rounded-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                          shapeEntryMode === 'STEPS'
                            ? 'bg-[#f59e0b] text-[#141517] font-semibold'
                            : 'text-tc-fg4 hover:text-tc-fg1'
                        }`}
                      >
                        Step Builder Table
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (drawnOdVertices.length < 2) {
                            setDrawnOdVertices(buildOdVerticesFromSteps(odSteps, barOd, false));
                          }
                          setShapeEntryMode('DRAW');
                          setSketchEditorOpen(true);
                        }}
                        className={`px-3 py-1 rounded-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                          shapeEntryMode === 'DRAW'
                            ? 'bg-[#38bdf8] text-[#141517] font-semibold'
                            : 'text-tc-fg4 hover:text-tc-fg1'
                        }`}
                      >
                        <Pencil className="w-3 h-3" />
                        Contours &amp; Sketch
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => sketchFileInputRef.current?.click()}
                      className="px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-amber flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      title="Import a DXF profile or STEP / IGES section"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import CAD
                    </button>
                  </div>

                  <span className="text-xs font-mono text-tc-fg4 tabular-nums whitespace-nowrap">
                    Max Ø<strong className="text-tc-sky">{disp(maxStepDia)}</strong> · Len{' '}
                    <strong className="text-tc-fg1">{disp(totalPartLength)} {uLen}</strong>
                  </span>
                </div>

                {shapeEntryMode === 'STEPS' ? (
                  <>
                    <div className="bg-tc-s1 border border-tc-b2 rounded-sm px-3 py-2 flex items-start gap-2.5 text-xs text-tc-fg3">
                      <Compass className="w-4 h-4 text-tc-sky shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-tc-fg1">Front-to-back step builder:</span>{' '}
                        Enter each outer diameter from the <strong className="text-tc-amber">front face (Z = 0)</strong> back toward the chuck, or open <strong className="text-tc-sky">Contours &amp; Sketch</strong> to draw 2D CAD contours, arcs, and ID bores. Material &amp; Stock will recommend raw bar dimensions from this drawing.
                      </div>
                    </div>

                    <div className="space-y-2">
                      {odSteps.map((st, idx) => (
                        <div
                          key={st.id}
                          className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 grid grid-cols-12 gap-2 items-end"
                        >
                          <div className="col-span-2 text-xs font-mono text-tc-amber pb-1 tabular-nums">
                            Step #{idx + 1}
                          </div>
                          <div className="col-span-3">
                            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                              Diameter Ø ({uLen})
                            </label>
                            <NumericInput
                              value={st.dia}
                              scale={lenScale}
                              onChangeValue={(val) =>
                                setOdSteps((prev) =>
                                  prev.map((x) => (x.id === st.id ? { ...x, dia: val } : x))
                                )
                              }
                              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky tabular-nums"
                            />
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                              Length ({uLen})
                            </label>
                            <NumericInput
                              value={st.length}
                              scale={lenScale}
                              onChangeValue={(val) =>
                                setOdSteps((prev) =>
                                  prev.map((x) => (x.id === st.id ? { ...x, length: val } : x))
                                )
                              }
                              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                            />
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                              Corner
                            </label>
                            <select
                              value={st.frontEdge}
                              onChange={(e) =>
                                setOdSteps((prev) =>
                                  prev.map((x) =>
                                    x.id === st.id
                                      ? { ...x, frontEdge: e.target.value as CornerTreatment }
                                      : x
                                  )
                                )
                              }
                              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-1 text-xs font-mono text-tc-fg1"
                            >
                              <option value="NONE">Sharp</option>
                              <option value="CHAMFER">Chamfer</option>
                              <option value="RADIUS">Radius</option>
                            </select>
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                              Size ({uLen})
                            </label>
                            <NumericInput
                              disabled={st.frontEdge === 'NONE'}
                              value={st.edgeSize}
                              scale={lenScale}
                              onChangeValue={(val) =>
                                setOdSteps((prev) =>
                                  prev.map((x) => (x.id === st.id ? { ...x, edgeSize: val } : x))
                                )
                              }
                              className="w-full bg-tc-s5 border border-tc-b3 disabled:opacity-35 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                            />
                          </div>
                          <div className="col-span-1 flex justify-end pb-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                setOdSteps((prev) => prev.filter((x) => x.id !== st.id))
                              }
                              className="p-1.5 text-tc-fg4 hover:text-tc-red cursor-pointer"
                              title="Remove Step"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const last = odSteps[odSteps.length - 1];
                          setOdSteps((prev) => [
                            ...prev,
                            {
                              id: `ws_${Date.now().toString(36)}`,
                              dia: Number(((last?.dia || 24) + 10).toFixed(1)),
                              length: 15,
                              frontEdge: 'CHAMFER',
                              edgeSize: 1.0,
                            },
                          ]);
                        }}
                        className="px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs font-medium text-tc-fg1 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 text-tc-amber" />
                        Add Turned Step
                      </button>

                      {hasOdProfile && (
                        <span className="text-[11px] font-mono text-tc-fg4 tabular-nums">
                          Recommended Bar: Ø{disp(recommendedStock.barOd)} × {disp(recommendedStock.barLength)} {uLen}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3.5 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-tc-fg1">
                            Unified 2D Part Sketch (OD + ID Features)
                          </div>
                          <p className="text-[11px] text-tc-fg4 mt-0.5">
                            Draw OD contours (<span className="text-tc-sky-hi">blue</span>) and internal ID bore features (<span className="text-tc-orange">orange</span>) together on one shop-floor drawing. Mark any contour lines/arcs as <strong>ID Feature</strong> inside the sketcher.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSketchEditorOpen(true);
                          }}
                          className="px-3 py-1.5 bg-[#38bdf8] hover:bg-[#7dd3fc] text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Open Contours &amp; Sketch
                        </button>
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-[11px] font-mono bg-tc-s4 border border-tc-b1 rounded-sm p-2.5 tabular-nums">
                        <div>
                          <div className="text-[9px] uppercase text-tc-fg5">OD Contour</div>
                          <div className="text-tc-cad-blue font-semibold">{drawnOdVertices.length} pts</div>
                        </div>
                        <div>
                          <div className="text-[9px] uppercase text-tc-fg5">Min – Max Ø</div>
                          <div className="text-tc-fg1">
                            {hasOdProfile ? `${disp(minStepDia)} – ${disp(maxStepDia)} ${uLen}` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9px] uppercase text-tc-fg5">Part Length</div>
                          <div className="text-tc-amber">{disp(totalPartLength)} {uLen}</div>
                        </div>
                        <div>
                          <div className="text-[9px] uppercase text-tc-fg5">ID Features</div>
                          <div className="text-tc-orange font-semibold">
                            {drawnIdVertices.length >= 2 ? `${drawnIdVertices.length} pts` : 'None'}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => sketchFileInputRef.current?.click()}
                            className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-amber flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            Import CAD
                          </button>
                          <button
                            type="button"
                            disabled={odSteps.length === 0}
                            onClick={() =>
                              setDrawnOdVertices(buildOdVerticesFromSteps(odSteps, barOd, false))
                            }
                            className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-fg3 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-tc-sky" />
                            Copy from Step Builder
                          </button>
                        </div>
                        {hasOdProfile && (
                          <span className="text-[11px] font-mono text-tc-fg4 tabular-nums">
                            Rec. Stock: Ø{disp(recommendedStock.barOd)} × {disp(recommendedStock.barLength)} {uLen}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Read-only Coordinate Summary */}
                    <div className="bg-tc-s1 border border-tc-b2 rounded-sm overflow-hidden">
                      <div className="px-3 py-1.5 bg-tc-s2 border-b border-tc-b1 flex items-center justify-between text-[11px] font-mono text-tc-fg4">
                        <span>Sketched OD Profile ({drawnOdVertices.length} vertices)</span>
                        <span>Edit in Contours &amp; Sketch</span>
                      </div>
                      <div className="max-h-[180px] overflow-y-auto divide-y divide-tc-b1">
                        {drawnOdVertices.map((v, idx) => (
                          <div
                            key={idx}
                            className="px-3 py-1.5 grid grid-cols-12 gap-2 text-[11px] font-mono tabular-nums"
                          >
                            <span className="col-span-2 text-tc-amber">P{idx + 1}</span>
                            <span className="col-span-4 text-tc-sky">Ø {disp(v.x)} {uLen}</span>
                            <span className="col-span-3 text-tc-fg1">Z {disp(v.z)} {uLen}</span>
                            <span className="col-span-3 text-right text-tc-fg4">
                              {v.type !== 'LINE'
                                ? `${v.type} R${disp(v.arcR)}`
                                : v.corner !== 'NONE'
                                ? `${v.corner === 'CHAMFER' ? 'C' : 'R'}${disp(v.cr)}`
                                : 'LINE'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {stepIdx === MATERIAL_STEP && (
              <div className="space-y-4">
                {/* Drawing-Driven Stock Recommendation Summary */}
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-tc-fg1">
                        Stock Sizing from Part Drawing
                      </div>
                      <div className="text-[11px] font-mono text-tc-fg4 mt-0.5 tabular-nums">
                        {hasOdProfile ? (
                          <>Drawing Max Ø{disp(maxStepDia)} × L{disp(totalPartLength)} {uLen} · Recommended Bar Ø{disp(recommendedStock.barOd)} × {disp(recommendedStock.barLength)} {uLen} (Stick-out {disp(recommendedStock.stickout)} {uLen})</>
                        ) : (
                          'Enter your stock dimensions now or let the wizard size the stock after you add a drawing.'
                        )}
                      </div>
                    </div>
                    {autoRecommendStock ? (
                      <span className="text-[11px] font-mono text-tc-emerald whitespace-nowrap shrink-0">
                        {hasOdProfile ? 'Auto-Recommended' : 'Auto Sizing'}
                      </span>
                    ) : hasOdProfile && (
                      <button
                        type="button"
                        onClick={applyRecommendedStock}
                        className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-amber/60 rounded-sm text-[11px] font-mono text-tc-amber flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Use Recommended
                      </button>
                    )}
                  </div>
                  {hasOdProfile && (
                    <div className="text-[11px] text-tc-fg4 tabular-nums">
                      Includes +{disp(Math.max(0, barOd - maxStepDia))} {uLen} diameter cleanup allowance · {disp(Math.max(0, stickout - totalPartLength))} {uLen} cutoff &amp; jaw clearance · {disp(Math.max(0, barLength - stickout))} {uLen} chuck clamping grip
                    </div>
                  )}
                </div>

                <div className="rounded-sm border border-tc-sky/35 bg-tc-sky/5 p-3 space-y-2 mb-3">
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4">
                    Shop machine profile
                    <select
                      aria-label="Shop machine profile"
                      value={selectedMachineProfileId}
                      onChange={(event) => applyMachineProfile(event.target.value)}
                      className="mt-1 w-full bg-tc-s1 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                    >
                      <option value="">Current setup defaults</option>
                      {machineProfiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name} — {profile.machineName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="text-[11px] text-tc-fg4">
                    Applies the saved postprocessor, turret tools, and spindle limits. Its serial
                    connection is copied into this project for DNC; later profile edits will not
                    change this job.
                  </p>
                  {selectedMachineProfile && (
                    <p className="text-[11px] text-tc-sky">
                      {selectedMachineProfile.postConfig.name || selectedMachineProfile.postConfig.dialect}
                      {' · '}T{selectedMachineProfile.postConfig.turret.toLowerCase()} turret
                      {' · '}max {selectedMachineProfile.maxSpindleRpm} RPM
                      {selectedMachineProfile.dncMachine
                        ? ` · ${selectedMachineProfile.dncMachine.name} (${selectedMachineProfile.dncMachine.portPath || 'port not set'})`
                        : ' · DNC profile not saved'}
                    </p>
                  )}
                </div>

                {/* Material & Machine Controller */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Workpiece Alloy (Sets Cutting Speeds)
                    </label>
                    <select
                      value={materialId}
                      onChange={(e) => setMaterialId(e.target.value)}
                      className="w-full bg-tc-s1 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                    >
                      {WORK_MATERIALS.map((m) => (
                        <option key={m.id} value={m.id}>
                          [ISO {m.isoGroup}] {m.name} ({toDisplayCss(m.defaultCssRough, wizardUnits)} {cssUnitLabel(wizardUnits)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Lathe Controller (Postprocessor)
                    </label>
                    <select
                      value={postKey}
                      onChange={(e) => {
                        setPostKey(e.target.value);
                        setProfilePostOverride(null);
                      }}
                      className="w-full bg-tc-s1 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                    >
                      {Object.values(SHIPPED_POSTS).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2 grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] items-end gap-3">
                    <label className="min-w-0 text-[10px] font-mono uppercase text-tc-fg4">
                      Machine name
                      <input
                        aria-label="Wizard machine name"
                        value={machineName}
                        onChange={(event) => setMachineName(event.target.value)}
                        className="mt-1 w-full bg-tc-s1 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 normal-case"
                      />
                    </label>
                    <label className="min-w-0 text-[10px] font-mono uppercase text-tc-fg4">
                      Maximum spindle RPM
                      <NumericInput
                        aria-label="Wizard maximum spindle RPM"
                        value={maxSpindleRpm}
                        onChangeValue={(value) => setMaxSpindleRpm(Math.max(1, Math.round(value)))}
                        className="mt-1 w-full bg-tc-s1 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </label>
                    <label className="min-w-0 text-[10px] font-mono uppercase text-tc-fg4">
                      Spindle power (kW)
                      <NumericInput
                        aria-label="Wizard spindle power"
                        value={Number(spindlePowerDraft) || 0}
                        onChangeValue={(value) => setSpindlePowerDraft(value > 0 ? String(value) : '')}
                        className="mt-1 w-full bg-tc-s1 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </label>
                  </div>
                </div>

                {/* Raw Stock Dimensions */}
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase text-tc-amber font-semibold">
                      Raw Bar Stock Size ({uLen})
                    </span>
                    <span className="text-[11px] font-mono text-tc-fg4 tabular-nums">
                      L:D = {(stickout / Math.max(1, barOd)).toFixed(1)}:1
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                        Bar Outer Ø
                      </label>
                      <NumericInput
                        value={barOd}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          setAutoRecommendStock(false);
                          setBarOd(val);
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                        Pre-Bore Ø (0=Solid)
                      </label>
                      <NumericInput
                        value={barId}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          setAutoRecommendStock(false);
                          setBarId(val);
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                        Total Bar Length
                      </label>
                      <NumericInput
                        value={barLength}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          setAutoRecommendStock(false);
                          setBarLength(val);
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                        Stick-out from Jaws
                      </label>
                      <NumericInput
                        value={stickout}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          setAutoRecommendStock(false);
                          setStickout(val);
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-amber tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Chuck Jaw Style
                    </label>
                    {(() => {
                      const availCustom = [...customJawProfiles];
                      if (
                        customJawProfile &&
                        !availCustom.some((j) => j.id === customJawProfile.id)
                      ) {
                        availCustom.unshift(customJawProfile);
                      }
                      const hasActiveCustom = Boolean(
                        customJawProfile &&
                          (jawsId === customJawProfile.id || jawsId === 'jaws_custom')
                      );
                      return (
                        <div className="flex items-center gap-2">
                          <select
                            value={
                              hasActiveCustom && customJawProfile
                                ? customJawProfile.id
                                : jawsId
                            }
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              if (nextVal === '__draw_new_custom__') {
                                setCustomJawModalOpen(true);
                                return;
                              }
                              const matched = availCustom.find((j) => j.id === nextVal);
                              if (matched) {
                                setJawsId(matched.id);
                                setCustomJawProfile({
                                  ...matched,
                                  vertices: matched.vertices.map((v) => ({ ...v })),
                                });
                              } else {
                                setJawsId(nextVal);
                                setCustomJawProfile(undefined);
                              }
                            }}
                            className="flex-1 min-w-0 bg-tc-s5 border border-tc-b3 rounded-sm px-2.5 py-1 text-xs font-mono text-tc-fg1"
                          >
                            <optgroup label="Standard Chuck Jaws">
                              <option value="jaws_outside_stepped">
                                Hard Stepped Jaws (Standard Bar Grip)
                              </option>
                              <option value="jaws_soft_bored">
                                Soft Bored Jaws (Finish / Concentric Grip)
                              </option>
                              <option value="jaws_kitagawa_hb08a1">
                                Kitagawa HB08A1 Hard Jaws (B208)
                              </option>
                              <option value="jaws_kitagawa_sb08b1">
                                Kitagawa SB08B1 Soft Jaws (B208, Bored)
                              </option>
                            </optgroup>
                            <optgroup label="Custom Drawn Jaws">
                              {availCustom.map((cj) => (
                                <option key={cj.id} value={cj.id}>
                                  Custom: {cj.name}
                                </option>
                              ))}
                              <option value="__draw_new_custom__">
                                + Draw Custom Jaw Profile...
                              </option>
                            </optgroup>
                          </select>
                          <button
                            type="button"
                            onClick={() => setCustomJawModalOpen(true)}
                            className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 hover:border-tc-amber/60 rounded-sm text-xs font-mono text-tc-amber flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
                            title="Draw or edit a custom 2D chuck jaw profile"
                          >
                            <Pencil className="w-3 h-3" />
                            {hasActiveCustom ? 'Edit Jaw...' : 'Custom Jaw...'}
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
            )}

            {stepIdx === 2 && (
              <div className="space-y-3">
                {/* Facing Stock */}
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-tc-fg1">
                      1. Front Facing Allowance (Clean Up Saw Cut)
                    </div>
                    <p className="text-[11px] text-tc-fg4">
                      Faces excess stock off the front down to Z = 0. Set 0 to skip facing.
                    </p>
                  </div>
                  <div className="w-28 shrink-0">
                    <NumericInput
                      value={faceAllow}
                      scale={lenScale}
                      onChangeValue={setFaceAllow}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-amber text-right tabular-nums"
                    />
                  </div>
                </div>

                {/* Center Drill & Bore */}
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-tc-fg1">
                      2. Center Hole / Internal Bore
                    </span>
                    <select
                      value={holeMode}
                      onChange={(e) =>
                        setHoleMode(e.target.value as 'NONE' | 'DRILL_ONLY' | 'DRILL_AND_BORE')
                      }
                      className="bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky"
                    >
                      <option value="NONE">Solid (No Center Hole)</option>
                      <option value="DRILL_ONLY">Center Drill Only</option>
                      <option value="DRILL_AND_BORE">Drill + Finish Bore</option>
                    </select>
                  </div>
                  {holeMode !== 'NONE' && (
                    <div className="grid grid-cols-4 gap-2.5 pt-1">
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                          Hole Ø ({uLen})
                        </label>
                        <NumericInput
                          value={holeDia}
                          scale={lenScale}
                          onChangeValue={setHoleDia}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-purple tabular-nums"
                        />
                      </div>
                      <div className="flex items-end pb-1">
                        <label className="flex items-center gap-1.5 text-xs text-tc-fg3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={holeThrough}
                            onChange={(e) => setHoleThrough(e.target.checked)}
                            className="accent-[#38bdf8]"
                          />
                          Through-hole
                        </label>
                      </div>
                      {!holeThrough && (
                        <div>
                          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                            Blind Depth ({uLen})
                          </label>
                          <NumericInput
                            value={holeDepth}
                            scale={lenScale}
                            onChangeValue={setHoleDepth}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                          />
                        </div>
                      )}
                      {holeMode === 'DRILL_AND_BORE' && (
                        <div>
                          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                            Front Chamfer ({uLen})
                          </label>
                          <NumericInput
                            value={boreChamfer}
                            scale={lenScale}
                            onChangeValue={setBoreChamfer}
                            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* OD Groove */}
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
                  <label className="flex items-center gap-2 text-xs font-semibold text-tc-fg1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useGroove}
                      onChange={(e) => setUseGroove(e.target.checked)}
                      className="accent-[#f59e0b]"
                    />
                    3. Add External OD Groove / Thread Relief Neck
                  </label>
                  {useGroove && (
                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                          Distance From Front ({uLen})
                        </label>
                        <NumericInput
                          value={grooveDistFromFront}
                          scale={lenScale}
                          onChangeValue={setGrooveDistFromFront}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                          Groove Width ({uLen})
                        </label>
                        <NumericInput
                          value={grooveWidth}
                          scale={lenScale}
                          onChangeValue={setGrooveWidth}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                          Bottom Ø ({uLen})
                        </label>
                        <NumericInput
                          value={grooveDia}
                          scale={lenScale}
                          onChangeValue={setGrooveDia}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky tabular-nums"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* External Thread */}
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
                  <label className="flex items-center gap-2 text-xs font-semibold text-tc-fg1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useThread}
                      onChange={(e) => setUseThread(e.target.checked)}
                      className="accent-[#f59e0b]"
                    />
                    4. Cut External Thread (G76 Cycle)
                  </label>
                  {useThread && (
                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                          Standard Thread Size
                        </label>
                        <select
                          value={threadSpec}
                          onChange={(e) => setThreadSpec(e.target.value)}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-amber"
                        >
                          {threadPresetGroups().map((group) => (
                            <optgroup key={group.label} label={group.label}>
                              {group.keys.map((k) => (
                                <option key={k} value={k}>
                                  {k}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                          Start Dist From Front ({uLen})
                        </label>
                        <NumericInput
                          value={threadStartFromFront}
                          scale={lenScale}
                          onChangeValue={setThreadStartFromFront}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                          Thread Length ({uLen})
                        </label>
                        <NumericInput
                          value={threadLength}
                          scale={lenScale}
                          onChangeValue={setThreadLength}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                      {/\bLH\b/.test(threadSpec) && (
                        <p className="col-span-3 text-[10px] font-mono text-tc-amber">
                          Left-hand barrel thread. Major diameter and pitch are applied; reverse the spindle from a right-hand thread when cutting.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Part-Off Cutoff */}
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-semibold text-tc-fg1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={usePartOff}
                      onChange={(e) => setUsePartOff(e.target.checked)}
                      className="accent-[#f59e0b]"
                    />
                    5. Part-Off / Cut Finished Part Free at Back Face (Z = -{disp(totalPartLength)} {uLen})
                  </label>
                </div>
              </div>
            )}

            {stepIdx === 3 && (
              <div className="space-y-3">
                <div>
                  <div className="text-xs font-semibold text-tc-fg1 flex items-center gap-1.5">
                    <Wrench className="w-3.5 h-3.5 text-tc-emerald" />
                    Select Insert, Auto-Matched Toolholder &amp; Turret Station
                  </div>
                  <p className="text-[11px] text-tc-fg4 mt-0.5">
                    Pick a graphical ISO insert — AlphaTurn automatically matches the compatible holder, then lets you assign its turret pocket.
                  </p>
                </div>

                <WizardToolConfigurator
                  roles={wizardToolRoles}
                  selectedRoleKey={focusedWizardRole.key}
                  onSelectRoleKey={setSelectedWizardRoleKey}
                  wizardTools={wizardTools}
                  setWizardTools={setWizardTools}
                  updateWizardTool={updateWizardTool}
                  generatedOps={generatedPlan.ops}
                  units={wizardUnits}
                  tDigits={generatedPlan.postConfig.tDigits}
                  materialIsoGroup={selectedMat.isoGroup}
                  holeDiaMm={
                    holeMode !== 'NONE'
                      ? holeDia
                      : useCustomDrawnShape && drawnIdVertices.length >= 2
                      ? Math.max(
                          6,
                          drawnIdVertices.reduce(
                            (m, v) => (v.x > 0.5 ? Math.min(m, v.x) : m),
                            999
                          )
                        )
                      : 0
                  }
                  showAllToolRoles={showAllToolRoles}
                  onToggleShowAllToolRoles={setShowAllToolRoles}
                  onResetRecommended={() => resetToolsToRecommended()}
                  onAdvanceWizardStep={() => setStepIdx(4)}
                />
              </div>
            )}

            {stepIdx === 4 && (
              <div className="space-y-3.5">
                <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-tc-fg1">{projectTitle}</div>
                    <div className="text-[11px] font-mono text-tc-fg4 mt-0.5 tabular-nums">
                      {selectedMat.name} · Raw Bar Ø{disp(barOd)} × {disp(barLength)} {uLen} · Part Len {disp(totalPartLength)} {uLen} · {generatedPlan.postConfig.name}
                    </div>
                  </div>
                  <span className="font-mono text-xs text-tc-amber">{progNum}</span>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase text-tc-fg4">
                      Auto-Generated CNC Operation Sequence ({generatedPlan.ops.length} Blocks)
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setStepIdx(DRAWING_STEP)}
                        className="text-[11px] font-mono text-tc-sky hover:underline cursor-pointer"
                      >
                        Edit Drawing
                      </button>
                      <button
                        type="button"
                        onClick={() => setStepIdx(MATERIAL_STEP)}
                        className="text-[11px] font-mono text-tc-fg4 hover:text-tc-fg1 hover:underline cursor-pointer"
                      >
                        Edit Material
                      </button>
                      <button
                        type="button"
                        onClick={() => setStepIdx(3)}
                        className="text-[11px] font-mono text-tc-amber hover:underline cursor-pointer"
                      >
                        Change Tools →
                      </button>
                    </div>
                  </div>
                  <div className="border border-tc-b2 rounded-sm divide-y divide-tc-b1 bg-tc-s1">
                    {generatedPlan.ops.map((op, i) => {
                      const t = wizardTools.find((x) => x.id === op.toolId);
                      const tCode = t
                        ? `T${String(t.station).padStart(2, '0')}${String(
                            t.offsetNumber > 0 ? t.offsetNumber : t.station
                          ).padStart(2, '0')}`
                        : 'T0101';
                      return (
                        <div
                          key={op.id}
                          className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono text-tc-fg5 mr-2 tabular-nums">
                              #{i + 1}
                            </span>
                            <span className="font-medium text-tc-fg1">{op.name}</span>
                            <span className="text-[11px] text-tc-fg4 ml-2">
                              — {t?.name || 'Turret Tool'}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-tc-amber shrink-0 tabular-nums">
                            {tCode} · {op.spindleMode === 'RPM' ? `${op.rpm} RPM` : `${toDisplayCss(op.css ?? 0, wizardUnits)} ${cssUnitLabel(wizardUnits)}`}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-tc-fg3 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={saveToLibrary}
                    onChange={(e) => setSaveToLibrary(e.target.checked)}
                    className="accent-[#f59e0b]"
                  />
                  Also save this part directly into my Saved Projects Library
                </label>
              </div>
            )}

            {/* Safety & Validation Advisories (Visible on any step) */}
            {advisories.length > 0 && (
              <div className="space-y-2 pt-1">
                {advisories.map((adv, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-sm border text-xs flex items-center justify-between gap-3 ${
                      adv.level === 'warn'
                        ? 'bg-amber-500/10 dark:bg-amber-950/35 border-amber-500/40 text-amber-900 dark:text-amber-200'
                        : 'bg-tc-s1 border-tc-sky/40 text-tc-sky-hi'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-tc-amber" />
                      <span>{adv.text}</span>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {adv.onFix && adv.actionLabel && (
                        <button
                          type="button"
                          onClick={adv.onFix}
                          className="px-2.5 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-[11px] cursor-pointer"
                        >
                          {adv.actionLabel}
                        </button>
                      )}
                      {adv.blocker && (
                        adv.blocker.approvable ? (
                          <button
                            type="button"
                            aria-label={`${approvedBlockers[adv.blocker.id] === planRevision ? 'Undo approval of' : 'Approve'} ${adv.blocker.id} finding`}
                            onClick={() => {
                              const id = adv.blocker!.id;
                              setApprovedBlockers((prev) => {
                                const next = { ...prev };
                                if (next[id] === planRevision) delete next[id];
                                else next[id] = planRevision;
                                return next;
                              });
                            }}
                            className="px-2.5 py-1 bg-tc-s4 border border-tc-b3 rounded-sm text-[11px] text-tc-fg1 cursor-pointer"
                          >
                            {approvedBlockers[adv.blocker.id] === planRevision ? 'Undo approval' : 'Approve finding'}
                          </button>
                        ) : (
                          <span className="max-w-[200px] text-right text-[11px]">
                            Select a valid {adv.blocker.id === 'drill' ? 'drill' : 'boring bar'} before building.
                          </span>
                        )
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Pane: Persistent Live 2D Shop Cross-Section (+ Live ISO Tool Assembly on Step 4) */}
          <div className="col-span-5 bg-tc-s0 p-4 flex flex-col justify-between gap-3 overflow-y-auto">
            <div className="space-y-3">
              {stepIdx === 3 && focusedWizardTool && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-tc-emerald font-semibold">
                      Live Assembly · {focusedWizardRole.label}
                    </span>
                    <span className="px-1.5 py-0.5 bg-tc-s5 border border-tc-b3 rounded-xs text-[10.5px] font-mono text-tc-amber font-semibold tabular-nums">
                      {formatStationTCode(
                        focusedWizardTool.station,
                        focusedWizardTool.offsetNumber,
                        generatedPlan.postConfig.tDigits
                      )}
                    </span>
                  </div>
                  <ToolIsoDiagram tool={focusedWizardTool} units={wizardUnits} />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-tc-amber font-semibold">
                    Live 2D Shop Cross-Section
                  </span>
                  <span className="text-[11px] font-mono text-tc-fg4 tabular-nums">
                    Part Ø{disp(maxStepDia)} × L{disp(totalPartLength)} · Bar Ø{disp(barOd)} {uLen}
                  </span>
                </div>

                <svg
                  aria-label="Wizard stock and part preview"
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className={`w-full ${
                    stepIdx === 3 ? 'h-[205px]' : 'h-[250px]'
                  } bg-tc-s00 border border-tc-b2 rounded-sm`}
                >
                <defs>
                  <pattern
                    id="wizSectionHatch"
                    width="7"
                    height="7"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <line x1="0" y1="0" x2="0" y2="7" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.22" />
                  </pattern>
                  <pattern
                    id="wizSectionHatchLower"
                    width="7"
                    height="7"
                    patternTransform="rotate(-45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <line x1="0" y1="0" x2="0" y2="7" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.16" />
                  </pattern>
                </defs>

                {/* Drafting Grid (Always subtle; richer in Draw Mode) */}
                {(() => {
                  const gridStep = wizardUnits === 'INCH' ? 6.35 : 5;
                  const lines: React.ReactNode[] = [];
                  for (
                    let z = Math.ceil(zMin / gridStep) * gridStep;
                    z <= zMax;
                    z += gridStep
                  ) {
                    const xPx = mapZ(z);
                    lines.push(
                      <line
                        key={`wg-z-${z}`}
                        x1={xPx}
                        y1={0}
                        x2={xPx}
                        y2={svgH}
                        stroke="#1d2026"
                        strokeWidth={Math.abs(z % (gridStep * 2)) < 0.1 ? 1 : 0.6}
                      />
                    );
                  }
                  for (let r = gridStep; r <= rMax; r += gridStep) {
                    lines.push(
                      <line
                        key={`wg-r-up-${r}`}
                        x1={0}
                        y1={mapY(r)}
                        x2={svgW}
                        y2={mapY(r)}
                        stroke="#1d2026"
                        strokeWidth={Math.abs(r % (gridStep * 2)) < 0.1 ? 1 : 0.6}
                      />,
                      <line
                        key={`wg-r-dn-${r}`}
                        x1={0}
                        y1={mapY(-r)}
                        x2={svgW}
                        y2={mapY(-r)}
                        stroke="#1d2026"
                        strokeWidth={Math.abs(r % (gridStep * 2)) < 0.1 ? 1 : 0.6}
                      />
                    );
                  }
                  return lines;
                })()}

                {/* Spindle centerline */}
                <line
                  x1={10}
                  y1={centerY}
                  x2={svgW - 10}
                  y2={centerY}
                  stroke="#52525b"
                  strokeDasharray="8 4 2 4"
                  strokeWidth={1}
                />
                {/* Chuck jaws (left side) rendered from computeWorkholdingGeometry */}
                {(() => {
                  const jawPts = whPreview.jawPolygon2D;
                  if (jawPts.length >= 3) {
                    const upperPoly = jawPts
                      .map((p) => `${mapZ(p.z).toFixed(1)},${mapY(p.r).toFixed(1)}`)
                      .join(' ');
                    const lowerPoly = jawPts
                      .map((p) => `${mapZ(p.z).toFixed(1)},${mapY(-p.r).toFixed(1)}`)
                      .join(' ');
                    const minJawZ = jawPts.reduce((m, p) => Math.min(m, p.z), 0);
                    const maxJawR = jawPts.reduce((m, p) => Math.max(m, p.r), barOd / 2);
                    return (
                      <g>
                        <polygon
                          points={upperPoly}
                          fill="#27272a"
                          stroke="#71717a"
                          strokeWidth={1.2}
                        />
                        <polygon
                          points={lowerPoly}
                          fill="#27272a"
                          stroke="#71717a"
                          strokeWidth={1.2}
                        />
                        <line
                          x1={mapZ(whPreview.shoulderZ)}
                          y1={mapY(maxJawR)}
                          x2={mapZ(whPreview.shoulderZ)}
                          y2={mapY(-maxJawR)}
                          stroke="#f59e0b"
                          strokeWidth={0.9}
                          strokeDasharray="3 2"
                          strokeOpacity={0.55}
                        />
                        <text
                          x={Math.max(14, mapZ(minJawZ) + 4)}
                          y={Math.max(22, mapY(maxJawR) + 12)}
                          fill="#a1a1aa"
                          fontSize="9.5"
                          fontFamily="monospace"
                        >
                          {whPreview.jawAnchor === 'custom_profile' ? 'CUSTOM JAW' : 'CHUCK'}
                        </text>
                      </g>
                    );
                  }
                  return (
                    <g>
                      <rect
                        x={12}
                        y={mapY(barOd / 2) - 24}
                        width={Math.max(10, mapZ(jawZ) - 12)}
                        height={24}
                        fill="#27272a"
                        stroke="#71717a"
                        strokeWidth={1.2}
                      />
                      <rect
                        x={12}
                        y={mapY(-barOd / 2)}
                        width={Math.max(10, mapZ(jawZ) - 12)}
                        height={24}
                        fill="#27272a"
                        stroke="#71717a"
                        strokeWidth={1.2}
                      />
                      <text x={18} y={mapY(barOd / 2) - 8} fill="#a1a1aa" fontSize="10" fontFamily="monospace">
                        CHUCK
                      </text>
                    </g>
                  );
                })()}

                {/* Raw Stock Bar Ghost */}
                <g aria-label="Raw stock">
                  <rect
                    x={mapZ(whPreview.barBackZ)}
                    y={mapY(wizardLiveStock.od / 2)}
                    width={Math.max(1, mapZ(wizardLiveStock.faceAllow) - mapZ(whPreview.barBackZ))}
                    height={Math.max(1, mapY(wizardLiveStock.id / 2) - mapY(wizardLiveStock.od / 2))}
                    fill="rgba(161, 161, 170, 0.08)"
                    stroke="#71717a"
                    strokeDasharray="4 3"
                    strokeWidth={1}
                  />
                  <rect
                    x={mapZ(whPreview.barBackZ)}
                    y={mapY(-wizardLiveStock.id / 2)}
                    width={Math.max(1, mapZ(wizardLiveStock.faceAllow) - mapZ(whPreview.barBackZ))}
                    height={Math.max(1, mapY(-wizardLiveStock.od / 2) - mapY(-wizardLiveStock.id / 2))}
                    fill="rgba(161, 161, 170, 0.08)"
                    stroke="#71717a"
                    strokeDasharray="4 3"
                    strokeWidth={1}
                  />
                </g>

                {/* 45° Section Hatched 2D Part Cross-Section + Mirrored Silhouette */}
                {odPolyPts.length >= 2 && (
                  <g>
                    <polygon points={upperSectionPts} fill="url(#wizSectionHatch)" />
                    <polygon points={lowerSectionPts} fill="url(#wizSectionHatchLower)" />
                    <polygon
                      points={fullPartSvgPolygon}
                      fill="rgba(56, 189, 248, 0.09)"
                      stroke="#38bdf8"
                      strokeWidth={1.8}
                    />
                  </g>
                )}

                {/* Center Bore Cavity (Custom Sketched ID or Step-3 Hole) */}
                {useCustomDrawnShape && drawnIdVertices.length >= 2 ? (() => {
                  const idPoly = resolveProfile(drawnIdVertices).poly;
                  if (idPoly.length < 2) return null;
                  const idFirstZ = idPoly[0].z;
                  const idLastZ = idPoly[idPoly.length - 1].z;
                  const idCavityPts = [
                    `${mapZ(idFirstZ).toFixed(1)},${centerY.toFixed(1)}`,
                    ...idPoly.map((p) => `${mapZ(p.z).toFixed(1)},${mapY(p.r).toFixed(1)}`),
                    `${mapZ(idLastZ).toFixed(1)},${centerY.toFixed(1)}`,
                    ...[...idPoly].reverse().map((p) => `${mapZ(p.z).toFixed(1)},${mapY(-p.r).toFixed(1)}`),
                  ].join(' ');
                  return (
                    <polygon
                      points={idCavityPts}
                      fill="#0e0f12"
                      stroke="#fb923c"
                      strokeWidth={1.5}
                      strokeDasharray="3 2"
                    />
                  );
                })() : hasOdProfile && holeMode !== 'NONE' && (
                  <rect
                    x={mapZ(
                      -(holeThrough
                        ? totalPartLength + 2
                        : Math.min(totalPartLength + 2, holeDepth))
                    )}
                    y={mapY(holeDia / 2)}
                    width={Math.max(
                      4,
                      mapZ(0) -
                        mapZ(
                          -(holeThrough
                            ? totalPartLength + 2
                            : Math.min(totalPartLength + 2, holeDepth))
                        )
                    )}
                    height={Math.max(2, mapY(-holeDia / 2) - mapY(holeDia / 2))}
                    fill="#0e0f12"
                    stroke="#fb923c"
                    strokeWidth={1.3}
                    strokeDasharray="3 2"
                  />
                )}

                {/* OD Groove Notch */}
                {hasOdProfile && useGroove && (
                  <>
                    <rect
                      x={mapZ(grooveZ2)}
                      y={mapY(maxStepDia / 2)}
                      width={Math.max(3, mapZ(grooveZ1) - mapZ(grooveZ2))}
                      height={Math.max(2, mapY(grooveR) - mapY(maxStepDia / 2))}
                      fill="#0e0f12"
                      stroke="#f59e0b"
                      strokeWidth={1.3}
                    />
                    <rect
                      x={mapZ(grooveZ2)}
                      y={mapY(-grooveR)}
                      width={Math.max(3, mapZ(grooveZ1) - mapZ(grooveZ2))}
                      height={Math.max(2, mapY(-maxStepDia / 2) - mapY(-grooveR))}
                      fill="#0e0f12"
                      stroke="#f59e0b"
                      strokeWidth={1.3}
                    />
                  </>
                )}

                {/* External Thread Pitch Hatches */}
                {hasOdProfile && useThread && parsedThread && (
                  <g stroke="#10b981" strokeWidth={1.1}>
                    <line
                      x1={mapZ(-threadStartFromFront - threadLength)}
                      y1={mapY(parsedThread.minorDia / 2)}
                      x2={mapZ(-threadStartFromFront)}
                      y2={mapY(parsedThread.minorDia / 2)}
                      strokeDasharray="3 2"
                    />
                    <line
                      x1={mapZ(-threadStartFromFront - threadLength)}
                      y1={mapY(-parsedThread.minorDia / 2)}
                      x2={mapZ(-threadStartFromFront)}
                      y2={mapY(-parsedThread.minorDia / 2)}
                      strokeDasharray="3 2"
                    />
                  </g>
                )}

                {/* Part-off kerf marker */}
                {hasOdProfile && usePartOff && (
                  <line
                    x1={mapZ(partOffZ - cutoffBladeWidth / 2)}
                    y1={mapY(barOd / 2) - 10}
                    x2={mapZ(partOffZ - cutoffBladeWidth / 2)}
                    y2={mapY(-barOd / 2) + 10}
                    stroke="#ef4444"
                    strokeDasharray="3 3"
                    strokeWidth={1.4}
                  />
                )}

                {/* Z=0 Front Face Datum Line */}
                <line
                  x1={mapZ(0)}
                  y1={14}
                  x2={mapZ(0)}
                  y2={svgH - 14}
                  stroke="#f59e0b"
                  strokeWidth={1.2}
                />
                <text x={mapZ(0) + 4} y={24} fill="#f59e0b" fontSize="10" fontFamily="monospace">
                  Z=0 Face
                </text>
                <text x={14} y={svgH - 10} fill="#a1a1aa" fontSize="10" fontFamily="monospace">
                  -Z (Toward Chuck)
                </text>
                </svg>
              </div>
            </div>

            {/* Plain-English Lathe Coordinate Quick Guide */}
            <div className="bg-tc-s2 border border-tc-b2 rounded-sm p-3 space-y-1.5 text-[11px] text-tc-fg4">
              <div className="font-mono uppercase text-[10px] text-tc-fg2">
                How Lathe Coordinates Work
              </div>
              <div>
                <span className="text-tc-sky font-mono">X = Diameter</span> — Always enter full part diameter (e.g., Ø{disp(maxStepDia || barOd)} {uLen}), never radius.
              </div>
              <div>
                <span className="text-tc-amber font-mono">Z = Length</span> — Finished front face is <span className="font-mono text-tc-fg1">Z = 0</span>. Cuts moving toward the chuck are negative (<span className="font-mono text-tc-fg1">-Z</span>).
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-tc-s2 border-t border-tc-b2 flex items-center justify-between">
          <button
            type="button"
            onClick={() => (stepIdx === 0 ? onClose() : setStepIdx((s) => s - 1))}
            className="px-3.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 flex items-center gap-1.5 cursor-pointer"
          >
            {stepIdx > 0 && <ArrowLeft className="w-3.5 h-3.5" />}
            {stepIdx === 0 ? 'Cancel' : 'Back'}
          </button>

          <div className="flex items-center gap-2">
            {stepIdx === DRAWING_STEP && !hasOdProfile && (
              <span className="text-xs text-tc-amber" role="status">
                Draw or import an outside profile, add a turned step, or choose a starter print.
              </span>
            )}
            {stepIdx === STEP_TITLES.length - 1 && pendingBlockers.length > 0 && (
              <span className="text-xs text-tc-amber" role="status">
                Review {pendingBlockers.length} blocking finding{pendingBlockers.length === 1 ? '' : 's'} above.
              </span>
            )}
            {stepIdx === STEP_TITLES.length - 1 && Object.keys(approvedBlockers).length > 0 && pendingBlockers.length === 0 && (
              <span className="text-xs text-tc-amber">
                Approval does not make the setup safe. Verify before machining.
              </span>
            )}
            {stepIdx < STEP_TITLES.length - 1 ? (
              <button
                type="button"
                disabled={stepIdx === DRAWING_STEP && !hasOdProfile}
                onClick={() => setStepIdx((s) => s + 1)}
                className="px-4 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next: {STEP_TITLES[stepIdx + 1].replace(/^\d+\.\s*/, '')}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!hasOdProfile || pendingBlockers.length > 0}
                onClick={() => {
                  if (!hasOdProfile || pendingBlockers.length > 0) return;
                  onApplyWizard({
                    ...generatedPlan,
                    units: wizardUnits,
                    saveToLibrary,
                  });
                  onClose();
                }}
                className="px-4 py-1.5 bg-[#10b981] hover:bg-[#34d399] text-[#052e16] font-semibold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Check className="w-3.5 h-3.5" />
                Build Program &amp; Open Simulator
              </button>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Custom Chuck Jaw Profile CAD Editor launched from Material & Stock */}
      <CustomJawDrawerModal
        isOpen={customJawModalOpen}
        onClose={() => setCustomJawModalOpen(false)}
        stock={wizardLiveStock}
        units={wizardUnits}
        savedCustomJaws={customJawProfiles}
        onSaveCustomJaw={(profile) => {
          onSaveCustomJaw?.(profile);
          if (customJawProfile?.id === profile.id) {
            setCustomJawProfile({
              ...profile,
              vertices: profile.vertices.map((v) => ({ ...v })),
            });
          }
        }}
        onDeleteCustomJaw={() => {
          // Managed from main library if needed
        }}
        onApplyCustomJaw={(profile) => {
          const cloned: CustomJawProfile = {
            ...profile,
            vertices: profile.vertices.map((v) => ({ ...v })),
          };
          onSaveCustomJaw?.(cloned);
          setCustomJawProfile(cloned);
          setJawsId(cloned.id);
        }}
      />
    </div>
  );
};
