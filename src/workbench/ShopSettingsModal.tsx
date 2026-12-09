import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { WORK_MATERIALS } from '../data/latheData';
import { BLOCK_TYPE_LABELS } from '../app/workspace';
import {
  calibrationFactor,
  calibrationPostKey,
  CUTTING_OPERATIONS,
  getCuttingData,
  normalizeGrade,
  recordCycleTime,
  type CuttingData,
  type CuttingDataOverride,
} from '../app/shopSettings';
import type { OperationType, ShopMachineProfile } from '../types/cam';
import { fromDisplayCss, fromDisplayFeed, toDisplayCss, toDisplayFeed } from '../utils/units';
import { useWorkbench } from './WorkbenchContext';

const inputClass = 'w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs text-tc-fg1';
const buttonClass =
  'px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs cursor-pointer';

function CuttingDataEditor({
  initial,
  onSave,
}: {
  initial: CuttingData;
  onSave: (data: CuttingData) => void;
}) {
  const { units, uCss, uFeed } = useWorkbench();
  const initialCss = String(toDisplayCss(initial.css, units));
  const initialFeed = String(toDisplayFeed(initial.feed, units));
  const [css, setCss] = useState(initialCss);
  const [feed, setFeed] = useState(initialFeed);
  const [rpm, setRpm] = useState(String(initial.rpm));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave({
          css: css === initialCss ? initial.css : fromDisplayCss(Number(css), units),
          feed: feed === initialFeed ? initial.feed : fromDisplayFeed(Number(feed), units),
          rpm: Number(rpm),
        });
      }}
      className="space-y-3"
    >
      <div className="grid grid-cols-3 gap-3">
        <label className="text-xs">
          Cutting speed ({uCss})
          <input
            aria-label="Library cutting speed"
            type="number"
            min="0.000001"
            step="any"
            required
            className={inputClass}
            value={css}
            onChange={(event) => setCss(event.target.value)}
          />
        </label>
        <label className="text-xs">
          Feed ({uFeed})
          <input
            aria-label="Library feed"
            type="number"
            min="0.000001"
            step="any"
            required
            className={inputClass}
            value={feed}
            onChange={(event) => setFeed(event.target.value)}
          />
        </label>
        <label className="text-xs">
          Fixed spindle RPM
          <input
            aria-label="Library RPM"
            type="number"
            min="0.000001"
            step="any"
            required
            className={inputClass}
            value={rpm}
            onChange={(event) => setRpm(event.target.value)}
          />
        </label>
      </div>
      <button type="submit" className={buttonClass}>
        Save shop override
      </button>
    </form>
  );
}

