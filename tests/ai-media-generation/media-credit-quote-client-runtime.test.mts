import * as heygenRoute from "../../lib/aiMediaHeygenRoute.ts";
import * as logoPolicy from "../../lib/aiMediaImageLogoPolicy.ts";
import { userFacingErrorsFixture, aiMediaPublicErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as pricing from "../../lib/aiMediaCreditsPricing.ts";
import * as models from "../../lib/aiMediaModelCatalog.ts";
import type { MediaGenerationQuota } from "../../app/dashboard/_hooks/useMediaGeneration.ts";
import type { MediaCreditQuoteInput } from "../../app/dashboard/_hooks/useMediaCreditQuote.ts";

type Status = { ready: boolean; loading: boolean; quote: { totalCredits: number; quoteId: string } | null; estimate: { totalCredits: number } | null; authorization: Record<string, unknown>; remainingAfter: number | null; insufficient: boolean };
function quota(accountId = "account-a", remaining = 500, creditsReady = true) {
  return { accountId, unlimited: false, creditsReady, credits: { unit: "credit", remaining, reserved: 0 } } as unknown as MediaGenerationQuota;
}
const input = (videoEngine = "omni"): MediaCreditQuoteInput => ({ kind: "video", format: "story", operation: "generate", creationMode: "free", inputMode: "essential", identityMode: "auto", videoEngine: videoEngine as MediaCreditQuoteInput["videoEngine"], videoResolution: "720p", durationSeconds: 8, sceneMode: "single", inspirationImagesCount: 0, withNarration: false, teamVideoSpeechMode: "voiceover" });

test("quote transport retains the original required and optional reference metadata alongside exact dialogue", async () => {
  const first: MediaCreditQuoteInput = { ...input("heygen-avatar"), source: "studio", teamVideoSpeechMode: "characters", inspirationImagesCount: 3,
    inspirationImages: [{ role: "environment", usage: "required" }, { role: "character", usage: "required", characterIndex: 1 }, { role: "character", usage: "inspiration", characterIndex: 2 }],
    exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bonjour, bienvenue chez nous." }] };
  const h = harness(first); h.runTimers();
  assert.deepEqual(h.requests[0].input.inspirationImages, first.inspirationImages);
  assert.deepEqual(h.requests[0].input.exactDialogue, first.exactDialogue);
  assert.equal(h.requests[0].input.source, "studio");
  h.respond(0, "account-a"); await h.flush(); assert.equal(h.status().ready, true);
  h.eligible(false);
  h.update({ ...first, inspirationImages: first.inspirationImages!.map((reference, index) => index === 2 ? { ...reference, usage: "required" } : reference) });
  assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  h.runTimers(); assert.equal(h.requests.length, 1, "a newly unsupported required character cannot use the previous authorisation"); h.dispose();
});

test("ordinary image typing keeps the confirmed quote while a native-logo decision invalidates it", async () => {
  const base: MediaCreditQuoteInput = { kind: "image", operation: "generate", creationMode: "free", imageEngine: "flux", format: "square", inspirationImagesCount: 3,
    officialLogoIncluded: false, freePrompt: "Une affiche sans logo." };
  const h = harness(base); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  assert.equal(h.status().ready, true);
  h.update({ ...base, freePrompt: "Une affiche bleue sans logo." });
  assert.equal(h.status().ready, true); h.runTimers(); assert.equal(h.requests.length, 1);
  h.update({ ...base, officialLogoIncluded: true, freePrompt: "Une affiche avec notre logo." });
  assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  h.runTimers(); assert.equal(h.requests[1].input.officialLogoIncluded, true);
  assert.equal(h.requests[1].input.freePrompt, "Une affiche avec notre logo.");
  h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true); assert.equal(h.status().quote?.totalCredits, 11);
  h.dispose();
});

test("requiring a missing logo invalidates an existing quote even with officialLogoIncluded false", async () => {
  for (const kind of ["image", "video"] as const) {
    const base = { ...input(), kind, officialLogoIncluded: false, freePrompt: "Un paysage." };
    const h = harness(base); h.runTimers(); h.respond(0, "account-a"); await h.flush();
    assert.equal(h.status().ready, true);
    h.update({ ...base, freePrompt: "Ajoute mon logo." });
    assert.equal(h.status().ready, false);
    h.runTimers();
    assert.equal(h.requests[1].input.freePrompt, "Ajoute mon logo.");
    h.update({ ...base, freePrompt: "Un paysage sans logo." });
    h.runTimers();
    assert.equal(h.requests[1].signal.aborted, true);
    h.respond(2, "account-a"); await h.flush();
    assert.equal(h.status().ready, true);
    h.dispose();
  }
});

/** Execute the real hook with deterministic effects, deferred HTTP and account events. */
function harness(initialInput = input(), initialQuota = quota()) {
  const slots: Array<{ value?: unknown; deps?: unknown[]; cleanup?: (() => void) | undefined }> = [];
  const effects: Array<() => void> = [];
  const timers = new Map<number, () => void>();
  const listeners = new Map<string, Set<() => void>>();
  const requests: Array<{ input: MediaCreditQuoteInput; signal: AbortSignal; resolve: (value: unknown) => void }> = [];
  let cursor = 0, dirty = true, timerId = 0, currentInput = initialInput, currentQuota = initialQuota, eligible = true, status: Status;
  const same = (a: unknown[] | undefined, b: unknown[]) => a?.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const react = {
    useState(initial: unknown) {
      const index = cursor++;
      slots[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [slots[index].value, (update: unknown) => { const next = typeof update === "function" ? update(slots[index].value) : update; if (!Object.is(next, slots[index].value)) { slots[index].value = next; dirty = true; } }];
    },
    useRef(initial: unknown) { const index = cursor++; slots[index] ??= { value: { current: initial } }; return slots[index].value; },
    useEffect(callback: () => (() => void) | undefined, deps: unknown[]) {
      const index = cursor++, previous = slots[index];
      if (!same(previous?.deps, deps)) effects.push(() => { previous?.cleanup?.(); slots[index] = { deps, cleanup: callback() }; });
    },
  };
  const browser = {
    setTimeout(callback: () => void) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id: number) { timers.delete(id); },
    addEventListener(event: string, callback: () => void) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event)!.add(callback); },
    removeEventListener(event: string, callback: () => void) { listeners.get(event)?.delete(callback); },
  };
  const source = readFileSync(new URL("../../app/dashboard/_hooks/useMediaCreditQuote.ts", import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const record = { exports: {} as { default: (input: MediaCreditQuoteInput, quota: MediaGenerationQuota, eligible: boolean) => Status } };
  const require = (specifier: string) => {
    if (specifier === "@/lib/userFacingErrors") return userFacingErrorsFixture;
    if (specifier === "@/lib/aiMediaGenerationPublicErrorI18n") return aiMediaPublicErrorsFixture;
    if (specifier === "@/lib/aiMediaHeygenRoute") return heygenRoute;
    if (specifier === "@/lib/aiMediaImageLogoPolicy") return logoPolicy;
    if (specifier === "react") return react;
    if (specifier === "@/lib/aiMediaCreditsPricing") return pricing;
    if (specifier === "@/lib/aiMediaModelCatalog") return models;
    if (specifier === "@/lib/multicompte/constants") return { ACTIVE_INRCY_ACCOUNT_EVENT: "account-change" };
    throw new Error(`Unexpected quote dependency: ${specifier}`);
  };
  const fetch = (_url: string, options: RequestInit) => new Promise((resolve) => requests.push({ input: JSON.parse(options.body as string), signal: options.signal!, resolve }));
  new Function("module", "exports", "require", "window", "fetch", output)(record, record.exports, require, browser, fetch);
  const render = () => {
    let count = 0;
    do { assert.ok(++count < 30, "quote hooks settle"); dirty = false; cursor = 0; status = record.exports.default(currentInput, currentQuota, eligible); for (const effect of effects.splice(0)) effect(); } while (dirty);
    return status!;
  };
  const flush = async () => { for (let index = 0; index < 5; index++) { await new Promise((resolve) => setImmediate(resolve)); if (dirty) render(); } return status!; };
  const respond = (index: number, account: string, remaining = 500) => {
    const request = requests[index];
    request.resolve({ ok: true, json: async () => ({ quote: { ...pricing.quoteAiMediaCredits(request.input), quoteId: `${account}-${index}` }, credits: { remaining } }) });
  };
  render();
  return { requests, render, flush, respond,
    status: () => status!,
    update(next: MediaCreditQuoteInput, balance = currentQuota) { currentInput = next; currentQuota = balance; return render(); },
    eligible(value: boolean) { eligible = value; return render(); },
    runTimers() { for (const [id, callback] of [...timers]) { timers.delete(id); callback(); } },
    changeAccount() { for (const callback of listeners.get("account-change") ?? []) callback(); return render(); },
    dispose() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

test("media generation requires a confirmed quote and uses the fresh server balance", async () => {
  const h = harness(input("grok-lite"), quota("account-a", 500, false));
  h.runTimers(); assert.equal(h.requests.length, 0); assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  h.update(input("grok-lite"), quota()); assert.equal(h.status().ready, false); assert.equal(h.status().estimate?.totalCredits, 31);
  h.runTimers(); h.respond(0, "account-a", 300); await h.flush();
  assert.equal(h.status().ready, true); assert.equal(h.status().remainingAfter, 269);
  assert.deepEqual(h.status().authorization, { expectedCredits: 31, creditTariffVersion: pricing.AI_MEDIA_CREDIT_TARIFF_VERSION, creditQuoteId: "account-a-0" });
  h.update(input("grok-lite"), quota("account-a", 300, false)); assert.equal(h.status().quote, null); assert.deepEqual(h.status().authorization, {}); h.dispose();
});

test("a parameter change disables generation immediately and a late old quote never wins", async () => {
  const h = harness(); h.runTimers(); h.respond(0, "account-a"); await h.flush(); assert.equal(h.status().ready, true);
  h.update(input("grok-lite")); assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {}); h.runTimers();
  h.update({ ...input("wan3"), durationSeconds: 5 }); h.runTimers(); assert.equal(h.requests[1].signal.aborted, true);
  h.respond(2, "account-a"); await h.flush(); assert.equal(h.status().quote?.totalCredits, 57);
  h.respond(1, "account-a"); await h.flush(); assert.equal(h.status().quote?.totalCredits, 57); assert.equal(h.status().quote?.quoteId, "account-a-2");
  h.update({ ...input("wan3"), durationSeconds: 5 }, quota("account-a", 40)); assert.equal(h.status().ready, false); h.runTimers(); h.respond(3, "account-a", 40); await h.flush(); assert.equal(h.status().insufficient, true); h.dispose();
});

test("account changes invalidate price authorization until a fresh scoped quota arrives", async () => {
  const h = harness(); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  h.changeAccount(); assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {}); h.runTimers(); assert.equal(h.requests.length, 1);
  h.update(input(), quota("account-b", 90)); h.runTimers(); h.respond(1, "account-b", 90); await h.flush();
  assert.equal(h.status().quote?.quoteId, "account-b-1"); assert.equal(h.status().remainingAfter, 3); assert.equal(h.status().ready, true); h.dispose();
});

test("changing from one to two scenes invalidates the previous quote immediately", async () => {
  const h = harness({ ...input("grok-lite"), sceneMode: "single" });
  h.runTimers(); h.respond(0, "account-a"); await h.flush();
  assert.equal(h.status().ready, true);
  h.update({ ...input("grok-lite"), sceneMode: "multi" });
  assert.equal(h.status().ready, false);
  assert.deepEqual(h.status().authorization, {});
  h.runTimers(); assert.equal(h.requests[1].input.sceneMode, "multi");
  h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true);
  assert.equal(h.status().quote?.quoteId, "account-a-1"); h.dispose();
});

