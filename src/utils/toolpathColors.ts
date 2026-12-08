import type { ToolpathMoveType } from '../types/cam';

export type ToolpathColorKey = 'RAPID' | 'ROUGH' | 'FINISH' | 'GROOVE' | 'THREAD' | 'DRILL';

// Single source of truth for toolpath move-type colors; the simulation legend and every plot use it.
const DARK: Record<ToolpathColorKey, string> = {
  RAPID: '#fbbf24',
  ROUGH: '#38bdf8',
  FINISH: '#34d399',
  GROOVE: '#e879f9',
  THREAD: '#fb7185',
  DRILL: '#a78bfa',
};

const LIGHT: Record<ToolpathColorKey, string> = {
  RAPID: '#b45309',
  ROUGH: '#0369a1',
  FINISH: '#047857',
  GROOVE: '#a21caf',
  THREAD: '#e11d48',
  DRILL: '#6d28d9',
};

export const TOOLPATH_LEGEND: Array<{ key: ToolpathColorKey; label: string }> = [
  { key: 'RAPID', label: 'Rapid' },
  { key: 'ROUGH', label: 'Rough' },
  { key: 'FINISH', label: 'Finish' },
  { key: 'GROOVE', label: 'Groove' },
  { key: 'THREAD', label: 'Thread' },
  { key: 'DRILL', label: 'Drill' },
];

export function toolpathColor(key: ToolpathColorKey, isLight: boolean): string {
  return (isLight ? LIGHT : DARK)[key];
}

export function toolpathMoveColor(type: ToolpathMoveType, isLight: boolean): string {
  const key: ToolpathColorKey = type === 'FEED' ? 'FINISH' : type;
  return toolpathColor(key, isLight);
}
