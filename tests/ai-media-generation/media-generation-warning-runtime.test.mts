import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import ts from "typescript";
import * as browserPopover from "../../lib/browserPopover.ts";
import * as tooltip from "../../lib/inrcyTooltip.ts";

type Node = { type: unknown; props: Record<string, unknown> };
type Handler = (event: Record<string, unknown>) => void;
const jsx = (type: unknown, props: Record<string, unknown> | null): Node => ({ type, props: props ?? {} });
const nodes = (tree: unknown): Node[] => Array.isArray(tree) ? tree.flatMap(nodes)
  : tree && typeof tree === "object" && "props" in tree ? [tree as Node, ...nodes((tree as Node).props.children)] : [];
const text = (tree: unknown): string => Array.isArray(tree) ? tree.map(text).join("")
  : typeof tree === "string" ? tree : tree && typeof tree === "object" && "props" in tree ? text((tree as Node).props.children) : "";
function find(tree: Node, predicate: (node: Node) => boolean) {
  const found = nodes(tree).find(predicate); assert.ok(found, "Expected actual warning control"); return found;
}
function runtime(context: { after: (callback: () => void) => void }) {
  const cells: unknown[] = []; let cursor = 0;
  const pending: Array<() => void> = []; const cleanups: Array<() => void> = [];
  const hooks = {
    useId: () => "warning-test",
    useRef(initial: unknown) { const i = cursor++; cells[i] ??= { current: initial }; return cells[i]; },
    useState(initial: unknown) {
      const i = cursor++; if (!(i in cells)) cells[i] = initial;
      return [cells[i], (value: unknown) => { cells[i] = typeof value === "function" ? value(cells[i]) : value; }];
    },
    useCallback(callback: unknown) { cursor++; return callback; },
    useEffect(callback: () => (() => void) | void, dependencies: unknown[]) {
      const i = cursor++; const previous = cells[i] as unknown[] | undefined;
      if (previous && dependencies.every((value, index) => Object.is(value, previous[index]))) return;
      cells[i] = dependencies;
      pending.push(() => { cleanups[i]?.(); cleanups[i] = callback() ?? (() => {}); });
    },
  };
  const modules = new Map<string, unknown>([
    ["react", { ...React, ...hooks, useLayoutEffect: hooks.useEffect }],
    ["react/jsx-runtime", { jsx, jsxs: jsx }],
    ["next-intl", { useTranslations: () => (key: string) => key }],
    ["@/lib/browserPopover", browserPopover], ["@/lib/inrcyTooltip", tooltip],
  ]);
  function load(path: string): { default: (props: Record<string, unknown>) => Node } {
    const source = readFileSync(new URL(`../../app/dashboard/_components/${path}`, import.meta.url), "utf8");
    const output = ts.transpileModule(source, { fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const record = { exports: {} };
    new Function("module", "exports", "require", output)(record, record.exports, (name: string) => {
      if (name.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_value, key) => key }) };
      if (name === "./CompatiblePopover") return load("CompatiblePopover.tsx");
      assert.ok(modules.has(name), `Unexpected actual warning dependency ${name}`); return modules.get(name);
    });
    return record.exports as ReturnType<typeof load>;
  }
  const component = load("MediaGenerationWarning.tsx").default;
  const listeners = new Map<string, EventListener>();
  const viewportListeners = new Map<string, EventListener>();
  const documentListeners = new Map<string, { callback: EventListener; capture: unknown }>();
  const documentState = { activeElement: null as unknown, addEventListener: (key: string, callback: EventListener, capture: unknown) => documentListeners.set(key, { callback, capture }), removeEventListener: (key: string) => documentListeners.delete(key) };
  const windowState = { innerWidth: 390, innerHeight: 640,
    addEventListener: (key: string, callback: EventListener) => listeners.set(key, callback), removeEventListener: (key: string) => listeners.delete(key),
    visualViewport: { width: 390, height: 640, offsetLeft: 0, offsetTop: 0,
      addEventListener: (key: string, callback: EventListener) => viewportListeners.set(key, callback), removeEventListener: (key: string) => viewportListeners.delete(key) },
  };
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, "document"), savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "document", { configurable: true, value: documentState });
  Object.defineProperty(globalThis, "window", { configurable: true, value: windowState });
  context.after(() => {
    cleanups.forEach(cleanup => cleanup?.());
    if (savedDocument) Object.defineProperty(globalThis, "document", savedDocument); else Reflect.deleteProperty(globalThis, "document");
    if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow); else Reflect.deleteProperty(globalThis, "window");
  });
  let tree: Node; let hidden = 0; let toggled = 0; let focused = 0;
  const anchor = { getBoundingClientRect: () => ({ left: 358, right: 390, top: 600, bottom: 632, width: 32, height: 32 }), focus: () => { focused++; documentState.activeElement = anchor; } };
  const closeButton = { focus: () => { documentState.activeElement = closeButton; } };
  const popup = { open: false, matches: () => popup.open,
    getBoundingClientRect: () => ({ width: 340, height: 160 }), contains: (element: unknown) => element === closeButton,
    togglePopover() { toggled++; popup.open = !popup.open; emit(popup.open); },
    hidePopover() { hidden++; popup.open = false; emit(false); },
  };
  const emit = (open: boolean) => {
    const dialog = find(tree, node => node.props["data-generation-warning-popover"] === "engine");
    (dialog.props.onToggle as Handler)({ newState: open ? "open" : "closed" });
  };
  function render() {
    cursor = 0; tree = component({ id: "engine-problem", target: "engine", label: "Moteur", message: "Photo obligatoire.\nVoix incompatible." });
    const trigger = find(tree, node => node.props["data-generation-warning-trigger"] === "engine");
    const dialog = find(tree, node => node.props["data-generation-warning-popover"] === "engine");
    const close = find(dialog, node => node.type === "button");
    (trigger.props.ref as { current: unknown }).current = anchor;
    (dialog.props.ref as { current: unknown }).current = popup;
    (close.props.ref as { current: unknown }).current = closeButton;
    pending.splice(0).forEach(effect => effect());
    return { tree, trigger, dialog, close };
  }
  const event = (key?: string) => {
    let prevented = false, stopped = false;
    return { key, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; }, get prevented() { return prevented; }, get stopped() { return stopped; } };
  };
  return { render, event, listeners, viewportListeners, documentListeners, windowState, documentState, anchor, popup,
    outside: () => { documentState.activeElement = {}; popup.open = false; emit(false); },
    counts: () => ({ hidden, toggled, focused }),
  };
}

