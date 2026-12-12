import type { SketchModel } from '../components/ContourSketchEditor';

export type SegmentMotionType = 'LINE' | 'CW' | 'CCW';
export type CornerTreatment = 'NONE' | 'CHAMFER' | 'RADIUS';

export interface ProfileVertex {
  type: SegmentMotionType;
  x: number; // Diameter X (mm)
  z: number; // Axial Z (mm)
  arcR: number; // Arc radius if type is CW or CCW
  corner: CornerTreatment;
  cr: number; // Chamfer size or Corner fillet radius
  taperDeg?: number; // Optional included taper angle (deg)
}

export interface NamedContour {
  id: string;
  name: string;
  side: 'OUTSIDE' | 'INSIDE';
  vertices: ProfileVertex[];
}

export interface ArcGeometry {
  cz: number;
  cr: number;
  r: number;
  startA: number;
  endA: number;
  ccw: boolean;
}

export interface ResolvedProfileSegment {
  z1: number;
  r1: number;
  z2: number;
  r2: number;
  type: SegmentMotionType;
  arc?: ArcGeometry;
}

export interface ResolvedProfile {
  segments: ResolvedProfileSegment[];
  poly: Array<{ z: number; r: number }>;
}

export interface WorkMaterial {
  id: string;
  name: string;
  isoGroup: 'P' | 'M' | 'K' | 'N' | 'S';
  kc1_1: number; // Specific cutting force N/mm^2 (for kW power calculation)
  defaultCssRough: number;
  defaultCssFinish: number;
  matFactor: number;
  colorHex: string; // Turned outer/inner surface color
  viewportColorHex: string; // Physically based 3D surface color
  capColorHex: string; // Cutaway cross-section cap color
  stockColorHex: string; // Translucent raw bar stock envelope color
  metalness: number;
  roughness: number;
  clearcoat: number;
}

export interface CustomJawProfile {
  id: string;
  name: string;
  /** 'RELATIVE_TO_GRIP' tracks stock OD grip radius automatically; 'ABSOLUTE_RADIUS' fixes exact radial dimensions */
  radialMode: 'RELATIVE_TO_GRIP' | 'ABSOLUTE_RADIUS';
  /** Axial length of jaw forward from chuck face (mm) */
  jawLengthMm: number;
  /** Tangential width of each jaw in 3D (mm) */
  jawWidthMm: number;
  /** Axial distance back from jaw nose where workpiece back face seats (mm) */
  shoulderOffsetFromNoseMm: number;
  /** Radial grip height (offset from stock radius or absolute R in mm) */
  gripRadiusOffsetOrAbsMm: number;
  /** Closed 2D polygon vertices in jaw-local coordinates (z from chuck face 0..jawLengthMm, r offset or radius) */
  vertices: Array<{ z: number; r: number }>;
}

export interface WorkholdingItem {
  id: string;
  name: string;
  kind: 'chuck' | 'jaws';
  jawCount: number;
  jawWidthDeg: number;
  outline: Array<{ z: number; r: number }>; // Closed 2D polygon in (z, r)
  anchors: Array<{ name: string; z: number; r: number }>;
}

export interface StockConfig {
  projectTitle: string;
  /** Drawing / part number, revision and programmer, printed in the program header and setup sheet. */
  partNumber?: string;
  revision?: string;
  programmer?: string;
  materialId: string;
  od: number;
  id: number;
  length: number;
  stickout: number;
  stockRunsThrough: boolean;
  faceAllow: number;
  matFactor: number;
  // Workholding
  chuckId: string;
  jawsId: string;
  jawAnchor: string;
  borePocketDepthMm?: number;
  customJawProfile?: CustomJawProfile;
  gripMode: 'OUTSIDE' | 'INSIDE';
  // Machine & Safety (SetupForm)
  machineName: string;
  spindlePowerKw?: number;
  maxSpindleRpm: number;
  clearanceMm: number;
  safeRadiusMm: number;
  safeZMm: number;
  changeRadiusMm: number;
  changeZMm: number;
  workOffset: 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59';
  useTailstock?: boolean;
  /** Setup sequence number (1 = Op 10 Front, 2 = Op 20 Flipped Rear in Soft Jaws) */
  setupNumber?: 1 | 2;
  /** Optional arbitrary pre-machined / flipped Op 10 cross-section polygon in (z, r) mm for Op 20 stock initialization */
  customStockPoly?: Array<{ z: number; r: number }>;
}

