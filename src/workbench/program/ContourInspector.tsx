import { ProfileCanvas2D } from '../../components/ProfileCanvas2D';
import { NumericInput } from '../../components/NumericInput';
import { useWorkbench } from '../WorkbenchContext';

/** Contour inspector: contour name, health and profile points. */
export function ContourInspector() {
  const {
    displayedSegments,
    flowSelection,
    idContourName,
    idProfile,
    lenScale,
    odContourName,
    odProfile,
    setIdContourName,
    setIdProfile,
    setOdContourName,
    setOdProfile,
    setSketchTargetSide,
    setWorkspaceTab,
    stock,
    uLen,
    units,
  } = useWorkbench();
  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4">
      <div className="border-b border-tc-b2 pb-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-tc-pink">
            {flowSelection.kind === 'CONTOUR_OD'
              ? 'Contour — Outside (OD)'
              : 'Contour — Inside Bore (ID)'}
          </h2>
          <span className="text-[11px] font-mono text-tc-fg5">
            {(flowSelection.kind === 'CONTOUR_OD' ? odProfile : idProfile).length} vertices
          </span>
        </div>

        {/* Contour Name field */}
        <div className="grid grid-cols-12 items-center gap-2">
          <label className="col-span-3 text-xs text-tc-fg4">Name</label>
          <input
            type="text"
            value={flowSelection.kind === 'CONTOUR_OD' ? odContourName : idContourName}
            onChange={(e) => {
              if (flowSelection.kind === 'CONTOUR_OD') {
                setOdContourName(e.target.value);
              } else {
                setIdContourName(e.target.value);
              }
            }}
            className="col-span-9 bg-tc-s5 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs text-tc-fg1"
          />
        </div>

        <div className="pt-1">
          <button
            type="button"
            onClick={() => {
              setSketchTargetSide(flowSelection.kind === 'CONTOUR_ID' ? 'ID' : 'OD');
              setWorkspaceTab('CONTOURS');
            }}
            className="w-full py-2 px-3 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] rounded-sm text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-2"
          >
            <span>Sketch editor...</span>
          </button>
        </div>

        {/* Plain-words contour health message */}
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm px-2.5 py-2 text-xs">
          {(flowSelection.kind === 'CONTOUR_OD' ? odProfile : idProfile).length >= 2 ? (
            <span className="text-tc-emerald font-medium">The contour is valid.</span>
          ) : (
            <span className="text-tc-amber">
              Nothing drawn yet — click &ldquo;Sketch editor...&rdquo; to draw the part shape.
            </span>
          )}
        </div>
      </div>

      <ProfileCanvas2D
        stock={stock}
        odProfile={odProfile}
        idProfile={idProfile}
        segments={displayedSegments}
        showToolpaths={false}
        units={units}
      />

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-mono uppercase text-tc-fg4">
          <span>Solved Chain Vertices (ØX / Z · {uLen})</span>
          <button
            type="button"
            onClick={() => {
              setSketchTargetSide(flowSelection.kind === 'CONTOUR_ID' ? 'ID' : 'OD');
              setWorkspaceTab('CONTOURS');
            }}
            className="text-tc-amber hover:underline cursor-pointer"
          >
            Edit in 2D Sketch →
          </button>
        </div>
        {(flowSelection.kind === 'CONTOUR_OD' ? odProfile : idProfile).map((v, idx) => (
          <div
            key={idx}
            className="bg-tc-s1 border border-tc-b2 rounded-sm px-2.5 py-1.5 grid grid-cols-12 gap-1.5 items-center text-xs font-mono"
          >
            <span className="col-span-2 text-tc-fg5">#{idx + 1}</span>
            <div className="col-span-5 flex items-center gap-1">
              <span className="text-tc-fg5">ØX</span>
              <NumericInput
                value={v.x}
                scale={lenScale}
                onChangeValue={(val) => {
                  if (flowSelection.kind === 'CONTOUR_OD') {
                    const next = [...odProfile];
                    next[idx] = { ...v, x: val };
                    setOdProfile(next);
                  } else {
                    const next = [...idProfile];
                    next[idx] = { ...v, x: val };
                    setIdProfile(next);
                  }
                }}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-0.5 text-tc-sky"
              />
            </div>
            <div className="col-span-5 flex items-center gap-1">
              <span className="text-tc-fg5">Z</span>
              <NumericInput
                value={v.z}
                scale={lenScale}
                onChangeValue={(val) => {
                  if (flowSelection.kind === 'CONTOUR_OD') {
                    const next = [...odProfile];
                    next[idx] = { ...v, z: val };
                    setOdProfile(next);
                  } else {
                    const next = [...idProfile];
                    next[idx] = { ...v, z: val };
                    setIdProfile(next);
                  }
                }}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-0.5 text-tc-amber"
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
