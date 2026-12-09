import type {
  CamOperation,
  DncMachineProfile,
  IsoTool,
  PostConfig,
  ProfileVertex,
  SecondarySetupData,
  StockConfig,
} from '../types/cam';
import { parseDncMachineProfiles } from '../utils/dnc';
import type { SketchModel } from '../components/ContourSketchEditor';
import { isSketchModel } from './sketchPersistence';

/** Native AlphaTurn project file extension (without the dot). */
export const PROJECT_FILE_EXTENSION = 'atp';
export const PROJECT_FILE_FORMAT = 'alphaturn-project';
export const PROJECT_FILE_FORMAT_VERSION = 1;

export interface ProjectFileData {
  sketchModel?: SketchModel;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  odContourName: string;
  idContourName: string;
  ops: CamOperation[];
  tools?: IsoTool[];
  postConfig?: PostConfig;
  approvedWarningKeys: string[];
  op2Setup?: SecondarySetupData;
  dncMachines: DncMachineProfile[];
}

export type ProjectFileParseResult =
  { ok: true; data: ProjectFileData } | { ok: false; error: string };

/** True for native `.atp` projects and legacy `*.json` project exports. */
export function isProjectFileName(fileName: string): boolean {
  return /\.(atp|json)$/i.test(fileName.trim());
}

/** Strips project extensions (`.atp`, `.alphaturn.json`, legacy `.turncam.json`, …). */
export function projectFileBaseName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  return base.replace(/\.(alphaturn|flowturn|turncam)\.json$|\.(atp|json)$/i, '');
}

export function defaultProjectFileName(projectTitle: string): string {
  const safe = projectTitle
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return `${safe || 'lathe_project'}.${PROJECT_FILE_EXTENSION}`;
}

export function serializeProjectFile(data: ProjectFileData): string {
  return JSON.stringify(
    {
      format: PROJECT_FILE_FORMAT,
      formatVersion: PROJECT_FILE_FORMAT_VERSION,
      stock: data.stock,
      sketchModel: data.sketchModel,
      odProfile: data.odProfile,
      idProfile: data.idProfile,
      odContourName: data.odContourName,
      idContourName: data.idContourName,
      ops: data.ops,
      tools: data.tools,
      postConfig: data.postConfig,
      approvedWarningKeys: data.approvedWarningKeys,
      op2Setup: data.op2Setup,
      dncMachines: data.dncMachines,
    },
    null,
    2
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function hasSetupShape(value: unknown): boolean {
  return (
    isRecord(value) &&
    isRecord(value.stock) &&
    typeof value.stock.od === 'number' &&
    Array.isArray(value.odProfile) &&
    Array.isArray(value.idProfile) &&
    Array.isArray(value.ops)
  );
}

/** Parses and validates project file text (native `.atp` or legacy JSON export). */
export function parseProjectFile(text: string): ProjectFileParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'the file is not valid project data (invalid JSON)' };
  }
  if (!isRecord(parsed)) return { ok: false, error: 'invalid project data' };

  if (
    typeof parsed.formatVersion === 'number' &&
    parsed.formatVersion > PROJECT_FILE_FORMAT_VERSION
  ) {
    return {
      ok: false,
      error: `it was saved by a newer version of AlphaTurn (format v${parsed.formatVersion})`,
    };
  }
  if (!hasSetupShape(parsed)) return { ok: false, error: 'missing required project fields' };
  if (parsed.sketchModel !== undefined && !isSketchModel(parsed.sketchModel)) {
    return { ok: false, error: 'invalid editable sketch' };
  }
  if (
    parsed.op2Setup !== undefined &&
    parsed.op2Setup !== null &&
    !hasSetupShape(parsed.op2Setup)
  ) {
    return { ok: false, error: 'invalid secondary setup' };
  }
  if (isRecord(parsed.op2Setup) && parsed.op2Setup.sketchModel !== undefined &&
      !isSketchModel(parsed.op2Setup.sketchModel)) {
    return { ok: false, error: 'invalid secondary setup editable sketch' };
  }
  if (
    isRecord(parsed.op2Setup) &&
    parsed.op2Setup.sourceDrawingSignature !== undefined &&
    typeof parsed.op2Setup.sourceDrawingSignature !== 'string'
  ) {
    return { ok: false, error: 'invalid secondary setup drawing revision' };
  }

  let dncMachines: DncMachineProfile[];
  try {
    dncMachines = parseDncMachineProfiles(parsed.dncMachines);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  const data = parsed as Record<string, unknown> & {
    stock: StockConfig;
    odProfile: ProfileVertex[];
    idProfile: ProfileVertex[];
    ops: CamOperation[];
  };
  return {
    ok: true,
    data: {
      stock: data.stock,
      sketchModel: data.sketchModel as SketchModel | undefined,
      odProfile: data.odProfile,
      idProfile: data.idProfile,
      odContourName: typeof data.odContourName === 'string' ? data.odContourName : 'Outside',
      idContourName: typeof data.idContourName === 'string' ? data.idContourName : 'Inside Bore',
      ops: data.ops,
      tools:
        Array.isArray(data.tools) && data.tools.length > 0 ? (data.tools as IsoTool[]) : undefined,
      postConfig: isRecord(data.postConfig)
        ? (data.postConfig as unknown as PostConfig)
        : undefined,
      approvedWarningKeys: Array.isArray(data.approvedWarningKeys)
        ? data.approvedWarningKeys.filter((key): key is string => typeof key === 'string')
        : [],
      op2Setup: isRecord(data.op2Setup)
        ? (data.op2Setup as unknown as SecondarySetupData)
        : undefined,
      dncMachines,
    },
  };
}