export type ToolCategory = 'OD_TURN' | 'ID_BORE' | 'GROOVE' | 'FACE_GROOVE' | 'THREAD' | 'DRILL';
export type InsertShapeCode = 'C' | 'W' | 'D' | 'V' | 'T' | 'S' | 'R' | 'G' | 'TH' | 'DR';
export type ToolMountingOrientation = 'AUTO' | 'INVERTED' | 'FACE_UP';
export type SpindleDirectionMode = 'AUTO' | 'CW' | 'CCW';

export interface ToolHolderGeometryConfig {
  mode: 'PARAMETRIC' | 'CUSTOM_POLYGON';
  /** Overall shank height (OD) or bar/collet length (ID/Drill) in mm */
  shankLengthMm?: number;
  /** Shank cross-section width or boring bar diameter in mm */
  shankSizeMm?: number;
  /** 3D extrusion depth/thickness along machine X axis (mm) */
  holderThicknessMm?: number;
  /** Neck / head / blade projection reach ahead of main shank block (mm) */
  neckReachMm?: number;
  /** Axial shift of shank body relative to tip (mm; +Z toward tailstock, -Z toward chuck) */
  axialOffsetZMm?: number;
  /** Radial offset of shank/bar body relative to tip (mm; +R up, -R down) */
  radialOffsetRMm?: number;
  /** Top clamp hardware visibility override */
  clampStyle?: 'AUTO' | 'ON' | 'OFF';
  /** Rigid reposition offset for primary insert (+shim/+screw) relative to standard pocket (mm) */
  insertOffsetZMm?: number;
  insertOffsetRMm?: number;
  /** Rigid reposition offsets for secondary inserts (e.g. U-Drill central insert) relative to standard pocket (mm) */
  extraInsertOffsets?: Array<{ z: number; r: number }>;
  /** Custom Tool Tip / datum position in tool assembly coordinates (mm); shifts programmed (0, 0) to this point */
  tipOffsetZMm?: number;
  tipOffsetRMm?: number;
  /** Custom closed 2D holder polygon vertices in (z, r) mm relative to standard tool origin */
  customPolygon?: Array<{ z: number; r: number }>;
}

export interface IsoTool {
  id: string;
  station: number;
  offsetNumber: number; // 0 = same as station (e.g. T0101), or custom H/offset
  toolbox: string;
  category: ToolCategory;
  holder: string; // ISO 5608 or ISO 6261 code
  insert: string; // ISO 1832 code
  name: string;
  shape: InsertShapeCode;
  kr: number; // Entering / Approach angle (deg)
  nr: number; // Nose radius (mm)
  ic: number; // Inscribed circle or groove blade width (mm)
  shank: number; // Shank cross-section or boring bar diameter (mm)
  tip: number; // Fanuc imaginary tool nose number T1..T9
  grade: string;
  hand?: 'R' | 'L' | 'N';
  /** Physical turret pocket orientation: 'INVERTED' (face-down toward +X rear bed, M03) vs 'FACE_UP' (pocket toward operator -X, M04) */
  mounting?: ToolMountingOrientation;
  reliefAngle?: string;
  drillLength?: number; // Axial drill projection length from tip to holder (mm)
  drillType?: 'TWIST' | 'CENTER' | 'U_DRILL' | 'TAP'; // Axial drill/tap subtype
  tapPitchMm?: number; // Axial tap thread pitch (mm, e.g. 1.5 for M10x1.5)
  centerDrillPilotDia?: number; // Combined center drill pilot diameter (mm)
  centerDrillAngleDeg?: number; // Combined center drill countersink angle (deg, standard 60)
  uDrillInsertIc?: number; // Indexable U-Drill WCMX/WCMT insert IC (mm)
  uDrillFlangeDia?: number; // ISO 9766 U-Drill collar / flange diameter DSFMS (mm)
  uDrillPointAngleDeg?: number; // Staggered W-insert synthesized point angle (deg, ~140)
  holderGeometry?: ToolHolderGeometryConfig;
}

