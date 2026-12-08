import { lazy, useState } from 'react';

// Heavy workspaces and dialogs are split into separate chunks and loaded on first use.
export const PostEditorView = lazy(() =>
  import('../components/PostEditorView').then((m) => ({ default: m.PostEditorView }))
);

export const ContourSketchEditor = lazy(() =>
  import('../components/ContourSketchEditor').then((m) => ({ default: m.ContourSketchEditor }))
);

export const CustomJawDrawerModal = lazy(() =>
  import('../components/CustomJawDrawerModal').then((m) => ({ default: m.CustomJawDrawerModal }))
);

export const SoftJawBoringModal = lazy(() =>
  import('../components/SoftJawBoringModal').then((m) => ({ default: m.SoftJawBoringModal }))
);

export const SetupSheetModal = lazy(() =>
  import('../components/SetupSheetModal').then((m) => ({ default: m.SetupSheetModal }))
);

export const PartSetupWizardModal = lazy(() =>
  import('../components/PartSetupWizardModal').then((m) => ({ default: m.PartSetupWizardModal }))
);

export const ToolholderEditorModal = lazy(() =>
  import('../components/ToolholderEditorModal').then((m) => ({ default: m.ToolholderEditorModal }))
);

export const DxfImportReviewModal = lazy(() =>
  import('../components/DxfImportReviewModal').then((m) => ({ default: m.DxfImportReviewModal }))
);

export const CadImportModal = lazy(() =>
  import('../components/CadImportModal').then((m) => ({ default: m.CadImportModal }))
);

export const StartPage = lazy(() =>
  import('../components/StartPage').then((m) => ({ default: m.StartPage }))
);

export const HelpPanel = lazy(() =>
  import('../components/HelpPanel').then((m) => ({ default: m.HelpPanel }))
);

export const START_PAGE_PREF_KEY = 'alphaturn_show_start_page_v1';

/** Becomes true the first time `open` is true and stays true, so a lazy modal keeps its state. */
export function useMountOnFirstOpen(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted || open;
}

export function WorkspaceLoading() {
  return (
    <div className="flex-1 flex items-center justify-center bg-tc-s1 text-xs font-mono text-tc-fg4">
      Loading workspace…
    </div>
  );
}
