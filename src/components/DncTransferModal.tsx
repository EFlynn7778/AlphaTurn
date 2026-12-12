import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cable, FolderOpen, Plus, RefreshCw, Send, Square, Trash2, X } from 'lucide-react';
import type { DncMachineProfile } from '../types/cam';
import type { DncSerialPortInfo, DncTransferProgress } from '../types/desktop';
import { dncProgramLineCount, readDncProgramFile, type DncProgramFile } from '../utils/dnc';

interface DncTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  machines: DncMachineProfile[];
  onChangeMachines: (machines: DncMachineProfile[]) => void;
  ports: DncSerialPortInfo[];
  portsLoading: boolean;
  onRefreshPorts: () => void;
  desktopAvailable: boolean;
  transferProgress: DncTransferProgress | null;
  transferError: string | null;
  transferActive: boolean;
  onStartTransfer: (machine: DncMachineProfile, file?: DncProgramFile) => void;
  onCancelTransfer: () => void;
  programLineCount: number;
  canSend: boolean;
  backplotActive: boolean;
}

const makeMachine = (index: number): DncMachineProfile => ({
  id: `dnc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
  name: `Machine ${index + 1}`,
  portPath: '',
  baudRate: 9600,
  dataBits: 7,
  parity: 'even',
  stopBits: 2,
  flowControl: 'XON_XOFF',
  xany: false,
  dtr: true,
  rts: true,
  lineEnding: 'CR',
  transferMode: 'LINE_BY_LINE',
  characterDelayMs: 0,
  lineDelayMs: 0,
});

const fieldClass =
  'w-full px-2 py-1.5 rounded-xs border border-tc-b3 bg-tc-s2 text-xs text-tc-fg1 focus:outline-none focus:border-tc-amber';
const labelClass = 'block mb-1 text-[10px] font-mono uppercase tracking-wide text-tc-fg5';

export function DncTransferModal({
  isOpen,
  onClose,
  machines,
  onChangeMachines,
  ports,
  portsLoading,
  onRefreshPorts,
  desktopAvailable,
  transferProgress,
  transferError,
  transferActive,
  onStartTransfer,
  onCancelTransfer,
  programLineCount,
  canSend,
  backplotActive,
}: DncTransferModalProps) {
  const [selectedId, setSelectedId] = useState<string | null>(machines[0]?.id ?? null);
  const selectedMachine = machines.find((machine) => machine.id === selectedId) ?? null;
  const [baudRateDraft, setBaudRateDraft] = useState(
    selectedMachine ? String(selectedMachine.baudRate) : ''
  );
  const [programSource, setProgramSource] = useState<'PROJECT' | 'FILE'>('PROJECT');
  const [programFile, setProgramFile] = useState<DncProgramFile | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileLineCount = useMemo(
    () => (programFile ? dncProgramLineCount(programFile.program) : 0),
    [programFile]
  );
  const sourceCanSend = programSource === 'PROJECT' ? canSend : programFile !== null;
  const sourceLineCount = programSource === 'PROJECT' ? programLineCount : fileLineCount;
  const progressPercent = useMemo(() => {
    if (!transferProgress || transferProgress.totalLines === 0) return 0;
    return Math.min(
      100,
      Math.round((transferProgress.sentLines / transferProgress.totalLines) * 100)
    );
  }, [transferProgress]);

  useEffect(() => {
    if (selectedId && !machines.some((machine) => machine.id === selectedId)) {
      setSelectedId(machines[0]?.id ?? null);
    }
  }, [machines, selectedId]);

  useEffect(() => {
    setBaudRateDraft(selectedMachine ? String(selectedMachine.baudRate) : '');
  }, [selectedMachine?.id, selectedMachine?.baudRate]);

  if (!isOpen) return null;

  const updateSelected = (patch: Partial<DncMachineProfile>) => {
    if (!selectedMachine) return;
    onChangeMachines(
      machines.map((machine) =>
        machine.id === selectedMachine.id ? { ...machine, ...patch } : machine
      )
    );
  };

  const addMachine = () => {
    const machine = makeMachine(machines.length);
    onChangeMachines([...machines, machine]);
    setSelectedId(machine.id);
  };

  const removeMachine = () => {
    if (!selectedMachine || transferActive) return;
    const remaining = machines.filter((machine) => machine.id !== selectedMachine.id);
    onChangeMachines(remaining);
    setSelectedId(remaining[0]?.id ?? null);
  };

  const loadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFileLoading(true);
    setFileError(null);
    setProgramFile(null);
    try {
      setProgramFile(await readDncProgramFile(file));
    } catch (error) {
      setFileError(
        `Could not load "${file.name}": ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      setFileLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-sm border border-tc-b3 bg-tc-s1 shadow-2xl">
        <div className="flex items-center justify-between border-b border-tc-b2 bg-tc-s4 px-4 py-3">
          <div className="flex items-center gap-2">
            <Cable className="h-4 w-4 text-tc-sky" />
            <div>
              <h2 className="text-sm font-semibold text-tc-fg1">Serial DNC</h2>
              <p className="text-[11px] text-tc-fg5">
                Machine profiles and serial transfer settings are saved with this project.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={transferActive}
            className="rounded-xs p-1 text-tc-fg4 hover:bg-tc-s6 hover:text-tc-fg1 disabled:opacity-40"
            aria-label="Close DNC settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[220px_1fr]">
          <aside className="flex min-h-0 flex-col border-b border-tc-b2 bg-tc-s3 md:border-b-0 md:border-r">
            <div className="flex items-center justify-between border-b border-tc-b2 px-3 py-2">
              <span className="text-[11px] font-mono uppercase tracking-wide text-tc-fg4">
                Machines ({machines.length})
              </span>
              <button
                type="button"
                onClick={addMachine}
                disabled={transferActive}
                className="flex items-center gap-1 rounded-xs border border-tc-b3 bg-tc-s5 px-2 py-1 text-[11px] text-tc-fg2 hover:bg-tc-s7 disabled:opacity-40"
              >
                <Plus className="h-3 w-3" /> Add
              </button>
            </div>
            <div className="max-h-40 flex-1 overflow-y-auto p-2 md:max-h-none">
              {machines.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-tc-fg5">
                  No machines saved in this project.
                </p>
              ) : (
                <div className="space-y-1">
                  {machines.map((machine) => (
                    <button
                      key={machine.id}
                      type="button"
                      onClick={() => setSelectedId(machine.id)}
                      className={`w-full rounded-xs border px-2.5 py-2 text-left ${
                        machine.id === selectedId
                          ? 'border-tc-amber/60 bg-tc-s5 text-tc-fg1'
                          : 'border-transparent text-tc-fg3 hover:bg-tc-s4'
                      }`}
                    >
                      <span className="block truncate text-xs font-medium">
                        {machine.name || 'Unnamed machine'}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[10px] text-tc-fg5">
                        {machine.portPath || 'No port selected'} · {machine.baudRate} baud
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>

          <main className="min-h-0 overflow-y-auto p-4">
            {!desktopAvailable && (
              <div className="mb-4 rounded-xs border border-tc-amber/40 bg-tc-amber/10 px-3 py-2 text-xs text-tc-amber">
                Serial ports are available from the installed desktop app. You can edit profiles
                here, but connecting and sending require Electron.
              </div>
            )}

            <div className="mb-4 rounded-xs border border-tc-b2 bg-tc-s3 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-[180px] flex-1">
                  <span className={labelClass}>Program source</span>
                  <select
                    className={fieldClass}
                    value={programSource}
                    disabled={transferActive || fileLoading}
                    onChange={(event) =>
                      setProgramSource(event.target.value === 'FILE' ? 'FILE' : 'PROJECT')
                    }
                  >
                    <option value="PROJECT">{backplotActive ? 'Active edited/imported NC' : 'Current AlphaTurn program'}</option>
                    <option value="FILE">File from disk</option>
                  </select>
                </label>
                {programSource === 'FILE' && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      disabled={transferActive || fileLoading}
                      onChange={(event) => void loadFile(event)}
                      aria-label="Select an NC program file"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={transferActive || fileLoading}
                      className="flex h-[31px] items-center gap-1.5 rounded-xs border border-tc-b3 bg-tc-s5 px-2.5 text-[11px] text-tc-fg3 hover:bg-tc-s7 disabled:opacity-40"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      {fileLoading ? 'Loading file...' : 'Choose NC file...'}
                    </button>
                  </>
                )}
              </div>
              {programSource === 'PROJECT' ? (
                <p className="mt-2 text-[11px] text-tc-fg4">
                  {programLineCount} {backplotActive ? 'active NC' : 'generated NC'} lines
                </p>
              ) : (
                <>
                  <p className="mt-2 break-all text-xs text-tc-fg2">
                    {programFile
                      ? `${programFile.fileName} - ${fileLineCount} lines`
                      : 'Choose an existing text NC program. Any file extension is supported.'}
                  </p>
                  {programFile && (
                    <label className="mt-2 block">
                      <span className={labelClass}>File preview (first 20 lines)</span>
                      <textarea
                        readOnly
                        value={programFile.program
                          .slice(0, 4000)
                          .split(/\r\n|\n|\r/)
                          .slice(0, 20)
                          .join('\n')}
                        rows={5}
                        spellCheck={false}
                        className={`${fieldClass} font-mono`}
                      />
                    </label>
                  )}
                  <p className="mt-2 text-[11px] text-tc-amber">
                    External files are not checked by AlphaTurn CAM. Review the program and verify
                    it is suitable for the target machine before sending. The selected line endings
                    and pacing still apply.
                  </p>
                  {fileError && (
                    <div
                      role="alert"
                      className="tc-status-danger mt-2 rounded-xs px-3 py-2 text-xs"
                    >
                      {fileError}
                    </div>
                  )}
                </>
              )}
            </div>

            {!selectedMachine ? (
              <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 text-center">
                <Cable className="h-8 w-8 text-tc-fg6" />
                <p className="max-w-sm text-xs text-tc-fg4">
                  Add a machine profile to configure its COM port, serial format, flow control, and
                  DNC pacing.
                </p>
              </div>
            ) : (
              <>
                <div className="mb-4 flex flex-wrap items-end gap-2">
                  <label className="min-w-[180px] flex-1">
                    <span className={labelClass}>Machine name</span>
                    <input
                      className={fieldClass}
                      value={selectedMachine.name}
                      maxLength={80}
                      onChange={(event) => updateSelected({ name: event.target.value })}
                    />
                  </label>
                  <label className="min-w-[150px]">
                    <span className={labelClass}>Serial port</span>
                    <select
                      className={fieldClass}
                      value={selectedMachine.portPath}
                      onChange={(event) => updateSelected({ portPath: event.target.value })}
                    >
                      <option value="">Select a port</option>
                      {selectedMachine.portPath &&
                        !ports.some((port) => port.path === selectedMachine.portPath) && (
                          <option value={selectedMachine.portPath}>
                            {selectedMachine.portPath} (not currently detected)
                          </option>
                        )}
                      {ports.map((port) => (
                        <option key={port.path} value={port.path}>
                          {port.path}
                          {port.manufacturer ? ` — ${port.manufacturer}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={onRefreshPorts}
                    disabled={!desktopAvailable || portsLoading || transferActive}
                    className="flex h-[31px] items-center gap-1.5 rounded-xs border border-tc-b3 bg-tc-s5 px-2.5 text-[11px] text-tc-fg3 hover:bg-tc-s7 disabled:opacity-40"
                    title="Rescan connected serial ports"
                  >
                    <RefreshCw className={`h-3 w-3 ${portsLoading ? 'animate-spin' : ''}`} />
                    Scan ports
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <label>
                    <span className={labelClass}>Baud rate</span>
                    <input
                      className={fieldClass}
                      type="number"
                      min={50}
                      max={4000000}
                      step={50}
                      value={baudRateDraft}
                      onChange={(event) => setBaudRateDraft(event.target.value)}
                      onBlur={() => {
                        const baudRate = Number(baudRateDraft);
                        if (Number.isInteger(baudRate) && baudRate >= 50 && baudRate <= 4000000) {
                          updateSelected({ baudRate });
                        } else {
                          setBaudRateDraft(String(selectedMachine.baudRate));
                        }
                      }}
                    />
                  </label>
                  <label>
                    <span className={labelClass}>Data bits</span>
                    <select
                      className={fieldClass}
                      value={selectedMachine.dataBits}
                      onChange={(event) =>
                        updateSelected({ dataBits: Number(event.target.value) as 5 | 6 | 7 | 8 })
                      }
                    >
                      {[5, 6, 7, 8].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className={labelClass}>Parity</span>
                    <select
                      className={fieldClass}
                      value={selectedMachine.parity}
                      onChange={(event) =>
                        updateSelected({
                          parity: event.target.value as DncMachineProfile['parity'],
                        })
                      }
                    >
                      {['none', 'even', 'odd', 'mark', 'space'].map((value) => (
                        <option key={value} value={value}>
                          {value.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className={labelClass}>Stop bits</span>
                    <select
                      className={fieldClass}
                      value={selectedMachine.stopBits}
                      onChange={(event) =>
                        updateSelected({
                          stopBits: Number(event.target.value) as 1 | 1.5 | 2,
                        })
                      }
                    >
                      {[1, 1.5, 2].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="col-span-2 lg:col-span-2">
                    <span className={labelClass}>Flow control</span>
                    <select
                      className={fieldClass}
                      value={selectedMachine.flowControl}
                      onChange={(event) =>
                        updateSelected({
                          flowControl: event.target.value as DncMachineProfile['flowControl'],
                        })
                      }
                    >
                      <option value="NONE">None</option>
                      <option value="XON_XOFF">Software (XON/XOFF)</option>
                      <option value="RTS_CTS">Hardware (RTS/CTS)</option>
                    </select>
                  </label>
                  <label>
                    <span className={labelClass}>Line ending</span>
                    <select
                      className={fieldClass}
                      value={selectedMachine.lineEnding}
                      onChange={(event) =>
                        updateSelected({
                          lineEnding: event.target.value as DncMachineProfile['lineEnding'],
                        })
                      }
                    >
                      <option value="CR">CR</option>
                      <option value="LF">LF</option>
                      <option value="CRLF">CRLF</option>
                    </select>
                  </label>
                  <label>
                    <span className={labelClass}>Transfer mode</span>
                    <select
                      className={fieldClass}
                      value={selectedMachine.transferMode}
                      onChange={(event) =>
                        updateSelected({
                          transferMode: event.target.value as DncMachineProfile['transferMode'],
                        })
                      }
                    >
                      <option value="STREAM">Continuous stream</option>
                      <option value="LINE_BY_LINE">Line by line</option>
                    </select>
                  </label>
                  <label>
                    <span className={labelClass}>Character delay (ms)</span>
                    <input
                      className={fieldClass}
                      type="number"
                      min={0}
                      max={10000}
                      step={1}
                      value={selectedMachine.characterDelayMs}
                      onChange={(event) =>
                        updateSelected({
                          characterDelayMs: Math.max(
                            0,
                            Math.min(10000, Math.round(Number(event.target.value) || 0))
                          ),
                        })
                      }
                    />
                  </label>
                  <label>
                    <span className={labelClass}>Line delay (ms)</span>
                    <input
                      className={fieldClass}
                      type="number"
                      min={0}
                      max={10000}
                      step={1}
                      value={selectedMachine.lineDelayMs}
                      onChange={(event) =>
                        updateSelected({
                          lineDelayMs: Math.max(
                            0,
                            Math.min(10000, Math.round(Number(event.target.value) || 0))
                          ),
                        })
                      }
                    />
                  </label>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-tc-b2 pt-3">
                  <label className="flex items-center gap-2 text-xs text-tc-fg3">
                    <input
                      type="checkbox"
                      checked={selectedMachine.xany}
                      onChange={(event) => updateSelected({ xany: event.target.checked })}
                      disabled={selectedMachine.flowControl !== 'XON_XOFF'}
                      className="accent-[#f59e0b] disabled:opacity-40"
                    />
                    XANY (any character resumes)
                  </label>
                  <label className="flex items-center gap-2 text-xs text-tc-fg3">
                    <input
                      type="checkbox"
                      checked={selectedMachine.dtr}
                      onChange={(event) => updateSelected({ dtr: event.target.checked })}
                      className="accent-[#f59e0b]"
                    />
                    DTR asserted
                  </label>
                  <label className="flex items-center gap-2 text-xs text-tc-fg3">
                    <input
                      type="checkbox"
                      checked={selectedMachine.rts}
                      onChange={(event) => updateSelected({ rts: event.target.checked })}
                      disabled={selectedMachine.flowControl === 'RTS_CTS'}
                      className="accent-[#f59e0b] disabled:opacity-40"
                    />
                    RTS asserted
                  </label>
                  <span className="text-[10px] text-tc-fg5">
                    With RTS/CTS selected, RTS is controlled by hardware flow control.
                  </span>
                </div>

                {transferProgress && (
                  <div className="mt-4 rounded-xs border border-tc-b2 bg-tc-s3 p-3">
                    <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-tc-fg2">
                        {transferProgress.status === 'CONNECTING'
                          ? 'Opening serial port…'
                          : transferProgress.status === 'COMPLETED'
                            ? 'Transfer complete'
                            : transferProgress.status === 'CANCELED'
                              ? 'Transfer canceled'
                              : `Sending ${transferProgress.sentLines} / ${transferProgress.totalLines} lines`}
                      </span>
                      <span className="font-mono tabular-nums text-tc-fg4">{progressPercent}%</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-tc-s6">
                      <div
                        className="h-full bg-tc-sky transition-[width]"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>
                )}

                {transferError && (
                  <div className="tc-status-danger mt-3 rounded-xs px-3 py-2 text-xs">
                    {transferError}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-tc-b2 pt-3">
                  <button
                    type="button"
                    onClick={removeMachine}
                    disabled={transferActive}
                    className="flex items-center gap-1.5 rounded-xs border border-tc-b3 px-2.5 py-1.5 text-xs text-tc-fg4 hover:bg-tc-s5 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove machine
                  </button>
                  {transferActive ? (
                    <button
                      type="button"
                      onClick={onCancelTransfer}
                      className="tc-status-danger flex items-center gap-1.5 rounded-xs px-3 py-1.5 text-xs font-semibold hover:brightness-95"
                    >
                      <Square className="h-3.5 w-3.5" /> Stop transfer
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onStartTransfer(
                          selectedMachine,
                          programSource === 'FILE' && programFile ? programFile : undefined
                        )
                      }
                      disabled={
                        !desktopAvailable ||
                        !sourceCanSend ||
                        fileLoading ||
                        !selectedMachine.portPath ||
                        sourceLineCount === 0
                      }
                      className="flex items-center gap-1.5 rounded-xs bg-tc-sky px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                      title={
                        !sourceCanSend
                          ? programSource === 'FILE'
                            ? 'Choose an NC file before sending'
                            : 'Resolve program errors before sending'
                          : `Send ${sourceLineCount} ${programSource === 'FILE' ? 'file' : backplotActive ? 'active NC' : 'generated NC'} lines`
                      }
                    >
                      <Send className="h-3.5 w-3.5" /> Send NC Program
                    </button>
                  )}
                </div>
                {programSource === 'PROJECT' && !canSend && (
                  <p className="tc-status-danger mt-2 inline-flex rounded-xs px-2 py-1 text-right text-[11px]">
                    Resolve program errors, turret conflicts, or unsupported backplot features before sending.
                  </p>
                )}
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
