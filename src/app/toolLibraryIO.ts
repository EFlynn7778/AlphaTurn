import type { IsoTool } from '../types/cam';

export const TOOL_LIBRARY_FORMAT = 'alphaturn-tool-library';
export const TOOL_LIBRARY_VERSION = 1;

export interface ToolLibraryDocument {
  format: typeof TOOL_LIBRARY_FORMAT;
  version: number;
  exportedAt: string;
  tools: IsoTool[];
}

export type ToolLibraryParseResult =
  | { ok: true; tools: IsoTool[]; partial: boolean }
  | { ok: false; error: string };

const CATEGORIES = new Set<string>(['OD_TURN', 'ID_BORE', 'GROOVE', 'FACE_GROOVE', 'THREAD', 'DRILL']);
const SHAPES = new Set<string>(['C', 'W', 'D', 'V', 'T', 'S', 'R', 'G', 'TH', 'DR']);
const MOUNTINGS = new Set<string>(['AUTO', 'INVERTED', 'FACE_UP']);

const REQUIRED_NUMBERS = ['station', 'kr', 'nr', 'ic', 'shank', 'tip'] as const;

function validateTool(raw: unknown, index: number): IsoTool | string {
  if (!raw || typeof raw !== 'object') return `Tool ${index + 1} is not an object`;
  const t = raw as Record<string, unknown>;
  if (typeof t.id !== 'string' || !t.id) return `Tool ${index + 1} has no id`;
  if (typeof t.name !== 'string') return `Tool ${index + 1} has no name`;
  for (const key of REQUIRED_NUMBERS) {
    if (typeof t[key] !== 'number' || !Number.isFinite(t[key])) {
      return `Tool "${t.name}" has an invalid ${key}`;
    }
  }
  if (typeof t.category !== 'string' || !CATEGORIES.has(t.category)) {
    return `Tool "${t.name}" has an unknown category "${String(t.category)}"`;
  }
  if (t.shape !== undefined && !SHAPES.has(String(t.shape))) {
    return `Tool "${t.name}" has an unknown insert shape "${String(t.shape)}"`;
  }
  if (t.mounting !== undefined && !MOUNTINGS.has(String(t.mounting))) {
    return `Tool "${t.name}" has an unknown mounting "${String(t.mounting)}"`;
  }
  const tool = t as Partial<IsoTool>;
  return {
    ...tool,
    offsetNumber: tool.offsetNumber ?? 0,
    toolbox: tool.toolbox ?? 'Standard Slant-Bed Turret',
    holder: tool.holder ?? '',
    insert: tool.insert ?? '',
    shape: tool.shape ?? 'C',
    grade: tool.grade ?? '',
  } as IsoTool;
}

export function serializeToolLibraryJson(tools: IsoTool[], now = new Date()): string {
  const doc: ToolLibraryDocument = {
    format: TOOL_LIBRARY_FORMAT,
    version: TOOL_LIBRARY_VERSION,
    exportedAt: now.toISOString(),
    tools,
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Accepts an AlphaTurn tool library document or a bare array of tools. */
export function parseToolLibraryJson(text: string): ToolLibraryParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' };
  }
  let list: unknown;
  if (Array.isArray(data)) {
    list = data;
  } else if (data && typeof data === 'object') {
    const doc = data as Partial<ToolLibraryDocument>;
    if (doc.format !== TOOL_LIBRARY_FORMAT) {
      return { ok: false, error: 'The file is not an AlphaTurn tool library.' };
    }
    if (typeof doc.version === 'number' && doc.version > TOOL_LIBRARY_VERSION) {
      return {
        ok: false,
        error: 'The tool library was saved by a newer version of AlphaTurn.',
      };
    }
    list = doc.tools;
  }
  if (!Array.isArray(list)) return { ok: false, error: 'The file contains no tool list.' };
  if (list.length === 0) return { ok: false, error: 'The tool library is empty.' };
  const tools: IsoTool[] = [];
  for (const [i, raw] of list.entries()) {
    const result = validateTool(raw, i);
    if (typeof result === 'string') return { ok: false, error: result };
    tools.push(result);
  }
  return { ok: true, tools, partial: false };
}

