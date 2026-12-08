import { useWorkbench } from '../WorkbenchContext';

/** Right-click menu for a program block. */
export function FlowContextMenu() {
  const {
    flowContextMenu,
    handleDeleteSelectedBlock,
    handleDuplicateSelectedBlock,
    handleJumpToOpGcode,
    ops,
    pushOpsHistory,
    setFlowContextMenu,
    setOps,
    updateOp,
  } = useWorkbench();
  if (!flowContextMenu) return null;

  const ctxIdx = ops.findIndex((o) => o.id === flowContextMenu.opId);
  const ctxOp = ops[ctxIdx];
  if (!ctxOp) return null;
  return (
    <div
      style={{
        left: `${Math.min(window.innerWidth - 200, flowContextMenu.x)}px`,
        top: `${Math.min(window.innerHeight - 210, flowContextMenu.y)}px`,
      }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-48 bg-tc-s3 border border-tc-b3 rounded-sm shadow-2xl py-1 text-xs font-mono"
    >
      <button
        type="button"
        onClick={() => {
          updateOp(ctxOp.id, { enabled: !ctxOp.enabled });
          setFlowContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-tc-fg2 hover:bg-tc-s6b cursor-pointer"
      >
        {ctxOp.enabled ? 'Suppress Block' : 'Enable Block'}
      </button>
      <button
        type="button"
        onClick={() => {
          handleJumpToOpGcode(ctxOp.id);
          setFlowContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-tc-sky hover:bg-tc-s6b cursor-pointer"
      >
        Jump to G-Code N-Block
      </button>
      <button
        type="button"
        onClick={() => {
          handleDuplicateSelectedBlock();
          setFlowContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-tc-fg2 hover:bg-tc-s6b cursor-pointer"
      >
        Duplicate Block
      </button>
      <div className="my-1 border-t border-tc-b2" />
      <button
        type="button"
        disabled={ctxIdx === 0}
        onClick={() => {
          pushOpsHistory(ops);
          const next = [...ops];
          const [moved] = next.splice(ctxIdx, 1);
          next.unshift(moved);
          setOps(next);
          setFlowContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-tc-fg3 hover:bg-tc-s6b disabled:opacity-35 cursor-pointer"
      >
        Move to Top
      </button>
      <button
        type="button"
        disabled={ctxIdx === ops.length - 1}
        onClick={() => {
          pushOpsHistory(ops);
          const next = [...ops];
          const [moved] = next.splice(ctxIdx, 1);
          next.push(moved);
          setOps(next);
          setFlowContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-tc-fg3 hover:bg-tc-s6b disabled:opacity-35 cursor-pointer"
      >
        Move to Bottom
      </button>
      <div className="my-1 border-t border-tc-b2" />
      <button
        type="button"
        onClick={() => {
          handleDeleteSelectedBlock();
          setFlowContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/12 dark:bg-red-950/50 cursor-pointer"
      >
        Delete Block
      </button>
    </div>
  );
}
