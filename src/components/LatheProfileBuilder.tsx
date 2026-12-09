import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ProfileVertex } from '../types/cam';
import { lenUnitLabel } from '../utils/units';
import { NumericInput } from './NumericInput';
import {
  axialValue,
  editAxialValue,
  validateBuilderProfile,
  type AxialMode,
} from './latheProfileBuilderHelpers';

export interface LatheProfileBuilderProps {
  profile: ProfileVertex[];
  units: 'MM' | 'INCH';
  onApply: (vertices: ProfileVertex[]) => void;
  onClose: () => void;
}

interface DraftRow {
  id: number;
  vertex: ProfileVertex;
}

const fieldClass =
  'w-full min-w-20 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-slate-100 disabled:opacity-40';
const buttonClass =
  'rounded border border-slate-600 px-3 py-1.5 hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-40';

/** Mount a fresh builder for each editing session. All drafts and callback values are detached copies. */
export function LatheProfileBuilder({
  profile,
  units,
  onApply,
  onClose,
}: LatheProfileBuilderProps) {
  const [rows, setRows] = useState<DraftRow[]>(() =>
    profile.map((vertex, id) => ({ id, vertex: { ...vertex } }))
  );
  const [mode, setMode] = useState<AxialMode>('ABSOLUTE');
  const nextId = useRef(profile.length);
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const helpId = useId();
  const errorsId = useId();
  const unitLabel = lenUnitLabel(units);
  const scale = units === 'INCH' ? 1 / 25.4 : 1;
  const vertices = useMemo(() => rows.map((row) => row.vertex), [rows]);
  const { issues, resolved } = useMemo(() => validateBuilderProfile(vertices), [vertices]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  const update = (index: number, patch: Partial<ProfileVertex>) => {
    setRows((current) =>
      current.map((row, i) => (i === index ? { ...row, vertex: { ...row.vertex, ...patch } } : row))
    );
  };
  const move = (index: number, offset: number) => {
    setRows((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.length) return current;
      const moved = [...current];
      [moved[index], moved[target]] = [moved[target], moved[index]];
      return moved;
    });
  };
  const preview = useMemo(() => {
    if (!resolved?.poly.length) return null;
    const minZ = Math.min(...resolved.poly.map((p) => p.z));
    const maxZ = Math.max(...resolved.poly.map((p) => p.z));
    const maxR = Math.max(0, ...resolved.poly.map((p) => p.r));
    const spanZ = Math.max(1, maxZ - minZ);
    const spanR = Math.max(1, maxR);
    const zoom = Math.min(620 / spanZ, 180 / spanR);
    const left = 40 + (620 - spanZ * zoom) / 2;
    const point = (z: number, r: number) => ({
      x: left + (z - minZ) * zoom,
      y: 210 - r * zoom,
    });
    return {
      points: resolved.poly
        .map((p) => {
          const { x, y } = point(p.z, p.r);
          return `${x},${y}`;
        })
        .join(' '),
      vertices: vertices.map((v) => point(v.z, v.x / 2)),
    };
  }, [resolved, vertices]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={helpId}
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col rounded-xl border border-slate-600 bg-slate-900 text-slate-100 shadow-2xl"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && event.target === dialog.current) {
            event.preventDefault();
            onClose();
          }
          if (event.key !== 'Tab') return;
          const controls = Array.from(
            dialog.current?.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]'
            ) ?? []
          );
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (
            event.shiftKey &&
            (document.activeElement === first || document.activeElement === dialog.current)
          ) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <header className="border-b border-slate-700 p-4">
          <h2 id={titleId} className="text-lg font-semibold">
            Lathe profile builder
          </h2>
          <p id={helpId} className="mt-1 text-sm text-slate-300">
            X is diameter; Z is axial. Dimensions are shown in {unitLabel}; geometry is stored in
            mm. Each segment ends at its row. The first row is the start point.
          </p>
        </header>
        <div className="overflow-auto p-4">
          <label className="mb-2 flex items-center gap-3 text-sm">
            Axial entry mode
            <select
              className={`${fieldClass} max-w-64`}
              value={mode}
              onChange={(event) => setMode(event.target.value as AxialMode)}
            >
              <option value="ABSOLUTE">Absolute Z</option>
              <option value="RELATIVE">Relative axial length (ΔZ)</option>
            </select>
          </label>
          <p className="mb-3 text-xs text-slate-300">
            Relative lengths are signed: negative moves toward −Z. Row 1 stays absolute. Relative
            edits shift all following vertices; switching modes does not change geometry. Reordering
            preserves absolute coordinates. Corner setback is limited to 45% of adjoining segments.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-2 text-sm">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Diameter X ({unitLabel})</th>
                  <th scope="col">
                    {mode === 'RELATIVE' ? 'Length ΔZ' : 'Axial Z'} ({unitLabel})
                  </th>
                  <th scope="col">Incoming segment</th>
                  <th scope="col">Arc R ({unitLabel})</th>
                  <th scope="col">Corner</th>
                  <th scope="col">Corner size ({unitLabel})</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ id, vertex }, index) => {
                  const rowIssues = issues.filter((issue) => issue.row === index);
                  const rowErrorId = `${errorsId}-${id}`;
                  const numericProps = {
                    scale,
                    displayDecimals: units === 'INCH' ? 4 : 3,
                    className: fieldClass,
                    'aria-invalid': rowIssues.length > 0,
                    'aria-describedby': rowIssues.length ? rowErrorId : undefined,
                  };
                  return (
                    <React.Fragment key={id}>
                      <tr>
                        <th scope="row">{index + 1}</th>
                        <td>
                          <NumericInput
                            {...numericProps}
                            aria-label={`Row ${index + 1} diameter X (${unitLabel})`}
                            value={vertex.x}
                            onChangeValue={(x) => update(index, { x })}
                          />
                        </td>
                        <td>
                          <NumericInput
                            {...numericProps}
                            aria-label={`Row ${index + 1} ${index === 0 || mode === 'ABSOLUTE' ? 'absolute Z' : 'relative length delta Z'} (${unitLabel})`}
                            value={axialValue(vertices, index, mode)}
                            onChangeValue={(value) =>
                              setRows((current) => {
                                const edited = editAxialValue(
                                  current.map((row) => row.vertex),
                                  index,
                                  value,
                                  mode
                                );
                                return current.map((row, i) => ({ ...row, vertex: edited[i] }));
                              })
                            }
                          />
                        </td>
                        <td>
                          <select
                            className={fieldClass}
                            aria-label={`Row ${index + 1} incoming segment`}
                            disabled={index === 0}
                            value={vertex.type}
                            onChange={(event) =>
                              update(index, { type: event.target.value as ProfileVertex['type'] })
                            }
                          >
                            <option value="LINE">{index === 0 ? 'Start point' : 'LINE'}</option>
                            <option value="CW">ARC_CW</option>
                            <option value="CCW">ARC_CCW</option>
                          </select>
                        </td>
                        <td>
                          <NumericInput
                            {...numericProps}
                            aria-label={`Row ${index + 1} arc radius (${unitLabel})`}
                            disabled={index === 0 || vertex.type === 'LINE'}
                            value={vertex.arcR}
                            onChangeValue={(arcR) => update(index, { arcR })}
                          />
                        </td>
                        <td>
                          <select
                            className={fieldClass}
                            aria-label={`Row ${index + 1} corner treatment`}
                            value={vertex.corner}
                            onChange={(event) =>
                              update(index, {
                                corner: event.target.value as ProfileVertex['corner'],
                              })
                            }
                          >
                            <option value="NONE">None</option>
                            <option value="RADIUS">Radius</option>
                            <option value="CHAMFER">Chamfer</option>
                          </select>
                        </td>
                        <td>
                          <NumericInput
                            {...numericProps}
                            aria-label={`Row ${index + 1} corner size (${unitLabel})`}
                            disabled={vertex.corner === 'NONE'}
                            value={vertex.cr}
                            onChangeValue={(cr) => update(index, { cr })}
                          />
                        </td>
                        <td>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              className={buttonClass}
                              aria-label={`Move row ${index + 1} up`}
                              disabled={index === 0}
                              onClick={() => move(index, -1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className={buttonClass}
                              aria-label={`Move row ${index + 1} down`}
                              disabled={index === rows.length - 1}
                              onClick={() => move(index, 1)}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className={buttonClass}
                              aria-label={`Remove row ${index + 1}`}
                              onClick={() =>
                                setRows((current) => current.filter((row) => row.id !== id))
                              }
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                      {rowIssues.length > 0 && (
                        <tr>
                          <td colSpan={8} id={rowErrorId} className="text-sm text-red-300">
                            Row {index + 1}: {rowIssues.map((issue) => issue.message).join(' ')}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className={`${buttonClass} mt-2`}
            onClick={() => {
              const id = nextId.current++;
              setRows((current) => {
                const last = current[current.length - 1]?.vertex;
                return [
                  ...current,
                  {
                    id,
                    vertex: {
                      x: last?.x ?? 20,
                      z: last ? last.z - 10 : 0,
                      type: 'LINE',
                      arcR: 0,
                      corner: 'NONE',
                      cr: 0,
                    },
                  },
                ];
              });
            }}
          >
            Add row
          </button>
          <div id={errorsId} aria-live="polite" className="mt-3 text-sm text-red-300">
            {issues
              .filter((issue) => issue.row === undefined)
              .map((issue) => (
                <p key={issue.message}>{issue.message}</p>
              ))}
            {issues.length > 0 && <p>Resolve the highlighted errors before applying.</p>}
          </div>
          <figure className="mt-4 rounded border border-slate-700 bg-slate-950 p-2">
            <svg
              viewBox="0 0 700 240"
              className="max-h-60 w-full"
              role="img"
              aria-label="Profile preview in the Z and radial X plane"
            >
              <line x1="20" y1="210" x2="680" y2="210" stroke="#64748b" strokeDasharray="5 5" />
              <text x="640" y="232" fill="#cbd5e1" fontSize="12">
                Z →
              </text>
              <text x="10" y="18" fill="#cbd5e1" fontSize="12">
                X / 2 ↑
              </text>
              {preview ? (
                <>
                  <polyline points={preview.points} fill="none" stroke="#38bdf8" strokeWidth="2" />
                  {preview.vertices.map((point, index) => (
                    <circle key={rows[index].id} cx={point.x} cy={point.y} r="3" fill="#fbbf24">
                      <title>Row {index + 1}</title>
                    </circle>
                  ))}
                </>
              ) : (
                <text x="350" y="110" textAnchor="middle" fill="#cbd5e1">
                  Preview unavailable until the profile is valid
                </text>
              )}
            </svg>
            <figcaption className="text-xs text-slate-300">
              True-scale Z/radius preview, including resolved arcs and corner treatments. Dashed
              line: spindle axis.
            </figcaption>
          </figure>
        </div>
        <footer className="flex justify-end gap-2 border-t border-slate-700 p-4">
          <button type="button" className={buttonClass} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`${buttonClass} bg-sky-700`}
            disabled={issues.length > 0}
            aria-describedby={issues.length ? errorsId : undefined}
            onClick={() => {
              if (!validateBuilderProfile(vertices).issues.length)
                onApply(vertices.map((v) => ({ ...v })));
            }}
          >
            Apply profile
          </button>
        </footer>
      </div>
    </div>
  );
}

export default LatheProfileBuilder;