export type RoughStyleKey = 'standard' | 'pockets_last';

export type ToolpathExtensionMode = 'TANGENTIAL' | 'AXIAL';
export type LeadMoveType = 'NONE' | 'LINEAR_45' | 'TANGENT_ARC';
export type ThreadInfeedMode = 'MODIFIED_FLANK' | 'RADIAL' | 'ALTERNATING';

export type OperationType =
  | 'FACE'
  | 'STRAIGHT_TURN'
  | 'OD_ROUGH'
  | 'OD_RADIAL_ROUGH'
  | 'OD_FINISH'
  | 'OD_GROOVE'
  | 'ID_GROOVE'
  | 'FACE_GROOVE'
  | 'OD_THREAD'
  | 'ID_THREAD'
  | 'CENTER_DRILL'
  | 'DRILL'
  | 'TAP'
  | 'ID_ROUGH'
  | 'ID_FINISH'
  | 'PART_OFF'
  | 'CUSTOM_PATH'
  | 'MACHINE_FN';

export interface CustomPathMove {
  id: string;
  kind: 'RAPID' | 'FEED' | 'CW' | 'CCW' | 'DWELL';
  x: number;
  z: number;
  r?: number;
  dwellSec?: number;
}

export interface CamOperation {
  id: string;
  enabled: boolean;
  type: OperationType;
  name: string;
  toolId: string;
  /** Manual turret tool station override for this operation (1..24); independent of toolbox tool's default station */
  toolStation?: number;
  /** Manual geometry/wear offset override (0 = match station, or 1..99) */
  toolOffset?: number;
  contourId?: string;
  /** Per-operation geometry source: 'AUTO' (default full contour / parametric) or 'CHAIN' (user-selected sketch chain) */
  chainMode?: 'AUTO' | 'CHAIN';
  /** Ordered ProfileVertex[] extracted from user-selected sketch elements for this operation */
  customChain?: ProfileVertex[];
  /** Selected sketch piece IDs (line/arc IDs in ContourSketchEditor) for pre-highlighting & live sketch sync */
  customChainPieceIds?: number[];
  /** Whether the user reversed the chain machining direction */
  customChainReversed?: boolean;
  // Cutting Speeds & Feeds
  spindleMode?: 'CSS' | 'RPM';
  spindleDir?: SpindleDirectionMode;
  css?: number;
  rpm?: number;
  maxRpm?: number;
  feed?: number;
  finishFeed?: number;
  plungeFeed?: number;
  coolant?: 'FLOOD' | 'MIST' | 'OFF';
  // Toolpath Geometry Extensions (Overtravel beyond target geometry)
  startExtMm?: number;
  endExtMm?: number;
  extMode?: ToolpathExtensionMode;
  // Facing & Straight Turning
  docZ?: number;
  startZ?: number;
  endZ?: number;
  startDia?: number;
  targetDia?: number;
  overtravelMm?: number;
  taperDeg?: number;
  passDirection?: 'ALONG_Z' | 'ALONG_X';
  cycle?: string;
  // Roughing / Contour Turning / Boring
  side?: 'OUTSIDE' | 'INSIDE';
  doc?: number;
  allowX?: number;
  allowZ?: number;
  retract?: number;
  pilotDia?: number;
  /** Maximum permitted drill diameter for an automatically planned hole (mm). */
  maxDrillDiameter?: number;
  roughStyle?: RoughStyleKey;
  /** Radial peck depth for expanded X-direction OD roughing plunges, in mm (0 = one continuous plunge). */
  radialStepMm?: number;
  /** Z step between X-direction OD roughing passes (the G72 W word), in mm. */
  radialAxialStepMm?: number;
  /** AUTO roughs only where the OD turning tool cannot reach; CONTOUR roughs the contour, chain or Z range. */
  radialRegionMode?: 'AUTO' | 'CONTOUR';
  /** Z stepping direction for X-direction OD roughing; AUTO follows the contour/tool. */
  radialZDirection?: 'AUTO' | 'NEGATIVE' | 'POSITIVE';
  minFreeAngleDeg?: number;
  gougeProtect?: boolean;
  finishPass?: boolean;
  /** True In-Process Stock (IPW) Rest Machining — clips roughing passes to remaining unmachined stock */
  restMachining?: boolean;
  // Per-Operation Axial & Radial Containment Region
  regionEnabled?: boolean;
  regionZStart?: number;
  regionZEnd?: number;
  regionXMin?: number;
  regionXMax?: number;
  // Finishing & Configurable Lead-In / Lead-Out
  tnrComp?: 'NONE' | 'G41' | 'G42';
  tnrCompMode?: 'COMPUTER' | 'CONTROL';
  leadInType?: LeadMoveType;
  leadOutType?: LeadMoveType;
  leadLengthMm?: number;
  /** Automatically decelerate feedrate on tight concave fillets and sharp inside corners during finishing */
  cornerSlowdown?: boolean;
  // Grooving & Parting
  zStart?: number;
  zEnd?: number;
  width?: number;
  peck?: number;
  dwell?: number;
  stepPct?: number;
  cornerBreakMm?: number;
  /** Wall and floor finishing stock allowance (mm) left by rough groove plunges when finishPass is enabled */
  grooveFinishAllowMm?: number;
  zCut?: number;
  endDia?: number;
  /** Centerline spindle slowdown diameter ØX (mm) during Part-Off to switch from G96 CSS to safe G97 RPM */
  centerSlowdownDiaMm?: number;
  /** Controlled spindle speed (RPM) below centerSlowdownDiaMm during Part-Off */
  centerSlowdownRpm?: number;
  // Threading (Thread Designation, Pipe Taper, Multi-Start & Infeed Method)
  threadDesignation?: string; // e.g. "M24 x 3", "1/2-13 UNC", "1/2-14 NPT"
  majorDia?: number;
  pitch?: number;
  passes?: number;
  springPasses?: number;
  firstDepth?: number;
  minDepth?: number;
  degression?: number;
  compoundAngleDeg?: number;
  angle?: number;
  /** Radial thread half-taper angle in degrees (e.g. 1.7899° for 1:16 NPT/BSPT pipe taper; >0 tapers smaller toward +Z front) */
  threadTaperDeg?: number;
  /** Number of thread starts (1 = single-start, 2..6 = multi-start phase-shifted threads with lead = pitch * starts) */
  threadStarts?: number;
  /** Threading pass infeed strategy */
  threadInfeedMode?: ThreadInfeedMode;
  // Drilling & Rigid Tapping
  drillMode?: 'PLAIN' | 'DWELL' | 'PECK' | 'CHIP_BREAK';
  depthToFullDia?: boolean;
  tapHand?: 'RH' | 'LH';
  peckingTap?: boolean;
  // Custom path & Machine function
  customMoves?: CustomPathMove[];
  machineFn?: 'PROGRAM_STOP' | 'OPTIONAL_STOP' | 'SPINDLE_STOP' | 'COOLANT_OFF' | 'NOTE';
  operatorNote?: string;
  // Untouched / modified field tracking
  touchedFields?: string[];
}

