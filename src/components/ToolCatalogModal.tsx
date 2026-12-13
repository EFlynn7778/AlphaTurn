import { Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { describeRearTurretToolSetup, INSERT_POINT_ANGLES, TOOL_CATALOG } from '../data/presets';
import type { PostConfig, ToolCategory } from '../types/cam';
import { formatDisplayLen, lenUnitLabel } from '../utils/units';
import { ToolIsoDiagram } from './ToolIsoDiagram';

export type ToolCatalogItem = (typeof TOOL_CATALOG)[number];

const PAGE_SIZE = 40;
const SHANK_SIZES = [
  'ALL',
  ...Array.from(new Set(TOOL_CATALOG.map((item) => item.shank)))
    .sort((a, b) => a - b)
    .map(String),
];

interface ToolCatalogModalProps {
  units: PostConfig['units'];
  turret: NonNullable<PostConfig['turret']>;
  nextStation: number;
  onClose: () => void;
  onApplyToActive: (item: ToolCatalogItem) => void;
  onAddTool: (item: ToolCatalogItem) => void;
}

/** ISO 5608 / 1832 toolholder & insert catalog browser. */
export function ToolCatalogModal({
  units,
  turret,
  nextStation,
  onClose,
  onApplyToActive,
  onAddTool,
}: ToolCatalogModalProps) {
  const [catalogCatFilter, setCatalogCatFilter] = useState<ToolCategory | 'ALL'>('ALL');
  const [catalogHandFilter, setCatalogHandFilter] = useState<'ALL' | 'R' | 'L' | 'N'>('ALL');
  const [catalogShankFilter, setCatalogShankFilter] = useState('ALL');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogPage, setCatalogPage] = useState(0);
  const lenUnit = lenUnitLabel(units);
  const catalogMatches = useMemo(() => {
    const query = catalogSearch.trim().toLowerCase();
    return TOOL_CATALOG.filter(
      (item) =>
        (catalogCatFilter === 'ALL' || item.category === catalogCatFilter) &&
        (catalogHandFilter === 'ALL' || (item.hand || 'R') === catalogHandFilter) &&
        (catalogShankFilter === 'ALL' || item.shank === Number(catalogShankFilter)) &&
        `${item.holder} ${item.insert} ${item.name}`.toLowerCase().includes(query)
    );
  }, [catalogCatFilter, catalogHandFilter, catalogShankFilter, catalogSearch]);
  useEffect(
    () => setCatalogPage(0),
    [catalogCatFilter, catalogHandFilter, catalogShankFilter, catalogSearch]
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/40 dark:bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[85vh] bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-tc-b2 bg-tc-s2 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-tc-fg1">
              ISO 5608 / 1832 Toolholder &amp; Insert Catalog
            </h3>
            <p className="text-xs text-tc-fg4">
              Select Right-Hand (RH), Left-Hand (LH), or Straight/Neutral (N) holders across
              turning, boring, grooving, threading, and drilling.
            </p>
            <p className="text-xs text-tc-amber">
              Previews are schematic. GENERIC holders are not verified products. Check insert
              pocket, hand, dimensions and clearance against manufacturer drawings.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
            aria-label="Close Tool Catalog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-tc-b2 bg-tc-s1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              ['ALL', 'OD_TURN', 'ID_BORE', 'GROOVE', 'FACE_GROOVE', 'THREAD', 'DRILL'] as const
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCatalogCatFilter(cat)}
                className={`px-2 py-1 text-[11px] font-mono rounded-sm border cursor-pointer ${
                  catalogCatFilter === cat
                    ? 'bg-[#f59e0b] text-[#141517] border-tc-amber font-semibold'
                    : 'bg-tc-s4 text-tc-fg4 border-tc-b2 hover:text-tc-fg1'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {(
              [
                ['ALL', 'All Hands'],
                ['R', 'RH (Right)'],
                ['L', 'LH (Left)'],
                ['N', 'Straight / N'],
              ] as const
            ).map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setCatalogHandFilter(val)}
                className={`px-2 py-1 text-[11px] font-mono rounded-sm border cursor-pointer ${
                  catalogHandFilter === val
                    ? 'bg-[#38bdf8] text-[#141517] border-tc-sky font-semibold'
                    : 'bg-tc-s4 text-tc-fg4 border-tc-b2 hover:text-tc-fg1'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="px-4 py-2 flex flex-wrap items-center gap-2 border-b border-tc-b2">
          <input
            type="search"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            placeholder="Search holder or insert"
            aria-label="Search tool catalog"
            className="bg-tc-s1 border border-tc-b2 rounded-sm px-2 py-1 text-xs text-tc-fg1"
          />
          <label className="text-xs text-tc-fg4">
            Shank ({lenUnit}){' '}
            <select
              value={catalogShankFilter}
              onChange={(e) => setCatalogShankFilter(e.target.value)}
              className="bg-tc-s1 border border-tc-b2 rounded-sm px-2 py-1 text-tc-fg1"
            >
              {SHANK_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size === 'ALL' ? 'All sizes' : formatDisplayLen(Number(size), units)}
                </option>
              ))}
            </select>
          </label>
          <span className="text-xs text-tc-fg4">{catalogMatches.length} matches</span>
          <button
            type="button"
            disabled={catalogPage === 0}
            onClick={() => setCatalogPage((p) => p - 1)}
            className="px-2 py-1 text-xs border border-tc-b2 rounded-sm disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-xs text-tc-fg4">
            Page {catalogMatches.length ? catalogPage + 1 : 0} of{' '}
            {Math.ceil(catalogMatches.length / PAGE_SIZE)}
          </span>
          <button
            type="button"
            disabled={(catalogPage + 1) * PAGE_SIZE >= catalogMatches.length}
            onClick={() => setCatalogPage((p) => p + 1)}
            className="px-2 py-1 text-xs border border-tc-b2 rounded-sm disabled:opacity-40"
          >
            Next
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-2 gap-3">
          {catalogMatches
            .slice(catalogPage * PAGE_SIZE, (catalogPage + 1) * PAGE_SIZE)
            .map((item) => {
              const handBadge =
                item.category === 'DRILL'
                  ? 'AXIAL'
                  : item.hand === 'L'
                    ? 'LH'
                    : item.hand === 'N'
                      ? 'NEUTRAL'
                      : 'RH';
              return (
                <div
                  key={`${item.holder}_${item.insert}`}
                  className="bg-tc-s1 border border-tc-b2 hover:border-tc-b3 rounded-sm p-3 flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-tc-amber">
                        {item.holder}
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="px-1.5 py-0.5 bg-tc-s4 border border-tc-b2 rounded-sm text-[10px] font-mono text-tc-emerald-hi">
                          {describeRearTurretToolSetup(item, turret).shortBadge}
                        </span>
                        <span className="px-1.5 py-0.5 bg-tc-s4 border border-tc-b2 rounded-sm text-[10px] font-mono text-tc-fg4">
                          {handBadge}
                        </span>
                        <span className="px-1.5 py-0.5 bg-tc-s4 border border-tc-b2 rounded-sm text-[10px] font-mono text-tc-sky">
                          {item.category}
                        </span>
                      </div>
                    </div>
                    <div className="text-xs font-medium text-tc-fg1 mt-1">{item.name}</div>
                    <div className="text-[11px] font-mono text-tc-fg4 mt-1">
                      Insert: {item.insert} · κr {item.kr}° · εr{' '}
                      {INSERT_POINT_ANGLES[item.shape] || 60}° · R{formatDisplayLen(item.nr, units)}
                      {lenUnit} · Shank {formatDisplayLen(item.shank, units)}
                      {lenUnit} · Tip T{item.tip}
                    </div>
                  </div>

                  <ToolIsoDiagram
                    tool={{
                      ...item,
                      id: 'catalog-preview',
                      station: 0,
                      offsetNumber: 0,
                      toolbox: 'Catalog',
                    }}
                    units={units}
                    turret={turret}
                  />

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-tc-b1">
                    <button
                      type="button"
                      onClick={() => onApplyToActive(item)}
                      className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-fg2 cursor-pointer"
                    >
                      Apply to Active
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddTool(item)}
                      className="px-2.5 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add T{String(nextStation).padStart(2, '0')}
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}
