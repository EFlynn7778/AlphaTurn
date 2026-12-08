import { WORK_MATERIALS } from '../data/latheData';
import type { CamOperation, IsoTool, OperationType, PostConfig, WorkMaterial } from '../types/cam';

export interface CuttingData {
  css: number;
  feed: number;
  rpm: number;
}

export interface CuttingDataOverride extends CuttingData {
  materialId: string;
  grade: string;
  operation: OperationType;
}

export interface CycleCalibration {
  postKey: string;
  postName: string;
  samples: number;
  rawSeconds: number;
  actualSeconds: number;
}

export interface ShopSettings {
  version: 1;
  cuttingData: CuttingDataOverride[];
  calibrations: CycleCalibration[];
}

export const SHOP_SETTINGS_KEY = 'alphaturn_shop_settings_v1';
export const emptyShopSettings = (): ShopSettings => ({
  version: 1,
  cuttingData: [],
  calibrations: [],
});

export function normalizeGrade(grade: string): string {
  return grade.trim().toUpperCase();
}

export function getCuttingData(
  material: WorkMaterial,
  grade: string,
  operation: OperationType,
  overrides: CuttingDataOverride[]
): CuttingData & { source: 'shop' | 'material' } {
  const normalized = normalizeGrade(grade);
  const matches = overrides.filter(
    (row) => row.materialId === material.id && row.operation === operation
  );
  const override =
    matches.find((row) => normalizeGrade(row.grade) === normalized) ??
    matches.find((row) => row.grade === '*');
  if (override)
    return { css: override.css, feed: override.feed, rpm: override.rpm, source: 'shop' };

  const finish = operation === 'OD_FINISH' || operation === 'ID_FINISH';
  let css = finish ? material.defaultCssFinish : material.defaultCssRough;
  let feed = finish ? 0.12 : 0.22;
  let rpm = 1200;
  switch (operation) {
    case 'OD_ROUGH':
      feed = 0.26;
      break;
    case 'ID_ROUGH':
      css *= 0.78;
      feed = 0.18;
      break;
    case 'ID_FINISH':
      css *= 0.85;
      feed = 0.1;
      break;
    case 'OD_RADIAL_ROUGH':
    case 'OD_GROOVE':
    case 'ID_GROOVE':
    case 'FACE_GROOVE':
      css *= 0.6;
      feed = 0.08;
      break;
    case 'PART_OFF':
      css *= 0.55;
      feed = 0.06;
      break;
    case 'DRILL':
      css *= 0.45;
      feed = 0.12;
      break;
    case 'CENTER_DRILL':
      css *= 0.45;
      feed = 0.08;
      rpm = 1600;
      break;
    case 'TAP':
      rpm = 500;
      break;
    case 'OD_THREAD':
    case 'ID_THREAD':
      rpm = material.isoGroup === 'N' ? 1200 : 800;
      break;
  }
  return { css: Math.round(css), feed, rpm, source: 'material' };
}

export function cuttingDataPatch(
  op: Pick<CamOperation, 'type' | 'pitch'>,
  material: WorkMaterial,
  tool: IsoTool | undefined,
  overrides: CuttingDataOverride[]
): Partial<CamOperation> {
  if (op.type === 'MACHINE_FN') return {};
  const data = getCuttingData(material, tool?.grade ?? '', op.type, overrides);
  const patch: Partial<CamOperation> = { css: data.css, rpm: data.rpm };
  // Synchronized operations must retain their pitch, not adopt a turning feed.
  if (op.type === 'TAP') patch.feed = op.pitch ?? tool?.tapPitchMm ?? 1.5;
  else if (op.type !== 'OD_THREAD' && op.type !== 'ID_THREAD') patch.feed = data.feed;
  return patch;
}

export function applyCuttingData(
  ops: CamOperation[],
  material: WorkMaterial,
  tools: IsoTool[],
  overrides: CuttingDataOverride[]
): CamOperation[] {
  return ops.map((op) => ({
    ...op,
    ...cuttingDataPatch(
      op,
      material,
      tools.find((tool) => tool.id === op.toolId),
      overrides
    ),
  }));
}

export function calibrationPostKey(post: PostConfig): string {
  return post.id?.trim()
    ? `id:${post.id.trim()}`
    : `name:${post.dialect}:${post.name?.trim() || post.dialect}`;
}

