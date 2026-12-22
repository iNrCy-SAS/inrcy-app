"use client";

import { createContext, type RefObject } from "react";

export type EditorActivity = { busy: boolean; dirty: boolean };

// Keep the live application header and its exit guard when the generated editor opens.
export const SiteEditorHost = createContext<{
  viewport: RefObject<HTMLDivElement | null>;
  onActivity: (state: EditorActivity | null) => void;
} | null>(null);
