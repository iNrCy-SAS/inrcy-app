import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as editor from "../../lib/mediaExactDialogueEditor.ts";
import * as selections from "../../lib/inrAssistantStudioExactDialogue.ts";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Slot = { value?: unknown; deps?: unknown[]; cleanup?: () => void };
type Handler = { invoke(value: string | null): void; matches(snapshot: unknown, value: string | null): boolean };
const nodes = (tree: unknown): Element[] => Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === "object" && "props" in tree ? [tree as Element, ...nodes((tree as Element).props.children)] : [];
const find = (tree: unknown, predicate: (node: Element) => boolean) => { const result = nodes(tree).find(predicate); assert.ok(result, "Expected rendered dialogue control"); return result; };
const content = (tree: unknown): string => Array.isArray(tree) ? tree.map(content).join("") : tree && typeof tree === "object" && "props" in tree ? content((tree as Element).props.children) : typeof tree === "string" || typeof tree === "number" ? String(tree) : "";

function harness(initial: Props = {}) {
  const slots: Slot[] = [], effects: (() => void)[] = [];
  let cursor = 0, dirty = false, portals = 0, tree: unknown;
  let snapshot: Props = {}, handlers: Record<string, Handler> = {};
  const callbacks: boolean[] = [];
  const react = {
    useId: () => "exact-test",
    useState(value: unknown) {
      const slot = slots[cursor++] ||= { value };
      return [slot.value, (next: unknown) => { if (!Object.is(slot.value, next)) { slot.value = next; dirty = true; } }];
    },
    useRef(value: unknown) { return (slots[cursor++] ||= { value: { current: value } }).value; },
    useEffect(callback: () => void | (() => void), deps: unknown[]) {
      const slot = slots[cursor++] ||= {};
      if (!slot.deps || deps.length !== slot.deps.length || deps.some((value, i) => value !== slot.deps![i])) {
        slot.deps = deps; effects.push(() => { slot.cleanup?.(); slot.cleanup = callback() || undefined; });
      }
    },
    useLayoutEffect(callback: () => void | (() => void), deps: unknown[]) { react.useEffect(callback, deps); },
  };
  const jsx = (type: unknown, props: Props) => ({ type, props });
  const dependencies: Record<string, unknown> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "react-dom": { createPortal: (value: unknown) => { portals++; return value; } },
    "next-intl": { useTranslations: () => (key: string, values?: Props) => key + (values ? JSON.stringify(values) : "") },
    "../_hooks/useInrAssistantLocalInterface": { useInrAssistantLocalInterface: (_name: string, state: Props, actions: Record<string, Handler>) => { snapshot = state; handlers = actions; } },
    "@/lib/mediaExactDialogueEditor": editor,
    "@/lib/inrAssistantStudioExactDialogue": selections,
    "./StudioExactDialogueEditor.module.css": { __esModule: true, default: new Proxy({}, { get: (_target, key) => key }) },
  };
  const compiled = ts.transpileModule(readFileSync(new URL("../../app/dashboard/_components/StudioExactDialogueEditor.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const record = { exports: {} as { default: (props: Props) => unknown } };
  new Function("module", "exports", "require", "document", "HTMLElement", compiled)(record, record.exports, (name: string) => {
    assert.ok(name in dependencies, "Unexpected editor dependency " + name); return dependencies[name];
  }, { body: {} }, class {});
  const props: Props = { enabled: true, disabled: false, scopeKey: "account-a", embedded: true,
    rows: [{ id: "first", speaker: "character", characterId: "person", text: "Bonjour." }, { id: "second", speaker: "ai_voice", text: "Bienvenue." }],
    characters: [{ id: "person", characterIndex: 1, referenceIndex: 0, voiceLabel: "Voix réelle · Paul.wav" }],
    speechBudget: { units: 2, maxUnits: 20, characters: 20, maxCharacters: 120, unitLabel: "mots", engineLabel: "HeyGen", durationSeconds: 8 },
    onChange: (rows: unknown) => { props.rows = rows; dirty = true; }, onOpenChange: (open: boolean) => callbacks.push(open), ...initial };
  const render = () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      dirty = false; cursor = 0; tree = record.exports.default(props); effects.splice(0).forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error("Editor did not settle");
  };
  const click = (node: Element) => { assert.equal(node.props.disabled, false); (node.props.onClick as () => void)(); return render(); };
  render();
  return { props, render, click, tree: () => tree, portals: () => portals, callbacks, snapshot: () => snapshot, handlers: () => handlers };
}

test("embedded Exact renders editable lines and counters without a launcher, dialog or portal", () => {
  const h = harness();
  assert.ok(nodes(h.tree()).some(node => node.props["data-exact-dialogue-inline"] !== undefined));
  assert.ok(!nodes(h.tree()).some(node => node.type === "dialog" || node.props["data-exact-dialogue-settings"] !== undefined));
  assert.equal(h.portals(), 0); assert.deepEqual(h.callbacks, []); assert.equal(h.snapshot().open, true);
  const textarea = find(h.tree(), node => node.type === "textarea");
  (textarea.props.onChange as (event: unknown) => void)({ target: { value: "Bonjour à tous." } }); h.render();
  assert.equal((h.props.rows as editor.MediaExactDialogueRow[])[0].text, "Bonjour à tous.");
  assert.match(content(h.tree()), /Voix réelle · Paul.wav/);
  assert.match(content(find(h.tree(), node => node.props["data-exact-dialogue-budget"] !== undefined)), /"count":"2","max":"20"/);
  h.click(find(h.tree(), node => node.props["aria-label"] === 'ai_generator_exact_dialogue_down{"index":1}'));
  assert.deepEqual((h.props.rows as editor.MediaExactDialogueRow[]).map(row => row.id), ["second", "first"]);
  h.click(find(h.tree(), node => node.props["data-exact-dialogue-add"] !== undefined));
  assert.equal((h.props.rows as editor.MediaExactDialogueRow[]).length, 3);
});

test("embedded Exact initializes once per opening and keeps an intentionally empty editor empty", () => {
  const h = harness({ rows: [], defaultSpeaker: "character", defaultCharacterId: "person" });
  assert.equal((h.props.rows as editor.MediaExactDialogueRow[])[0].characterId, "person");
  h.click(find(h.tree(), node => node.props["aria-label"] === 'ai_generator_exact_dialogue_remove{"index":1}'));
  assert.deepEqual(h.props.rows, []); h.render(); assert.deepEqual(h.props.rows, []);
  h.props.enabled = false; h.render(); assert.ok(!nodes(h.tree()).some(node => node.props["data-exact-dialogue-inline"] !== undefined));
  h.props.enabled = true; h.render(); assert.equal((h.props.rows as editor.MediaExactDialogueRow[]).length, 1);
});

test("inline assistant edits remain local, cannot close the parent dialog and respect locked state", () => {
  const h = harness();
  h.handlers().select.invoke(JSON.stringify({ field: "move", rowIndex: 1, value: "up" })); h.render();
  assert.deepEqual((h.props.rows as editor.MediaExactDialogueRow[]).map(row => row.id), ["second", "first"]);
  assert.throws(() => h.handlers().close.invoke(null), /parent_controls_close/);
  h.props.disabled = true; h.render();
  assert.throws(() => h.handlers().select.invoke(JSON.stringify({ field: "add" })), /unavailable/);
  assert.ok(nodes(h.tree()).filter(node => node.type === "textarea").every(node => node.props.disabled));
});

test("legacy Exact keeps its default launcher and own dialog", () => {
  const h = harness({ embedded: false });
  assert.ok(h.portals() > 0);
  assert.ok(nodes(h.tree()).some(node => node.type === "dialog"));
  assert.equal(h.snapshot().open, false);
  h.click(find(h.tree(), node => node.props["data-exact-dialogue-settings"] !== undefined));
  assert.equal(h.snapshot().open, true); assert.ok(h.callbacks.includes(true));
  h.handlers().close.invoke(null); h.render(); assert.equal(h.snapshot().open, false);
});

test("an explicit cast without narration exposes only characters and appends the configured character each time", () => {
  const h = harness({ rows: [], narratorVoiceMode: null, defaultSpeaker: "character", defaultCharacterId: "person-b",
    characters: [{ id: "person-a", characterIndex: 1, referenceIndex: 0 }, { id: "person-b", characterIndex: 2, referenceIndex: 1 }] });
  const available = nodes(find(h.tree(), node => node.type === "select").props.children).filter(node => node.type === "option").map(node => node.props.value);
  assert.deepEqual(available, ["unassigned", "character:person-a", "character:person-b"]);
  for (let index = 0; index < 2; index++) h.click(find(h.tree(), node => node.props["data-exact-dialogue-add"] !== undefined));
  assert.deepEqual((h.props.rows as editor.MediaExactDialogueRow[]).map(row => [row.speaker, row.characterId]), [["character", "person-b"], ["character", "person-b"], ["character", "person-b"]]);
  h.handlers().select.invoke(JSON.stringify({ field: "add" })); h.render();
  assert.equal((h.props.rows as editor.MediaExactDialogueRow[]).at(-1)?.characterId, "person-b");
  assert.throws(() => h.handlers().select.invoke(JSON.stringify({ field: "speaker", rowIndex: 0, value: "ai_voice" })), /narrator_unavailable/);
});

test("explicit narration exposes its configured source alongside characters and preserves stale words for reassignment", () => {
  for (const [mode, visible, hidden] of [["ai", "ai_voice", "provided_voice"], ["provided", "provided_voice", "ai_voice"]] as const) {
    const h = harness({ narratorVoiceMode: mode, narrationOnly: "ai", rows: [{ id: "stale", speaker: hidden, text: "Des mots à conserver." }] });
    const select = find(h.tree(), node => node.type === "select");
    const available = nodes(select.props.children).filter(node => node.type === "option").map(node => node.props.value);
    assert.ok(available.includes(visible)); assert.ok(!available.includes(hidden)); assert.ok(available.includes("character:person"));
    assert.equal(select.props.disabled, false); assert.equal(select.props.value, "unassigned");
    assert.equal((h.props.rows as editor.MediaExactDialogueRow[])[0].text, "Des mots à conserver.");
    assert.throws(() => h.handlers().select.invoke(JSON.stringify({ field: "speaker", rowIndex: 0, value: hidden })), /narrator_unavailable/);
    h.handlers().select.invoke(JSON.stringify({ field: "speaker", rowIndex: 0, value: "character:0" })); h.render();
    assert.deepEqual((h.props.rows as editor.MediaExactDialogueRow[]).map(row => [row.speaker, row.characterId, row.text]), [["character", "person", "Des mots à conserver."]]);
  }
});

test("undefined narration configuration retains both legacy options", () => {
  const h = harness();
  const available = nodes(find(h.tree(), node => node.type === "select").props.children).filter(node => node.type === "option").map(node => node.props.value);
  assert.ok(available.includes("ai_voice")); assert.ok(available.includes("provided_voice"));
});

test("an indicative speech budget shows actual counts without turning reading estimates into invalid exact text", () => {
  const budget = { units: 24, maxUnits: 18, characters: 149, maxCharacters: 180, unitLabel: 'mots', engineLabel: 'HeyGen Avatar', durationSeconds: 10, estimateOnly: true };
  const h = harness({ speechBudget: budget });
  const counter = find(h.tree(), node => node.props['data-exact-dialogue-budget'] !== undefined);
  assert.equal(counter.props['data-estimate'], true); assert.equal(counter.props['data-invalid'], undefined);
  assert.match(content(counter), /ai_generator_video_speech_actual_count.*"count":"24".*"characters":"149"/);
  assert.doesNotMatch(content(counter), /"max"/);
  h.props.speechBudget = { ...budget, estimateOnly: false }; h.render();
  assert.equal(find(h.tree(), node => node.props['data-exact-dialogue-budget'] !== undefined).props['data-invalid'], true);
});

test("indicative timing never disables the exact editor's hard character warning", () => {
  const h = harness({ rows: [{ id: 'long', speaker: 'character', characterId: 'person', text: 'x'.repeat(4001) }],
    speechBudget: { units: 1, maxUnits: 18, characters: 4001, maxCharacters: 180, unitLabel: 'mots', engineLabel: 'HeyGen Avatar', durationSeconds: 10, estimateOnly: true } });
  assert.equal(find(h.tree(), node => node.props['data-exact-dialogue-budget'] !== undefined).props['data-invalid'], true);
  assert.ok(nodes(h.tree()).some(node => node.props.role === 'alert'));
});

test("Exact deduplicates identical local and external messages while keeping the alert priority", () => {
  for (const [rows,message] of [
    [[{id:"long",speaker:"ai_voice",text:"x".repeat(editor.MEDIA_EXACT_DIALOGUE_MAX_CHARS+1)}],"ai_generator_exact_dialogue_limit"],
    [[{id:"empty",speaker:"ai_voice",text:""}],"ai_generator_exact_dialogue_empty"],
    [[{id:"missing",speaker:"character",characterId:"removed",text:"Des mots conservés."}],"ai_generator_exact_dialogue_choose_speaker"],
    [[{id:"real",speaker:"provided_voice",text:"Bonjour."},{id:"ai",speaker:"ai_voice",text:"Bienvenue."}],"ai_generator_exact_dialogue_provided_mix"],
  ] as const) {
    const h=harness({rows:structuredClone(rows),validationMessage:message});
    const visible=nodes(h.tree()).filter(node=>node.type==="p"&&content(node)===message);
    assert.equal(visible.length,1,`${message}: one visible message for the same cause`);
    assert.equal(visible[0].props.role,"alert",`${message}: external validation promotes the local status`);
  }
});

test("Exact preserves distinct local external and hard-limit causes alongside its legacy hint", () => {
  const h=harness({rows:[{id:"real",speaker:"provided_voice",text:"x".repeat(editor.MEDIA_EXACT_DIALOGUE_MAX_CHARS+1)},
    {id:"ai",speaker:"ai_voice",text:"Bienvenue."}],validationMessage:"Le moteur choisi est indisponible.",legacyImported:true});
  for(const [message,role] of [["ai_generator_exact_dialogue_provided_mix","status"],["Le moteur choisi est indisponible.","alert"],
    ["ai_generator_exact_dialogue_limit","alert"],["ai_generator_exact_dialogue_legacy","status"]]){
    const visible=nodes(h.tree()).filter(node=>node.type==="p"&&content(node)===message);
    assert.equal(visible.length,1,message);assert.equal(visible[0].props.role,role,message);
  }
  assert.equal((h.props.rows as editor.MediaExactDialogueRow[])[0].text.length,editor.MEDIA_EXACT_DIALOGUE_MAX_CHARS+1,"feedback never truncates the draft");
});

test("an empty Exact script shows its specific supplied-voice alert instead of a second generic request for text", () => {
  const message="ai_generator_voice_exact_script_needed";
  const h=harness({rows:[{id:"empty",speaker:"ai_voice",text:""}],validationMessage:message,legacyImported:true});
  const paragraphs=()=>nodes(h.tree()).filter(node=>node.type==="p");
  assert.equal(paragraphs().filter(node=>content(node)==="ai_generator_exact_dialogue_empty").length,0);
  assert.deepEqual(paragraphs().filter(node=>node.props.role==="alert").map(content),[message]);
  assert.equal(paragraphs().filter(node=>content(node)==="ai_generator_exact_dialogue_legacy").length,1);
  h.props.rows=[{id:"missing",speaker:"unassigned",text:""}];h.render();
  assert.equal(paragraphs().filter(node=>content(node)==="ai_generator_exact_dialogue_choose_speaker").length,1,"a distinct missing speaker still needs its own explanation");
  assert.deepEqual(paragraphs().filter(node=>node.props.role==="alert").map(content),[message]);
  h.props.rows=[{id:"empty",speaker:"ai_voice",text:""}];h.props.validationMessage="";h.render();
  assert.equal(paragraphs().filter(node=>content(node)==="ai_generator_exact_dialogue_empty").length,1,"the generic text hint returns when no specific validation explains it");
});
