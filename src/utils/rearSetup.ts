import type { ProfileVertex, SecondarySetupData } from '../types/cam';
import type { SketchModel } from '../components/ContourSketchEditor';

export interface RearDrawingUpdatePreview {
  sourceDrawingSignature: string;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  sketchModel?: SketchModel;
}

export function frontDrawingSignature(
  odProfile: ProfileVertex[],
  idProfile: ProfileVertex[],
  sketchModel?: SketchModel
): string {
  return JSON.stringify({ odProfile, idProfile, sketchModel: sketchModel ?? null });
}

export function setupDrawingSignature(
  setup: Pick<SecondarySetupData, 'odProfile' | 'idProfile' | 'sketchModel'>
): string {
  return frontDrawingSignature(setup.odProfile, setup.idProfile, setup.sketchModel);
}
