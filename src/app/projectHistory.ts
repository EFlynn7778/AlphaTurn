import type { CamOperation, IsoTool, ProfileVertex, StockConfig } from '../types/cam';
import type { SketchModel } from '../components/ContourSketchEditor';

/** The parts of a project covered by undo/redo. */
export interface ProjectHistoryDoc {
  sketchModel?: SketchModel;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  ops: CamOperation[];
  tools: IsoTool[];
}

const opLabel = (op: CamOperation) => op.name || op.type;

function describeOpsChange(prev: CamOperation[], next: CamOperation[]): string {
  if (next.length > prev.length) {
    const added = next.find((op) => !prev.some((p) => p.id === op.id));
    return added ? `Add ${opLabel(added)}` : 'Add block';
  }
  if (next.length < prev.length) {
    const removed = prev.filter((op) => !next.some((n) => n.id === op.id));
    return removed.length === 1 ? `Delete ${opLabel(removed[0])}` : `Delete ${removed.length} blocks`;
  }
  const sameIds = prev.every((op) => next.some((n) => n.id === op.id));
  if (sameIds && prev.some((op, index) => op.id !== next[index].id)) return 'Reorder blocks';
  const changed = next.filter((op, index) => op !== prev[index]);
  if (changed.length === 1) {
    const before = prev.find((p) => p.id === changed[0].id);
    if (before && before.enabled !== changed[0].enabled) {
      return `${changed[0].enabled ? 'Enable' : 'Disable'} ${opLabel(changed[0])}`;
    }
    return `Edit ${opLabel(changed[0])}`;
  }
  if (changed.length > 1 && changed.every((op, i) => op.enabled !== prev[next.indexOf(op)]?.enabled)) {
    return 'Toggle blocks';
  }
  return 'Edit blocks';
}

function describeToolsChange(prev: IsoTool[], next: IsoTool[]): string {
  if (next.length > prev.length) {
    const added = next.find((tool) => !prev.some((p) => p.id === tool.id));
    return added ? `Add tool ${added.name}` : 'Add tool';
  }
  if (next.length < prev.length) return 'Delete tool';
  const changed = next.filter((tool, index) => tool !== prev[index]);
  return changed.length === 1 ? `Edit tool ${changed[0].name}` : 'Edit tools';
}

/** Short human-readable description of a project change, shown in the undo history. */
export function describeProjectChange(prev: ProjectHistoryDoc, next: ProjectHistoryDoc): string {
  const parts: string[] = [];
  if (prev.ops !== next.ops) parts.push(describeOpsChange(prev.ops, next.ops));
  if (prev.odProfile !== next.odProfile) parts.push('Edit OD contour');
  if (prev.idProfile !== next.idProfile) parts.push('Edit ID contour');
  if (prev.sketchModel !== next.sketchModel && prev.odProfile === next.odProfile &&
      prev.idProfile === next.idProfile) parts.push('Edit sketch');
  if (prev.stock !== next.stock) parts.push('Edit stock & setup');
  if (prev.tools !== next.tools) parts.push(describeToolsChange(prev.tools, next.tools));
  if (parts.length === 0) return 'Edit project';
  if (parts.length > 2) return `${parts[0]} + ${parts.length - 1} more`;
  return parts.join(' + ');
}
