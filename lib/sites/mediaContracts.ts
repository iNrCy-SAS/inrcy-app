import type { SiteGeneratedImage, SiteGeneratedVideo } from "./generationContracts";
export type SiteCreateMediaSelection = { images: SiteGeneratedImage[]; video: SiteGeneratedVideo | null; useAi: boolean };
export type SiteCreateMediaContext = { title?: string; services?: string[]; description?: string };
export type SiteMediaLibraryItem = { id: string; kind: "image" | "video"; title: string; previewUrl: string; width: number | null; height: number | null };
export type SiteMediaLibraryResult = { ok: true; accountId: string; items: SiteMediaLibraryItem[]; nextOffset: number | null };
export type SiteMediaSelectionResult = { ok: true; accountId: string; kind: "image"; image: SiteGeneratedImage } | { ok: true; accountId: string; kind: "video"; video: SiteGeneratedVideo };