test("changing exact speech invalidates the old quote and transports the replacement unchanged", async () => {
  const first = { ...input("grok-lite"), teamVideoSpeechMode: "characters" as const, spokenScript: "Bonjour, Océane !\n58 € HT/mois." };
  const h = harness(first);
  h.runTimers();
  assert.equal(h.requests[0].input.spokenScript, first.spokenScript);
  h.respond(0, "account-a"); await h.flush();
  assert.equal(h.status().ready, true);
  const replacement = { ...first, spokenScript: "Bienvenue !\n\nCommuniquer partout." };
  h.update(replacement);
  assert.equal(h.status().ready, false);
  assert.deepEqual(h.status().authorization, {});
  h.runTimers();
  assert.equal(h.requests[1].input.spokenScript, replacement.spokenScript);
  h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true);
  h.dispose();
});

test("subtitles invalidate quote presentation but never add a preparation or rendering fee", async () => {
  const base = { ...input("grok-lite"), teamVideoSpeechMode: "characters" as const, withSubtitles: false };
  const h = harness(base); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  const total = h.status().quote?.totalCredits;
  h.update({ ...base, withSubtitles: true });
  assert.equal(h.status().ready, false);
  h.runTimers();
  assert.equal(h.requests[1].input.withSubtitles, true);
  h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true);
  assert.equal(h.status().quote?.totalCredits, total);
  h.dispose();
});