test("the actual warning opens only on activation and exposes one labelled message with the caller's ARIA id", context => {
  const h = runtime(context); const first = h.render();
  assert.equal(first.trigger.props["aria-expanded"], false);
  assert.equal(first.trigger.props["aria-haspopup"], "dialog");
  assert.equal(first.trigger.props["aria-controls"], "engine-problem");
  assert.equal(first.dialog.props.id, "engine-problem");
  assert.equal(first.dialog.props["aria-labelledby"], "engine-problem-label");
  assert.equal(first.dialog.props["aria-describedby"], "engine-problem-message");
  assert.equal(nodes(first.tree).filter(node => node.props.title || node.props.onMouseEnter || node.props.onFocus || node.type === "title").length, 0);
  assert.equal(text(first.dialog).split("Photo obligatoire.").length - 1, 1);
  const event = h.event(); (first.trigger.props.onClick as Handler)(event);
  assert.ok(event.prevented && event.stopped); assert.equal(h.counts().toggled, 1);
  const opened = h.render(); assert.equal(opened.trigger.props["aria-expanded"], true);
  assert.equal(h.documentState.activeElement, (opened.close.props.ref as { current: unknown }).current);
  (opened.close.props.onClick as Handler)(h.event());
  assert.equal(h.render().trigger.props["aria-expanded"], false); assert.equal(h.documentState.activeElement, h.anchor);
});

test("Escape is captured before Studio handlers and closing cleans viewport listeners without stealing outside focus", context => {
  const h = runtime(context); (h.render().trigger.props.onClick as Handler)(h.event()); h.render();
  assert.equal(h.documentListeners.get("keydown")?.capture, true);
  assert.deepEqual([...h.listeners.keys()].sort(), ["resize", "scroll"]);
  assert.deepEqual([...h.viewportListeners.keys()].sort(), ["resize", "scroll"]);
  const escape = h.event("Escape"); h.documentListeners.get("keydown")!.callback(escape as unknown as Event);
  assert.ok(escape.prevented && escape.stopped); assert.equal(h.counts().hidden, 1);
  h.render(); assert.equal(h.documentListeners.size, 0); assert.equal(h.listeners.size, 0); assert.equal(h.viewportListeners.size, 0);
  (h.render().trigger.props.onClick as Handler)(h.event()); h.render();
  h.outside(); const outsideFocus = h.documentState.activeElement;
  assert.equal(h.render().trigger.props["aria-expanded"], false); assert.equal(h.documentState.activeElement, outsideFocus);
});

test("the actual warning keeps its fixed popover inside the resized visual viewport", context => {
  const h = runtime(context); (h.render().trigger.props.onClick as Handler)(h.event()); h.render();
  let style = h.render().dialog.props.style as Record<string, number>;
  assert.equal(style.left, 38); assert.equal(style.top, 430);
  h.windowState.visualViewport.width = 300; h.windowState.visualViewport.height = 400;
  h.windowState.visualViewport.offsetLeft = 10; h.windowState.visualViewport.offsetTop = 20;
  h.viewportListeners.get("resize")!(new Event("resize"));
  style = h.render().dialog.props.style as Record<string, number>;
  assert.equal(style.left, 22); assert.equal(style.top, 248);
  assert.equal(style.maxWidth, 276); assert.equal(style.maxHeight, 376);
});
