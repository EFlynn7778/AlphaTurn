import type { ProfileVertex } from '../../types/cam';
import type { RearDrawingUpdatePreview } from '../../utils/rearSetup';
import { resolveProfile } from '../../engine/camEngine';

type DrawingStatus = 'current' | 'changed' | 'unknown' | 'none';

interface RearSetupDialogProps {
  status: DrawingStatus;
  rearOdProfile: ProfileVertex[];
  rearIdProfile: ProfileVertex[];
  preview: RearDrawingUpdatePreview | null;
  error: string | null;
  onRefreshStockAndJaws: () => void;
  onPreviewDrawingUpdate: () => void;
  onApplyDrawingUpdate: () => void;
  onClose: () => void;
}

function ProfileComparison({
  label,
  current,
  next,
}: {
  label: string;
  current: ProfileVertex[];
  next: ProfileVertex[];
}) {
  const currentPoints = resolveProfile(current).poly.map((point) => ({
    z: point.z,
    x: point.r * 2,
  }));
  const nextPoints = resolveProfile(next).poly.map((point) => ({ z: point.z, x: point.r * 2 }));
  const all = [...currentPoints, ...nextPoints];
  if (!all.length) return <p className="text-xs text-tc-fg5">{label}: no profile to compare.</p>;
  const minZ = Math.min(...all.map((vertex) => vertex.z));
  const maxZ = Math.max(...all.map((vertex) => vertex.z));
  const minX = Math.min(...all.map((vertex) => vertex.x));
  const maxX = Math.max(...all.map((vertex) => vertex.x));
  const zSpan = Math.max(1, maxZ - minZ);
  const xSpan = Math.max(1, maxX - minX);
  const points = (profile: Array<{ z: number; x: number }>, offset: number) =>
    profile
      .map((vertex) => {
        const x = offset + 12 + ((vertex.z - minZ) / zSpan) * 344;
        const y = 110 - ((vertex.x - minX) / xSpan) * 90;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  return (
    <div className="space-y-1">
      <div className="text-[10px] font-mono uppercase tracking-wide text-tc-fg4">{label}</div>
      <svg
        viewBox="0 0 744 126"
        role="img"
        aria-label={`${label} rear profile comparison`}
        className="w-full rounded-xs border border-tc-b2 bg-tc-s2"
      >
        <line x1="372" y1="8" x2="372" y2="118" stroke="currentColor" opacity=".18" />
        <text x="12" y="13" fill="currentColor" fontSize="9" opacity=".65">
          CURRENT REAR
        </text>
        <text x="384" y="13" fill="currentColor" fontSize="9" opacity=".65">
          FROM FRONT DRAWING
        </text>
        {currentPoints.length > 1 && (
          <polyline
            points={points(currentPoints, 0)}
            fill="none"
            stroke="#94a3b8"
            strokeWidth="2"
          />
        )}
        {nextPoints.length > 1 && (
          <polyline points={points(nextPoints, 372)} fill="none" stroke="#38bdf8" strokeWidth="2" />
        )}
        <text x="12" y="121" fill="currentColor" fontSize="8" opacity=".55">
          Z{minZ.toFixed(1)} → Z{maxZ.toFixed(1)}
        </text>
        <text x="384" y="121" fill="currentColor" fontSize="8" opacity=".55">
          {nextPoints.length} resolved points
        </text>
      </svg>
    </div>
  );
}

export function RearSetupDialog({
  status,
  rearOdProfile,
  rearIdProfile,
  preview,
  error,
  onRefreshStockAndJaws,
  onPreviewDrawingUpdate,
  onApplyDrawingUpdate,
  onClose,
}: RearSetupDialogProps) {
  const drawingChanged = status === 'changed' || status === 'unknown';
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="rear-setup-title"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-sm border border-tc-b3 bg-tc-s1 shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-tc-b2 bg-tc-s4 px-4 py-3">
          <div>
            <h2 id="rear-setup-title" className="text-sm font-semibold text-tc-fg1">
              Rear setup refresh
            </h2>
            <p className="text-[11px] text-tc-fg5">
              Choose which Op 20 data to refresh from Op 10.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rear setup refresh"
            className="p-1 text-tc-fg4 hover:text-tc-fg1"
          >
            ×
          </button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div
            className={`rounded-xs border px-3 py-2 text-xs ${drawingChanged ? 'border-tc-amber/40 bg-tc-amber/10 text-tc-amber' : 'border-tc-emerald/40 bg-tc-emerald/10 text-tc-emerald'}`}
          >
            {status === 'changed'
              ? 'The front drawing has changed since this rear setup was created.'
              : status === 'unknown'
                ? 'This rear setup predates drawing-change tracking. Compare the profiles before updating.'
                : 'The rear drawing matches the latest tracked front drawing.'}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xs border border-tc-b2 bg-tc-s2 p-3 text-xs">
              <h3 className="mb-1 font-semibold text-tc-fg1">Refresh rear stock &amp; jaws</h3>
              <p className="text-tc-fg4">
                Select a gripping surface on the updated simulated blank. This refreshes only the
                Op 20 stock and jaws; rear drawings, operations and settings remain unchanged.
              </p>
              <button
                type="button"
                onClick={onRefreshStockAndJaws}
                className="mt-3 rounded-xs border border-tc-b3 bg-tc-s5 px-2.5 py-1.5 text-xs text-tc-fg1 hover:bg-tc-s7"
              >
                Refresh rear stock &amp; jaws
              </button>
            </div>
            <div className="rounded-xs border border-tc-b2 bg-tc-s2 p-3 text-xs">
              <h3 className="mb-1 font-semibold text-tc-fg1">Update rear drawing separately</h3>
              <p className="text-tc-fg4">
                Previews a mirrored copy of the current front OD/ID and sketch. Applying it replaces
                only the rear drawing and sketch; existing operations and chain selections remain
                and may need review.
              </p>
              <button
                type="button"
                onClick={onPreviewDrawingUpdate}
                className="mt-3 rounded-xs border border-tc-sky/50 bg-tc-sky/10 px-2.5 py-1.5 text-xs text-tc-sky hover:bg-tc-sky/20"
              >
                Preview drawing update
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-400">
              {error}
            </p>
          )}
          {preview && (
            <div className="space-y-3 rounded-xs border border-tc-sky/40 bg-tc-sky/5 p-3">
              <p className="text-xs text-tc-fg2">
                Review the mirrored geometry below. The front setup is untouched; rear operations
                remain but their selected geometry may need rechecking.
              </p>
              <ProfileComparison
                label="OD contour"
                current={rearOdProfile}
                next={preview.odProfile}
              />
              <ProfileComparison
                label="ID feature"
                current={rearIdProfile}
                next={preview.idProfile}
              />
              <button
                type="button"
                onClick={onApplyDrawingUpdate}
                className="rounded-xs bg-tc-sky px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110"
              >
                Apply previewed rear drawing
              </button>
            </div>
          )}
        </div>
        <footer className="flex justify-end border-t border-tc-b2 bg-tc-s2 px-4 py-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xs border border-tc-b3 bg-tc-s5 px-3 py-1.5 text-xs text-tc-fg2 hover:bg-tc-s7"
          >
            Close
          </button>
        </footer>
      </section>
    </div>
  );
}