test("an incompatible brief clears price and authorization until a fresh eligible quote arrives", async () => {
  const h = harness(); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  assert.equal(h.status().ready, true);
  h.eligible(false); assert.equal(h.status().ready, false); assert.equal(h.status().quote, null);
  assert.equal(h.status().estimate, null); assert.deepEqual(h.status().authorization, {});
  h.runTimers(); assert.equal(h.requests.length, 1);
  h.eligible(true); assert.equal(h.status().ready, false); h.runTimers(); h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true); assert.equal(h.status().quote?.quoteId, "account-a-1"); h.dispose();
});

test("changing image format requires a fresh quote even when the credit price stays the same", async () => {
  const image: MediaCreditQuoteInput = { kind: "image", format: "square", operation: "generate", creationMode: "free", inputMode: "essential", identityMode: "auto", imageEngine: "flux", inspirationImagesCount: 0 };
  const h = harness(image); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  assert.equal(h.status().ready, true); assert.equal(h.status().quote?.totalCredits, 5);
  h.update({ ...image, format: "portrait" });
  assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  h.runTimers(); assert.equal(h.requests[1].input.format, "portrait");
  h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true); assert.equal(h.status().quote?.totalCredits, 5);
  assert.equal(h.status().quote?.quoteId, "account-a-1"); h.dispose();
});