export type ControllerDialect = 'FANUC_0I' | 'FANUC_0T' | 'HAAS_NGC' | 'LINUXCNC' | 'GENERIC_PLAIN' | 'EXPANDED';

export interface PostConfig {
  id?: string;
  name?: string;
  shipped?: boolean;
  dialect: ControllerDialect;
  progNum: string;
  units: 'MM' | 'INCH';
  xMode: 'DIA' | 'RAD';
  turret: 'REAR' | 'FRONT';
  arcFmt: 'R' | 'IK';
  tDigits: '4' | '5';
  nStep: number;
  useCss: boolean;
  useCoolant: boolean;
  useCanned: boolean;
  /** FANUC 0T optional G71 Type II pocket roughing. */
  fanuc0tG71Type2?: boolean;
  /** Suppress redundant modal motion (G00/G01/G02/G03), unchanged X/Z coordinates, and unchanged F feed words */
  useModalWords?: boolean;
  fileExtension?: string;
  /** Emit a comment block with part, revision, programmer, date and post/app version after the
   * program number. Defaults to on when unset. */
  programInfoHeader?: boolean;
  header: string;
  toolChange: string;
  footer: string;
  script: string;
  concepts?: Record<string, string>;
  codes?: Record<string, string>;
  modalGroups?: Record<string, string>;
}

