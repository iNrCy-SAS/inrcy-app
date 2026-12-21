"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteWordPressConnection } from "@/lib/sites/contracts";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import type { SiteContentKind, SiteContentList, SiteContentDetail, SiteContentAudit, SiteWordPressDocument, SiteWordPressSeoAudit, SiteWordPressChange, SiteChangeResult, SiteApplyResult, SiteHistoryResult, SiteReconcileResult } from "@/lib/sites/workspaceContracts";
import { wordPressImprovementFields } from "@/lib/sites/wordpressImprovementCapabilities";
import { SITE_EDIT_CREDITS, SITE_SEO_CREDITS, SITE_PAGE_CREDITS } from "@/lib/sites/siteCreditPricing";
import { confirmInrcy } from "@/lib/inrcyDialog";
import HelpModal from "../_components/HelpModal";
import SiteEditFeedback from "./SiteEditFeedback";
import { SiteConnectionRequestError, siteConnectionErrorKey, siteRequestErrorCode } from "./siteConnectionClient";
import { clearWordPressReads, hydrateWordPressList, invalidatesWordPressRead, wordPressReadScope, wordPressReadsGeneration, freshWordPressList, freshWordPressEditor, recentWordPressList, rememberWordPressList, recentWordPressDocument, rememberWordPressDocument, recentWordPressAudit, rememberWordPressAudit, rememberWordPressTheme, requestWordPressJson, type WordPressTheme } from "./wordPressReads";
import { hydrateWordPressSeoScores, recentWordPressEditorQuality, recentWordPressSeoScores, readWordPressSeoScores, rememberWordPressSeoScore, type WordPressSeoScore } from "./wordPressSeoScores";
import { plainSiteText, sitePreviewDocument } from "./sitePreview";
import WordPressSeo, { matchesSeoDraft, seoDraftContext, type SeoDraft } from "./WordPressSeo";
import WordPressSeoOptimization, { WordPressSeoProjection, WordPressSeoEdits, WordPressRankReview, type RankReview, type RankSuggestion, type SeoProjection } from "./WordPressSeoOptimization";
import { suggestWordPressDescription } from "./wordPressSeoSnippet";
import { wordPressSeoOptimizationCopy } from "./wordPressSeoOptimizationCopy";
import { wordPressSeoCopy, wordPressSeoOutcomeCopy, wordPressSeoQualityCopy, wordPressSeoRequest } from "./wordPressSeoCopy";
import { checkedWordPressSeoQuality, primaryWordPressSeoAction, wordPressSeoQualityTone } from "./wordPressSeoQuality";
import WordPressRankMath, { validRankMathState } from "./WordPressRankMath";
import { nativeSeoFieldAllowed, rankMathSeoTargets, seoFields, type RankMathSeoTarget } from "@/lib/sites/wordpressRankMathTargets";
import {wordPressRankMathCopy} from "./wordPressRankMathCopy";
import WordPressDictation from "./WordPressDictation";
import {canColorBlock,adjacentBlock,canReplaceSource,changeBlock,type BlockOperation} from "@/lib/sites/wordpressBlocks";
import WordPressCanvas, { WordPressCanvasLoading } from "./WordPressCanvas";
import SpacingPanel, {spacingBlocks,spacingIntent,spacingWidget,sameWidgetStyle,visualRequest,type BlockSpace,type LayoutReport,type SpaceSuggestion,type LookSuggestion} from "./WordPressSpacing";
import {parseWidgetStyle,supportsWidgetFont,type WidgetStyle} from "@/lib/sites/wordpressWidgetStyle";
import {appearanceFields} from "@/lib/sites/wordpressAppearanceIntent";
import {parseDesign} from "@/lib/sites/wordpressDesign";
import WordPressNewPage, { emptyPage, type PageCopy } from "./WordPressNewPage";
import WordPressDesign, {type DesignProposal} from "./WordPressDesign";
import {designCopy} from "./wordPressDesignCopy";
import WordPressCompanionSetup from "./WordPressCompanionSetup";
import WordPressSiteOverview from "./WordPressSiteOverview";
import type {Ref as OverviewRef} from "./wordPressSitePlan";
import {wordPressElementorCopy,elementorCompareLabel,wordPressLibraryCopy} from "./wordPressElementorCopy";
import {editableTextParts, textPatch} from "./wordPressText";
import css from "./WordPressManagement.module.css";

