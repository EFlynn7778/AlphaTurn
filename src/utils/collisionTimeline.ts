import { CamWarning, ToolpathSegment } from '../types/cam';

export function collisionTimelineTicks(
  segments: ToolpathSegment[],
  totalDuration: number,
  approvedWarnings: CamWarning[],
  visibleWarnings: CamWarning[]
): Array<{ pct: number; msg: string }> {
  if (totalDuration <= 0) return [];
  const key = (opId: string, kind: string) => JSON.stringify([opId, kind]);
  const groups = (warnings: CamWarning[]) => new Set(
    warnings.flatMap((w) => w.opId && w.collisionKind ? [key(w.opId, w.collisionKind)] : [])
  );
  const approved = groups(approvedWarnings);
  const visible = groups(visibleWarnings);
  const ticks: Array<{ pct: number; msg: string }> = [];
  let elapsed = 0;
  for (const segment of segments) {
    if (segment.collision) {
      const group = key(segment.opId, segment.collision.kind);
      if (!approved.has(group) || visible.has(group)) {
        ticks.push({
          pct: Math.min(99.5, Math.max(0.5, ((elapsed + segment.duration * 0.5) / totalDuration) * 100)),
          msg: segment.collision.message,
        });
      }
    }
    elapsed += segment.duration;
  }
  return ticks;
}
