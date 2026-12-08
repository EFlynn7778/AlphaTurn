import { resolveProfile } from '../engine/camEngine';
import type { IsoTool, ProfileVertex } from '../types/cam';

type ToolCandidate = Omit<IsoTool, 'id' | 'station' | 'offsetNumber' | 'toolbox'>;

export function unreviewedWizardBlockers(
  blockers: ReadonlyArray<{ id: string; approvable: boolean }>,
  approvals: Readonly<Record<string, string>>,
  planRevision: string
): string[] {
  return blockers
    .filter((blocker) => !blocker.approvable || approvals[blocker.id] !== planRevision)
    .map((blocker) => blocker.id);
}

export function minimumDrillableId(profile: ProfileVertex[]): number | null {
  const resolved = resolveProfile(profile);
  let minimum = Infinity;
  for (const segment of resolved.segments) {
    if (segment.arc) {
      const arc = segment.arc;
      minimum = Math.min(minimum, segment.r1 * 2, segment.r2 * 2);
      const low = Math.min(arc.startA, arc.endA);
      const high = Math.max(arc.startA, arc.endA);
      const firstMinimum = 1.5 * Math.PI + Math.ceil((low - 1.5 * Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
      if (firstMinimum <= high + 1e-9) minimum = Math.min(minimum, (arc.cr - arc.r) * 2);
    } else if (Math.abs(segment.z2 - segment.z1) >= 1e-6) {
      minimum = Math.min(minimum, segment.r1 * 2, segment.r2 * 2);
    }
  }
  return Number.isFinite(minimum) ? Math.max(0, minimum) : null;
}

export function selectPilotDrill<T extends ToolCandidate>(
  tools: T[],
  maxDiameter: number,
  depth: number,
  exact: boolean
): T | undefined {
  return tools
    .filter((tool) => {
      if (tool.category !== 'DRILL' || tool.drillType === 'CENTER' ||
          tool.drillType === 'TAP' || tool.centerDrillPilotDia !== undefined ||
          !Number.isFinite(tool.ic) || tool.ic < 2) return false;
      if (exact ? Math.abs(tool.ic - maxDiameter) > 0.01 : tool.ic > maxDiameter + 1e-6) return false;
      const cone = (tool.ic * 0.5) / Math.tan(((tool.drillType === 'U_DRILL' || tool.shape === 'W')
        ? (tool.uDrillPointAngleDeg ?? 140) / 2 : 59) * Math.PI / 180);
      const length = tool.drillLength ?? Math.max(58, tool.ic * 4.2);
      return depth + cone <= length - 0.5;
    })
    .sort((a, b) => b.ic - a.ic)[0];
}
