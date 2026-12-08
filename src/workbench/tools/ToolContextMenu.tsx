import { IsoTool } from '../../types/cam';
import { useWorkbench } from '../WorkbenchContext';

/** Right-click menu for a tool library row. */
export function ToolContextMenu() {
  const {
    flowSelection,
    ops,
    selectedToolId,
    setSelectedToolId,
    setToolContextMenu,
    setToolholderEditorToolId,
    setTools,
    showNotification,
    toolContextMenu,
    tools,
    updateOp,
  } = useWorkbench();
  if (!toolContextMenu) return null;

  const ctxTool = tools.find((t) => t.id === toolContextMenu.toolId);
  if (!ctxTool) return null;
  const selectedOpObj =
    flowSelection.kind === 'BLOCK' ? ops.find((o) => o.id === flowSelection.opId) || null : null;
  return (
    <div
      style={{
        left: `${Math.min(window.innerWidth - 224, toolContextMenu.x)}px`,
        top: `${Math.min(window.innerHeight - 190, toolContextMenu.y)}px`,
      }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-56 bg-tc-s3 border border-tc-b3 rounded-sm shadow-2xl py-1 text-xs font-mono"
    >
      <div className="px-3 py-1 border-b border-tc-b1 text-[10px] text-tc-fg5 truncate tabular-nums">
        T{String(ctxTool.station).padStart(2, '0')} · {ctxTool.name}
      </div>
      {selectedOpObj && (
        <button
          type="button"
          onClick={() => {
            updateOp(selectedOpObj.id, { toolId: ctxTool.id });
            showNotification(
              `Assigned T${String(ctxTool.station).padStart(2, '0')} to ${selectedOpObj.name}`
            );
            setToolContextMenu(null);
          }}
          className="w-full text-left px-3 py-1.5 text-tc-amber hover:bg-tc-s6b cursor-pointer truncate"
        >
          Assign to &ldquo;{selectedOpObj.name}&rdquo;
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setToolholderEditorToolId(ctxTool.id);
          setToolContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-tc-sky hover:bg-tc-s6b cursor-pointer whitespace-nowrap"
      >
        Edit Tool &amp; Holder Geometry
      </button>
      <button
        type="button"
        onClick={() => {
          const nextStation = tools.reduce((m, t) => Math.max(m, t.station), 0) + 1;
          const cloned: IsoTool = {
            ...ctxTool,
            id: `t_${Date.now().toString().slice(-4)}`,
            station: nextStation,
            name: `${ctxTool.name} (Copy)`,
          };
          setTools((prev) => [...prev, cloned]);
          setSelectedToolId(cloned.id);
          showNotification(`Duplicated tool to Station T${String(nextStation).padStart(2, '0')}`);
          setToolContextMenu(null);
        }}
        className="w-full text-left px-3 py-1.5 text-tc-fg2 hover:bg-tc-s6b cursor-pointer whitespace-nowrap"
      >
        Duplicate to Next Station
      </button>
      {tools.length > 1 && (
        <>
          <div className="my-1 border-t border-tc-b2" />
          <button
            type="button"
            onClick={() => {
              const next = tools.filter((t) => t.id !== ctxTool.id);
              setTools(next);
              if (selectedToolId === ctxTool.id) {
                setSelectedToolId(next[0].id);
              }
              setToolContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/12 dark:bg-red-950/50 cursor-pointer whitespace-nowrap"
          >
            Delete Tool
          </button>
        </>
      )}
    </div>
  );
}