type Screen = "list" | "detail" | "audit" | "optimization" | "design" | "proposal" | "review" | "history" | "create" | "overview";
type Pending = "list" | "detail" | "audit" | "history" | "change" | "proposal" | "apply" | "restore" | "reconcile" | "trash" | "generatePage" | "createPage" | "publishPage" | null;
const pageWrites = new Set<Pending>(["generatePage", "createPage", "publishPage"]);
type Props = {
  accountId: string;
  viewerId?: string;
  connection: SiteWordPressConnection;
  aiEdits: SiteCreationAccessState["aiEdits"];
  onAiEditsRefresh: () => void;
  onInteractionChange: (value: { dirty: boolean; busy: boolean }) => void;
};
const listRows = 10;
// Navigation only. A removal must explicitly refer to the open page and
// still goes through the same confirmation and revision checks as the row.
function pageAction(brief:string) {
  const command=brief.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/[.!?\s]+$/u,"");
  if (/^(?:(?:supprime[rz]?|retire[rz]?|efface[rz]?) (?:cette page|la page actuelle|la page en cours)|met(?:s|tre|tez)? cette page a la corbeille|(?:trash|delete|remove) (?:this|the current) page|elimina esta pagina|elimina questa pagina|diese seite loschen|verwijder deze pagina|eliminar esta pagina|bu sayfayı sil|删除此页面|ลบหน้านี้)$/u.test(command)) return "trash";
  if (/^(?:(?:cree[rz]?|ajoute[rz]?|genere[rz]?)(?:-moi| moi)? (?:une |la )?(?:nouvelle )?page|(?:create|add|generate) (?:a )?(?:new )?page|(?:crea|crear|criar) (?:una |uma )?(?:nueva |nuova |nova )?pagina|neue seite erstellen|nieuwe pagina maken|yeni sayfa olustur|创建页面|สร้างหน้า)(?=$|\s|[":«])/u.test(command)) return "create";
  return null;
}
const icons = {
  add:"M12 5v14M5 12h14",
  up:"M12 20V4m-7 7 7-7 7 7",
  down:"M12 4v16m-7-7 7 7 7-7",
  download:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  chain:"M9 15l6-6m-4-3 2-2a5 5 0 0 1 7 7l-3 3m-4 4-2 2a5 5 0 0 1-7-7l3-3",
  pencil:"M4 20l5-1L21 7l-4-4L5 15zM13 7l4 4",
  trash:"M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7",
  optimize:"M4 20V4m0 16h16M8 14l4-5 3 2 5-7m-5 0h5v5",
  desktop:"M3 4h18v13H3zM12 17v4M8 21h8",
  mobile:"M6 2h12v20H6zM11 18h2",
  expand:"M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  text:"M4 7V4h16v3m-8-3v16m-4 0h8",
  design:"M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2a4 4 0 0 0 4-4C21 6.4 17 3 12 3z M7 10h.01M10 6h.01M15 7h.01M6 14h.01",

  page: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h4",
  post: "M4 5h16v14H4z M7 9h10 M7 12h4 M7 15h4 M14 12h3v3h-3z",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0z M16 16l5 5",
  back: "M19 12H5m7-7-7 7 7 7",
  next: "M9 5l7 7-7 7",
  clear: "M6 6l12 12M6 18 18 6",
  spark: "M10 3c0 6-2 9-8 9 6 0 8 3 8 9 0-6 2-9 8-9-6 0-8-3-8-9z M19 2v6 M16 5h6",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6 M12 7v5l3 2",
  send: "M3 10l18-7-7 18-3-8z M11 13 21 3",
  link: "M14 4h6v6 M20 4l-9 9 M17 14v5H5V7h5",
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" focusable="false" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

function previewHtml(document: SiteWordPressDocument, change: SiteWordPressChange | null, after: boolean, field: "title" | "excerpt" | "content") {
  const original = change?.before[field] ?? document[field].raw ?? document[field].rendered;
  const value = after ? change?.patch[field] ?? original : original;
  return field === "title" ? `<h1>${plainSiteText(value).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</h1>` : value;
}
function canApplyAfterReview(change: SiteWordPressChange, document: SiteWordPressDocument): boolean {
  if (change.baseRevision !== document.revision || change.contentId !== document.id || change.kind !== document.kind) return false;
  if (change.status === "proposed") return true;
  // A failed preflight preserves the paid edit. Keeping the current version after
  // an uncertain write also records a failure, but must never re-enable sending.
  return change.status === "failed" && change.source === "ai" && change.restoredFromId === null
    && change.afterRevision === null && Boolean(change.lastErrorCode) && change.lastErrorCode !== "SITE_RECONCILIATION_REQUIRED";
}

function confirmedEdit({ change, document }: SiteApplyResult | SiteReconcileResult, expected: SiteWordPressChange, restore = false): boolean {
  const patch = restore ? expected.before : expected.patch;
  return change.status === "applied" && (restore ? change.restoredFromId === expected.id : change.id === expected.id)
    && expected.contentId === document.id && expected.kind === document.kind && change.contentId === document.id && change.kind === document.kind
    && expected.changedFields.length > 0 && change.changedFields.length === expected.changedFields.length && expected.changedFields.every(field =>
      change.changedFields.includes(field) && typeof patch[field] === "string" && patch[field] === change.patch[field]
        && !document[field].rawTruncated && document[field].raw === patch[field]);
}

const rankPath = "/api/sites/wordpress/rank-math";
const rankFields = { SEO_TITLE: "title", SEO_DESCRIPTION: "description" } as const;
function withSeoFields(page:SiteWordPressDocument, fields:RankReview["original"]):SiteWordPressDocument {
  if(page.rankMath)return {...page,rankMath:fields};
  if(page.nativeSeo)return {...page,nativeSeo:{...page.nativeSeo,...fields}};
  return page;
}
function checkedRankSuggestion(result: RankSuggestion, targets: RankMathSeoTarget[], original: RankReview["original"]) {
  const projection = result.seoProjection;
  if (!projection || !Number.isInteger(projection.before) || !Number.isInteger(projection.after)
    || projection.before < 0 || projection.after > 100 || projection.after <= projection.before
    || !Array.isArray(projection.corrected) || !projection.corrected.length
    || new Set(projection.corrected).size !== projection.corrected.length
    || !projection.corrected.every(code => targets.includes(code as RankMathSeoTarget))) return false;
  return (Object.keys(rankFields) as RankMathSeoTarget[]).every(code => {
    const field = rankFields[code], text = result[field];
    if (!projection.corrected.includes(code)) return text === original[field];
    return typeof text === "string" && !!text && text !== original[field] && text.trim() === text
      && [...text].length <= (field === "title" ? 70 : 170) && !/[<>\p{C}]/u.test(text);
  });
}

function manualEditorLink(connection: SiteWordPressConnection, contentId: number) {
  if (!Number.isSafeInteger(contentId) || contentId <= 0) return null;
  try {
    const url = new URL(connection.siteUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, "") + "/wp-admin/post.php";
    url.search = new URLSearchParams({ post: String(contentId), action: "edit" }).toString();
    return url.href;
  } catch { return null; }
}

export default function WordPressManagement({ accountId, viewerId, connection, aiEdits, onAiEditsRefresh, onInteractionChange }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), ec = wordPressElementorCopy(locale);
  wordPressReadScope(viewerId,accountId);
  const keyFor = useCallback((path:string) => viewerId ? JSON.stringify([viewerId,accountId,connection.siteUrl,path]) : null,[viewerId,accountId,connection.siteUrl]);
  const scoreScope = useMemo(()=>viewerId ? JSON.stringify([viewerId,accountId,connection.id,connection.version,connection.siteUrl]) : null,[viewerId,accountId,connection.id,connection.version,connection.siteUrl]);
  const initialListKey = keyFor(`/api/sites/wordpress/content?${new URLSearchParams({connectionId:connection.id,connectionVersion:String(connection.version),kind:"pages",page:"1",perPage:String(listRows)})}`);
  const [searchText, setSearchText] = useState(""), [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [folded,setFolded]=useState(false),[speaking,setSpeaking]=useState(false);
  const [ink,setInk]=useState("#3745bd"), [paint,setPaint]=useState<"text"|"background">("text");
  const [inspector,setInspector]=useState<"color"|"fields"|"add"|"image"|"link"|"up"|"down"|"remove"|null>(null);
  const [image,setImage]=useState<number|null>(null), [depth,setDepth]=useState(0);
  const [blockType,setBlockType]=useState<"paragraph"|"heading"|"button"|"image">("paragraph");
  const [label,setLabel]=useState(""), [address,setAddress]=useState(""), [atEnd,setAtEnd]=useState(false);
  const [draft,setDraft] = useState<Record<number,string>>({});
  const [mobile,setMobile] = useState(false), [expanded,setExpanded] = useState(false);
  const [zoom,setZoom] = useState(90);
  const zoomCopy = designCopy(locale);
  const [trashInfo,setTrashInfo] = useState<string | null>(null);
  const [lastTrashed,setLastTrashed] = useState<{id:number;title:string;revision:string}|null>(null);
  const [newPage, setNewPage] = useState(emptyPage);
  const [pageRecovery, setPageRecovery] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [optimizingFinding, setOptimizingFinding] = useState("");
  const [kind, setKind] = useState<SiteContentKind>("pages"), [screen, setScreen] = useState<Screen>("list");
  const [list, setList] = useState<SiteContentList | null>(()=>initialListKey ? recentWordPressList(initialListKey) : null), [page, setPage] = useState(1);
  const [listRequestKey,setListRequestKey] = useState<string|null>(initialListKey);
  const [scores,setScores] = useState<Map<number,WordPressSeoScore>>(()=>new Map());
  const [scoresListKey,setScoresListKey] = useState<string|null>(null);
  const [scoresForList,setScoresForList] = useState<SiteContentList|null>(null);
  const [scoresLoading,setScoresLoading]=useState(false);
  const scoreRead = useRef<Promise<void>|null>(null);
  const listKeyRef=useRef(listRequestKey);listKeyRef.current=listRequestKey;
  const [document, setDocument] = useState<SiteWordPressDocument | null>(null);
  const activeSeo = document && seoFields(document);
  const nativeSeo = Boolean(document?.nativeSeo && !document.rankMath);
  const rm = wordPressRankMathCopy(locale,nativeSeo);
  const [audit, setAudit] = useState<SiteWordPressSeoAudit | null>(null);
  const scoreDescription = useId();
  const [previewGrade,setPreviewGrade] = useState<(Pick<SiteWordPressDocument,"kind"|"id"|"revision"> & {scope:string|null; quality:SiteWordPressSeoAudit["quality"]}) | null>(null);
  const onPreviewQuality = useCallback((page:SiteWordPressDocument,value:SiteWordPressSeoAudit["quality"])=>{
    const quality = checkedWordPressSeoQuality(value);
    if (!quality || quality.score === null) return;
    const {id,kind,revision} = page;
    rememberWordPressSeoScore(scoreScope,page,{contentRevision:revision,score:quality.score,quality});
    setPreviewGrade({scope:scoreScope,id,kind,revision,quality});
  },[scoreScope]);
  const [seoFocus, setSeoFocus] = useState("");
  const [seoDraft, setSeoDraft] = useState<SeoDraft | null>(null);
  const [seoReview, setSeoReview] = useState<{ id: string; before: SiteWordPressSeoAudit; projection?: SeoProjection; after?: SiteWordPressSeoAudit | null } | null>(null);
  const [openSnippet, setOpenSnippet] = useState(false);
  const [rankReview, setRankReview] = useState<RankReview | null>(null);
  const [writingRank, setWritingRank] = useState(false);
  const seoOutcome = wordPressSeoOutcomeCopy(locale);
  const seoEditing=useRef(seoDraft);
  useLayoutEffect(()=>{seoEditing.current=seoDraft;},[seoDraft]);
  const [change, setChange] = useState<SiteWordPressChange | null>(null);
  const [history, setHistory] = useState<SiteHistoryResult | null>(null), [historyPage, setHistoryPage] = useState(1);
  const [instruction, setInstruction] = useState(""), [reviewed, setReviewed] = useState(false);
  const [after, setAfter] = useState(true), [previewField, setPreviewField] = useState<"title" | "excerpt" | "content">("content");
  const [previewCurrent, setPreviewCurrent] = useState(false), [verifiedRevision, setVerifiedRevision] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null), [confirming, setConfirming] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [companionOpen,setCompanionOpen] = useState(false);
  const [companionCheck,setCompanionCheck] = useState(0);
  const companionLabel = wordPressLibraryCopy(locale).title;
  const [recovery, setRecovery] = useState<{ run: () => void; history: boolean } | null>(null);
  const [quotaUpdate, setQuotaUpdate] = useState<{ snapshot: Props["aiEdits"]; remaining: number } | null>(null);
  const [designInteraction, setDesignInteraction] = useState({dirty:false,busy:false});
  const [companionInteraction, setCompanionInteraction] = useState({dirty:false,busy:false});
  const [rankInteraction,setRankInteraction]=useState({dirty:false,busy:false});
  const [overviewInteraction,setOverviewInteraction]=useState({dirty:false,busy:false});
  const [overviewFocus,setOverviewFocus]=useState<OverviewRef|null>(null);
  const remaining = quotaUpdate && aiEdits === quotaUpdate.snapshot ? quotaUpdate.remaining : aiEdits?.remaining;
  const unlimited = aiEdits?.unlimited === true;
  const studio = aiEdits?.wallet === "studio";
  const editCost = studio ? SITE_EDIT_CREDITS : 1;
  const seoCost = studio ? SITE_SEO_CREDITS : 1;
  const canGenerate = unlimited || typeof remaining === "number" && remaining >= editCost;
  const pageCost = studio ? SITE_PAGE_CREDITS : 1;
  const canCreateWithAi = unlimited || typeof remaining === "number" && remaining >= pageCost;
  const canOptimize = unlimited || typeof remaining === "number" && remaining >= seoCost;
  const spent = (amount: number) => {
    if (!unlimited && remaining !== undefined) setQuotaUpdate({ snapshot: aiEdits, remaining: Math.max(0, remaining - amount) });
  };
  const alive = useRef(true), controller = useRef<AbortController | null>(null), sequence = useRef(0), mutating = useRef(false), approvalPending = useRef(false);
  const parts = useMemo(() => document ? editableTextParts(document) : [], [document]);
  const patch = useMemo(() => document ? textPatch(document,parts,draft) : {},[document,draft,parts]);
  const manualDirty = Object.keys(patch).length > 0;
  const [spacing,setSpacing]=useState<BlockSpace|null>(null);
  const [spacingBusy,setSpacingBusy]=useState(false);
  const [publishedSpace,setPublishedSpace]=useState<{scope:string;values:Record<string,number>}|null>(null);
  const [publishedStyle,setPublishedStyle]=useState<{scope:string;values:Record<string,WidgetStyle>}|null>(null);
  const [designProposal,setDesignProposal]=useState<DesignProposal>();
  const [layout,setLayout]=useState<{scope:string;report:LayoutReport}|null>(null);
  const spaceScope=JSON.stringify([accountId,connection.id,connection.version,document?.kind,document?.id,document?.revision]);
  const layoutReport=layout?.scope===spaceScope?layout.report:undefined;
  const onLayoutReport=useCallback((report:LayoutReport)=>setLayout({scope:spaceScope,report}),[spaceScope]);
  const verifiedSpace=useCallback((values:Record<string,number|WidgetStyle>,appearance:boolean)=>{
    if(appearance)setPublishedStyle({scope:spaceScope,values:values as Record<string,WidgetStyle>});
    else setPublishedSpace({scope:spaceScope,values:values as Record<string,number>});
  },[spaceScope]);
  const blocks=useMemo(()=>spacingBlocks(parts),[parts]);
  const spacingPreview=useMemo(()=>document?.status==="publish" && document.editor.kind==="elementor" && blocks.size
    ? {page:document.id,keys:[...blocks.keys()],values:publishedSpace?.scope===spaceScope?publishedSpace.values:undefined,
        styles:publishedStyle?.scope===spaceScope?publishedStyle.values:undefined,...(spacing?.before?{widget:spacing.widget}:spacing)}
    : undefined,[document,blocks,publishedSpace,publishedStyle,spaceScope,spacing]);
  const spaceDirty=spacing?.appearance ? spacing.style!==undefined && !sameWidgetStyle(spacing.style,spacingPreview?.styles?.[spacing.widget])
    : spacing?.gap!==undefined && spacing.gap!==(spacingPreview?.values?.[spacing.widget]??0);
  const spaceSelected=spacingWidget(selected===null?undefined:parts[selected]);
  const collisions=layoutReport?.collisions??[];
  const editing = useRef({document,dirty:manualDirty});editing.current={document,dirty:manualDirty};
  const aiMarker = /^\[(?:ELEMENTOR:([^\]]+)|WP:(title|excerpt|content):(\d+):(\d+)|BLOCK:(\d+))\] /u.exec(instruction);
  const targetText = aiMarker?.[5] ? t("wpParent")+" · "+(document?.content.blockMap?.blocks.find(b=>b.start===Number(aiMarker[5]))?.name ?? "") : aiMarker && parts.find(part=>aiMarker[1] ? part.elementorKey===aiMarker[1] : part.field===aiMarker[2] && part.start===Number(aiMarker[3]) && part.end===Number(aiMarker[4]))?.text;
  const creating = screen === "create" && Object.values(newPage).some(text => text.trim());
  const rankPending = screen === "optimization" && rankReview?.state === "proposed";
  const brief=instruction.slice(aiMarker?.[0].length??0).trim();
  const pageCommand=screen==="proposal" && kind==="pages" && !manualDirty && connection.capabilities.editPages!==false ? pageAction(brief) : null;
  const visual=screen==="proposal" && document?.status==="publish" ? visualRequest(brief,selected!==null) : null;
  const designScope=visual?.design;
  const spaceCommand=visual && !designScope && !visual.text && spacingPreview
    ? spacingIntent(brief,blocks,spaceSelected,collisions,visual.appearance):null;
  const dirty = spaceDirty || overviewInteraction.dirty || creating || manualDirty || screen === "proposal" && Boolean(instruction.replace(/^\[(?:ELEMENTOR|WP|BLOCK):[^\]]+\]/u,"").trim()) || designInteraction.dirty || rankInteraction.dirty || rankPending;
  const busy = spacingBusy || overviewInteraction.busy || pageWrites.has(pending) || speaking || ["proposal","apply","restore","reconcile","trash"].includes(pending || "") || confirming || designInteraction.busy || companionInteraction.busy || rankInteraction.busy;
  const changedElementor = parts.filter((part,index)=>part.elementorKey && draft[index] !== undefined && draft[index] !== part.text);
  const elementorError = changedElementor.some(part=>new TextEncoder().encode(draft[parts.indexOf(part)]).length>8000) ? ec.tooLong : changedElementor.length>100 ? ec.tooMany : null;
  useEffect(()=>{
    if (!expanded) return;
    const escape = (event:KeyboardEvent)=>{ if (event.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  },[expanded]);
  const context = useMemo(() => ({ connectionId: connection.id, connectionVersion: connection.version }), [connection.id, connection.version]);
  const query = useCallback((values: Record<string, string | number>) => new URLSearchParams(Object.entries({ ...context, ...values }).map(([key, value]) => [key, String(value)])).toString(), [context]);
  const documentPath = (id:number) => `/api/sites/wordpress/content/${kind}/${id}?${query({})}`;
  const previewPath = (id:number) => `/api/sites/wordpress/content/${kind}/${id}/preview?${query({})}`;

  useEffect(() => { onInteractionChange({ dirty, busy }); }, [busy, dirty, onInteractionChange]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); onInteractionChange({ dirty: false, busy: false }); }; }, [onInteractionChange]);

  const perform = useCallback(async <T,>(path: string, operation: Exclude<Pending, null>, commit: (value: T) => void, body?: unknown, recoverHistory?: () => void, quota?: Props["aiEdits"], onFailure?: (code: string) => void): Promise<T | undefined> => {
    controller.current?.abort(); const request = new AbortController(); controller.current = request; const revision = ++sequence.current;
    mutating.current = pageWrites.has(operation) || ["proposal", "apply", "restore", "reconcile"].includes(operation); setPending(operation); setErrorCode(null); setNotice(null); setRecovery(null);
    try {
      const notify = operation === "proposal" ? (value: number) => {
        if (alive.current && !request.signal.aborted && revision === sequence.current) setProgress(value);
      } : undefined;
      notify?.(0);
      const result = await requestWordPressJson<T>(path, accountId, request.signal, body === undefined ? "GET" : "POST", body, false, notify);
      if (alive.current && !request.signal.aborted && revision === sequence.current) { commit(result); return result; }
    } catch (error) {
      if (alive.current && !request.signal.aborted && revision === sequence.current) {
        const code = siteRequestErrorCode(error);
        onFailure?.(code);
        if ((operation==="list" || operation==="detail") && invalidatesWordPressRead(code)) {
          setList(null); setScores(new Map());
          if (operation==="detail" && code!=="SITE_CONTENT_CHANGED") {
            setDocument(null); setAudit(null); setDraft({}); setSelected(null);
          }
        }
        const unconfirmed = ["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_INVALID_RESPONSE", "SITE_RECONCILIATION_REQUIRED"].includes(code);
        setErrorCode((operation === "createPage" || operation === "publishPage") && unconfirmed ? "SITE_PAGE_UNCONFIRMED" : code);
        if (code === "SITE_AI_EDITS_EXHAUSTED" && quota && quota.wallet !== "studio") setQuotaUpdate({ snapshot: quota, remaining: 0 });
        if (body === undefined) setRecovery({ run: () => void perform(path, operation, commit), history: false });
        else if (recoverHistory && (["apply", "restore"].includes(operation) || ["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_RECONCILIATION_REQUIRED", "SITE_CHANGE_STATE_CONFLICT", "SITE_CONTENT_CHANGED"].includes(code))) {
          setReviewed(false);
          if (operation === "apply" || operation === "restore") { setChange(null); setScreen("detail"); }
          setRecovery({ run: recoverHistory, history: true });
        }
      }
    }
    finally { if (alive.current && revision === sequence.current) { mutating.current = false; setPending(null); } }
  }, [accountId]);

  const loadList = useCallback((requestedPage: number, force = false) => {
    const path = `/api/sites/wordpress/content?${query({ kind, page: requestedPage, perPage: listRows, ...(searchQuery ? { search: searchQuery } : {}) })}`;
    // The path includes the connection ID and version, content type, page and search.
    const key = keyFor(path);
    if (key) hydrateWordPressList(key);
    const cached = key && recentWordPressList(key);
    const previousKey=listKeyRef.current;
    setListRequestKey(key);
    setList(current=>cached || (previousKey===key?current:null));
    if (!force && cached && key && freshWordPressList(key)) {
      controller.current?.abort(); sequence.current++; setPending(null); setErrorCode(null); setRecovery(null); return;
    }
    const generation = wordPressReadsGeneration();
    void perform<SiteContentList>(path, "list", result => {
      if (generation !== wordPressReadsGeneration()) return;
      if (result.accountId !== accountId || result.kind !== kind || result.page !== requestedPage
        || result.perPage !== listRows || !Array.isArray(result.items)) {
        clearWordPressReads();
        throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
      }
      if (key) rememberWordPressList(key, result);
      setList(result);
    });
  }, [keyFor, accountId, kind, searchQuery, perform, query]);
  useLayoutEffect(() => { if (screen === "list" && !approvalPending.current) void loadList(page); }, [loadList, page, screen]);

  useLayoutEffect(()=>{
    hydrateWordPressSeoScores();
    scoreRead.current=null;
    setScoresLoading(false);
    if (screen!=="list" || !list || list.kind!==kind || list.page!==page) return;
    setScoresListKey(listRequestKey);
    setScoresForList(list);
    setScores(recentWordPressSeoScores(scoreScope,list));
    if (pending || !listRequestKey || !freshWordPressList(listRequestKey)) return;
    const request=new AbortController();
    setScoresLoading(true);
    const reading=readWordPressSeoScores(scoreScope,context,list,request.signal,code=>{
      if (request.signal.aborted) return;
      clearWordPressReads(); setList(null); setScores(new Map()); setErrorCode(code);
      setRecovery({ run:()=>loadList(page,true), history:false });
    }).then(result=>{
      if (!request.signal.aborted) setScores(result);
    },()=>{}).finally(()=>{if(!request.signal.aborted)setScoresLoading(false);});
    scoreRead.current=reading;
    return ()=>{request.abort();if(scoreRead.current===reading)scoreRead.current=null;};
  },[scoreScope,context,screen,list,listRequestKey,kind,page,pending,loadList]);

  useEffect(()=>{
    if (screen!=="list" || !list || list.kind!==kind || list.page!==page || busy || pending || !viewerId
      || !listRequestKey || !freshWordPressList(listRequestKey)) return;
    const request=new AbortController();
    const generation=wordPressReadsGeneration();
    const current=()=>!request.signal.aborted && generation===wordPressReadsGeneration();
    const scoring=scoreRead.current;
    const warm=async()=>{
      // One visible document after the score read, never a crawl of documents,
      // previews or the other content type. Navigation owns those reads.
      await scoring;
      if(!current())return;
      const item=list.items[0];
      if(!item)return;
      const path=`/api/sites/wordpress/content/${kind}/${item.id}?${query({})}`,key=keyFor(path);
      const cached=recentWordPressDocument(key);
      if(cached && cached.modifiedAt===item.modifiedAt && cached.status===item.status)return;
      try{
        const result=await requestWordPressJson<SiteContentDetail>(path,accountId,request.signal,"GET",undefined,true);
        if(!current())return;
        if(result.accountId!==accountId){clearWordPressReads();return;}
        if(result.document?.id!==item.id || result.document.kind!==kind || !result.document.revision)return;
        rememberWordPressDocument(key,result.document);
      }catch{ /* Optional read-only warmup never hides a foreground error. */ }
    };
    const timer=window.setTimeout(()=>{void warm();},50);
    return ()=>{window.clearTimeout(timer);request.abort();};
  },[viewerId,accountId,keyFor,query,list,listRequestKey,kind,page,screen,busy,pending]);

  const guard = async (action: () => void, refreshingCompanion = false) => {
    if (spacingBusy || overviewInteraction.busy || speaking || mutating.current || approvalPending.current || designInteraction.busy || rankInteraction.busy || companionInteraction.busy && !refreshingCompanion) return;
    approvalPending.current = true;
    try {
      if (dirty) { setConfirming(true); if (!await confirmInrcy({ title: t("sensitiveExitTitle"), message: t(spaceDirty || overviewInteraction.dirty || creating || manualDirty || rankInteraction.dirty || rankPending ? "sensitiveExitMessage" : "workspaceUnsavedInstruction"), confirmLabel: t("sensitiveExitConfirm"), cancelLabel: t("sensitiveExitCancel"), variant: "warning" })) return; }
      if (creating) { setNewPage(emptyPage); setPageRecovery(null); }
      if (!alive.current) return; setSpacing(null);setDesignProposal(undefined);setInstruction(""); setDraft({}); setSelected(null); setImage(null); setDepth(0); setInspector(null); setDesignInteraction({dirty:false,busy:false}); if(rankInteraction.dirty)setSeoDraft(null); action();
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  const acceptDocument = (id: number, result: SiteContentDetail) => {
    const current = result.document;
    if (result.accountId !== accountId || !current || current.kind !== kind || current.id !== id || !current.revision) {
      clearWordPressReads();
      throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
    }
    const item = list?.items.find(entry => entry.id === id);
    if (item && (current.status !== item.status || plainSiteText(current.title.rendered) !== plainSiteText(item.title)
      || (item.modifiedAt && current.modifiedAt && Date.parse(item.modifiedAt) !== Date.parse(current.modifiedAt)))) clearWordPressReads();
    if (editing.current.dirty && editing.current.document?.revision!==current.revision) throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
    rememberWordPressDocument(keyFor(documentPath(id)),current);
    setDocument(previous=>previous?.id===current.id && previous.kind===current.kind && previous.revision===current.revision && JSON.stringify(previous)===JSON.stringify(current) ? previous : current);
  };
  const loadSeoDocument = (id: number, mode: "open" | "rankMathReload" = "open") => perform<SiteContentDetail & SiteContentAudit>(
    `/api/sites/wordpress/content/${kind}/${id}/audit?${query({ includeDocument: 1 })}`, "audit", result => {
      if (!result.audit || result.audit.contentRevision !== result.document?.revision) {
        clearWordPressReads();
        throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
      }
      if(mode === "open" && seoEditing.current && seoEditing.current.revision!==result.document.revision)throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
      acceptDocument(id, result);
      // Only a validated SEO reload can resolve an uncertain write. Use
      // the server values even if the write left the document revision intact.
      setSeoDraft(current=>mode === "open" && matchesSeoDraft(current,result.document)?current:null);
      setAudit(result.audit);
      rememberWordPressAudit(keyFor(documentPath(id)),result.document,result.audit);
      rememberWordPressSeoScore(scoreScope,result.document,result.audit);
    });
  const [openingTitle,setOpeningTitle]=useState("");
  const overview=(ref:OverviewRef|null)=>void guard(()=>{
    controller.current?.abort();sequence.current++;
    setPending(null);setRecovery(null);setErrorCode(null);setNotice(null);setTrashInfo(null);
    setOverviewFocus(ref);setScreen("overview");setDocument(null);setAudit(null);setSeoDraft(null);setRankReview(null);
    setChange(null);setExpanded(false);setPreviewGrade(null);
  });
  const inspectFromOverview=(ref:OverviewRef)=>void guard(()=>{
    if(kind!==ref.kind){setPage(1);setSearchText("");setSearchQuery("");setList(null);}
    setKind(ref.kind);setScreen("audit");setOpeningTitle(ref.title);setSeoFocus("");setOpenSnippet(false);
    const path="/api/sites/wordpress/content/"+ref.kind+"/"+ref.id+"/audit?"+query({includeDocument:1});
    void perform<SiteContentDetail & SiteContentAudit>(path,"audit",result=>{
      const current=result.document;
      if(result.accountId!==accountId || current?.id!==ref.id || current.kind!==ref.kind || !result.audit || current.revision!==result.audit.contentRevision)
        throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
      setDocument(current);setAudit(result.audit);rememberWordPressSeoScore(scoreScope,current,result.audit);
    });
  });
  const openDocument = (id: number, view:"detail" | "audit" | "design" = "detail") => void guard(() => {
    setPreviewGrade(null);
    setSeoFocus(""); setSeoDraft(null); setOpenSnippet(false); setRankReview(null);
    const key=keyFor(documentPath(id)),snapshot=recentWordPressDocument(key);
    const item=list?.items.find(entry=>entry.id===id);
    setOpeningTitle(plainSiteText(item?.title || ""));
    setPublishedSpace(null);setPublishedStyle(null);setLayout(null);
    const cached=view!=="detail" ? snapshot : snapshot && item && snapshot.status===item.status
      && (!item.url || snapshot.url===item.url)
      && plainSiteText(snapshot.title.rendered)===plainSiteText(item.title)
      && (!item.modifiedAt || snapshot.modifiedAt && Date.parse(snapshot.modifiedAt)===Date.parse(item.modifiedAt)) ? snapshot : null;
    setTrashInfo(null); setScreen(view); setDocument(cached); setAudit(cached?recentWordPressAudit(key,cached.revision):null); setChange(null); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false);
    if (view === "audit") void loadSeoDocument(id);
    else {
      if (view==="detail" && cached && cached.status==="publish" && cached.siteUrl===connection.siteUrl
        && cached.url && cached.url===item?.url && item.modifiedAt && listRequestKey && freshWordPressList(listRequestKey)
        && freshWordPressEditor(key,cached,previewPath(id),accountId)) {
        controller.current?.abort(); sequence.current++;
        setPending(null); setErrorCode(null); setRecovery(null); setNotice(null);
        return;
      }
      const includePreview = view === "detail" && !cached;
      const path = documentPath(id) + (includePreview ? "&includePreview=1" : "");
      void perform<SiteContentDetail & { preview?: WordPressTheme | null }>(path, "detail", result => {
        acceptDocument(id, result);
        if (includePreview && result.preview !== undefined) {
          try {
            rememberWordPressTheme(result.document,previewPath(id),accountId,result.preview);
            if (result.preview?.quality) onPreviewQuality(result.document,result.preview.quality);
          } catch (error) {
            setDocument(null);
            throw error;
          }
        }
      });
    }
  });
  const openScreen = (next: Screen) => void guard(() => {
    setOpenSnippet(false); setRankReview(null);
    // A late history or detail response must not reopen an abandoned view.
    controller.current?.abort(); sequence.current++; setPending(null); setRecovery(null);
    if (next !== "detail" && next !== "proposal") setExpanded(false);
    setReviewed(false); setScreen(next); setErrorCode(null); setNotice(null);
    if (!document) return;
    if (next === "audit") {
      if (rankReview || activeSeo) { void loadSeoDocument(document.id, "rankMathReload"); return; }
      if (audit?.contentRevision!==document.revision) setAudit(recentWordPressAudit(keyFor(documentPath(document.id)),document.revision));
      void perform<SiteContentAudit>(`/api/sites/wordpress/content/${kind}/${document.id}/audit?${query({})}`, "audit", result => {
        if(seoEditing.current && seoEditing.current.revision!==result.audit.contentRevision)throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
        setAudit(result.audit);rememberWordPressAudit(keyFor(documentPath(document.id)),document,result.audit);rememberWordPressSeoScore(scoreScope,document,result.audit);
      });
    }
    if (next === "history") loadHistory(1);
  });
  const loadHistory = (requestedPage: number) => {
    if (!document) return; setHistoryPage(requestedPage); setHistory(null);
    void perform<SiteHistoryResult>(`/api/sites/wordpress/history?${query({ kind, contentId: document.id, page: requestedPage })}`, "history", setHistory);
  };
  const recoverHistory = () => { setScreen("history"); loadHistory(1); };
  const improvementFields = document ? wordPressImprovementFields(document) : [];
  const canImprove = improvementFields.length > 0 || Boolean(targetText);
  const seoPriority = audit && primaryWordPressSeoAction(audit, Boolean(activeSeo));
  const rankTargets = document && audit ? rankMathSeoTargets(document, audit) : [];
  const snippetSuggestion = useMemo(() => document && audit && !seoDraft && (!nativeSeo || nativeSeoFieldAllowed(document,audit,"description"))
    ? suggestWordPressDescription(audit, document, locale) : null, [audit,document,locale,seoDraft,nativeSeo]);
  const reviewSnippet = (description: string) => {
    if (!document || !audit || document.revision !== audit.contentRevision || busy || pending || seoDraft || recovery?.history) return;
    if(nativeSeo && !nativeSeoFieldAllowed(document,audit,"description"))return;
    setSeoDraft({...seoDraftContext(document),title:activeSeo?.title || audit.metrics.title.value || plainSiteText(document.title.rendered),description});
    setErrorCode(null); setOpenSnippet(true); setScreen("audit");
  };
  const seoPriorityLabel = seoPriority && (wordPressSeoQualityCopy(locale).findings as Record<string, {title:string}>)[seoPriority.code]?.title;
  const seoReady = Boolean(rankTargets.length || seoPriority || audit && !audit.quality && !audit.findings.some(f => f.action));
  const canEditSeo = canImprove || Boolean(seoPriority?.action?.fields.includes("content") && document?.editableFields.includes("content"));
  const canOptimizePage = canEditSeo || rankTargets.length > 0;
  const prepareReview = (result: SiteChangeResult) => {
    const target = result.change;
    setSeoReview(null);
    setChange(target);
    setDraft({}); setSelected(null); setImage(null); setDepth(0); setInspector(null); setExpanded(false);
    setPreviewField(target.changedFields.includes("content") ? "content" : target.changedFields[0] || "title");
    setInstruction(""); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false); setAfter(true); setScreen("review");
  };
  const showSpace=(widget:string,gap?:number,source?:BlockSpace["source"],appearance=false,style?:WidgetStyle,settingsRevision?:string)=>{
    const item=blocks.get(widget);
    if(!item||!spacingPreview||manualDirty)return;
    setErrorCode(null);setRecovery(null);setNotice(null);setFolded(false);setInspector(null);
    setSelected(item.index);setImage(null);setScreen("detail");setInstruction("");setSpacing({widget,gap,source,appearance,style,settingsRevision});
  };
  const generate = async (objective: "content" | "seo", recommendation?: string, finding = "") => {
    const seo = objective === "seo";
    const priorities = audit?.findings.filter(f => f.status === "warning" || f.status === "fail").map(f => f.code) ?? [];
    const request = seo ? recommendation || wordPressSeoRequest([seoPriority ? "[SEO:all]" : "", t("wordpressSeoInstruction"), ...priorities].join(" ").trim(), seoFocus) : instruction.trim();
    if (speaking || !document || !request.replace(/^\[(?:ELEMENTOR|WP|BLOCK):[^\]]+\]/u,"").trim() || !(seo ? canOptimize && (recommendation ? canEditSeo : canOptimizePage) : canGenerate && canImprove) || mutating.current || approvalPending.current || recovery?.history) return;
    if (seo && (!audit || audit.contentRevision !== document.revision || !recommendation && !seoReady || pending === "audit" || rankInteraction.dirty)) return;
    if(!seo && designScope){
      const state=document.design;
      if(!state || !state.canPage || designScope==="site" && (!state.canSite || state.page.current)){
        setNotice(null);setErrorCode(state?"SITE_PERMISSION_DENIED":"SITE_CONTENT_UNSUPPORTED");return;
      }
      if(brief.length>1200){setErrorCode("SITE_WORDPRESS_REQUEST_UNCLEAR");return;}
      const prepared=await perform<Omit<DesignProposal,"scope">&{accountId:string}>("/api/sites/wordpress/design","proposal",result=>{
        const design=parseDesign(result.design);
        if(result.accountId!==accountId||!design||typeof result.summary!=="string")throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
        setDesignProposal({scope:designScope,design,summary:result.summary});
        setScreen("design");setSelected(null);setImage(null);setExpanded(false);setInstruction("");
      },{...context,kind,contentId:document.id,revision:document.revision,requestId:crypto.randomUUID(),locale,
        instruction:brief,scope:designScope,operation:"suggest",design:state.page.current??state.site.current,
        pageRevision:state.page.revision,siteRevision:state.site.revision},undefined,aiEdits);
      if(!alive.current)return;
      if(prepared)spent(editCost);
      onAiEditsRefresh();
      return;
    }
    if(!seo && spaceCommand?.appearance){
      if(!spaceCommand.widget){setErrorCode(null);setNotice("wpLookSelect");return;}
      if(!document.siteCompanion || (!supportsWidgetFont(document.siteCompanion) && appearanceFields(brief).includes("font"))){showSpace(spaceCommand.widget,undefined,undefined,true);return;}
      const prepared=await perform<LookSuggestion>("/api/sites/wordpress/appearance/suggest","proposal",result=>{
        const style=parseWidgetStyle(result.style);
        if(result.accountId!==accountId || result.widget!==spaceCommand.widget || !style)throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
        showSpace(result.widget,undefined,"ai",true,style,result.settingsRevision);
      },{...context,kind,id:document.id,revision:document.revision,requestId:crypto.randomUUID(),locale,
        instruction:brief,selected:spaceSelected??null,collisions:[]},undefined,aiEdits);
      if(!alive.current)return;
      if(prepared)spent(editCost);
      onAiEditsRefresh();
      return;
    }
    if(!seo && spaceCommand){
      // Older versions can show the change locally but cannot save it.
      // Do not spend AI credits on a proposal that cannot be published.
      if(!document.siteCompanion || spaceCommand.quoted && !spaceCommand.widget){
        if(spaceCommand.widget)showSpace(spaceCommand.widget,spaceCommand.gap,"local");
        else {setErrorCode(null);setNotice("wpSpaceHint");}
        return;
      }
      let failed="";
      const prepared=await perform<SpaceSuggestion>("/api/sites/wordpress/spacing/suggest","proposal",result=>{
        if(result.accountId!==accountId || !blocks.has(result.widget) || ![8,16,24,32,48,64].includes(result.gap)
          || spaceCommand.quoted && result.widget!==spaceCommand.widget)throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
        showSpace(result.widget,result.gap,"ai",false,undefined,result.settingsRevision);
      },{...context,kind,id:document.id,revision:document.revision,requestId:crypto.randomUUID(),locale,
        instruction:brief,selected:spaceSelected??null,collisions},undefined,aiEdits,code=>{failed=code;});
      if(!alive.current)return;
      if(prepared)spent(editCost);
      else if(["SITE_AI_UNAVAILABLE","SITE_NOTHING_TO_APPLY","SITE_AI_INVALID_RESPONSE"].includes(failed)
        && spaceCommand.widget && collisions.includes(spaceCommand.widget))
        showSpace(spaceCommand.widget,spaceCommand.gap,"local");
      else if(failed==="SITE_NOTHING_TO_APPLY"){setErrorCode(null);setNotice("wpSpaceHint");}
      onAiEditsRefresh();
      return;
    }
    setOptimizingFinding(finding);
    if (seo && !recommendation) {
      setRankReview(null); setScreen("optimization");
      const original = activeSeo;
      if (audit && original && rankTargets.length) {
        setWritingRank(true);
        let nothingToApply = false;
        const proposal = await perform<RankSuggestion>(rankPath, "proposal", result => {
          if (!checkedRankSuggestion(result, rankTargets, original)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
          setRankReview({...result, before:audit, original, native:nativeSeo, state:"proposed"});
        }, {
          ...context, kind, contentId:document.id, revision:document.revision, seoRevision:original.revision,
          operation:"suggest", ...(nativeSeo?{provider:"native"}:{}), measured:true, expectedTargets:rankTargets, requestId:crypto.randomUUID(), locale, focus:seoFocus.trim().slice(0,120),
        }, undefined, aiEdits, code => { nothingToApply = code === "SITE_NOTHING_TO_APPLY"; });
        if (!alive.current) return;
        setWritingRank(false);
        // The server explicitly released the reservation. Never start a second
        // operation after a paid suggestion, quota denial or an uncertain result.
        if (!nothingToApply || !seoPriority || !canEditSeo) {
          if (proposal) spent(seoCost);
          onAiEditsRefresh();
          return;
        }
      }
    }
    const prepared = await perform<SiteChangeResult & {replayed?:boolean; seoProjection?:SeoProjection}>("/api/sites/wordpress/proposals", "proposal", result => {
      prepareReview(result);
      if (seo && audit) setSeoReview({id: result.change.id, before: audit, projection:result.seoProjection});
    }, {
      ...context, kind, contentId: document.id, revision: document.revision,
      mode: "ai", instruction: request, locale, ...(seo ? { objective: "seo" } : {}),
    }, recoverHistory, aiEdits);
    if (!alive.current) return;
    if (prepared?.change.status === "proposed" && !prepared.replayed) spent(seo ? seoCost : editCost);
    onAiEditsRefresh();
  };
  const prepareManual = async (operation?:BlockOperation) => {
    if (!document || (operation ? manualDirty || !blockResult : !manualDirty) || elementorError || mutating.current || approvalPending.current || recovery?.history) return;
    await perform<SiteChangeResult>("/api/sites/wordpress/proposals","proposal",prepareReview,{
      ...context, kind, contentId:document.id, revision:document.revision, mode:"manual", patch:operation ? {content:blockResult} : patch, ...(operation ? {blockOperation:operation}:{}),
    }, recoverHistory);
  };
  const trash = async (item:Pick<SiteContentList["items"][number],"id"|"title"|"status"|"modifiedAt">,expected?:string) => {
    if (pending || mutating.current || approvalPending.current) return;
    approvalPending.current=true; setConfirming(true); setTrashInfo(null);
    const path = `/api/sites/wordpress/content/${kind}/${item.id}`;
    const request = new AbortController();
    controller.current?.abort(); controller.current=request; sequence.current++;
    try {
      const confirmed = await confirmInrcy({title:t("wpTrashTitle"),message:t("wpTrashMessage",{title:plainSiteText(item.title)||t("workspaceUntitled")}),
        confirmLabel:t("wpTrashConfirm"),cancelLabel:t("workspaceCancel"),variant:"warning"});
      if (!confirmed || !alive.current || request.signal.aborted) return;
      setPending("trash"); setErrorCode(null); setRecovery(null);
      const {document:current} = await requestWordPressJson<SiteContentDetail>(path+"?"+query({}), accountId, request.signal);
      if (!alive.current || request.signal.aborted) return;
      if (current.id !== item.id || current.kind !== kind || current.status !== item.status || (expected && current.revision!==expected) ||
        (item.modifiedAt && current.modifiedAt && Date.parse(item.modifiedAt)!==Date.parse(current.modifiedAt)) ||
        plainSiteText(current.title.rendered) !== plainSiteText(item.title)) throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
      if (kind==="pages" && (!current.siteCompanion || Number(current.siteCompanion.split(".")[1])<2)) {
        setTrashInfo("wpTrashUpdate"); return;
      }
      const {result} = await requestWordPressJson<{result:{verified:boolean;status:string;id:number;kind:string;revision?:string}}>(
        kind==="pages"?"/api/sites/wordpress/pages/trash":path,accountId,request.signal,kind==="pages"?"POST":"DELETE",
        { ...context, expectedRevision:current.revision, ...(kind==="pages"?{operation:"trash",contentId:item.id,confirm:true}:{}) });
      if (!result?.verified || result.id!==item.id || result.kind!==kind || result.status!=="trash" ||
        (kind==="pages" && !/^[a-f0-9]{64}$/u.test(result.revision??""))) throw new SiteConnectionRequestError("SITE_RECONCILIATION_REQUIRED");
      if (!alive.current || request.signal.aborted) return;
      setLastTrashed(kind==="pages" && result.revision?{id:item.id,title:plainSiteText(item.title)||t("workspaceUntitled"),revision:result.revision}:null);
      setTrashInfo("wpTrashed"); setList(null);
      if (screen!=="list") {
        setScreen("list");setInstruction("");setDocument(null);setSelected(null);setExpanded(false);setChange(null);setNotice(null);setAudit(null);
      }
      if (page>1 && list?.items.length===1) setPage(page-1);
      else if(screen==="list") void loadList(page,true);
    } catch (error) {
      if (!alive.current || request.signal.aborted) return;
      const code=siteRequestErrorCode(error);
      if (["SITE_REQUEST_FAILED","SITE_TIMEOUT","SITE_RECONCILIATION_REQUIRED"].includes(code)) setTrashInfo("wpTrashUncertain");
      else setErrorCode(code);
      clearWordPressReads();
      setRecovery({run:()=>{setTrashInfo(null);loadList(page,true);},history:false});
    } finally {
      approvalPending.current=false;
      if (alive.current) { setConfirming(false); setPending(value=>value==="trash"?null:value); }
    }
  };
  const restoreDraft=async()=>{
    if(!lastTrashed || pending || busy || mutating.current || approvalPending.current)return;
    approvalPending.current=true;setConfirming(true);
    try {
      if(!await confirmInrcy({title:t("wpRestoreDraft"),message:t("wpRestoreDraftMessage",{title:lastTrashed.title}),
        confirmLabel:t("wpRestoreDraft"),cancelLabel:t("workspaceCancel")}) || !alive.current)return;
      const restored=await perform<{result:{verified:boolean;status:string;id:number;kind:string}}>("/api/sites/wordpress/pages/trash","trash",({result})=>{
        if(!result?.verified || result.status!=="draft" || result.id!==lastTrashed.id || result.kind!=="pages")throw new SiteConnectionRequestError("SITE_RECONCILIATION_REQUIRED");
        setLastTrashed(null);setTrashInfo("wpPageSaved");
      },{...context,operation:"restore",contentId:lastTrashed.id,expectedRevision:lastTrashed.revision,confirm:true});
      if(restored && alive.current)loadList(page,true);
    } finally {approvalPending.current=false;if(alive.current)setConfirming(false);}
  };
  const submitInstruction=()=>{
    if(!document || busy || recovery?.history)return;
    if(pageCommand==="trash")return void trash({...document,title:document.title.rendered},document.revision);
    if(pageCommand==="create"){
      const name=brief.match(/["«“]([^"»”]{1,180})["»”]/u)?.[1]?.trim()??"";
      setNewPage({...emptyPage,title:name,instruction:brief});setPageRecovery(null);
      setScreen("create");setInstruction("");setExpanded(false);setDocument(null);setSelected(null);setImage(null);
      setNotice(null);setTrashInfo(null);setAudit(null);setErrorCode(null);setSeoDraft(null);setChange(null);return;
    }
    void generate("content");
  };
  const openChange = (id: string) => {
    void perform<SiteChangeResult>(`/api/sites/wordpress/changes/${encodeURIComponent(id)}?${query({})}`, "change", prepareReview);
  };
  const publishLabel = document?.status === "publish" ? "wordpressPublish" : document?.status === "draft" ? "wordpressSaveDraft" : "wordpressUpdate";
  const updateDocument = (next: SiteWordPressDocument) => {
    setDocument(next); setAudit(null); setReviewed(false);
    setList(current => current?.kind === next.kind ? { ...current, items: current.items.map(item => item.id === next.id
      ? { ...item, title: next.title.raw ?? next.title.rendered, status: next.status, modifiedAt: next.modifiedAt } : item) } : current);
  };
  const refreshDocument = async () => {
    if (!document) return false;
    const refreshed = await perform<SiteContentDetail>(`/api/sites/wordpress/content/${kind}/${document.id}?${query({})}`,"detail", result => {
      acceptDocument(document.id, result);
      setDesignProposal(undefined);
      setAudit(null);
      setReviewed(false);
    });
    return Boolean(refreshed);
  };
  const pageInput = { ...context, title: newPage.title.trim(), instruction: newPage.instruction.trim(), locale };
  const pageInputKey = JSON.stringify(pageInput);
  const recoverPage = pageRecovery === pageInputKey;
  const generatePage = async () => {
    if (busy || mutating.current || (!recoverPage && !canCreateWithAi) || !pageInput.title) return;
    const result = await perform<{ accountId: string; draft: PageCopy; replayed?: boolean }>("/api/sites/wordpress/pages", "generatePage", response => {
      const { draft } = response;
      if (response.accountId !== accountId || (recoverPage && response.replayed !== true) || !draft?.title?.trim() || !draft.content?.trim() || typeof draft.excerpt !== "string"
        || draft.title.length > 180 || draft.content.length > 20000 || draft.excerpt.length > 500) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
      setPageRecovery(null);
    }, { ...pageInput, mode: recoverPage ? "recover" : "ai" }, undefined, aiEdits, code => {
      if (code === "SITE_CHANGE_NOT_FOUND") setPageRecovery(null);
      else if (["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_NETWORK_UNAVAILABLE", "SITE_INVALID_RESPONSE", "SITE_UNAVAILABLE", "SITE_STORAGE_UNAVAILABLE", "SITE_CHANGE_STATE_CONFLICT"].includes(code)) {
        setPageRecovery(pageInputKey);
      }
    });
    if (!alive.current) return;
    if (result && !result.replayed) spent(pageCost);
    onAiEditsRefresh();
    return result?.draft;
  };
  const savePage = async () => {
    if (busy || mutating.current || !newPage.title.trim() || !newPage.content.trim()) return;
    const { title, excerpt, content } = newPage;
    await perform<SiteContentDetail>("/api/sites/wordpress/pages", "createPage", result => {
      const page = result.document;
      if (!Number.isSafeInteger(page?.id) || page.id < 1 || page.status !== "draft" || page.kind !== "pages") throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
      acceptDocument(page.id, result);
      setList(null); setSearchText(""); setSearchQuery(""); setPage(1);
      setNewPage(emptyPage); setPageRecovery(null); setScreen("detail"); setFolded(false); setNotice("wpPageSaved");
    }, { ...context, mode: "create", title: title.trim(), excerpt: excerpt.trim(), content: content.trim() });
  };
  const publishPage = async () => {
    if (pending || busy || mutating.current || approvalPending.current || dirty || errorCode || document?.status !== "draft" || kind !== "pages" || !document.permissions?.publish) return;
    approvalPending.current = true; setConfirming(true);
    try {
      if (!await confirmInrcy({ title: t("wordpressPublish"), message: t("wpPagePublic", { title, site: connection.siteUrl }),
        confirmLabel: t("wordpressPublish"), cancelLabel: t("workspaceCancel"), variant: "warning" }) || !alive.current) return;
      await perform<SiteContentDetail>(`/api/sites/wordpress/content/pages/${document.id}`, "publishPage", result => {
        if (result.document?.status !== "publish" || result.document.revision === document.revision) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
        acceptDocument(document.id, result);
        setChange(null); setAudit(null); setReviewed(false); setList(null); setNotice("wpPagePublished");
      }, { ...context, expectedRevision: document.revision, confirmPublish: true });
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  const refreshSeoDocument = async () => {
    if(!document)return false;
    return Boolean(await loadSeoDocument(document.id, "rankMathReload"));
  };
  const checkRankResult = async (review:RankReview) => {
    if (!document) return;
    const result = await loadSeoDocument(document.id, "rankMathReload");
    if (!alive.current) return;
    const current = result && seoFields(result.document);
    if (result && (!current || seoDraftContext(result.document).native!==review.native)) {
      setRankReview(null); setOpenSnippet(true); setScreen("audit"); setErrorCode("SITE_CONTENT_CHANGED"); return;
    }
    const matches = current && current.revision !== review.original.revision
      && current.title === review.title && current.description === review.description;
    if (review.state === "uncertain" && result && !matches) {
      setRankReview(null); setOpenSnippet(true); setScreen("audit"); return;
    }
    if (matches || review.state === "saved") {
      const next = matches && result?.audit;
      const after = next && next.publicPage?.status === 200 && checkedWordPressSeoQuality(next.quality) ? next : null;
      setRankReview(active => active === review ? {...review,state:"saved",after} : active);
    }
  };
  const applyRankSuggestion = async () => {
    const review = rankReview, active = activeSeo;
    if (!document || !active || !review || review.state !== "proposed" || mutating.current || pending || approvalPending.current
      || nativeSeo !== review.native || active.revision !== review.original.revision || document.revision !== review.before.contentRevision
      || !checkedRankSuggestion(review, rankTargets, active)) return;
    approvalPending.current = true; setConfirming(true);
    try {
      const labels = wordPressSeoCopy(locale);
      const fields = review.seoProjection.corrected.map(code => rankFields[code as RankMathSeoTarget]);
      const confirmed = await confirmInrcy({
        title:rm.confirmTitle, message:[document.url, ...fields.map(field => labels[field]+" · "+review[field])].join("\n\n"),
        confirmLabel:rm.apply, cancelLabel:rm.cancel, variant:"warning",
      });
      if (!alive.current || !confirmed) return;
      const written = await perform<{rankMath:RankReview["original"]}>(rankPath, "apply", ({rankMath}) => {
        if (!validRankMathState(rankMath) || rankMath.revision === active.revision
          || rankMath.title !== review.title || rankMath.description !== review.description)
          throw new SiteConnectionRequestError("SITE_RECONCILIATION_REQUIRED");
        setDocument(withSeoFields(document,rankMath)); setSeoDraft(null);
      }, {
        ...context,kind,contentId:document.id,revision:document.revision,seoRevision:active.revision,
        operation:"apply",...(nativeSeo?{provider:"native"}:{}),confirm:true,...Object.fromEntries(fields.map(field=>[field,review[field]])),
      }, undefined, undefined, () => setRankReview({...review,state:"uncertain"}));
      if (!alive.current || !written) return;
      const saved = {...review, state:"saved" as const};
      setRankReview(saved);
      await checkRankResult(saved);
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  // Keep the verified write and its restore action visible while the public
  // page is checked again. A failed read must never trigger another write.
  const showSeoReview = screen === "review" && change?.status === "applied" && change.id === seoReview?.id
    && (notice === "workspaceApplied" || notice === "workspaceVerified");
  useEffect(() => {
    if (!showSeoReview || !seoReview || seoReview.after !== undefined || !document) return;
    const request = new AbortController();
    const commit = (after: SiteWordPressSeoAudit | null) => {
      if (!request.signal.aborted) setSeoReview(current => current === seoReview ? { ...current, after } : current);
    };
    const path = `/api/sites/wordpress/content/${kind}/${document.id}`;
    void requestWordPressJson<SiteContentAudit>(path + "/audit?" + query({}), accountId, request.signal).then(result => {
      if (request.signal.aborted) return;
      const next = result.audit;
      if (next?.contentRevision !== document.revision || !checkedWordPressSeoQuality(next.quality)
        || document.status === "publish" && next.publicPage?.status !== 200) return commit(null);
      rememberWordPressAudit(keyFor(path + "?" + query({})), document, next);
      rememberWordPressSeoScore(scoreScope, document, next);
      setAudit(next);
      commit(next);
    }).catch(() => commit(null));
    return () => request.abort();
  }, [showSeoReview, seoReview, document, kind, query, accountId, keyFor, scoreScope]);
  const selectPart = (index:number,fields=false) => {
    if (busy || instruction.trim() || !parts[index]) return;
    const mixed = document?.editor.kind === "elementor" && Object.keys(patch).length>0 &&
      (parts[index].field === "content" ? patch.title !== undefined || patch.excerpt !== undefined : patch.content !== undefined);
    if (mixed) { void guard(()=>{setSelected(index);setScreen("detail");}); return; }
    setSelected(index); setScreen("detail"); setImage(null); setDepth(0); setInspector(fields?"fields":null);
  };
  const startAi = () => {
    const marker=(depth>0 || picture) && block ? "[BLOCK:"+block.start+"] " : part?.elementorKey ? "[ELEMENTOR:"+part.elementorKey+"] " : part && part.text.trim() ? "[WP:"+part.field+":"+part.start+":"+part.end+"] " : "";
    void guard(()=>{
      setScreen("proposal"); setInstruction(marker); setSelected(selected); setImage(image); setDepth(depth);
    });
  };
  const apply = async (restore = false) => {
    const target = change;
    if (!document || !target || target.kind !== kind || target.contentId !== document.id || approvalPending.current || mutating.current || recovery?.history) return;
    if (!target.changedFields.length || target.changedFields.some(field => !document.editableFields.includes(field))) return;
    if (restore ? target.status !== "applied" : !reviewed || !canApplyAfterReview(target, document)) return;
    approvalPending.current = true; setConfirming(true);
    try {
      const published = document.status !== "draft" || target.requiresPublishedConfirmation;
      if (restore || published) {
        const confirmed = await confirmInrcy({ title: t(restore ? "workspaceRestoreTitle" : "workspacePublishedTitle"), message: t(restore ? "workspaceRestoreMessage" : "workspacePublishedMessage"), confirmLabel: t(restore ? "workspaceRestore" : publishLabel), cancelLabel: t("workspaceCancel"), variant: "warning" });
        if (!confirmed || !alive.current) { if (alive.current) setReviewed(false); return; }
      }
      await perform<SiteApplyResult>(`/api/sites/wordpress/changes/${encodeURIComponent(target.id)}/${restore ? "restore" : "apply"}`, restore ? "restore" : "apply", result => {
        setChange(result.change); updateDocument(result.document); setVerifiedRevision(null); setPreviewCurrent(false);
        if (confirmedEdit(result, target, restore)) setNotice(restore ? "workspaceRestored" : "workspaceApplied");
        else { setErrorCode(result.change.lastErrorCode || "SITE_RECONCILIATION_REQUIRED"); setRecovery({ run: recoverHistory, history: true }); }
      }, { ...context, version: target.version, confirmPublished: published }, recoverHistory);
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  const reconcile = async (acceptCurrent = false) => {
    if (!document || !change || approvalPending.current || mutating.current) return;
    if (!["applying", "reconcile_required"].includes(change.status)) return;
    if (acceptCurrent && (!reviewed || verifiedRevision !== document.revision)) return;
    approvalPending.current = true; setConfirming(true);
    try {
      if (acceptCurrent && !await confirmInrcy({ title: t("workspaceKeepCurrentTitle"), message: t("workspaceKeepCurrentMessage"), confirmLabel: t("workspaceKeepCurrent"), cancelLabel: t("workspaceCancel"), variant: "warning" })) return;
      if (!alive.current) return;
      await perform<SiteReconcileResult>(`/api/sites/wordpress/changes/${encodeURIComponent(change.id)}/reconcile`, "reconcile", result => {
        setChange(result.change); updateDocument(result.document);
        if (confirmedEdit(result, change)) { setVerifiedRevision(null); setPreviewCurrent(false); setNotice("workspaceVerified"); }
        else if (result.change.status === "applied") { setVerifiedRevision(null); setPreviewCurrent(true); setErrorCode("SITE_CONTENT_CHANGED"); setRecovery({ run: recoverHistory, history: true }); }
        else if (result.change.status === "reconcile_required") { setVerifiedRevision(result.document.revision); setPreviewCurrent(true); }
        else { setVerifiedRevision(null); setPreviewCurrent(true); setNotice("workspaceCurrentKept"); }
      }, { ...context, version: change.version, ...(acceptCurrent ? { acceptCurrentRevision: verifiedRevision } : {}) }, recoverHistory);
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  const fieldNames = new Intl.ListFormat(locale, { type: "conjunction" })
    .format(improvementFields.map(field => t(`workspaceField_${field}`)));
  const capabilityHint = document && <p className={css.compactHint} id="wordpress-capabilities">
    {canImprove ? t("wordpressAvailableFields", { fields: fieldNames }) : t("wordpressNoFields")}{" "}
    {document.editor.kind === "elementor" && !document.elementor || document.editor.kind === "unknown" ? t("wordpressProtectedBody") + " " : null}
    {t("wordpressFieldLimits")}
  </p>;
  const unsupportedChange = Boolean(change && document && change.changedFields.some(field => !document.editableFields.includes(field)));
  const emptyLabel = t("wpEmptyField");
  const [themeReview,setThemeReview]=useState<{key:string;before:string;after:string;show:boolean}|null>(null);
  const reviewTarget = screen==="review" && previewField==="content" && document?.elementor && document.status==="publish"
    && change?.status==="proposed" && change.baseRevision===document.revision
    ? `/api/sites/wordpress/content/${kind}/${document.id}/preview?${query({review:change.id})}` : "";
  const revision=document?.revision;
  useEffect(()=>{
    if (!reviewTarget || !revision) return;
    const controller=new AbortController();
    requestWordPressJson<{pages:{before:string;after:string}|null;revision:string}>(reviewTarget,accountId,controller.signal)
      .then(result=>{
        if (!controller.signal.aborted && result.revision===revision && result.pages?.before.includes("Content-Security-Policy") && result.pages.after.includes("Content-Security-Policy")) {
          setThemeReview({key:reviewTarget,before:result.pages.before,after:result.pages.after,show:true});
        }
      }).catch(()=>{ /* The verified text comparison remains available. */ });
    return ()=>controller.abort();
  },[reviewTarget,accountId,revision]);
  const paired=reviewTarget && themeReview?.key===reviewTarget ? themeReview : null;
  const comparison = useMemo(() => {
    if (!document || !change || screen !== "review") return null;
    if (paired?.show && !previewCurrent) return {...paired,current:""};
    const before = previewHtml(document, change, false, previewField);
    const after = previewHtml(document, change, true, previewField);
    return {
      before: sitePreviewDocument(before, document.siteUrl, emptyLabel, {other:after, side:"before"}),
      after: sitePreviewDocument(after, document.siteUrl, emptyLabel, {other:before, side:"after"}),
      current: previewCurrent ? sitePreviewDocument(document[previewField].rendered, document.siteUrl, emptyLabel) : "",
    };
  }, [change, document, previewCurrent, previewField, screen, emptyLabel, paired]);
  const title = document ? plainSiteText(document.title.raw ?? document.title.rendered) || t("workspaceUntitled") : "";
  const expectedListKey = keyFor(`/api/sites/wordpress/content?${query({kind,page,perPage:listRows,...(searchQuery?{search:searchQuery}:{})})}`);
  const displayedList = listRequestKey===expectedListKey && list?.page === page && list.kind === kind && list.perPage === listRows ? list : null;
  const visibleScores = displayedList && screen === "list"
    ? scoresListKey === expectedListKey && scoresForList === displayedList ? scores : recentWordPressSeoScores(scoreScope, displayedList)
    : null;
  const publishedPages = kind === "pages" && visibleScores ? displayedList?.items.filter(item => item.status === "publish") ?? [] : [];
  const graded = publishedPages.flatMap(item => {
    const score = visibleScores?.get(item.id);
    return score?.state === "ready" && score.quality && score.quality.score !== null ? [score.quality.score] : [];
  });
  const mean = graded.length ? Math.round(graded.reduce((sum, score) => sum + score, 0) / graded.length) : null;
  const scoringLabel = t("workspaceAudit")+" · "+t("workspaceLoading");
  const awaitingScores = scoresLoading && displayedList?.items.some(item=>!visibleScores?.has(item.id));
  const quotaError = unlimited ? "workspaceErrorQuota" : studio ? "studioInsufficient" : "siteEditsExhausted";
  const errorKey = errorCode === "SITE_PAGE_UNCONFIRMED" ? "wpPageUncertain"
    : screen === "create" && errorCode === "SITE_INVALID_REQUEST" ? "wpPageTextOnly"
    : screen === "create" && errorCode === "SITE_CHANGE_NOT_FOUND" ? "workspaceErrorAi"
    : errorCode === "SITE_AI_EDITS_EXHAUSTED" ? quotaError : errorCode ? siteConnectionErrorKey(errorCode) : null;
  const date = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(new Date(value)) : "—";
  const status = (value: string) => t(({ publish: "workspacePublished", draft: "workspaceDraft", private: "workspacePrivate", pending: "workspacePending", future: "workspaceScheduled" } as Record<string, string>)[value] || "workspaceOtherStatus");
  const manualHref = document && screen !== "list" ? manualEditorLink(connection, document.id) : null;
  const nativeReadFailed = nativeSeo && recovery?.history === false;
  const seoOutdated = nativeReadFailed || Boolean(audit && document && audit.contentRevision !== document.revision);
  const companionPlan = Boolean(document?.siteCompanion && document.status==="publish" && audit?.findings.some(f=>
    ["warning","fail"].includes(f.status) && ["SEO_HEADING_ORDER","SEO_IMAGE_ALT","SEO_LINK_TARGET","SEO_INSECURE_RESOURCES"].includes(f.code)));
  const editorQuality = document && (audit && !seoOutdated ? checkedWordPressSeoQuality(audit.quality)
    : previewGrade && previewGrade.scope===scoreScope && previewGrade.id===document.id && previewGrade.kind===document.kind && previewGrade.revision===document.revision
      ? previewGrade.quality : recentWordPressEditorQuality(scoreScope,document));
  const editorScore = editorQuality?.score == null ? "—" : editorQuality.score+"/100";
  const reviewOutdated = Boolean(document && change && ["proposed", "failed"].includes(change.status) && change.baseRevision !== document.revision);
  const hasVisibleContent = screen==="list" ? Boolean(displayedList) : screen==="history" ? Boolean(history) : screen==="audit" ? Boolean(audit) : Boolean(document);
  const openingFailed = !document && (screen==="detail" || screen==="audit" || screen==="design") && !pending && errorKey && recovery && !recovery.history;
  const loading = pending && !busy && !hasVisibleContent ? <p className={css.loading} role="status">{t("workspaceLoading")}</p> : null;
  const quote = (cost:number) => unlimited ? t("siteCreditsUnlimited") : studio && remaining !== undefined
    ? [t("studioCost",{cost}),t("studioBalance",{remaining})].join(" · ") : undefined;
  const seoPrice = quote(seoCost);
  const cost = !unlimited && <span className={css.cost}>{studio ? t("studioCost",{cost:editCost}) : t("siteEditCreditCost")}</span>;
  const library = (nextKind: SiteContentKind, nextPage: number, search: string) => void guard(() => {
    controller.current?.abort(); sequence.current++;
    setPending(null); setRecovery(null); setErrorCode(null); setNotice(null);
    setTrashInfo(null); setScreen("list"); setDocument(null); setChange(null); setReviewed(false);
    setKind(nextKind); setPage(nextPage); setSearchText(search); setSearchQuery(search);
    if (kind !== nextKind || page !== nextPage || search !== searchQuery) {
      const key=keyFor(`/api/sites/wordpress/content?${query({kind:nextKind,page:nextPage,perPage:listRows,...(search?{search}:{})})}`);
      setListRequestKey(key);setList(key?recentWordPressList(key):null);
    }
    else if (screen === "list") loadList(nextPage, true);
  });
  const credits = <div className={css.editAccess}>
      <div role="status">
        {unlimited ? <strong>{t("siteCreditsUnlimited")}</strong> : studio && remaining !== undefined
          ? <><strong>{t("studioBalance",{remaining})}</strong>
            {!(screen === "create" ? canCreateWithAi : canGenerate) && !errorKey && (screen==="detail" || screen==="proposal" || screen==="create") && <span>{t("studioInsufficient")}</span>}
          </> : aiEdits && remaining !== undefined ? <>
          <strong>{t("siteEditsRemaining", { remaining, total: aiEdits.limit })}</strong>
          {aiEdits.nextEligibleAt ? <span>{t("siteEditsRecharge", { date: date(aiEdits.nextEligibleAt) })}</span> : null}
          {remaining === 0 && !errorKey ? <span>{t("siteEditsExhausted")}</span> : null}
        </> : <span>{t("workspaceErrorQuota")}</span>}
      </div>
    </div>;
  const part = selected !== null ? parts[selected] : undefined;
  const raw=document?.content.raw ?? "";
  const map=document?.content.blockMap;
  const picture=map?.media.find(i=>i.start===image);
  const position=picture?.start ?? (part?.field==="content"?part.start:-1);
  const link=map?.links.find(l=>l.start<=position && position<l.end);
  const path=map?.blocks.filter(b=>b.start<=position && position<b.end).reverse() ?? [];
  const block=path[depth];
  const anchor=path.slice(depth).find(b=>!["li","list-item","column","button"].includes(b.name));
  const wp=document?.editor.kind==="gutenberg";
  const editable=!!map && !!document?.editableFields.includes("content");
  const focused=part?.text.trim();
  const canTarget=picture ? !!block : focused ? focused.length<=8000 : canImprove;
  const bound=picture && !canReplaceSource(raw,picture);
  const openImage=(start:number)=>{
    const item=map?.media.find(i=>i.start===start);
    if(!item || busy)return;
    setImage(start); setFolded(false); setSelected(null); setDepth(0); setInspector("image"); setAddress(item.src); setLabel(item.alt);
  };
  const allowInk=!!block && canColorBlock(raw,block,"text");
  const allowBackground=!!block && canColorBlock(raw,block,"background");
  const operation:BlockOperation|undefined=inspector==="color" && block ? {kind:"color",start:block.start,target:paint,color:ink} : inspector==="add" ? {kind:"add",type:blockType,text:label,url:address,start:atEnd?-1:anchor?.start ?? -1}
    : inspector==="link" && link ? {kind:"link",start:link.start,url:address}
    : inspector==="image" && picture ? {kind:"image",start:picture.start,url:address,text:label}
    : block && (inspector==="up" || inspector==="down" || inspector==="remove") ? {kind:inspector,start:block.start} : undefined;
  let blockResult="";
  if(operation && map && !manualDirty) {
    try { blockResult=changeBlock(raw,map,wp,operation); } catch { /* incomplete or unsupported input */ }
  }
  const actionTitle=inspector==="color"?t("wpColor"):inspector==="up"?t("wpMoveUp"):inspector==="down"?t("wpMoveDown"):inspector==="remove"?t("wpRemoveBlock")
    :inspector==="image"?t("wpImage"):inspector==="link"?t("wpLink"):t("wpAddBlock");
  const urlInput=inspector==="link" || inspector==="image" || inspector==="add" && (blockType==="button" || blockType==="image");
  const blockOptions={paragraph:t("wpParagraph"),heading:t("wpHeading"),button:t("wpButton"),image:t("wpImage")};
  const blockLabel=block && inspector ? plainSiteText(raw.slice(block.start,block.end)).trim().slice(0,100) || picture?.alt || block.name : "";
  const draftText=(index:number,value:string)=>{
    if(!busy && screen==="detail" && parts[index]) setDraft(current=>({...current,[index]:value}));
  };
  return <section className={css.workspace} data-wordpress-management data-view={screen} data-expanded={expanded || undefined}>
    {trashInfo && <div role="status" className={css.workspaceAlert}><span>{t(trashInfo)}</span>
      {trashInfo==="wpTrashed" && lastTrashed && <button type="button" disabled={busy || !!pending} onClick={()=>void restoreDraft()}>{t("wpRestoreDraft")}</button>}
      {trashInfo==="wpTrashUpdate" && <button type="button" disabled={busy} onClick={()=>setCompanionOpen(true)}>{companionLabel}</button>}
      {trashInfo==="wpTrashUncertain" && recovery && <button type="button" onClick={recovery.run}>{t("connectionRetry")}</button>}
    </div>}
    {errorKey && !openingFailed && screen !== "optimization" ? <div className={css.workspaceAlert} role="alert">
      <span>{screen === "audit" && errorCode === "SITE_NOTHING_TO_APPLY" ? seoOutcome.noGain : t(errorKey)}{recovery?.history ? " " + t("wordpressRecoveryHistory") : ""}</span>
      <button type="button" onClick={() => setDetails(errorKey)}>{t("workspaceDetails")}</button>
      {recovery ? <button type="button" disabled={busy} onClick={recovery.run}>{t(recovery.history ? "workspaceHistory" : "connectionRetry")}</button> : null}
    </div> : null}
    {pending === "apply" || pending === "restore" || pending === "reconcile" ? <SiteEditFeedback location="wordpress" status="working" /> : null}
    {notice === "workspaceApplied" || notice === "workspaceRestored" || notice === "workspaceVerified" ? <SiteEditFeedback location="wordpress" status="verified" /> : notice ? <p className={css.workspaceAlert} role="status">{t(notice)}</p> : null}

    <div className={css.panes} data-selected={screen !== "list"}>
      {screen==="overview" && <WordPressSiteOverview key={companionCheck} accountId={accountId} site={connection.siteUrl} target={context}
        focus={overviewFocus} onClose={()=>openScreen("list")} onPage={inspectFromOverview} onCompanion={()=>setCompanionOpen(true)}
        onRefresh={onAiEditsRefresh} onInteractionChange={setOverviewInteraction} cost={seoCost} remaining={remaining} unlimited={unlimited}/>}
      {screen === "list" && <div className={css.library}>
        <div className={css.libraryToolbar}>
          <div className={css.kindTabs}>
            {(["pages", "posts"] as const).map(item =>
              <button key={item} type="button" aria-pressed={kind === item} disabled={busy} onClick={() => item !== kind && library(item, 1, "")}>
                <Icon name={item === "pages" ? "page" : "post"} />{t(`workspace_${item}`)}
                {displayedList?.total != null && item === kind ? <span className={css.count}>{displayedList.total}</span> : null}
              </button>)}
          </div>
          {kind === "pages" && connection.capabilities.editPages !== false && <button type="button" className={css.ctaButton} disabled={busy || !displayedList} onClick={() => {
            setDocument(null); setChange(null); setTrashInfo(null); setAudit(null); setSeoFocus(""); setSeoDraft(null);
            openScreen("create");
          }}><Icon name="add"/>{t("wpPageNew")}</button>}
          <button type="button" data-wp-overview-open className={css.overviewButton} disabled={busy} onClick={()=>overview(null)}><Icon name="optimize"/>{t("wpOverview")}</button>
          <button type="button" className={css.companionButton} aria-haspopup="dialog" disabled={busy}
            onClick={()=>setCompanionOpen(true)}><Icon name="download"/>{companionLabel}</button>
          <form className={css.search} role="search" onSubmit={event => { event.preventDefault(); library(kind, 1, searchText.replace(/\p{C}/gu, "").trim()); }}>
            <input type="search" aria-label={t("wordpressSearch")} placeholder={t("wordpressSearch")} maxLength={100} value={searchText}
              disabled={busy} onChange={event => setSearchText(event.target.value)} />
            {searchText || searchQuery ? <button type="button" disabled={busy} aria-label={t("wordpressClearSearch")} onClick={() => library(kind, 1, "")}><Icon name="clear" /></button> : null}
            <button type="submit" disabled={busy || pending === "list"} aria-label={t("wordpressSearch")}><Icon name="search" /></button>
          </form>
        </div>

        <div className={css.list} key={JSON.stringify([kind, page, searchQuery])} data-wordpress-list>
          {loading}
          {!pending && displayedList && !displayedList.items.length ? <p className={css.workspaceEmpty}>{t("workspaceNoContent")}</p> : null}
          {displayedList?.items.map(item => {
            const name = plainSiteText(item.title) || t("workspaceUntitled");
            const score=visibleScores?.get(item.id);
            const quality=score?.state==="ready"?score.quality:undefined, scoreLevel=quality?.level??"unknown";
            const scoreText=quality && quality.score!==null ? `${quality.score}/100` : "—";
            const scoreTone=wordPressSeoQualityTone(scoreLevel);
            return <article className={css.contentRow} key={item.id} aria-label={name}>
              <button type="button" className={css.rowOpen} onClick={() => openDocument(item.id)} disabled={busy}>
                <span className={css.contentIcon}><Icon name={kind === "pages" ? "page" : "post"} /></span>
                <span className={css.itemIdentity}><strong title={name}>{name}</strong><small>/{item.slug}</small></span>
                <span className={css.itemStatus} data-status={item.status}>{status(item.status)}</span>
                <time>{date(item.modifiedAt)}</time>
              </button>
              <div className={css.rowActions}>
                <button type="button" disabled={busy} onClick={()=>openDocument(item.id)}><Icon name="pencil"/>{t("wpEdit")}</button>
                <span className={css.seoAction}>
                  <button type="button" disabled={busy} onClick={()=>openDocument(item.id,"audit")}><Icon name="optimize"/>{t("wpOptimize")}</button>
                  <span className={css.seoScore} data-tone={scoreTone} data-quality={scoreLevel} data-wordpress-seo-score={item.id}
                    aria-busy={!score && scoresLoading || undefined} aria-label={!score && scoresLoading ? scoringLabel : scoreText}>
                    {!score && scoresLoading ? <span className={css.scoreSpinner} aria-hidden="true"/> : scoreText}
                  </span>
                </span>
                <button type="button" className={css.designAction} disabled={busy} onClick={()=>openDocument(item.id,"design")}><Icon name="design"/>{ec.design}</button>
                <button type="button" disabled={busy || Boolean(pending)} onClick={()=>void trash(item)}><Icon name="trash"/>{t("wpDelete")}</button>
              </div>
            </article>;
          })}
        </div>
        <footer className={css.pager}>
          {credits}
          {awaitingScores && mean===null && <span className={css.seoAverage} role="status">{scoringLabel}</span>}
          {mean !== null && <span className={css.seoAverage} data-seo-average>
            {t("wpSeoAverage")} <strong>{mean}/100</strong> · {graded.length}/{publishedPages.length}
          </span>}
          <span>{t("workspacePage")} {page}{displayedList?.totalPages ? ` / ${displayedList.totalPages}` : ""}</span>
          <div>
            <button type="button" aria-label={t("workspacePrevious")} disabled={busy || Boolean(pending) || page <= 1} onClick={() => library(kind, page - 1, searchQuery)}><Icon name="back" /></button>
            <button type="button" aria-label={t("workspaceNext")} disabled={busy || Boolean(pending) || !displayedList?.nextPage} onClick={() => library(kind, displayedList?.nextPage || page, searchQuery)}><Icon name="next" /></button>
          </div>
        </footer>
      </div>}
      {screen !== "list" && screen!=="overview" ? <div className={css.editor}>
        <header className={css.toolbar}>
          <button type="button" aria-label={t("workspaceBack")} disabled={busy} onClick={() => openScreen("list")}><Icon name="back" /></button>
          <h3 title={title}>{screen === "create" ? t("wpPageNew") : title || openingTitle || t("workspaceDetail")}</h3>
          {document && <div className={css.modeTools} role="group" aria-label={t("workspaceView")}>
            <button type="button" aria-pressed={screen==="detail" || screen==="proposal"} disabled={busy} onClick={()=>screen!=="detail" && openScreen("detail")}><Icon name="pencil"/>{t("wpEdit")}</button>
            <button type="button" className={css.editorSeoAction} aria-label={t("workspaceAudit")} aria-describedby={scoreDescription} aria-pressed={screen==="audit" || screen==="optimization"} disabled={busy}
              onClick={()=>screen!=="audit" && openScreen("audit")}>
              <Icon name="optimize"/><span><span className={css.optimizeLabel}>{t("wpOptimize")} </span>SEO</span>
              <span id={scoreDescription} className={css.seoScore} data-wordpress-editor-score={document.id} data-quality={editorQuality?.level ?? "unknown"}
                data-tone={wordPressSeoQualityTone(editorQuality?.level ?? "unknown")} aria-live="polite">
                {editorScore}
              </span>
            </button>
            <button type="button" aria-pressed={screen==="design"} disabled={busy} onClick={()=>screen!=="design" && openScreen("design")}><Icon name="design"/>{ec.design}</button>
            {change && <button type="button" aria-pressed={screen==="review"} disabled={busy} onClick={()=>screen!=="review" && openScreen("review")}>{t("workspaceReview")}</button>}
          </div>}
          {document && !mobile && (screen==="detail" || screen==="proposal") &&
            <div className={css.canvasZoom} role="group" aria-label={zoomCopy.zoom}>
              <button type="button" data-wp-zoom-out aria-label={zoomCopy.zoomOut} title={zoomCopy.zoomOut}
                disabled={zoom<=50} onClick={()=>setZoom(value=>Math.max(50,value===125 ? 120 : value-10))}>−</button>
              <button type="button" data-wp-zoom-reset aria-label={zoomCopy.resetZoom} title={zoomCopy.resetZoom}
                onClick={()=>setZoom(100)}><span aria-live="polite">{zoom} %</span></button>
              <button type="button" data-wp-zoom-in aria-label={zoomCopy.zoomIn} title={zoomCopy.zoomIn}
                disabled={zoom>=125} onClick={()=>setZoom(value=>Math.min(125,value+10))}>+</button>
            </div>}
          {document && <div className={css.utility}>
            {(screen==="detail" || screen==="proposal") && <>
              <button type="button" title={t("wpMobile")} aria-label={t("wpMobile")} aria-pressed={mobile} onClick={()=>setMobile(v=>!v)}><Icon name={mobile?"desktop":"mobile"}/></button>
              <button type="button" title={t("wpFull")} aria-label={t("wpFull")} aria-pressed={expanded} onClick={()=>setExpanded(v=>!v)}><Icon name="expand"/></button>
            </>}
            <button type="button" title={t("workspaceHistory")} aria-label={t("workspaceHistory")} aria-pressed={screen==="history"} disabled={busy} onClick={()=>screen!=="history" && openScreen("history")}><Icon name="history" /></button>
            {manualHref && <a href={manualHref} target="_blank" rel="noopener noreferrer" aria-label={t("siteEditManual")} title={t("siteEditManual")}><Icon name="link"/></a>}
          </div>}
        </header>
        {openingFailed && errorKey && recovery && <div className={css.openFailure} role="alert" data-wordpress-open-error>
          <div className={css.openFailureIcon}><Icon name={kind==="pages"?"page":"post"}/></div>
          <strong>{openingTitle || t("workspaceDetail")}</strong>
          <p>{t(errorKey)}</p>
          <div className={css.openFailureActions}>
            <button type="button" className={css.ctaButton} disabled={busy} onClick={recovery.run}>{t("connectionRetry")}</button>
            <button type="button" onClick={()=>setDetails(errorKey)}>{t("workspaceDetails")}</button>
          </div>
        </div>}
        {loading && screen === "detail" ? <WordPressCanvasLoading/> : loading}
        {screen === "create" && <WordPressNewPage value={newPage} onChange={setNewPage} onGenerate={generatePage} recover={recoverPage}
          onSave={() => void savePage()} canGenerate={canCreateWithAi} price={!unlimited && <span className={css.cost}>{studio ? t("studioCost",{cost:pageCost}) : t("siteEditCreditCost")}</span>} credits={credits} busy={busy}
          saving={pending === "createPage"} generating={pending === "generatePage"}/>}
        {document && (screen==="detail" || screen==="proposal") && <div className={css.editView} data-mobile={mobile}>
          {document.editor.kind === "elementor" && !document.elementor && <WordPressCompanionSetup accountId={accountId} connection={connection}
            onRefresh={async()=>{await guard(()=>{void refreshDocument();},true);}} onInteractionChange={setCompanionInteraction}/>}
          <div className={css.directStage} data-collapsed={folded || screen==="proposal"}>
          <WordPressCanvas key={document.revision} page={document} parts={parts} accountId={accountId} zoom={mobile ? 1 : zoom / 100}
            target={previewPath(document.id)} onPreviewQuality={onPreviewQuality}
            selection={selected} draft={draft} onSelect={selectPart} onText={draftText} onImage={openImage} image={image}
            disabled={busy || screen!=="detail" || !!spacing}
            spacing={spacingPreview} onLayoutReport={onLayoutReport}
            lockedField={document.editor.kind==="elementor" && manualDirty ? patch.content!==undefined?"meta":"content":undefined} />

            {screen==="detail" && <button type="button" className={css.edgeTab} aria-label={t(folded?"wpExpand":"wpCollapse")} title={t(folded?"wpExpand":"wpCollapse")}
              aria-expanded={!folded} onClick={()=>setFolded(v=>!v)}><Icon name={folded?"back":"next"}/></button>}
            <aside className={css.inspector} hidden={folded || screen!=="detail"} aria-label={t("wpDirect")}>
              {spacing ? <SpacingPanel key={spaceScope+spacing.widget+companionCheck} accountId={accountId} context={context}
                page={document} block={spacing} label={blocks.get(spacing.widget)?.text??""} report={layoutReport}
                busy={busy} onBusy={setSpacingBusy} onClose={()=>setSpacing(null)}
                onDraft={setSpacing} onVerified={verifiedSpace} onCompanion={()=>setCompanionOpen(true)}/> : <>
              <strong>{t("siteEditManual")}</strong>
              {screen==="detail" && spacingPreview && !!collisions.length && <small>{t("wpSpaceAutomatic")}</small>}
              {screen==="detail" && spacingPreview && collisions.map(widget=><button type="button" className={css.spaceSuggestion}
                key={widget} disabled={busy||manualDirty||!!recovery?.history} onClick={()=>showSpace(widget,16)}>
                <Icon name="design"/>{t("wpSpaceFix")} · {blocks.get(widget)?.text.slice(0,55)}</button>)}
              {!part && !picture && <small>{t("wpSelectHint")}</small>}
          {screen==="detail" && <div className={css.canvasBar} role="group" aria-label={t("wpDirect")}>
            <button type="button" aria-label={t("wpText")} title={t("wpText")} aria-pressed={inspector==="fields"} disabled={busy || !parts.length}
              onClick={()=>inspector==="fields"?setInspector(null):selectPart(selected ?? Math.max(0,parts.findIndex(p=>p.field==="content")),true)}>
              <Icon name="text"/><span>{part && part.tag!=="P" ? part.tag || t(`workspaceField_${part.field}`) : part?t("wpParagraph"):t("wpSelect")}</span></button>
            {spacingPreview && spaceSelected && <button type="button" disabled={busy||manualDirty||!!recovery?.history}
              onClick={()=>showSpace(spaceSelected)}><Icon name="design"/>{t("wpSpaceAfter")}</button>}
            {spacingPreview && spaceSelected && <button type="button" disabled={busy||manualDirty||!!recovery?.history}
              onClick={()=>showSpace(spaceSelected,undefined,undefined,true)}><Icon name="design"/>{t("wpLook")}</button>}
            {editable && <button type="button" aria-label={t("wpAddBlock")} title={t("wpAddBlock")} aria-pressed={inspector==="add"} disabled={busy}
              onClick={()=>{setLabel("");setAddress("");setBlockType("paragraph");setAtEnd(!anchor);setInspector(inspector==="add"?null:"add");}}>
              <Icon name="add"/><span>{t("wpAddBlock")}</span></button>}
            {link && <button type="button" title={t("wpLink")} aria-label={t("wpLink")} aria-pressed={inspector==="link"} disabled={busy}
              onClick={()=>{setAddress(link.href);setInspector(inspector==="link"?null:"link");}}><Icon name="chain"/><span>{t("wpLink")}</span></button>}
            {picture && <button type="button" aria-pressed={inspector==="image"} disabled={busy} onClick={()=>openImage(picture.start)}>{t("wpImage")}</button>}
            {(allowInk || allowBackground) && <button type="button" disabled={busy} aria-pressed={inspector==="color"} onClick={()=>{setPaint(allowInk?"text":"background");setInspector(inspector==="color"?null:"color");}}><Icon name="design"/>{t("wpColor")}</button>}
            {map && block && <div className={css.blockActions}>
              {path.length>1 && <select aria-label={t("wpParent")} value={depth} disabled={busy} onChange={event=>{setDepth(Number(event.target.value));setInspector(null);}}>
                {path.map((b,i)=><option key={b.start} value={i}>{i?"↳ ":""}{b.name==="p" || b.name==="paragraph"?t("wpParagraph"):b.name==="a" || b.name==="button"?t("wpButton"):b.name.toUpperCase()}</option>)}
              </select>}
              {(["up","down","remove"] as const).map(action=>{
                const name=t(action==="up"?"wpMoveUp":action==="down"?"wpMoveDown":"wpRemoveBlock");
                return <button type="button" key={action} aria-pressed={inspector===action} title={name} aria-label={name}
                  disabled={busy || (action==="remove" ? block.lastEditable || !map.blocks.some(b=>b.parent===block.parent && b.format===block.format && b.start!==block.start) : !adjacentBlock(raw,map,block,action))}
                  onClick={()=>setInspector(inspector===action?null:action)}><Icon name={action==="remove"?"trash":action}/></button>;
              })}
            </div>}
            {(part || picture) && <button type="button" disabled={busy} aria-label={t("workspaceCancel")} onClick={()=>openScreen("detail")}><Icon name="clear"/></button>}
          </div>}
          {inspector==="fields" && part && selected!==null && <div className={css.inlineEditor}>
            <select aria-label={t("workspaceField")} value={selected} onChange={event=>selectPart(Number(event.target.value),true)} disabled={busy}>
              {parts.map((p,i)=><option key={i} value={i}>{draft[i] !== undefined && draft[i]!==p.text ? "• " : ""}{p.tag || t(`workspaceField_${p.field}`)} · {p.text.slice(0,66) || t("workspaceField_excerpt")}</option>)}
            </select>
            <textarea key={selected} aria-label={t("wpText")} disabled={busy} value={draft[selected] ?? part.text} onChange={e=>draftText(selected,e.target.value)} />
            <button type="button" title={t("wpDirect")} aria-label={t("wpDirect")} onClick={()=>setInspector(null)}><Icon name="clear"/></button>
          </div>}
          {operation && <div className={css.blockPanel} role="group" aria-label={actionTitle}>
            <div className={css.panelHead}><strong>{actionTitle}</strong><button type="button" aria-label={t("wpDirect")} disabled={busy} onClick={()=>setInspector(null)}><Icon name="clear"/></button></div>
            {manualDirty ? <p>{t("wpBlockHint")}</p> : <>
              {inspector==="add" && <>
                <div className={css.blockTypes}>{(Object.keys(blockOptions) as (keyof typeof blockOptions)[]).map(type=>
                  <button type="button" key={type} aria-pressed={blockType===type} disabled={busy}
                    onClick={()=>{if(type!==blockType){setBlockType(type);setLabel("");setAddress("");}}}>{blockOptions[type]}</button>)}</div>
                {anchor && <select aria-label={t("wpAfter")} value={atEnd?"end":"after"} onChange={e=>setAtEnd(e.target.value==="end")} disabled={busy}>
                  <option value="after">{t("wpAfter")} · {anchor.name}</option><option value="end">{t("wpEnd")}</option></select>}
              </>}
              {inspector==="color" && <>
                <div className={css.blockTypes}>
                  <button type="button" disabled={busy || !allowInk} aria-pressed={paint==="text"} onClick={()=>setPaint("text")}>{t("wpTextColor")}</button>
                  <button type="button" disabled={busy || !allowBackground} aria-pressed={paint==="background"} onClick={()=>setPaint("background")}>{t("wpBackgroundColor")}</button>
                </div>
                <label>{ink.toUpperCase()}<input type="color" aria-label={t("wpColor")} value={ink} disabled={busy} onChange={event=>setInk(event.target.value)}/></label>
              </>}
              {urlInput && <label>{inspector==="image" || inspector==="add" && blockType==="image"?t("wpImage")+" · URL":t("wpLink")}
                <input type="text" value={address} disabled={busy || inspector==="image" && bound} maxLength={2048} placeholder="https://" onChange={e=>setAddress(e.target.value.trim())}/>
                <small>{inspector==="image" && bound ? t("wpImageBound") : t("wpLinkHint")}</small></label>}
              {(inspector==="image" || inspector==="add") && <label>{inspector==="image" || blockType==="image" ? t("wpAlt") : t("wpText")}
                <input value={label} disabled={busy} maxLength={4000} onChange={e=>setLabel(e.target.value)}/></label>}
              {(inspector==="up" || inspector==="down" || inspector==="remove") && block && <p><strong>{block.name}</strong> · {blockLabel}</p>}
              <button type="button" className={css.ctaButton} disabled={busy || !blockResult || blockResult===raw || Boolean(recovery?.history)} onClick={()=>void prepareManual(operation)}>{t("workspaceReview")} <Icon name="next"/></button>
            </>}
          </div>}

              {map && map.media.length>0 && <select aria-label={t("wpImage")} value={image??""} onChange={e=>openImage(Number(e.target.value))} disabled={busy}>
                <option disabled value="">{t("wpImage")} · {map.media.length}</option>
                {map.media.map((item,index)=><option value={item.start} key={item.start}>{index+1} · {item.alt || item.src.split("/").pop()?.slice(0,55)}</option>)}
              </select>}
              {!inspector && !!parts.length && <div className={css.partList} aria-label={t("wpSelect")} role="group">
                {parts.map((p,i)=><button type="button" key={i} aria-pressed={i===selected} disabled={busy}
                  aria-label={p.elementorKey ? "Elementor " + (draft[i] ?? (p.text || t("wpEmptyField"))) : undefined}
                  onClick={()=>selectPart(i,true)}>
                  {p.elementorKey ? <b className={css.elementorBadge} title="Elementor" aria-hidden="true">E</b>
                    : <b>{p.tag || t(`workspaceField_${p.field}`)}</b>}
                  <span>{draft[i] ?? (p.text || t("wpEmptyField"))}</span>
                </button>)}
              </div>}
              </>}
            </aside>
          </div>
          {elementorError && <p role="alert" className={css.elementorWarning}>{elementorError}</p>}
          {screen==="proposal" && <div className={css.aiBar}>
            <textarea id="wordpress-ai-instruction" aria-label={t("workspaceInstruction")} aria-describedby="wordpress-capabilities wordpress-request-help" value={instruction.slice(aiMarker?.[0].length ?? 0)}
              maxLength={2000-(aiMarker?.[0].length ?? 0)} onChange={event=>setInstruction((aiMarker?.[0] ?? "") + event.target.value)} placeholder={document.content.blockMap ? t("wpAiPrompt") : t("workspaceInstructionPlaceholder")} disabled={busy || !canImprove} />
            <WordPressDictation value={instruction.slice(aiMarker?.[0].length ?? 0)} onChange={text=>setInstruction((aiMarker?.[0] ?? "") + text)}
              maxLength={2000-(aiMarker?.[0].length ?? 0)} onBusyChange={setSpeaking} disabled={busy || !canImprove} />
            <button type="button" className={css.ctaButton} disabled={busy || Boolean(recovery?.history) || !brief || (pageCommand ? !!pending : !canImprove || !canGenerate)} onClick={submitInstruction}>
              <Icon name={pageCommand==="trash"?"trash":pageCommand==="create"?"add":"spark"}/>{pageCommand ? t(pageCommand==="trash"?"wpTrashConfirm":"wpPageNew") : pending==="proposal" ? <span role="status">{t("workspaceGenerating")} {!spaceCommand && !designScope && progress+" %"}</span> : t("workspaceGenerate")}{!pageCommand && (!spaceCommand || document.siteCompanion) && cost}
            </button>
            <button type="button" disabled={busy} aria-label={t("workspaceCancel")} onClick={()=>openScreen("detail")}><Icon name="clear"/></button>
            <small id="wordpress-request-help">{designScope?<strong>{zoomCopy.title} · {designScope==="site"?zoomCopy.site:zoomCopy.page}</strong>
              :spaceCommand ? <strong>{t(spaceCommand.appearance?"wpLook":"wpSpaceAfter")} · {spaceCommand.widget?blocks.get(spaceCommand.widget)?.text.slice(0,120):t(spaceCommand.appearance?"wpLookSelect":"wpSpaceSelect")}</strong>
              : <>{targetText ? <strong>{aiMarker?.[1] ? ec.target : t("wpText")} · {targetText.slice(0,100)}{targetText.length>100?"…":""} </strong> : t("wordpressReviewFlow")} {document.editor.kind==="gutenberg" && improvementFields.includes("content") ? t("wordpressGutenbergAlign") : document.elementor?.items.length && !targetText ? ec.bodyHint : null}</>}</small>
          </div>}
          <div className={css.editDock}>
            {screen==="detail" && !spacing && <>
            <button type="button" aria-label={part?.elementorKey ? ec.selectedAi : t("wordpressEditContent")} title={t("wpAi")} className={css.aiTrigger}
              disabled={busy || !canTarget || !canGenerate} aria-describedby="wordpress-capabilities" onClick={startAi}>
              <Icon name="spark"/>{t("wpAi")}{studio && !canGenerate && cost}</button>
            {kind === "pages" && document.status === "draft" && !manualDirty && document.permissions?.publish && <button type="button" className={css.ctaButton}
              disabled={busy || !!pending || !!errorCode || (!!inspector && inspector !== "fields")} onClick={() => void publishPage()}><Icon name="send"/>{t("wordpressPublish")}</button>}
            {manualDirty && <button type="button" className={css.ctaButton} disabled={busy || Boolean(elementorError) || Boolean(recovery?.history)} onClick={()=>void prepareManual()}>{t("workspaceReview")}</button>}
            {manualDirty && <button type="button" title={t("workspaceRestore")} aria-label={t("workspaceRestore")} disabled={busy}
              onClick={()=>{if(selected!==null && draft[selected]!==undefined && part && draft[selected]!==part.text) setDraft({...draft,[selected]:part.text});else void guard(()=>{});}}><Icon name="history"/></button>}

            </>}

            <details className={css.editInfo}><summary>{document.editor.kind === "classic" ? t("workspaceClassic") : document.editor.kind === "unknown" ? t("workspaceUnknownEditor") : document.editor.kind === "elementor" ? "Elementor" : "Gutenberg"}</summary>
              {capabilityHint}
            </details>
            {manualHref && !document.editableFields.includes("content") &&
              <a href={manualHref} target="_blank" rel="noopener noreferrer">{t("workspaceField_content")} · WordPress <Icon name="link"/></a>}
            {document.status==="publish" && document.url && document.url.startsWith("https://") && <a href={document.url} target="_blank" rel="noreferrer">{t("wpOpen")} <Icon name="link"/></a>}
            {credits}
          </div>
        </div>}
        {document && screen === "design" && <WordPressDesign accountId={accountId} connection={connection} page={document} onPreviewQuality={onPreviewQuality} proposal={designProposal}
          canGenerate={canGenerate} aiPrice={quote(editCost)} quotaError={t(quotaError)} onSpent={()=>spent(editCost)}
          onAiEditsRefresh={onAiEditsRefresh} onInteractionChange={setDesignInteraction} onRefresh={refreshDocument}/>}
        {document && rankReview && screen === "optimization" && <WordPressRankReview
          review={rankReview} busy={busy || Boolean(pending)} onApply={()=>void applyRankSuggestion()}
          onReload={()=>void checkRankResult(rankReview)}
          onReturn={()=>{
            if (rankReview.state !== "saved") { openScreen("audit"); return; }
            setRankReview(null); setOpenSnippet(true); setScreen("audit"); setErrorCode(null);
            if (!rankReview.after) void refreshSeoDocument();
          }}/>}
        {document && audit && !rankReview && screen === "optimization" && <WordPressSeoOptimization
          audit={audit} progress={progress} rankMath={Boolean(activeSeo)} native={nativeSeo}
          rankTargets={writingRank ? rankTargets : undefined}
          status={pending === "proposal" ? "running" : errorCode === "SITE_NOTHING_TO_APPLY" ? "unchanged" : "error"}
          error={errorKey ? t(errorKey) + (recovery?.history ? " " + t("wordpressRecoveryHistory") : "") : undefined}
          suggestion={snippetSuggestion} onSnippet={reviewSnippet}
          onEdit={()=>openScreen("detail")} onReturn={()=>openScreen("audit")}
          onHistory={recovery?.history ? recovery.run : undefined}/>}
        {document && screen === "audit" ? <div className={css.auditView}>{audit ? <>
          <div className={css.seoScroll}>
            <WordPressSeo audit={audit} document={document} pending={busy || pending === "audit" || nativeReadFailed} writing={busy || nativeReadFailed || nativeSeo && pending==="audit"} progress={pending==="proposal" ? progress : undefined} aiPrice={seoPrice} canGenerate={canOptimize && canEditSeo && !seoOutdated && !recovery?.history && !rankInteraction.dirty}
              focus={seoFocus} onFocusChange={setSeoFocus} draft={seoDraft} onDraftChange={setSeoDraft}
              key={openSnippet ? "snippet" : "checks"} initialSnippet={openSnippet} suggestion={snippetSuggestion} onSnippet={reviewSnippet}
              rankMathControls={activeSeo?controls=><WordPressRankMath key={nativeSeo?"native":"rank-math"} accountId={accountId} connection={connection} page={document}
                {...controls} focus={seoFocus} aiPrice={seoPrice} quotaError={t(quotaError)} canGenerate={canOptimize&&!seoOutdated&&!recovery?.history}
                blocked={seoOutdated||Boolean(pending)||confirming||designInteraction.busy||companionInteraction.busy}
                onDraftChange={setSeoDraft} onAiEditsRefresh={onAiEditsRefresh}
                onSpent={()=>spent(seoCost)}
                onWritten={fields=>{setDocument(current=>current?.id===document.id&&current.kind===document.kind&&matchesSeoDraft(controls.initial,current)?withSeoFields(current,fields):current);setSeoDraft(null);}}
                onInteractionChange={setRankInteraction} onRefresh={refreshSeoDocument}/>:undefined}
              optimizingFinding={optimizingFinding}
              onRecommend={(instruction, code)=>void generate("seo",instruction,code)}
              onOpenCompanion={()=>setCompanionOpen(true)}
              onTechnical={document.status==="publish" ? ()=>overview({id:document.id,kind:document.kind,title}) : undefined}
              onOpenWordPress={manualHref ? ()=>window.open(manualHref,"_blank","noopener,noreferrer") : undefined}/>
          </div>
          <footer className={css.actions}>
            <div className={css.compactHint}>{seoOutdated ? t("workspaceErrorChanged")
              : rankTargets.length ? rm.title+" · " + rankTargets.map(code=>wordPressSeoCopy(locale)[rankFields[code]]).join(" · ")
              : seoPriorityLabel || (activeSeo ? rm.active : !seoReady ? audit.quality?.score === 100 ? wordPressSeoCopy(locale).allGood : seoOutcome.manual : canEditSeo ? t("wordpressSeoHint") : t("wordpressNoFields"))}{seoReady && canOptimizePage && !seoOutdated && <span className={css.cost}>{seoPrice ?? t("siteEditCreditCost")}</span>}</div>
            {!seoReady && snippetSuggestion && <button type="button" className={css.ctaButton} disabled={busy || Boolean(pending) || Boolean(recovery?.history)}
              onClick={()=>reviewSnippet(snippetSuggestion)}>{wordPressSeoOptimizationCopy(locale).use} →</button>}
            {companionPlan ? <button type="button" className={css.ctaButton} disabled={busy || !!pending || rankInteraction.dirty || Boolean(recovery?.history) || seoOutdated}
              onClick={()=>overview({kind:document.kind,id:document.id,title,focus:seoFocus})}><Icon name="spark"/>{t("wordpressImproveSeo")}</button>
            : seoReady && (rankTargets.length > 0 || seoPriority || document.editor.kind !== "elementor" && !activeSeo) && <button type="button" className={css.ctaButton} disabled={busy || pending === "audit" || rankInteraction.dirty || Boolean(recovery?.history) || !canOptimizePage || !canOptimize || seoOutdated}
              onClick={() => void generate("seo")}><Icon name="spark"/>{pending==="proposal" ? <span role="status">{t("workspaceGenerating")} {progress} %</span> : t("wordpressImproveSeo")}</button>
            }
          </footer>
        </> : !pending ? <p className={css.workspaceEmpty}>{t("workspaceAuditUnavailable")}</p> : null}</div> : null}

        {document && screen === "review" && change && comparison ? <div className={css.reviewView}>
          {change.status === "proposed" && !reviewOutdated && seoReview?.id === change.id && <>
            {seoReview.projection && <WordPressSeoProjection projection={seoReview.projection}/>}
            <WordPressSeoEdits key={change.id} change={change}/>
          </>}
          <div className={css.previewControls}>
            <div className={css.fieldBar} role="group" aria-label={t("workspaceField")}>
              {change.changedFields.map(field => <button key={field} type="button" aria-pressed={field === previewField} onClick={() => setPreviewField(field)}>{t(`workspaceField_${field}`)}</button>)}
            </div>
            {credits}
            {paired && <button type="button" onClick={()=>setThemeReview({...paired,show:!paired.show})}>{elementorCompareLabel(locale,paired.show)}</button>}
            {change.summary && <span className={css.changeSummary} title={change.summary}>{change.summary}</span>}
            <span className={css.itemStatus} data-status={change.status}>{t(`changeState_${change.status}`)}</span>
          </div>
          <div className={css.compare} data-short={previewField !== "content"} data-paired={!verifiedRevision && !previewCurrent}>
            <div className={css.compareSwitch}>
              <button type="button" aria-pressed={!after && !previewCurrent} onClick={() => { setAfter(false); setPreviewCurrent(false); }}>{t("workspaceBefore")}</button>
              <button type="button" aria-pressed={after && !previewCurrent} onClick={() => { setAfter(true); setPreviewCurrent(false); }}>{t("workspaceAfter")}</button>
              {verifiedRevision || previewCurrent ? <button type="button" aria-pressed={previewCurrent} onClick={() => setPreviewCurrent(true)}>{t("workspaceCurrent")}</button> : null}
            </div>
            {previewCurrent ? <div className={css.snapshot}>
              <iframe title={t("workspacePreviewLive")} sandbox="" referrerPolicy="no-referrer" srcDoc={comparison.current} />
            </div> : <>
              <div className={css.snapshot} data-hidden={after}>
                <span>{t("workspaceBefore")}</span><iframe title={t("workspacePreviewBefore")} sandbox="" referrerPolicy="no-referrer" srcDoc={comparison.before} />
              </div>
              <div className={css.snapshot} data-hidden={!after}>
                <span>{t("workspaceAfter")}</span><iframe title={t("workspacePreviewAfter")} sandbox="" referrerPolicy="no-referrer" srcDoc={comparison.after} />
              </div>
            </>}
          </div>
          {unsupportedChange ? <p className={css.compactHint}>{t("workspaceEditorProtected")}</p> : null}
          <footer className={css.actions}>
            {showSeoReview && seoReview && <>
              <span role="status" data-wordpress-seo-result>{seoReview.after === undefined ? seoOutcome.checking
                : !seoReview.after || seoReview.after.quality.score === null ? t("workspaceAuditUnavailable")
                : <>SEO · {checkedWordPressSeoQuality(seoReview.before.quality)?.score ?? "—"}/100 → {seoReview.after.quality.score}/100
                  {seoReview.before.quality?.score === seoReview.after.quality.score && <> · {seoOutcome.unchanged}</>}</>}</span>
              <button type="button" disabled={busy || seoReview.after === undefined} onClick={() => openScreen("audit")}>{seoOutcome.retry}</button>
            </>}
            {reviewOutdated ? <p>{t("workspaceErrorChanged")}</p>
              : canApplyAfterReview(change, document) ? <>
                <label><input type="checkbox" checked={reviewed} disabled={busy || unsupportedChange || Boolean(recovery?.history)} onChange={event => setReviewed(event.target.checked)} />{t("workspaceReviewed")}</label>
                <button type="button" className={css.ctaButton} disabled={!reviewed || busy || Boolean(recovery?.history) || unsupportedChange} onClick={() => void apply()}>
                  <Icon name="send" />{t(pending === "apply" ? "workspaceApplying" : publishLabel)}
                </button>
              </> : change.status === "applied" ? <button type="button" disabled={busy || Boolean(recovery?.history) || unsupportedChange} onClick={() => void apply(true)}>
                {t(pending === "restore" ? "workspaceRestoring" : "workspaceRestore")}
              </button> : ["applying", "reconcile_required"].includes(change.status) ? <>
                {verifiedRevision ? <label><input type="checkbox" checked={reviewed} disabled={busy} onChange={event => setReviewed(event.target.checked)} />{t("workspaceCurrentReviewed")}</label> : <p>{t("workspaceVerifyHint")}</p>}
                <button type="button" disabled={busy || Boolean(verifiedRevision) && !reviewed} onClick={() => void reconcile(Boolean(verifiedRevision))}>
                  {t(pending === "reconcile" ? "workspaceVerifying" : verifiedRevision ? "workspaceKeepCurrent" : "workspaceVerify")}
                </button>
              </> : <p>{t(`changeState_${change.status}`)}</p>}
          </footer>
        </div> : null}

        {document && screen === "history" ? <div className={css.historyView}>
          <div className={css.list} key={historyPage}>
            {!pending && history && !history.items.length ? <p className={css.workspaceEmpty}>{t("workspaceNoHistory")}</p> : null}
            {history?.items.map(item => <button type="button" className={css.listItem} key={item.id} disabled={busy} onClick={() => openChange(item.id)}>
              <span className={css.itemIdentity}><strong title={item.summary || item.contentTitle}>{item.summary || item.contentTitle}</strong><small>{date(item.createdAt)}</small></span>
              <span className={css.itemStatus} data-status={item.status}>{t(`changeState_${item.status}`)}</span><Icon name="next" />
            </button>)}
          </div>
          <footer className={css.pager}>
            <span>{t("workspacePage")} {historyPage}</span>
            <div>
              <button type="button" disabled={Boolean(pending) || historyPage <= 1} onClick={() => loadHistory(historyPage - 1)}>{t("workspacePrevious")}</button>
              <button type="button" disabled={Boolean(pending) || !history?.hasMore} onClick={() => loadHistory(historyPage + 1)}>{t("workspaceNext")}</button>
            </div>
          </footer>
        </div> : null}
      </div> : null}
    </div>
    {companionOpen && (screen === "list" || screen === "audit" || screen==="overview" || screen==="detail") && <HelpModal open onClose={()=>setCompanionOpen(false)} title={companionLabel} nativeLayer variant="guide">
      <WordPressCompanionSetup key={companionCheck} library update={screen==="detail" || screen==="audit" && document?.seoAccess==="update"} accountId={accountId} connection={connection} onRefresh={()=>{
        setCompanionCheck(value=>value+1);
        clearWordPressReads({preserveListSummaries:true,preserveSeoSummaries:true});
        if (screen==="audit" && document) { setCompanionOpen(false); void loadSeoDocument(document.id); }
        else if(screen==="detail"){setCompanionOpen(false);void refreshDocument();}
        else if(screen==="overview") setCompanionOpen(false);
        else loadList(page,true);
      }} />
    </HelpModal>}
    <HelpModal open={Boolean(details)} onClose={() => setDetails(null)} title={t("workspaceDetails")} nativeLayer variant="guide">
      <p className={css.modalContent}>{details ? t(details) : null}</p>
    </HelpModal>
  </section>;
}
