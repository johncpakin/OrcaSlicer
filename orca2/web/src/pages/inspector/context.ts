import { createContext, useContext } from 'react';

/** Opens the slide-over inspector (INSPECTOR-SPEC-R4) for a part or a print. `list` is the ids of the list it was
    opened from, in order, so ↑/↓ step through it. Provided by <InspectorProvider> (PartPrintInspector.tsx). */
export interface InspectorApi {
  openPart(partId: string, opts?: { list?: string[] }): void;
  openPrint(entryId: string, opts?: { list?: string[] }): void;
}
export const InspectorCtx = createContext<InspectorApi>({ openPart() {}, openPrint() {} });
export const useInspector = () => useContext(InspectorCtx);