test("changing HeyGen from AI to supplied voices invalidates its base-route authorization and requests the reference tariff", async () => {
  const base: MediaCreditQuoteInput = { ...input("heygen"), videoResolution: "1080p", inspirationImagesCount: 1, teamVideoSpeechMode: "characters", hasProvidedCharacterVoice: false };
  const h = harness(base); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  assert.equal(h.status().quote?.totalCredits, 91);
  h.update({ ...base, hasProvidedCharacterVoice: true });
  assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  assert.equal(h.status().estimate?.totalCredits, 155);
  h.runTimers(); assert.equal(h.requests[1].input.hasProvidedCharacterVoice, true);
  h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true); assert.equal(h.status().quote?.totalCredits, 155);
  assert.equal(h.status().authorization.creditTariffVersion, pricing.AI_MEDIA_CREDIT_TARIFF_VERSION);
  h.update(base); assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  h.dispose();
});

test("equivalent input objects preserve a pending and then confirmed quote without refetching", async () => {
  const h = harness();
  h.runTimers();
  h.update({ ...input() }); h.runTimers();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].signal.aborted, false);
  h.respond(0, "account-a"); await h.flush();
  h.update({ ...input() }, quota()); h.runTimers();
  assert.equal(h.requests.length, 1);
  assert.equal(h.status().quote?.quoteId, "account-a-0");
  h.dispose();
});


test("inline HeyGen speech reaches the quote unchanged and editing it invalidates the old authorization", async () => {
  const first: MediaCreditQuoteInput = { ...input("heygen-avatar"), videoResolution:"1080p", teamVideoSpeechMode:"characters", inspirationImagesCount:1,inspirationImages:[{role:"character",characterIndex:1}],
    freePrompt:'Une personne dit : « '+Array(100).fill('mot').join(' ')+' » dans un jardin.' };
  const h=harness(first,quota("account-a",5000));
  h.runTimers();assert.equal(h.requests[0].input.freePrompt,first.freePrompt);
  const expected=pricing.quoteAiMediaCredits(first);assert.ok(expected.billableDurationSeconds!>first.durationSeconds!);
  h.respond(0,"account-a",5000);await h.flush();assert.equal(h.status().quote?.totalCredits,expected.totalCredits);
  assert.equal(h.status().authorization.expectedCredits,expected.totalCredits);
  const replacement={...first,freePrompt:'Une personne dit : « Bonjour et bienvenue dans notre jardin. »'};
  h.update(replacement);assert.equal(h.status().ready,false);assert.deepEqual(h.status().authorization,{});
  h.runTimers();assert.equal(h.requests[1].input.freePrompt,replacement.freePrompt);
  h.respond(1,"account-a",5000);await h.flush();assert.equal(h.status().quote?.totalCredits,pricing.quoteAiMediaCredits(replacement).totalCredits);
  assert.ok(h.status().quote!.totalCredits<expected.totalCredits);h.dispose();
});