/** CSV columns (lengths in mm, angles in degrees); `id` lets a CSV round-trip update tools. */
export const TOOL_CSV_COLUMNS = [
  'station',
  'offset',
  'name',
  'category',
  'holder',
  'insert',
  'shape',
  'approach_deg',
  'nose_radius_mm',
  'ic_or_width_mm',
  'shank_mm',
  'tip',
  'grade',
  'hand',
  'mounting',
  'toolbox',
  'id',
] as const;

function csvCell(value: unknown): string {
  const s = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toolsToCsv(tools: IsoTool[]): string {
  const rows = [TOOL_CSV_COLUMNS.join(',')];
  for (const t of [...tools].sort((a, b) => a.station - b.station)) {
    rows.push(
      [
        t.station,
        t.offsetNumber,
        t.name,
        t.category,
        t.holder,
        t.insert,
        t.shape,
        t.kr,
        t.nr,
        t.ic,
        t.shank,
        t.tip,
        t.grade,
        t.hand ?? '',
        t.mounting ?? '',
        t.toolbox,
        t.id,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return `${rows.join('\r\n')}\r\n`;
}

/** RFC 4180 parser: quoted fields, doubled quotes, embedded commas/newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/**
 * Reads a tool CSV. Rows whose `id` matches an existing tool update that tool's listed fields and
 * keep its extended geometry (holder outline, drill data); other rows become new tools.
 */
export function parseToolsCsv(text: string, existing: IsoTool[] = []): ToolLibraryParseResult {
  const rows = parseCsv(text);
  if (rows.length < 2) return { ok: false, error: 'The CSV has no tool rows.' };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  for (const required of ['station', 'name', 'category']) {
    if (col(required) < 0) return { ok: false, error: `The CSV has no "${required}" column.` };
  }
  const byId = new Map(existing.map((t) => [t.id, t]));
  const tools: IsoTool[] = [];
  let partial = false;
  for (const [r, cells] of rows.slice(1).entries()) {
    const get = (name: string) => {
      const i = col(name);
      return i >= 0 ? (cells[i] ?? '').trim() : '';
    };
    const num = (name: string, fallback: number) => {
      const raw = get(name);
      if (raw === '') return fallback;
      const v = Number(raw);
      return Number.isFinite(v) ? v : Number.NaN;
    };
    const id = get('id') || `t_csv_${Date.now().toString(36)}_${r}`;
    const base = byId.get(id);
    if (!base) partial = true;
    const hand = get('hand');
    const mounting = get('mounting');
    const candidate = {
      ...base,
      id,
      station: num('station', base?.station ?? Number.NaN),
      offsetNumber: num('offset', base?.offsetNumber ?? 0),
      name: get('name') || base?.name || '',
      category: get('category') || base?.category,
      holder: get('holder') || base?.holder || '',
      insert: get('insert') || base?.insert || '',
      shape: get('shape') || base?.shape || 'C',
      kr: num('approach_deg', base?.kr ?? 95),
      nr: num('nose_radius_mm', base?.nr ?? 0.8),
      ic: num('ic_or_width_mm', base?.ic ?? 12.7),
      shank: num('shank_mm', base?.shank ?? 25),
      tip: num('tip', base?.tip ?? 3),
      grade: get('grade') || base?.grade || '',
      hand: hand === 'R' || hand === 'L' || hand === 'N' ? hand : base?.hand,
      mounting: mounting || base?.mounting || undefined,
      toolbox: get('toolbox') || base?.toolbox || 'Standard Slant-Bed Turret',
    };
    const result = validateTool(candidate, r);
    if (typeof result === 'string') return { ok: false, error: `Row ${r + 2}: ${result}` };
    tools.push(result);
  }
  return { ok: true, tools, partial };
}

export interface ToolMergeResult {
  tools: IsoTool[];
  added: number;
  updated: number;
}

/** Merges by id: incoming tools replace same-id tools in place; new ones are appended. */
export function mergeToolLibraries(current: IsoTool[], incoming: IsoTool[]): ToolMergeResult {
  const incomingById = new Map(incoming.map((t) => [t.id, t]));
  let updated = 0;
  const merged = current.map((t) => {
    const next = incomingById.get(t.id);
    if (!next) return t;
    updated++;
    incomingById.delete(t.id);
    return next;
  });
  const added = [...incomingById.values()];
  return { tools: [...merged, ...added], added: added.length, updated };
}