export function calibrationFactor(calibration: CycleCalibration | undefined): number {
  return calibration ? calibration.actualSeconds / calibration.rawSeconds : 1;
}

export function recordCycleTime(
  settings: ShopSettings,
  post: PostConfig,
  rawSeconds: number,
  actualSeconds: number
): ShopSettings {
  if (
    !Number.isFinite(rawSeconds) ||
    rawSeconds <= 0 ||
    !Number.isFinite(actualSeconds) ||
    actualSeconds <= 0
  ) {
    throw new Error('Estimated and actual cycle times must be finite and greater than zero.');
  }
  const postKey = calibrationPostKey(post);
  const previous = settings.calibrations.find((row) => row.postKey === postKey);
  const calibration: CycleCalibration = {
    postKey,
    postName: post.name || post.dialect,
    samples: (previous?.samples ?? 0) + 1,
    rawSeconds: (previous?.rawSeconds ?? 0) + rawSeconds,
    actualSeconds: (previous?.actualSeconds ?? 0) + actualSeconds,
  };
  const next = {
    ...settings,
    calibrations: [...settings.calibrations.filter((row) => row.postKey !== postKey), calibration],
  };
  return parseShopSettings(next);
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export const CUTTING_OPERATIONS: OperationType[] = [
  'FACE',
  'STRAIGHT_TURN',
  'OD_ROUGH',
  'OD_RADIAL_ROUGH',
  'OD_FINISH',
  'ID_ROUGH',
  'ID_FINISH',
  'OD_GROOVE',
  'ID_GROOVE',
  'FACE_GROOVE',
  'PART_OFF',
  'OD_THREAD',
  'ID_THREAD',
  'CENTER_DRILL',
  'DRILL',
  'TAP',
  'CUSTOM_PATH',
];

export function parseShopSettings(value: unknown): ShopSettings {
  if (
    !object(value) ||
    value.version !== 1 ||
    !Array.isArray(value.cuttingData) ||
    !Array.isArray(value.calibrations)
  ) {
    throw new Error('Unsupported or invalid shop settings.');
  }
  const keys = new Set<string>();
  const cuttingData = value.cuttingData.map((row: unknown): CuttingDataOverride => {
    const operation = object(row)
      ? CUTTING_OPERATIONS.find((operation) => operation === row.operation)
      : undefined;
    if (
      !object(row) ||
      typeof row.materialId !== 'string' ||
      !WORK_MATERIALS.some((material) => material.id === row.materialId) ||
      typeof row.grade !== 'string' ||
      !normalizeGrade(row.grade) ||
      !operation ||
      !positive(row.css) ||
      !positive(row.feed) ||
      !positive(row.rpm)
    ) {
      throw new Error(
        'Invalid cutting-data override: select a material, grade and operation, and use positive values.'
      );
    }
    const grade = normalizeGrade(row.grade);
    const key = JSON.stringify([row.materialId, grade, operation]);
    if (keys.has(key))
      throw new Error('Duplicate material, grade and operation in cutting-data library.');
    keys.add(key);
    return {
      materialId: row.materialId,
      grade,
      operation,
      css: row.css,
      feed: row.feed,
      rpm: row.rpm,
    };
  });
  keys.clear();
  const calibrations = value.calibrations.map((row: unknown): CycleCalibration => {
    if (
      !object(row) ||
      typeof row.postKey !== 'string' ||
      !row.postKey.trim() ||
      typeof row.postName !== 'string' ||
      !row.postName.trim() ||
      !positive(row.rawSeconds) ||
      !positive(row.actualSeconds) ||
      !positive(row.samples) ||
      !Number.isSafeInteger(row.samples) ||
      !positive(row.actualSeconds / row.rawSeconds)
    ) {
      throw new Error('Invalid cycle-time calibration.');
    }
    if (keys.has(row.postKey)) throw new Error('Duplicate post in cycle-time calibrations.');
    keys.add(row.postKey);
    return {
      postKey: row.postKey,
      postName: row.postName,
      samples: row.samples,
      rawSeconds: row.rawSeconds,
      actualSeconds: row.actualSeconds,
    };
  });
  return { version: 1, cuttingData, calibrations };
}