test("typing an ordinary Gemini visual brief keeps the admin's confirmed price and action stable", async () => {
  const first = { ...input(), withNarration: true, freePrompt: "fais moi une video de plusieurs" };
  const adminQuota = { ...quota(), unlimited: true };
  const h = harness(first, adminQuota);
  h.runTimers(); h.respond(0, "account-a"); await h.flush();
  const originalAuthorization = h.status().authorization;
  const fullPrompt = "fais moi une video de plusieurs personnes dans une agence de communication qui discute de notre application iNertie !";
  for (let length = first.freePrompt.length; length <= fullPrompt.length; length++) {
    const next = { ...first, freePrompt: fullPrompt.slice(0, length) };
    const before = structuredClone(next);
    h.update(next, adminQuota); h.runTimers();
    assert.equal(h.status().ready, true, "valid visual typing must not disable generation");
    assert.equal(h.status().loading, false);
    assert.equal(h.status().quote?.totalCredits, 87);
    assert.deepEqual(h.status().authorization, originalAuthorization);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].signal.aborted, false);
    assert.deepEqual(next, before, "quote normalization must not change the actual generation prompt");
  }
  assert.equal(h.requests[0].input.freePrompt, undefined);
  h.dispose();
});

test("ordinary visual edits do not cancel the first pending quote or spend another request", async () => {
  const first = { ...input("wan27"), videoResolution: "1080p" as const, inspirationImagesCount: 1, withNarration: true, freePrompt: "Une équipe dans une agence." };
  const h = harness(first); h.runTimers();
  h.update({ ...first, freePrompt: "Plusieurs personnes discutent de notre application dans une agence." });
  h.runTimers();
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].signal.aborted, false);
  h.respond(0, "account-a"); await h.flush();
  assert.equal(h.status().ready, true); h.dispose();
});

test("HeyGen external voiceover visual edits preserve the fixed-duration quote", async () => {
  const first = { ...input("heygen-avatar"), withNarration: true, freePrompt: "Une personne dans un jardin." };
  const h = harness(first); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  const authorization = h.status().authorization;
  h.update({ ...first, freePrompt: 'Une personne dit : « '+"mot ".repeat(50)+'» dans une agence.' }); h.runTimers();
  assert.equal(h.status().ready, true); assert.deepEqual(h.status().authorization, authorization);
  assert.equal(h.requests.length, 1); h.dispose();
});

test("dedicated HeyGen dialogue keeps visual edits stable and invalidates when its billable words change", async () => {
  const first: MediaCreditQuoteInput = { ...input("heygen-avatar"), teamVideoSpeechMode: "characters", inspirationImagesCount:1, inspirationImages:[{role:"character",characterIndex:1}], spokenScript: "Bienvenue !", freePrompt: "Une personne dans un jardin." };
  const h = harness(first); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  h.update({ ...first, freePrompt: "Une personne devant son agence." }); h.runTimers();
  assert.equal(h.status().ready, true); assert.equal(h.requests.length, 1);
  h.update({ ...first, spokenScript: "mot ".repeat(80) });
  assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  h.runTimers(); h.respond(1, "account-a"); await h.flush();
  assert.equal(h.status().ready, true); assert.ok(h.status().quote!.totalCredits > 100); h.dispose();
});

test("adding an automatic offscreen narrator or changing its voice clears the confirmed quote immediately", async () => {
  const first: MediaCreditQuoteInput = { ...input("kling"), teamVideoSpeechMode: "characters", inspirationImagesCount: 1,
    inspirationImages: [{ role: "character", characterIndex: 1 }] };
  const h = harness(first); h.runTimers(); h.respond(0, "account-a"); await h.flush();
  h.update({ ...first, withCharacterVoiceover: true, narrationVoice: "male", narrationVoiceVariant: "Puck" });
  assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {});
  h.runTimers(); assert.equal(h.requests[1].input.withCharacterVoiceover, true); assert.equal(h.requests[1].input.narrationVoiceVariant, "Puck");
  h.respond(1, "account-a"); await h.flush(); assert.equal(h.status().ready, true);
  h.update({ ...first, withCharacterVoiceover: true, narrationVoice: "male", narrationVoiceVariant: "Orus" });
  assert.equal(h.status().ready, false); assert.deepEqual(h.status().authorization, {}); h.dispose();
});

test("HeyGen cinematic character typing without a portrait keeps its fixed confirmed quote",async()=>{
 const first:MediaCreditQuoteInput={...input("heygen-avatar"),teamVideoSpeechMode:"characters",freePrompt:"Une équipe discute dans une agence."};
 const h=harness(first);h.runTimers();h.respond(0,"account-a");await h.flush();const authorization=h.status().authorization;
 for(let length=1;length<=100;length++){h.update({...first,freePrompt:"Une équipe parle de notre application. "+"mot ".repeat(length)});h.runTimers();assert.equal(h.status().ready,true);assert.deepEqual(h.status().authorization,authorization);assert.equal(h.requests.length,1);}
 assert.equal(h.requests[0].input.freePrompt,undefined);h.dispose();
});
