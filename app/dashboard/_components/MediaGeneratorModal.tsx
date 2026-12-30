"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { acquireElementStyleLock } from "@/lib/elementStyleLock";
import { Activity, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";

import {
  discardMediaGenerationDraft,
  type MediaGenerationFormat,
  type MediaGenerationResult,
  type MediaGenerationSource,
} from "@/app/dashboard/_hooks/useMediaGeneration";
import type {
  MediaGeneratorAcceptMode,
  MediaGeneratorOrigin,
  MediaGeneratorStudioMode,
} from "./MediaGenerator";
import MediaModifier from "./MediaModifier";
import DashboardAssistantTrigger from "./DashboardAssistantTrigger";
import { useInrAssistantScreen } from "./DashboardAssistantScreenContext";
import DashboardMobileSelect from "./DashboardMobileSelect";
import { useInrAssistantLocalInterface } from "../_hooks/useInrAssistantLocalInterface";
import { useDashboardUnsavedNavigation } from "./DashboardUnsavedNavigationProvider";
import MediaFreeGenerator from "./MediaFreeGenerator";
import { ACTIVE_INRCY_ACCOUNT_EVENT } from "@/lib/multicompte/constants";
import MediaRetoucher, {
  type MediaStudioInitialPreview,
  type MediaRetoucherSavedValue,
  type MediaRetoucherSaveOptions,
  type MediaRetoucherSaveReceipt,
} from "./MediaRetoucher";
import MediaVideoRetoucher, {
  type MediaVideoRetoucherInitialContext,
  type MediaVideoRetoucherSavedValue,
  type MediaVideoRetoucherSaveOptions,
  type MediaVideoRetoucherSaveReceipt,
} from "./MediaVideoRetoucher";
import {
  canSwitchInrStudioMediaType,
  isInrStudioTabUnavailable,
} from "@/lib/inrStudioModalPolicy";
import { saveStudioWorkingDraft, type StudioWorkingDraft, type StudioWorkingPanel } from "@/lib/inrStudioWorkingDraft";

import styles from "./MediaGeneratorModal.module.css";

type MediaGeneratorModalProps = {
  open: boolean;
  embedded?: boolean;
  source: MediaGenerationSource;
  origin: MediaGeneratorOrigin;
  initialTab?: MediaGeneratorStudioMode;
  initialSource?: File | null;
  initialPreview?: MediaStudioInitialPreview | null;
  initialSourceLoading?: boolean;
  initialSourceAvailable?: boolean;
  initialMediaType?: "image" | "video";
  imageOnly?: boolean;
  freeOnly?: boolean;
  initialFreePrompt?: string;
  requiredFreePromptSuffix?: string;
  fixedFreeFormat?: MediaGenerationFormat;
  initialVideoContext?: MediaVideoRetoucherInitialContext | null;
  publicationBrief?: string;
  acceptMode: MediaGeneratorAcceptMode;
  handoffOriginLabel?: string | null;
  onClose: (destination?: "library") => void;
  onAbandonHandoff?: () => void | Promise<void>;
  onAccepted: (result: MediaGenerationResult) => void | Promise<void>;
  onRetouched?: (value: MediaRetoucherSavedValue, options?: MediaRetoucherSaveOptions) => void | MediaRetoucherSaveReceipt | Promise<void | MediaRetoucherSaveReceipt>;
  onVideoRetouched?: (
    value: MediaVideoRetoucherSavedValue, options?: MediaVideoRetoucherSaveOptions
  ) => void | MediaVideoRetoucherSaveReceipt | Promise<void | MediaVideoRetoucherSaveReceipt>;
  workingDraftKey?: string;
  initialWorkingDraft?: StudioWorkingDraft | null;
  onWorkspaceStateChange?: (state: { busy: boolean; hasDraft: boolean }) => void;
  /** Reuse the native reset confirmation before replacing a Studio brief. */
  registerDraftReplacementRequest?: (request: (() => Promise<boolean>) | null) => void;
};

type StudioMediaType = "image" | "video";

function getFocusableElements(container: HTMLElement | null) {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => !element.hasAttribute("aria-hidden") && element.getClientRects().length > 0 && !element.closest("[inert]"));
}

