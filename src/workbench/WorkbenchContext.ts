import { createContext, useContext } from 'react';
import type { AppController } from './useAppController';

export const WorkbenchContext = createContext<AppController | null>(null);

/** Workbench state and handlers for components rendered inside App. */
export function useWorkbench(): AppController {
  const value = useContext(WorkbenchContext);
  if (!value) throw new Error('useWorkbench must be used inside WorkbenchContext');
  return value;
}
