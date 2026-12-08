import { PanelRightClose } from 'lucide-react';
import { useWorkbench } from '../WorkbenchContext';
import { SetupInspector } from './SetupInspector';
import { ContourInspector } from './ContourInspector';
import { OperationInspector } from './OperationInspector';

/** Right column inspector for the selected setup, contour or block. */
export function InspectorPanel() {
  const {
    activeResizeTarget,
    flowSelection,
    rightCollapsed,
    rightPanelWidth,
    setRightCollapsed,
    setRightPanelWidth,
    startSplitterDrag,
  } = useWorkbench();
  return (
    <>
      {!rightCollapsed && (
        <>
          <div
            onPointerDown={(e) => startSplitterDrag(e, 'RIGHT', e.clientX, rightPanelWidth)}
            onDoubleClick={() => setRightPanelWidth(390)}
            title="Drag to resize Context Inspector sidebar (double-click to reset)"
            className={`relative z-20 w-1 shrink-0 cursor-col-resize select-none transition-colors after:content-[''] after:absolute after:-inset-x-1.5 after:inset-y-0 ${
              activeResizeTarget === 'RIGHT' ? 'bg-[#f59e0b]' : 'bg-tc-s7 hover:bg-[#f59e0b]'
            }`}
          />
          <aside
            style={{ width: `${rightPanelWidth}px` }}
            className="shrink-0 bg-tc-s4 flex flex-col overflow-hidden"
          >
            <div className="h-7 shrink-0 px-3 border-b border-tc-b1 bg-tc-s2 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-tc-fg5">
              <span>Inspector Parameters</span>
              <button
                type="button"
                onClick={() => setRightCollapsed(true)}
                className="p-0.5 text-tc-fg5 hover:text-tc-fg1 cursor-pointer"
                title="Collapse Inspector Sidebar"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
              </button>
            </div>
            {flowSelection.kind === 'SETUP' ? (
              /* SETUP FORM (Material, Raw Part, Workholding & Jaw Anchor, Machine Limits) */
              <SetupInspector />
            ) : flowSelection.kind === 'CONTOUR_OD' || flowSelection.kind === 'CONTOUR_ID' ? (
              /* CONTOUR PANEL IN FLOW RIGHT INSPECTOR */
              <ContourInspector />
            ) : (
              /* CONTEXT-SENSITIVE BLOCK EDITOR FORM */
              <OperationInspector />
            )}
          </aside>
        </>
      )}
    </>
  );
}