export function ShopSettingsModal() {
  const {
    shopSettingsTab,
    setShopSettingsTab,
    shopSettings,
    shopSettingsError,
    saveShopSettings,
    stock,
    ops,
    tools,
    flowSelection,
    postConfig,
    camResult,
    backplotActive,
    dncMachines,
    onlyUpToSelected,
    showNotification,
    units,
  } = useWorkbench();
  const selected =
    flowSelection.kind === 'BLOCK' ? ops.find((op) => op.id === flowSelection.opId) : undefined;
  const [materialId, setMaterialId] = useState(stock.materialId);
  const [grade, setGrade] = useState(
    tools.find((tool) => tool.id === selected?.toolId)?.grade || '*'
  );
  const [operation, setOperation] = useState<OperationType>(
    selected && selected.type !== 'MACHINE_FN' ? selected.type : 'OD_ROUGH'
  );
  const [actual, setActual] = useState('');
  const [machineProfileName, setMachineProfileName] = useState(`${stock.machineName} profile`);
  const [machineProfileDncId, setMachineProfileDncId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const element = panel.current;
    element?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setShopSettingsTab(null);
      }
      if (event.key === 'Tab' && element) {
        const controls = Array.from(
          element.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled])'
          )
        );
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === element)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('keydown', keyboard, true);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [setShopSettingsTab]);

  const material = WORK_MATERIALS.find((row) => row.id === materialId) ?? WORK_MATERIALS[0];
  const recommendation = getCuttingData(material, grade, operation, shopSettings.cuttingData);
  const calibration = shopSettings.calibrations.find(
    (row) => row.postKey === calibrationPostKey(postConfig)
  );
  const factor = calibrationFactor(calibration);
  const rawSeconds = camResult.stats.timeSec;
  const canCalibrate =
    !backplotActive && !onlyUpToSelected && Number.isFinite(rawSeconds) && rawSeconds > 0;
  const run = (action: () => void) => {
    try {
      action();
      setError(null);
    } catch (failure) {
      console.error('Could not update shop settings:', failure);
      setError(failure instanceof Error ? failure.message : 'Could not save shop settings.');
    }
  };
  const saveOverride = (data: CuttingData) =>
    run(() => {
      const row: CuttingDataOverride = {
        materialId,
        grade: normalizeGrade(grade),
        operation,
        ...data,
      };
      saveShopSettings({
        ...shopSettings,
        cuttingData: [
          ...shopSettings.cuttingData.filter(
            (existing) =>
              existing.materialId !== materialId ||
              existing.grade !== row.grade ||
              existing.operation !== operation
          ),
          row,
        ],
      });
      showNotification('Saved cutting-data shop override. Existing operations are unchanged.');
    });
  return (
    <div className="fixed inset-0 z-[110] bg-black/65 flex items-center justify-center p-4">
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shop-settings-title"
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-tc-s1 border border-tc-b3 rounded-sm shadow-2xl text-tc-fg2"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-tc-b2">
          <h2 id="shop-settings-title" className="text-sm font-semibold">
            Shop settings
          </h2>
          <button
            type="button"
            aria-label="Close shop settings"
            onClick={() => setShopSettingsTab(null)}
            className={buttonClass}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex gap-2 px-4 pt-3">
          <button
            type="button"
            aria-pressed={shopSettingsTab === 'CUTTING'}
            className={buttonClass}
            onClick={() => setShopSettingsTab('CUTTING')}
          >
            Feeds &amp; speeds library
          </button>
          <button
            type="button"
            aria-pressed={shopSettingsTab === 'CALIBRATION'}
            className={buttonClass}
            onClick={() => setShopSettingsTab('CALIBRATION')}
          >
            Cycle-time calibration
          </button>
          <button
            type="button"
            aria-pressed={shopSettingsTab === 'MACHINES'}
            className={buttonClass}
            onClick={() => setShopSettingsTab('MACHINES')}
          >
            Shop machines
          </button>
        </div>
        <div className="p-4 space-y-4">
          {(error || shopSettingsError) && (
            <p role="alert" className="text-sm text-red-500">
              {error || shopSettingsError}
            </p>
          )}
          {shopSettingsTab === 'CUTTING' ? (
            <>
              <p className="text-xs text-tc-fg4">
                Material defaults are starting points, not manufacturer-verified grade data. Save
                shop-tested values for a material, insert grade and operation. Use * for all grades;
                an exact grade overrides it. New wizard plans and blocks use the library. Existing
                operations change only with Apply library values.
              </p>
              <div className="grid grid-cols-3 gap-3">
                <label className="text-xs">
                  Material
                  <select
                    aria-label="Library material"
                    className={inputClass}
                    value={materialId}
                    onChange={(event) => setMaterialId(event.target.value)}
                  >
                    {WORK_MATERIALS.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  Insert grade (* = all grades)
                  <input
                    aria-label="Library insert grade"
                    list="shop-grades"
                    className={inputClass}
                    value={grade}
                    onChange={(event) => setGrade(event.target.value)}
                  />
                  <datalist id="shop-grades">
                    {[
                      ...new Set([
                        '*',
                        ...tools.map((tool) => tool.grade),
                        ...shopSettings.cuttingData.map((row) => row.grade),
                      ]),
                    ]
                      .filter(Boolean)
                      .map((value) => (
                        <option key={value} value={value} />
                      ))}
                  </datalist>
                </label>
                <label className="text-xs">
                  Operation
                  <select
                    aria-label="Library operation"
                    className={inputClass}
                    value={operation}
                    onChange={(event) => {
                      const type = CUTTING_OPERATIONS.find((key) => key === event.target.value);
                      if (type) setOperation(type);
                    }}
                  >
                    {CUTTING_OPERATIONS.map((type) => (
                      <option key={type} value={type}>
                        {BLOCK_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-xs text-tc-fg4">
                {recommendation.source === 'shop'
                  ? 'Using a saved shop override.'
                  : 'Using material defaults.'}{' '}
                CSS is used in G96; fixed RPM is used in G97. Threading and tapping keep their
                synchronized pitch.
              </p>
              <CuttingDataEditor
                key={JSON.stringify([
                  materialId,
                  normalizeGrade(grade),
                  operation,
                  recommendation,
                  units,
                ])}
                initial={recommendation}
                onSave={saveOverride}
              />
              <h3 className="text-xs font-semibold">
                Saved overrides ({shopSettings.cuttingData.length})
              </h3>
              {shopSettings.cuttingData.map((row) => (
                <div
                  key={JSON.stringify([row.materialId, row.grade, row.operation])}
                  className="flex items-center justify-between gap-3 border-t border-tc-b2 pt-2 text-xs"
                >
                  <span>
                    {WORK_MATERIALS.find((item) => item.id === row.materialId)?.name} · {row.grade}{' '}
                    · {BLOCK_TYPE_LABELS[row.operation]}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => {
                        setMaterialId(row.materialId);
                        setGrade(row.grade);
                        setOperation(row.operation);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() =>
                        run(() => {
                          saveShopSettings({
                            ...shopSettings,
                            cuttingData: shopSettings.cuttingData.filter((item) => item !== row),
                          });
                        })
                      }
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </>
          ) : shopSettingsTab === 'CALIBRATION' ? (
            <>
              <p className="text-xs text-tc-fg4">
                Record the actual machine cycle time for this complete CAM program, including the
                same start and end. The per-post factor is total actual time divided by total
                uncalibrated estimated time across recorded runs. It adjusts estimates only, not
                feeds, G-code or simulation playback.
              </p>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <span>Post: {postConfig.name || postConfig.dialect}</span>
                <span>Recorded runs: {calibration?.samples ?? 0}</span>
                <span>Raw full-program estimate: {rawSeconds.toFixed(1)} s</span>
                <span>Correction factor: {factor.toFixed(3)}x</span>
                <span>Calibrated estimate: {(rawSeconds * factor).toFixed(1)} s</span>
              </div>
              {!canCalibrate && (
                <p className="text-xs text-tc-amber">
                  Return to CAM, turn off Up to selected, and generate a non-empty program before
                  recording a run.
                </p>
              )}
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  run(() => {
                    if (!canCalibrate)
                      throw new Error('Record a complete, non-empty CAM program only.');
                    saveShopSettings(
                      recordCycleTime(shopSettings, postConfig, rawSeconds, Number(actual))
                    );
                    setActual('');
                    showNotification(
                      'Recorded actual cycle time and updated this post calibration.'
                    );
                  });
                }}
                className="flex items-end gap-3"
              >
                <label className="text-xs">
                  Actual machine cycle time (seconds)
                  <input
                    aria-label="Actual machine cycle time"
                    className={inputClass}
                    type="number"
                    required
                    min="0.000001"
                    step="any"
                    value={actual}
                    onChange={(event) => setActual(event.target.value)}
                  />
                </label>
                <button
                  type="submit"
                  disabled={!canCalibrate}
                  className={`${buttonClass} disabled:opacity-40`}
                >
                  Record run
                </button>
                <button
                  type="button"
                  disabled={!calibration}
                  className={`${buttonClass} disabled:opacity-40`}
                  onClick={() =>
                    run(() =>
                      saveShopSettings({
                        ...shopSettings,
                        calibrations: shopSettings.calibrations.filter(
                          (row) => row.postKey !== calibrationPostKey(postConfig)
                        ),
                      })
                    )
                  }
                >
                  Reset this post
                </button>
              </form>
              <p className="text-xs text-tc-fg4">
                Calibration is shared by projects using this post. Use a separate post for each
                machine needing its own factor.
              </p>
            </>
          ) : (
            <>
              <p className="text-xs text-tc-fg4">
                Save a shop machine snapshot with its postprocessor, spindle limits, installed tool
                stations and optional serial connection. Selecting it in the New Part Wizard copies
                these settings into that project; later profile edits do not change saved jobs.
              </p>
              <form
                className="grid grid-cols-2 gap-3 items-end"
                onSubmit={(event) => {
                  event.preventDefault();
                  run(() => {
                    const name = machineProfileName.trim();
                    if (!name) throw new Error('Enter a name for this machine profile.');
                    if (
                      shopSettings.machineProfiles.some(
                        (profile) => profile.name.toLowerCase() === name.toLowerCase()
                      )
                    ) {
                      throw new Error('A shop machine with that name already exists.');
                    }
                    const dncMachine = dncMachines.find((machine) => machine.id === machineProfileDncId);
                    const profile: ShopMachineProfile = {
                      id: `machine_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
                      name,
                      machineName: stock.machineName,
                      ...(stock.spindlePowerKw ? { spindlePowerKw: stock.spindlePowerKw } : {}),
                      maxSpindleRpm: stock.maxSpindleRpm,
                      postConfig: structuredClone(postConfig),
                      tools: structuredClone(tools),
                      ...(dncMachine ? { dncMachine: structuredClone(dncMachine) } : {}),
                    };
                    saveShopSettings({
                      ...shopSettings,
                      machineProfiles: [...shopSettings.machineProfiles, profile],
                    });
                    setMachineProfileName(`${stock.machineName} profile`);
                    showNotification(`Saved shop machine "${name}".`);
                  });
                }}
              >
                <label className="text-xs">
                  Profile name
                  <input
                    className={inputClass}
                    aria-label="Shop machine profile name"
                    maxLength={80}
                    required
                    value={machineProfileName}
                    onChange={(event) => setMachineProfileName(event.target.value)}
                  />
                </label>
                <label className="text-xs">
                  Serial connection to include
                  <select
                    className={inputClass}
                    aria-label="Shop machine serial connection"
                    value={machineProfileDncId}
                    onChange={(event) => setMachineProfileDncId(event.target.value)}
                  >
                    <option value="">None — configure later</option>
                    {dncMachines.map((machine) => (
                      <option key={machine.id} value={machine.id}>
                        {machine.name} · {machine.portPath || 'No port selected'}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className={`${buttonClass} col-span-2 justify-self-start`}>
                  Save current setup as shop machine
                </button>
              </form>
              <h3 className="text-xs font-semibold">
                Saved shop machines ({shopSettings.machineProfiles.length})
              </h3>
              {shopSettings.machineProfiles.length === 0 ? (
                <p className="text-xs text-tc-fg5">
                  No machine profiles yet. Save the current project setup above to reuse it in the
                  wizard.
                </p>
              ) : (
                <div className="space-y-2">
                  {shopSettings.machineProfiles.map((profile) => (
                    <div
                      key={profile.id}
                      className="flex items-center justify-between gap-3 border-t border-tc-b2 pt-2"
                    >
                      <div className="min-w-0 text-xs">
                        <div className="font-semibold text-tc-fg1">{profile.name}</div>
                        <div className="text-tc-fg4">
                          {profile.machineName} · {profile.postConfig.name || profile.postConfig.dialect}
                          {' · '}max {profile.maxSpindleRpm} RPM
                          {profile.spindlePowerKw ? ` · ${profile.spindlePowerKw} kW` : ''}
                          {' · '}{profile.tools.length} tools / stations
                          {profile.dncMachine ? ` · DNC ${profile.dncMachine.name}` : ' · no DNC profile'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={buttonClass}
                        onClick={() =>
                          run(() => {
                            saveShopSettings({
                              ...shopSettings,
                              machineProfiles: shopSettings.machineProfiles.filter(
                                (item) => item.id !== profile.id
                              ),
                            });
                          })
                        }
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          <p className="text-xs text-tc-fg5">
            Shop settings are saved on this workstation, independently of .atp projects and undo
            history. Verify cutting data and prove out programs on the machine.
          </p>
        </div>
      </div>
    </div>
  );
}