export default function MediaGeneratorModal({
  open,
  embedded = false,
  source,
  origin,
  initialTab = "generate",
  initialSource = null,
  initialPreview = null,
  initialSourceLoading = false,
  initialSourceAvailable,
  initialMediaType = "image",
  imageOnly = false,
  initialFreePrompt = "",
  requiredFreePromptSuffix = "",
  fixedFreeFormat,
  initialVideoContext = null,
  publicationBrief = "",
  acceptMode,
  handoffOriginLabel = null,
  onClose,
  onAbandonHandoff,
  onAccepted,
  onRetouched,
  onVideoRetouched,
  workingDraftKey,
  initialWorkingDraft,
  onWorkspaceStateChange,
  registerDraftReplacementRequest,
}: MediaGeneratorModalProps) {
  const t = useTranslations("media");
  const shellT = useTranslations("shell");
  const closeTitleId = useId();
  const closeDescriptionId = useId();
  const [mounted, setMounted] = useState(false);
  const [locked, setLocked] = useState(false);
  const [pendingRecovery, setPendingRecovery] = useState(initialTab === "generate");
  const [retoucherDirty, setRetoucherDirty] = useState(false);
  const [modifierDirty, setModifierDirty] = useState(false);
  const [generationPanels, setGenerationPanels] = useState<StudioWorkingDraft["panels"]>(initialWorkingDraft?.panels ?? {});
  const workingDraftScopeInvalidated = useRef(false);
  const [currentResult, setCurrentResult] =
    useState<MediaGenerationResult | null>(null);
  const [exitReview, setCloseConfirmOpen] = useState<boolean | "library">(false);
  const closeConfirmOpen = Boolean(exitReview);
  const [resetRequested, setResetRequested] = useState(false);
  const { registerGuard } = useDashboardUnsavedNavigation();
  const navigationGuardId = useId();
  const sessionVersionRef = useRef(0);
  const draftReplacementResolutionRef = useRef<((approved: boolean) => void) | null>(null);
  const [studioTab, setStudioTab] =
    useState<MediaGeneratorStudioMode>(initialTab);
  const initialFreeMediaType = initialTab === "generate" && !imageOnly ? initialWorkingDraft?.mediaType ?? initialMediaType : "image";
  const initialGenerationPrompt = initialWorkingDraft?.prompt ?? (initialFreePrompt.trim()
    ? initialFreePrompt
    : source === "booster" || origin === "booster"
    ? publicationBrief.trim()
    : "");
  const [generationPrompt, setGenerationPrompt] = useState(initialGenerationPrompt);
  const inheritedPublicationSubject = !initialFreePrompt.trim()
    && (source === "booster" || origin === "booster")
    && generationPrompt.trim() === publicationBrief.trim()
    ? publicationBrief.trim() || undefined
    : undefined;
  const openedRef = useRef(false);
  const [freeMediaType, setFreeMediaType] = useState<StudioMediaType>(initialFreeMediaType);
  const [visitedFreeTypes, setVisitedFreeTypes] = useState<StudioMediaType[]>([initialFreeMediaType]);
  const [generationSession, setGenerationSession] = useState(0);
  const handleGenerationPromptChange = useCallback((prompt: string) => {
    // Delayed dictation or another old Activity callback cannot restore a brief
    // after closing, resetting or switching the active account.
    if (!openedRef.current || sessionVersionRef.current !== generationSession) return;
    setGenerationPrompt(prompt);
  }, [generationSession]);
  const handleGenerationPanelChange = useCallback((kind: StudioMediaType, panel: StudioWorkingPanel | null) => {
    if (!openedRef.current || sessionVersionRef.current !== generationSession) return;
    setGenerationPanels(current => (current[kind] ?? null) === panel ? current : { ...current, [kind]: panel });
  }, [generationSession]);
  const [mediaTypeByTab, setMediaTypeByTab] = useState<
    Record<MediaGeneratorStudioMode, StudioMediaType>
  >(() => ({
    generate: initialTab === "generate" ? initialMediaType : "image",
    modify: "image",
    retouch: initialTab === "retouch" ? initialMediaType : "image",
  }));
  const dialogRef = useRef<HTMLElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeConfirmDialogRef = useRef<HTMLElement | null>(null);
  const closeConfirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const currentResultRef = useRef<MediaGenerationResult | null>(null);
  const closeInFlightRef = useRef(false);
  const pendingResult = Boolean(currentResult && (currentResult.draft || acceptMode === "insert"));
  const hasPendingWork = pendingResult || retoucherDirty;
  const hasGenerationDraft = Boolean(generationPrompt.trim() || generationPanels.image || generationPanels.video);
  const hasEditableDraft = hasGenerationDraft || modifierDirty;
  // Modification/retouch forms also own local source and edit state. Let their
  // native reset confirmation review replacement before remounting Studio.
  const hasWorkspaceDraft = hasEditableDraft || Boolean(currentResult) || studioTab !== "generate";
  const workspaceBusy = locked || (studioTab === "generate" && pendingRecovery);
  const hasExternalHandoff = Boolean(
    handoffOriginLabel && onAbandonHandoff
  );
  const requiresCloseConfirmation = hasEditableDraft || hasPendingWork || hasExternalHandoff;
  const isEditingExit = !resetRequested && !hasExternalHandoff && !pendingResult;
  const hasSourceMedia =
    initialSourceAvailable ??
    Boolean(initialSource || initialPreview || initialSourceLoading);
  const studioWordmark = t("ai_generator_made_inrcy");
  const activeMediaType = studioTab === "generate"
    ? freeMediaType
    : mediaTypeByTab[studioTab];

  useInrAssistantScreen(open ? {
    action: "generator",
    step: currentResult ? "results" : "media",
    pendingChanges: hasWorkspaceDraft,
    ...(currentResult ? { selection: { kind: "media", id: currentResult.item.id } as const } : {}),
  } : null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    onWorkspaceStateChange?.({ busy: open && workspaceBusy, hasDraft: open && hasWorkspaceDraft });
  }, [hasWorkspaceDraft, onWorkspaceStateChange, open, workspaceBusy]);

  useEffect(() => () => {
    draftReplacementResolutionRef.current?.(false);
    draftReplacementResolutionRef.current = null;
  }, []);

  useLayoutEffect(() => {
    if (!embedded || !mounted || !open || !layerRef.current) return;
    const background = Array.from(document.body.children)
      .filter((node): node is HTMLElement => node instanceof HTMLElement && node !== layerRef.current)
      .map((node) => ({ node, inert: node.inert }));
    background.forEach(({ node }) => { node.inert = true; });
    return () => { background.forEach(({ node, inert }) => { node.inert = inert; }); };
  }, [embedded, mounted, open]);

  useLayoutEffect(() => {
    const newOpening = open && !openedRef.current;
    openedRef.current = open;
    if (!open) {
      draftReplacementResolutionRef.current?.(false);
      draftReplacementResolutionRef.current = null;
    }
    // The originating subject fills the prompt only when the Studio opens.
    // A later change outside the Studio must not replace the pro's edits.
    if (!newOpening) return;
    workingDraftScopeInvalidated.current = false;
    sessionVersionRef.current += 1;
    setResetRequested(false);
    setStudioTab(initialTab);
    setPendingRecovery(initialTab === "generate");
    setGenerationPrompt(initialGenerationPrompt);
    setGenerationSession((value) => value + 1);
    setFreeMediaType(initialFreeMediaType);
    setVisitedFreeTypes([initialFreeMediaType]);
    setMediaTypeByTab({
      generate: initialTab === "generate" ? initialMediaType : "image",
      modify: "image",
      retouch: initialTab === "retouch" ? initialMediaType : "image",
    });
    setRetoucherDirty(false);
    setModifierDirty(false);
    setGenerationPanels(initialWorkingDraft?.panels ?? {});
  }, [initialGenerationPrompt, initialFreeMediaType, initialMediaType, initialTab, initialWorkingDraft, open]);

  useEffect(() => {
    // Hidden Activity forms suspend their listeners: invalidate all of them
    // here so an establishment change can never restore another account's brief.
    const resetGenerationSession = () => {
      workingDraftScopeInvalidated.current = true;
      draftReplacementResolutionRef.current?.(false);
      draftReplacementResolutionRef.current = null;
      sessionVersionRef.current += 1;
      setResetRequested(false);
      setGenerationSession((value) => value + 1);
      setVisitedFreeTypes([initialFreeMediaType]);
      setGenerationPrompt("");
      setModifierDirty(false);
      setGenerationPanels({});
      setFreeMediaType(initialFreeMediaType);
      currentResultRef.current = null;
      setCurrentResult(null);
      setLocked(false);
      setPendingRecovery(true);
      setCloseConfirmOpen(false);
    };
    window.addEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, resetGenerationSession);
    return () => window.removeEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, resetGenerationSession);
  }, [initialFreeMediaType]);

  const persistWorkingDraft = useCallback(() => {
    if (!workingDraftKey || !openedRef.current || !generationSession || workingDraftScopeInvalidated.current) return;
    return saveStudioWorkingDraft(workingDraftKey, hasGenerationDraft ? {
      prompt: generationPrompt, mediaType: freeMediaType, panels: generationPanels,
    } : null);
  }, [freeMediaType, generationPanels, generationPrompt, generationSession, hasGenerationDraft, workingDraftKey]);

  useEffect(() => {
    if (open) void persistWorkingDraft();
  }, [open, persistWorkingDraft]);

  const acceptGeneration = useCallback(async (result: MediaGenerationResult) => {
    // Saving a library copy is not a handoff. Keep the editable brief in this Studio.
    if (acceptMode === "library") return;
    await onAccepted(result);
    if (!workingDraftKey) return;
    workingDraftScopeInvalidated.current = true;
    await saveStudioWorkingDraft(workingDraftKey, null);
  }, [acceptMode, onAccepted, workingDraftKey]);

  const handleResultChange = useCallback(
    (result: MediaGenerationResult | null) => {
      currentResultRef.current = result;
      setCurrentResult(result);
      if (!result) setCloseConfirmOpen(false);
    },
    []
  );

  const requestClose = useCallback(() => {
    if (locked) return;
    setResetRequested(false);
    if (requiresCloseConfirmation) {
      setCloseConfirmOpen(true);
      return;
    }
    onClose();
  }, [locked, onClose, requiresCloseConfirmation]);

  const requestStudioTab = useCallback(
    (tab: MediaGeneratorStudioMode) => {
      if (tab === studioTab || locked || hasPendingWork) return;
      if (
        isInrStudioTabUnavailable(tab, {
          hasExternalHandoff,
          hasSourceMedia,
        })
      ) {
        return;
      }
      if (hasExternalHandoff) {
        setCloseConfirmOpen(true);
        return;
      }
      handleResultChange(null);
      setStudioTab(tab);
    },
    [
      hasExternalHandoff,
      hasPendingWork,
      hasSourceMedia,
      handleResultChange,
      locked,
      studioTab,
    ]
  );

  const requestMediaType = useCallback(
    (mediaType: StudioMediaType) => {
      if (imageOnly && mediaType === "video") return;
      if (mediaType === activeMediaType || locked || hasPendingWork) return;
      if (!canSwitchInrStudioMediaType(studioTab, hasExternalHandoff)) {
        setCloseConfirmOpen(true);
        return;
      }
      if (studioTab === "generate") {
        setFreeMediaType(mediaType);
        setVisitedFreeTypes((current) => current.includes(mediaType) ? current : [...current, mediaType]);
        return;
      }
      setMediaTypeByTab((current) => ({
        ...current,
        [studioTab]: mediaType,
      }));
    },
    [activeMediaType, hasExternalHandoff, hasPendingWork, imageOnly, locked, studioTab]
  );

  const handleRecoveryKind = useCallback((kind: StudioMediaType) => {
    // Hydrate before any recovery request: each Activity owns a distinct hook.
    // Never switch away from a component that already owns a returned result.
    if (currentResultRef.current || studioTab !== "generate" || (imageOnly && kind === "video")) return;
    setFreeMediaType(kind);
    // Remove the provisional wrong-type hook so its stale recovery state cannot
    // reappear after this attempt is accepted or abandoned in the owning panel.
    setVisitedFreeTypes([kind]);
  }, [imageOnly, studioTab]);

  const requestReset = useCallback(() => {
    if (locked || closeInFlightRef.current) return;
    setResetRequested(true);
    setCloseConfirmOpen(true);
  }, [locked]);

  const requestDraftReplacement = useCallback((): Promise<boolean> => {
    if (!openedRef.current || workspaceBusy || hasExternalHandoff || closeInFlightRef.current || closeConfirmOpen || draftReplacementResolutionRef.current) return Promise.resolve(false);
    if (!hasWorkspaceDraft) return Promise.resolve(true);
    return new Promise(resolve => {
      draftReplacementResolutionRef.current = resolve;
      setResetRequested(true);
      setCloseConfirmOpen(true);
    });
  }, [closeConfirmOpen, hasExternalHandoff, hasWorkspaceDraft, workspaceBusy]);

  useEffect(() => {
    registerDraftReplacementRequest?.(requestDraftReplacement);
    return () => registerDraftReplacementRequest?.(null);
  }, [registerDraftReplacementRequest, requestDraftReplacement]);

  const confirmReset = useCallback(async () => {
    if (locked || closeInFlightRef.current) return;
    // A paid recovery may hydrate while the replacement confirmation is open.
    // Keep its owning Activity mounted until that attempt has been reviewed.
    if (draftReplacementResolutionRef.current && ((studioTab === "generate" && pendingRecovery) || hasExternalHandoff)) {
      draftReplacementResolutionRef.current(false);
      draftReplacementResolutionRef.current = null;
      setCloseConfirmOpen(false);
      setResetRequested(false);
      return;
    }
    closeInFlightRef.current = true;
    setLocked(true);
    const sessionVersion = sessionVersionRef.current;
    const replacementResolution = draftReplacementResolutionRef.current;
    const resultToDiscard = currentResultRef.current;
    try {
      // Saved media stay in the library. Only the private temporary preview
      // belongs to this reset; its already-consumed credits are unchanged.
      if (resultToDiscard?.draft) {
        await discardMediaGenerationDraft(resultToDiscard.item.id, {
          accountId: resultToDiscard.quota?.accountId || null,
          kind: resultToDiscard.item.media_type === "video" ? "video" : "image",
          isCurrent: () => sessionVersionRef.current === sessionVersion && openedRef.current,
        });
      }
    } catch {
      // Keep reset available during a cleanup outage, like closing Studio.
      // The server purges any remaining private draft after 24 hours.
    } finally {
      closeInFlightRef.current = false;
      const approved = sessionVersionRef.current === sessionVersion && openedRef.current;
      if (approved) {
        sessionVersionRef.current += 1;
        currentResultRef.current = null;
        setCurrentResult(null);
        setGenerationPrompt("");
        setModifierDirty(false);
        setGenerationPanels({});
        setVisitedFreeTypes([activeMediaType]);
        setFreeMediaType(activeMediaType);
        setGenerationSession((value) => value + 1);
        setStudioTab("generate");
        setMediaTypeByTab({ generate: activeMediaType, modify: "image", retouch: "image" });
        setRetoucherDirty(false);
        setResetRequested(false);
        setCloseConfirmOpen(false);
        setLocked(false);
        setPendingRecovery(true);
        window.requestAnimationFrame(() => dialogRef.current
          ?.querySelector<HTMLButtonElement>('[data-studio-tab="generate"]')
          ?.focus({ preventScroll: true }));
      }
      if (draftReplacementResolutionRef.current === replacementResolution) draftReplacementResolutionRef.current = null;
      replacementResolution?.(approved);
    }
  }, [activeMediaType, hasExternalHandoff, locked, pendingRecovery, studioTab]);

  const cancelClose = useCallback(() => {
    if (closeInFlightRef.current) return;
    draftReplacementResolutionRef.current?.(false);
    draftReplacementResolutionRef.current = null;
    setCloseConfirmOpen(false);
    setResetRequested(false);
  }, []);

  const confirmClose = useCallback(async (destination?: "library") => {
    if (locked || closeInFlightRef.current) return;
    closeInFlightRef.current = true;
    setCloseConfirmOpen(false);
    setLocked(true);
    const resultToDiscard = currentResultRef.current;
    try {
      await persistWorkingDraft();
      if (resultToDiscard?.draft) {
        await discardMediaGenerationDraft(resultToDiscard.item.id);
      }
    } catch {
      // Closing must stay possible. A failed best-effort deletion remains
      // hidden and is covered by the server-side 24 h draft cleanup.
    } finally {
      if (currentResultRef.current?.item.id === resultToDiscard?.item.id) {
        currentResultRef.current = null;
        setCurrentResult(null);
      }
      closeInFlightRef.current = false;
      onClose(destination);
    }
  }, [locked, onClose, persistWorkingDraft]);

  const confirmAbandonHandoff = useCallback(async () => {
    if (
      !onAbandonHandoff ||
      locked ||
      closeInFlightRef.current
    ) {
      return;
    }
    closeInFlightRef.current = true;
    setCloseConfirmOpen(false);
    setLocked(true);
    const resultToDiscard = currentResultRef.current;
    try {
      if (resultToDiscard?.draft) {
        await discardMediaGenerationDraft(resultToDiscard.item.id);
      }
    } catch {
      // La fermeture du parcours reste prioritaire. Le nettoyage serveur des
      // brouillons temporaires supprimera un éventuel reliquat sous 24 h.
    } finally {
      currentResultRef.current = null;
      setCurrentResult(null);
      closeInFlightRef.current = false;
      await onAbandonHandoff();
    }
  }, [locked, onAbandonHandoff]);

  useEffect(() => {
    if (!open || !mounted) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const releaseBodyLock = acquireElementStyleLock(document.body, { overflow: "hidden" });
    const releaseRootLock = acquireElementStyleLock(document.documentElement, { overflow: "hidden" });
    const frame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      releaseBodyLock();
      releaseRootLock();
      previousFocusRef.current?.focus?.({ preventScroll: true });
    };
  }, [mounted, open]);

  const navigationGuardState = useRef({ locked, requiresCloseConfirmation, requestClose });
  useLayoutEffect(() => { navigationGuardState.current = { locked, requiresCloseConfirmation, requestClose }; });
  useEffect(() => {
    if (!mounted || !open) return;
    const version = sessionVersionRef.current;
    const current = () => openedRef.current && sessionVersionRef.current === version;
    return registerGuard({
      id: `studio-native-navigation:${navigationGuardId}`,
      shouldBlock: () => current() && (navigationGuardState.current.locked || navigationGuardState.current.requiresCloseConfirmation),
      confirmExit: async () => {
        // Navigation opens the same native review as its protected Link. It
        // never confirms a paid draft cleanup or abandons a publication.
        if (current() && !navigationGuardState.current.locked) navigationGuardState.current.requestClose();
        return false;
      },
    });
  }, [generationSession, mounted, navigationGuardId, open, registerGuard]);

  const requestBrowserBack = useCallback(() => {
    if (closeConfirmOpen) {
      cancelClose();
      return;
    }
    const childPicker = layerRef.current?.querySelector<HTMLElement>("[data-media-library-picker]");
    if (childPicker) {
      childPicker.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return;
    }
    const childDialog = layerRef.current?.querySelector<HTMLDialogElement>("dialog[open]");
    if (childDialog) {
      childDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
      return;
    }
    requestClose();
  }, [cancelClose, closeConfirmOpen, requestClose]);
  const browserBackRef = useRef(requestBrowserBack);
  useLayoutEffect(() => { browserBackRef.current = requestBrowserBack; });
  useEffect(() => {
    if (!open || !mounted) return;
    const href = window.location.href;
    const guardState = { ...window.history.state, __inrcyStudioGuard: navigationGuardId };
    try {
      if (window.history.state?.__inrcyStudioGuard !== navigationGuardId) {
        window.history.pushState(guardState, "", href);
      }
    } catch { return; }

    const onPopState = (event: PopStateEvent) => {
      if (event.state?.__inrcyStudioGuard === navigationGuardId) return;
      try { window.history.pushState(guardState, "", href); } catch { return; }
      // Studio owns Back while it is open, including over the Booster guard.
      event.stopImmediatePropagation();
      browserBackRef.current();
    };
    window.addEventListener("popstate", onPopState, true);
    return () => window.removeEventListener("popstate", onPopState, true);
  }, [mounted, navigationGuardId, open]);

  useEffect(() => {
    if (!open || (!locked && !requiresCloseConfirmation)) return;
    const preventAccidentalUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventAccidentalUnload);
    return () => {
      window.removeEventListener("beforeunload", preventAccidentalUnload);
    };
  }, [locked, open, requiresCloseConfirmation]);

  // Reload, navigation and React cleanup must preserve the paid draft so the
  // durable per-account pointer can recover it. Delete only after an explicit
  // confirmed abandonment above; the server expires untouched drafts after 24h.

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Portal events must never reach the still-mounted editor's shortcuts.
    if (embedded) event.stopPropagation();
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (closeConfirmOpen) {
        cancelClose();
        return;
      }
      requestClose();
      return;
    }
    if (event.key !== "Tab") return;
    const activeDialog = closeConfirmOpen
      ? closeConfirmDialogRef.current
      : dialogRef.current;
    const focusable = getFocusableElements(activeDialog);
    if (!focusable.length) {
      event.preventDefault();
      activeDialog?.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!activeDialog?.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, [cancelClose, closeConfirmOpen, embedded, requestClose]);

  useEffect(() => {
    if (!closeConfirmOpen) return;
    const dialog = dialogRef.current;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      closeConfirmCancelRef.current?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (dialog?.isConnected) {
        previousFocus?.focus({ preventScroll: true });
      }
    };
  }, [closeConfirmOpen]);

  useInrAssistantLocalInterface("studio_draft_reset", { closeConfirmOpen, resetRequested, studioTab, activeMediaType, resultId: currentResult?.item.id ?? null, generationSession }, { review: {
    invoke: () => { if (locked || closeInFlightRef.current) throw new Error("studio_draft_review_unavailable"); requestReset(); },
    matches: state => !!state && typeof state === "object" && (state as { closeConfirmOpen?: boolean; resetRequested?: boolean }).closeConfirmOpen === true && (state as { resetRequested?: boolean }).resetRequested === true,
  } }, mounted && open, workspaceBusy);
  useInrAssistantLocalInterface("studio_draft_close", { closeConfirmOpen, resetRequested, hasPendingWork, hasExternalHandoff, resultId: currentResult?.item.id ?? null, generationSession }, { review: {
    invoke: () => { if (locked || closeInFlightRef.current || !requiresCloseConfirmation) throw new Error("studio_draft_review_unavailable"); requestClose(); },
    matches: state => !!state && typeof state === "object" && (state as { closeConfirmOpen?: boolean; resetRequested?: boolean }).closeConfirmOpen === true && (state as { resetRequested?: boolean }).resetRequested === false,
  } }, mounted && open && requiresCloseConfirmation, workspaceBusy);
  useInrAssistantLocalInterface("studio_draft_abandon", { closeConfirmOpen, resetRequested, hasExternalHandoff, resultId: currentResult?.item.id ?? null, generationSession }, { review: {
    invoke: () => { if (locked || closeInFlightRef.current || !hasExternalHandoff || !onAbandonHandoff || embedded) throw new Error("studio_draft_review_unavailable"); requestClose(); },
    matches: state => !!state && typeof state === "object" && (state as { closeConfirmOpen?: boolean; resetRequested?: boolean; hasExternalHandoff?: boolean }).closeConfirmOpen === true && (state as { resetRequested?: boolean }).resetRequested === false && (state as { hasExternalHandoff?: boolean }).hasExternalHandoff === true,
  } }, mounted && open && hasExternalHandoff && !!onAbandonHandoff && !embedded, workspaceBusy);
  useInrAssistantLocalInterface("studio_modal", { studioTab, activeMediaType, closeConfirmOpen, hasPendingWork }, {
    ...(!requiresCloseConfirmation && !closeConfirmOpen ? { close: {
      invoke: () => requestClose(), matches: () => false, allowUnmount: true,
    } } : {}),
    select: {
      invoke: encoded => {
        if (encoded === "continue_editing") { if (!closeConfirmOpen) throw new Error("studio_modal_unavailable"); cancelClose(); return; }
        if (hasPendingWork || closeConfirmOpen) throw new Error("studio_modal_unavailable");
        let input: unknown; try { input = JSON.parse(encoded || ""); } catch { throw new Error("studio_modal_unavailable"); }
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 2) throw new Error("studio_modal_unavailable");
        const selection = input as Record<string, unknown>;
        if (selection.field === "tab" && ["generate", "modify", "retouch"].includes(String(selection.value))) {
          const tab = selection.value as MediaGeneratorStudioMode;
          if (hasExternalHandoff && tab !== studioTab || isInrStudioTabUnavailable(tab, { hasExternalHandoff, hasSourceMedia })) throw new Error("studio_modal_unavailable");
          requestStudioTab(tab); return;
        }
        if (selection.field === "mediaType" && ["image", "video"].includes(String(selection.value))) {
          if (imageOnly && selection.value === "video" || !canSwitchInrStudioMediaType(studioTab, hasExternalHandoff)) throw new Error("studio_modal_unavailable");
          requestMediaType(selection.value as StudioMediaType); return;
        }
        throw new Error("studio_modal_unavailable");
      },
      matches: (snapshot, encoded) => {
        if (!snapshot || typeof snapshot !== "object") return false;
        const state = snapshot as { studioTab?: string; activeMediaType?: string; closeConfirmOpen?: boolean };
        if (encoded === "continue_editing") return state.closeConfirmOpen === false;
        try { const selection = JSON.parse(encoded || "") as { field?: string; value?: string }; return selection.field === "tab" ? state.studioTab === selection.value : selection.field === "mediaType" && state.activeMediaType === selection.value; } catch { return false; }
      },
    },
  }, mounted && open, workspaceBusy);

  if (!mounted || !open) return null;

  const libraryControl = (
    <>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4.75 5.75h14.5v12.5H4.75z" />
        <path d="m7.25 15 3.15-3.15 2.35 2.35 1.65-1.65 2.35 2.45" />
        <circle cx="15.5" cy="9" r="1.35" />
      </svg>
      <span>{t("mediatheque_e4fa8e31")}</span>
    </>
  );
  const libraryProps = {
    className: styles.mediaLibraryLink,
    "aria-label": t("mediatheque_inrcy_a885e19e"),
    title: t("mediatheque_inrcy_a885e19e"),
    "aria-disabled": locked || undefined,
  };

  return createPortal(
    <div data-inrcy-tool-overlay
      ref={layerRef}
      className={styles.layer}
      onKeyDown={handleKeyDown}
      role="presentation"
      data-disable-pull-refresh="true"
      data-media-generator-origin={origin}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className={styles.backdrop}
        aria-label={t("fermer_5ab4ec64")}
        aria-hidden={closeConfirmOpen ? true : undefined}
        disabled={locked || closeConfirmOpen}
        onClick={requestClose}
      />
      <section data-inrcy-tool-dialog
        ref={dialogRef}
        className={styles.dialog}
        data-studio-tab={studioTab}
        data-creation-mode={studioTab === "generate" ? "free" : undefined}
        role="dialog"
        aria-modal="true"
        aria-hidden={closeConfirmOpen ? true : undefined}
        inert={closeConfirmOpen ? true : undefined}
        aria-label={t("ai_generator_modal_title")}
      >
        <header className={styles.header}>
          <div className={styles.moduleIdentity}>
            <span className={styles.icon} aria-hidden="true">
              ✦
            </span>
            <div>
              <div className={styles.studioTitleRow}>
              <strong
                className={styles.studioWordmark}
                aria-label={studioWordmark}
              >
                <span>{studioWordmark.slice(0, 4)}</span>
                <b>{studioWordmark.slice(4)}</b>
              </strong>
              <DashboardAssistantTrigger />
              </div>
              <p>{t("ai_generator_made_inrcy_hint")}</p>
            </div>
          </div>
          <div className={styles.heading}>
            <DashboardMobileSelect
              value={studioTab}
              ariaLabel={t("ai_generator_studio_tabs_label")}
              disabled={locked || hasPendingWork}
              options={([
                ["generate", "ai_generator_studio_tab_generate"],
                ["modify", "ai_generator_studio_tab_modify"],
                ["retouch", "ai_generator_studio_tab_retouch"],
              ] as const).map(([tab, labelKey]) => ({
                value: tab,
                label: t(labelKey),
                disabled: isInrStudioTabUnavailable(tab, { hasExternalHandoff, hasSourceMedia }),
              }))}
              onChange={requestStudioTab}
            />
            <nav
              className={styles.studioTabs}
              aria-label={t("ai_generator_studio_tabs_label")}
            >
              {(
                [
                  ["generate", "ai_generator_studio_tab_generate"],
                  ["modify", "ai_generator_studio_tab_modify"],
                  ["retouch", "ai_generator_studio_tab_retouch"],
                ] as const
              ).map(([tab, labelKey]) => {
                const unavailable = isInrStudioTabUnavailable(tab, {
                  hasExternalHandoff,
                  hasSourceMedia,
                });
                return (
                  <button
                    key={tab}
                    type="button"
                    className={styles.studioTab}
                    data-studio-tab={tab}
                    data-active={studioTab === tab ? "true" : "false"}
                    data-source-required={unavailable ? "true" : undefined}
                    disabled={locked || hasPendingWork || unavailable}
                    onClick={() => requestStudioTab(tab)}
                  >
                    {t(labelKey)}
                  </button>
                );
              })}
            </nav>
            <div
              className={styles.mediaTypeTabs}
              role="radiogroup"
              aria-label={t("ai_generator_essential_media_type")}
            >
              {(["image", "video"] as const).filter((mediaType) => !imageOnly || mediaType === "image").map((mediaType) => {
                const unavailable =
                  studioTab === "modify" && mediaType === "video";
                return (
                  <button
                    key={mediaType}
                    type="button"
                    role="radio"
                    aria-checked={activeMediaType === mediaType}
                    data-active={
                      activeMediaType === mediaType ? "true" : "false"
                    }
                    disabled={locked || hasPendingWork || unavailable}
                    onClick={() => requestMediaType(mediaType)}
                  >
                    <span aria-hidden="true">
                      {mediaType === "image" ? "▣" : "▶"}
                    </span>
                    {t(
                      mediaType === "image"
                        ? "image_50e19fda"
                        : "video_304f6ca4"
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <div className={styles.headerActions}>
            {requiresCloseConfirmation || locked ? (
              <button type="button" {...libraryProps} disabled={locked} onClick={() => {
                if (acceptMode === "insert" || hasExternalHandoff) return requestClose();
                setResetRequested(false);
                setCloseConfirmOpen("library");
              }}>{libraryControl}</button>
            ) : (
              <Link href="/dashboard/mediatheque" {...libraryProps}>{libraryControl}</Link>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              className={styles.close}
              onClick={requestClose}
              disabled={locked}
              aria-label={t("fermer_5ab4ec64")}
            >
              <span>{t("fermer_5ab4ec64")}</span>
              <i aria-hidden="true">×</i>
            </button>
          </div>
        </header>
        <div className={styles.body}>
          {studioTab === "retouch" ? (
            <div className={styles.retouchWorkspace}>
              {activeMediaType === "video" ? (
                <MediaVideoRetoucher
                  initialSource={
                    initialMediaType === "video" ? initialSource : null
                  }
                  initialPreview={
                    initialMediaType === "video" ? initialPreview : null
                  }
                  initialSourceLoading={
                    initialMediaType === "video" && initialSourceLoading
                  }
                  initialContext={initialVideoContext}
                  onEditingChange={setLocked}
                  onDirtyChange={setRetoucherDirty}
                  onSaved={onVideoRetouched}
                  acceptMode={acceptMode}
                />
              ) : (
                <MediaRetoucher
                  initialSource={
                    initialMediaType === "image" ? initialSource : null
                  }
                  initialPreview={
                    initialMediaType === "image" ? initialPreview : null
                  }
                  initialSourceLoading={
                    initialMediaType === "image" && initialSourceLoading
                  }
                  onEditingChange={setLocked}
                  onDirtyChange={setRetoucherDirty}
                  onSaved={onRetouched}
                  acceptMode={acceptMode}
                />
              )}
            </div>
          ) : studioTab === "modify" ? (
            <MediaModifier
              key="modify"
              source={source}
              initialSource={
                initialMediaType === "image" ? initialSource : null
              }
              initialPreview={
                initialMediaType === "image" ? initialPreview : null
              }
              initialSourceLoading={
                initialMediaType === "image" && initialSourceLoading
              }
              acceptMode={acceptMode}
              onAccepted={onAccepted}
              onResultChange={handleResultChange}
              onBusyChange={setLocked}
              onDraftStatusChange={setModifierDirty}
              onReset={requestReset}
            />
          ) : (
            <div key={generationSession} className={styles.generationWorkspace}>
              {visitedFreeTypes.map((kind) => (
                <Activity key={kind} mode={freeMediaType === kind ? "visible" : "hidden"}>
                  <MediaFreeGenerator
                    source="studio"
                    acceptMode={acceptMode}
                    mediaType={kind}
                    imageOnly={imageOnly}
                    initialPrompt={generationPrompt}
                    publicationSubject={inheritedPublicationSubject}
                    sharedPrompt={generationPrompt}
                    onSharedPromptChange={handleGenerationPromptChange}
                    requiredPromptSuffix={requiredFreePromptSuffix}
                    fixedFormat={fixedFreeFormat}
                    onAccepted={acceptGeneration}
                    onResultChange={handleResultChange}
                    onBusyChange={setLocked}
                    initialWorkingPanel={generationPanels[kind] ?? undefined}
                    onWorkingPanelChange={handleGenerationPanelChange}
                    onPendingRecoveryChange={setPendingRecovery}
                    onRecoveryKind={handleRecoveryKind}
                    onReset={requestReset}
                  />
                </Activity>
              ))}
            </div>
          )}
        </div>
      </section>

      {closeConfirmOpen ? (
        <div className={styles.closeConfirmLayer} role="presentation">
          <button
            type="button"
            className={styles.closeConfirmBackdrop}
            aria-label={t("ai_generator_close_confirm_cancel")}
            disabled={locked}
            onClick={cancelClose}
          />
          <section
            ref={closeConfirmDialogRef}
            className={styles.closeConfirmDialog}
            role="alertdialog"
            aria-modal="true"
            tabIndex={-1}
            aria-labelledby={closeTitleId}
            aria-describedby={closeDescriptionId}
            aria-busy={locked || undefined}
          >
            <h3 id={closeTitleId}>
              {resetRequested
                ? t("ai_generator_workspace_reset_title")
                : hasExternalHandoff
                ? t("ai_studio_origin_exit_title", {
                    origin: handoffOriginLabel || "iNrCy",
                  })
                : isEditingExit
                ? t("ai_studio_working_exit_title")
                : t(
                    acceptMode === "insert"
                      ? "ai_generator_close_confirm_title"
                      : "ai_generator_close_library_title"
                  )}
            </h3>
            <p id={closeDescriptionId}>
              {resetRequested
                ? t(currentResult?.draft ? "ai_generator_workspace_reset_draft_description" : "ai_generator_workspace_reset_description")
                : hasExternalHandoff
                ? t(embedded ? "ai_studio_embedded_exit_description" : "ai_studio_origin_exit_description", {
                    origin: handoffOriginLabel || "iNrCy",
                  })
                : isEditingExit
                ? t("ai_studio_working_exit_description")
                : t(
                    acceptMode === "insert"
                      ? "ai_generator_close_confirm_description"
                      : "ai_generator_close_library_description"
                  )}
            </p>
            {resetRequested && currentResult ? <p>{t("ai_generator_workspace_reset_cost_note")}</p> : null}
            <div className={styles.closeConfirmActions}>
              <button
                ref={closeConfirmCancelRef}
                type="button"
                className={styles.closeConfirmCancel}
                disabled={locked}
                onClick={cancelClose}
              >
                {isEditingExit ? shellT("continuer_l_edition_0f0075bb") : t(
                  resetRequested
                    ? "ai_generator_workspace_reset_cancel"
                    : hasExternalHandoff
                    ? "ai_studio_origin_stay"
                    : "ai_generator_close_confirm_cancel"
                )}
              </button>
              {!resetRequested && hasExternalHandoff && !embedded ? (
                <button
                  type="button"
                  className={styles.closeConfirmAbandon}
                  disabled={locked}
                  onClick={() => void confirmAbandonHandoff()}
                >
                  {t("ai_studio_origin_abandon")}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.closeConfirmLeave}
                disabled={locked}
                onClick={() => void (resetRequested ? confirmReset() : confirmClose(exitReview === "library" ? "library" : undefined))}
              >
                {resetRequested
                  ? t("ai_generator_workspace_reset_action")
                  : hasExternalHandoff
                  ? t("ai_studio_origin_return", {
                      origin: handoffOriginLabel || "iNrCy",
                    })
                  : isEditingExit
                  ? t("ai_studio_working_exit_leave")
                  : t(
                      acceptMode === "insert"
                        ? "ai_generator_close_confirm_leave"
                        : "ai_generator_close_library_leave"
                    )}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