export type ToolpathMoveType = 'RAPID' | 'ROUGH' | 'FINISH' | 'FEED' | 'GROOVE' | 'THREAD' | 'DRILL';

export interface ToolCollisionInfo {
  kind: 'chuck_jaw' | 'stock_shoulder' | 'undercut_gouge';
  message: string;
  z: number;
  r: number;
}

export interface ToolpathSegment {
  from: { x: number; z: number }; // x is diameter, z is axial
  to: { x: number; z: number };
  type: ToolpathMoveType;
  opId: string;
  opIndex: number;
  blockColor: string;
  toolId: string;
  tCode?: string;
  toolStation?: number;
  rpm: number;
  spindleDir?: 'CW' | 'CCW';
  feed: number;
  duration: number;
  arc: ArcGeometry | null;
  gcodeIdx: number;
  collision?: ToolCollisionInfo | null;
  /** A completed cutoff separates stock forward of this blade span from the chuck. */
  partOffSeparation?: { z: number };
  /** Instantaneous Material Removal Rate (cm^3 / min) */
  mrrCm3Min?: number;
  /** Estimated net spindle cutting power demand (kW) */
  powerKw?: number;
  /** Percentage of rated machine spindle power (0..200+ %) */
  spindleLoadPct?: number;
}

export interface CompiledLine {
  text: string;
  segIdx: number | null;
  opId?: string;
  forceN?: boolean;
}

export interface CamWarning {
  level: 'error' | 'caution' | 'info';
  /** Collision findings group all segments of the same kind within an operation. */
  collisionKind?: ToolCollisionInfo['kind'];
  /** Retain a critical caution in the findings list; errors are always retained. */
  critical?: boolean;
  opId?: string;
  blockNumber?: number;
  z?: number;
  r?: number;
  msg: string;
  remedy?: string;
}

export interface CompiledCamResult {
  lines: CompiledLine[];
  segments: ToolpathSegment[];
  warnings: CamWarning[];
  cycleFallbackReasons?: Record<string, string>;
  residualPolyAfterBlock: Record<string, Array<{ z: number; r: number }>>;
  stats: {
    timeSec: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    pathLengthMm: number;
    peakPowerKw?: number;
    peakLoadPct?: number;
    peakMrrCm3Min?: number;
  };
  hookError?: string | null;
}

export interface PartPreset {
  name: string;
  description: string;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  ops: CamOperation[];
}

export interface SecondarySetupData {
  sketchModel?: SketchModel;
  sourceDrawingSignature?: string;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  odContourName: string;
  idContourName: string;
  ops: CamOperation[];
  postConfig: PostConfig;
}

export interface DncMachineProfile {
  id: string;
  name: string;
  portPath: string;
  baudRate: number;
  dataBits: 5 | 6 | 7 | 8;
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space';
  stopBits: 1 | 1.5 | 2;
  flowControl: 'NONE' | 'XON_XOFF' | 'RTS_CTS';
  xany: boolean;
  dtr: boolean;
  rts: boolean;
  lineEnding: 'CRLF' | 'LF' | 'CR';
  transferMode: 'STREAM' | 'LINE_BY_LINE';
  characterDelayMs: number;
  lineDelayMs: number;
}

export interface ShopMachineProfile {
  id: string;
  name: string;
  machineName: string;
  spindlePowerKw?: number;
  maxSpindleRpm: number;
  postConfig: PostConfig;
  tools: IsoTool[];
  dncMachine?: DncMachineProfile;
}

export interface SavedProject {
  sketchModel?: SketchModel;
  id: string;
  name: string;
  updatedAt: string;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  odContourName: string;
  idContourName: string;
  ops: CamOperation[];
  tools?: IsoTool[];
  postConfig: PostConfig;
  approvedWarningKeys?: string[];
  op2Setup?: SecondarySetupData;
  dncMachines?: DncMachineProfile[];
}
