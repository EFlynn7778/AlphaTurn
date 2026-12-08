import { CamOperation } from '../../../types/cam';
import { useWorkbench } from '../../WorkbenchContext';

/** M-code / operator note block. */
interface MachineFunctionSectionProps {
  op: CamOperation;
}

export function MachineFunctionSection({ op }: MachineFunctionSectionProps) {
  const { updateOp } = useWorkbench();
  return (
    <>
      {op.type === 'MACHINE_FN' && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            Machine Function Block
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Action Type
            </label>
            <select
              value={op.machineFn || 'OPTIONAL_STOP'}
              onChange={(e) =>
                updateOp(op.id, {
                  machineFn: e.target.value as CamOperation['machineFn'],
                })
              }
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
            >
              <option value="OPTIONAL_STOP">M01 — Optional Stop</option>
              <option value="PROGRAM_STOP">M00 — Mandatory Program Stop</option>
              <option value="SPINDLE_STOP">M05 — Spindle Stop</option>
              <option value="COOLANT_OFF">M09 — Coolant Off</option>
              <option value="NOTE">Operator Comment Only</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Operator Message / Comment
            </label>
            <input
              type="text"
              value={op.operatorNote || ''}
              onChange={(e) => updateOp(op.id, { operatorNote: e.target.value })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
            />
          </div>
        </div>
      )}
    </>
  );
}
