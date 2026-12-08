import { CamOperation, IsoTool } from '../types/cam';

export interface ResolvedOpStation {
  station: number;
  offset: number;
  tNum: string;
  offNum: string;
  tCode: string;
  isManual: boolean;
}

/**
 * Resolves the effective turret station and geometry/wear offset for a CAM operation.
 * Per-operation `toolStation` and `toolOffset` are independent of the toolbox tool's
 * default `station` / `offsetNumber`.
 */
export function resolveOpToolStation(
  op: Pick<CamOperation, 'toolStation' | 'toolOffset'> | null | undefined,
  tool: Pick<IsoTool, 'station' | 'offsetNumber'> | null | undefined,
  tDigits: '4' | '5' = '4'
): ResolvedOpStation {
  const hasManualStation =
    typeof op?.toolStation === 'number' &&
    Number.isFinite(op.toolStation) &&
    op.toolStation > 0;
  const hasManualOffset =
    typeof op?.toolOffset === 'number' &&
    Number.isFinite(op.toolOffset) &&
    op.toolOffset >= 0;

  const fallbackStation = Math.max(1, Math.min(99, Math.round(tool?.station ?? 1)));
  const station = hasManualStation
    ? Math.max(1, Math.min(99, Math.round(op!.toolStation!)))
    : fallbackStation;

  const rawOffset = hasManualOffset
    ? Math.round(op!.toolOffset!)
    : hasManualStation
    ? 0
    : Math.round(tool?.offsetNumber ?? 0);

  const offset = rawOffset > 0 ? Math.max(1, Math.min(99, rawOffset)) : station;

  const tNum = String(station).padStart(2, '0');
  const offNum = String(offset).padStart(2, '0');
  const tCode = tDigits === '5' ? `T${tNum}0${offNum}` : `T${tNum}${offNum}`;

  return {
    station,
    offset,
    tNum,
    offNum,
    tCode,
    isManual:
      hasManualStation ||
      (hasManualOffset && rawOffset !== Math.round(tool?.offsetNumber ?? 0)),
  };
}
