import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const nativeRequire = createRequire(import.meta.url);
const picomatch = nativeRequire("next/dist/compiled/picomatch") as (pattern: string) => (value: string) => boolean;
const route = "/api/cron/calendar-reminders";
const assets = [
  "public/email/inrcalendar-logo-email.png",
  "public/email/inrcy-logo-email.png",
];
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

type Attachment = { filename: string; mimeType: string; cid: string; inline: boolean; content: Buffer };

async function evaluatedTracingIncludes(): Promise<Record<string, string[]>> {
  const source = await readFile(path.join(repositoryRoot, "next.config.ts"), "utf8");
  const record = { exports: {} as { default?: { outputFileTracingIncludes?: Record<string, string[]> } } };
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const plugins: Record<string, unknown> = {
    "@sentry/nextjs/config": { withSentryConfig: (config: unknown) => config },
    "next-intl/plugin": () => (config: unknown) => config,
  };
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, { process: { env: {} } })((id: string) => {
    if (id === "node:path") return nativeRequire(id);
    assert.ok(Object.hasOwn(plugins, id), `Unexpected configuration dependency: ${id}`);
    return plugins[id];
  }, record, record.exports);
  assert.ok(record.exports.default?.outputFileTracingIncludes);
  return record.exports.default.outputFileTracingIncludes;
}

async function reminderLoader(directory: string) {
  // Compile only the actual asset loader and its constants. No route imports,
  // environment files, Supabase clients or mail providers can execute here.
  const source = await readFile(path.join(repositoryRoot, "app/api/cron/calendar-reminders/route.ts"), "utf8");
  const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = new Set([
    "INR_CALENDAR_LOGO_CID", "INRCY_LOGO_CID", "REMINDER_INLINE_ATTACHMENT_SPECS",
    "reminderInlineAttachmentsPromise", "getReminderInlineAttachments",
  ]);
  const selected = ast.statements.filter((statement) => {
    if (ts.isFunctionDeclaration(statement)) return declarations.has(statement.name?.text || "");
    return ts.isVariableStatement(statement) && statement.declarationList.declarations.some(
      (declaration) => ts.isIdentifier(declaration.name) && declarations.has(declaration.name.text),
    );
  });
  assert.equal(selected.length, declarations.size, "Use the complete production asset loader");
  const code = ts.transpileModule(selected.map((statement) => statement.getText(ast)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const reads: string[] = [];
  const load = vm.runInNewContext(`${code}\ngetReminderInlineAttachments`, {
    Buffer, path, process: { cwd: () => directory },
    readFile: async (filename: string) => { reads.push(filename); return readFile(filename); },
  }) as () => Promise<Attachment[]>;
  return { load, reads };
}

async function withPackagedAssets(included: string[], check: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(tmpdir(), "inrcy-calendar-email-runtime-"));
  try {
    for (const asset of included) {
      const target = path.join(directory, asset);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(repositoryRoot, asset), target);
    }
    await check(directory);
  } finally {
    assert.equal(path.dirname(directory), path.resolve(tmpdir()));
    assert.ok(path.basename(directory).startsWith("inrcy-calendar-email-runtime-"));
    await rm(directory, { recursive: true, force: true });
  }
}

test("the packaged calendar cron can load both inline logos without the source public directory", async () => {
  const includes = await evaluatedTracingIncludes();
  const patterns = Object.entries(includes).filter(([pattern]) => picomatch(pattern)(route)).flatMap(([, files]) => files);
  const included = assets.filter((asset) => patterns.some((pattern) => picomatch(pattern)(asset)));
  await withPackagedAssets(included, async (directory) => {
    const { load, reads } = await reminderLoader(directory);
    const attachments = await load();
    assert.equal(attachments.length, 2);
    assert.equal(reads.length, 2);
    for (const [index, attachment] of attachments.entries()) {
      assert.equal(attachment.filename, path.basename(assets[index]));
      assert.equal(attachment.mimeType, "image/png");
      assert.equal(attachment.inline, true);
      assert.equal(attachment.cid, index === 0 ? "inrcalendar-logo@inrcy" : "inrcy-logo@inrcy");
      assert.deepEqual(attachment.content.subarray(0, 8), pngSignature);
      assert.deepEqual(attachment.content, await readFile(path.join(repositoryRoot, assets[index])));
    }
    attachments[0].content.fill(0);
    const next = await load();
    assert.deepEqual(next[0].content.subarray(0, 8), pngSignature, "Each delivery receives a fresh buffer");
    assert.equal(reads.length, 2, "The immutable source assets remain cached");
  });
});

test("a fresh build traces both calendar logos into the actual server function", {
  skip: process.env.INRCY_VERIFY_BUILT_CALENDAR_EMAIL_TRACE !== "1",
}, async () => {
  const tracePath = path.join(repositoryRoot, ".next/server/app/api/cron/calendar-reminders/route.js.nft.json");
  const trace = JSON.parse(await readFile(tracePath, "utf8")) as { files: string[] };
  const tracedFiles = new Set(trace.files.map((file) => path.resolve(path.dirname(tracePath), file)));
  for (const asset of assets) assert.ok(tracedFiles.has(path.resolve(repositoryRoot, asset)), `${asset} must be in the built NFT`);
  await withPackagedAssets(assets, async (directory) => {
    const { load } = await reminderLoader(directory);
    const attachments = await load();
    assert.equal(attachments.length, 2);
    for (const attachment of attachments) assert.deepEqual(attachment.content.subarray(0, 8), pngSignature);
  });
});
