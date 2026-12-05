import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const cliRoot = path.dirname(require.resolve("@capacitor/cli/package.json"));
const { extractTemplate } = require(path.join(cliRoot, "dist/util/template.js"));
const { globFiles } = require(path.join(root, "node_modules/@sentry/bundler-plugins/build/cjs/core/glob.js"));
const { rimraf, rimrafSync } = require("rimraf");
const slash = (value) => value.replaceAll("\\", "/");

async function fixture(check) {
  const parent = await realpath(os.tmpdir());
  const directory = await mkdtemp(path.join(parent, "inrcy-dependency-compat-"));
  assert.ok(path.isAbsolute(directory));
  assert.equal(await realpath(directory), directory);
  try { await check(directory); } finally {
    assert.ok(path.basename(directory).startsWith("inrcy-dependency-compat-"));
    assert.equal(path.dirname(directory), parent);
    assert.equal(await realpath(directory), directory);
    await rm(directory, { recursive: true, force: true });
  }
}

async function write(directory, relative, contents = relative) {
  const target = path.resolve(directory, relative);
  assert.ok(target.startsWith(path.resolve(directory) + path.sep));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
  return target;
}

async function files(directory, prefix = "") {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...await files(path.join(directory, entry.name), relative));
    else if (entry.isFile()) result.push(slash(relative));
  }
  return result;
}

test("Capacitor's actual template extractor reads all bundled native archives with tar8", async () => {
  await fixture(async (directory) => {
    for (const [archive, expected] of [
      ["android-template.tar.gz", /AndroidManifest\.xml$/],
      ["ios-spm-template.tar.gz", /Package\.swift$/],
      ["ios-pods-template.tar.gz", /project\.pbxproj$/],
      ["capacitor-cordova-android-plugins.tar.gz", /build\.gradle$/],
      ["capacitor-cordova-ios-plugins.tar.gz", /\.podspec$/],
    ]) {
      const destination = path.join(directory, archive.replaceAll(".", "-"));
      await extractTemplate(path.join(cliRoot, "assets", archive), destination);
      const extracted = await files(destination);
      const representative = extracted.find((file) => expected.test(file));
      assert.ok(representative, `${archive} retains its native project files`);
      assert.ok((await stat(path.join(destination, representative))).size > 0);
    }
  });
});

test("Capacitor's actual SPM extraction still installs Package.swift and debug configuration", async () => {
  await fixture(async (directory) => {
    const scratch = path.join(directory, "scratch");
    await mkdir(scratch);
    const saved = Object.fromEntries(["TMPDIR", "TMP", "TEMP"].map((key) => [key, process.env[key]]));
    try {
      for (const key of Object.keys(saved)) process.env[key] = scratch;
      assert.equal(path.resolve(os.tmpdir()), scratch);
      const { extractSPMPackageDirectory } = require(path.join(cliRoot, "dist/util/spm.js"));
      const native = path.join(directory, "App");
      await extractSPMPackageDirectory({ cli: { assetsDirAbs: path.join(cliRoot, "assets") }, ios: { nativeProjectDirAbs: native, platformDirAbs: directory } });
      assert.match(await readFile(path.join(native, "CapApp-SPM/Package.swift"), "utf8"), /Package\(/);
      assert.ok((await readFile(path.join(directory, "debug.xcconfig"), "utf8")).trim());
      assert.ok((await files(scratch)).every((name) => !name.startsWith("../")));
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });
});

test("Sentry's actual glob helper retains file-only matching and absolute ignores in literal-brace paths", async () => {
  await fixture(async (directory) => {
    const cwd = path.join(directory, "tenant{one,two} avec espace é");
    await write(cwd, "one.js.map");
    await write(cwd, ".hidden.js.map");
    await write(cwd, "nested/two.js.map");
    await write(cwd, "skip/secret.js.map");
    await write(cwd, "nested/readme.txt");
    const actual = await globFiles(["**/*.js.map"], { cwd, root: cwd, dot: true, ignore: ["/skip/**"] });
    assert.deepEqual(actual.map((file) => slash(path.relative(cwd, file))).sort(), [".hidden.js.map", "nested/two.js.map", "one.js.map"]);
    assert.ok(actual.every((file) => path.isAbsolute(file)));
    assert.deepEqual(await globFiles("**/*.missing", { cwd }), []);
  });
});

test("rimraf's real asynchronous and synchronous glob integration removes only selected fixture files", async () => {
  await fixture(async (directory) => {
    const cwd = path.join(directory, "working directory é");
    const asyncFile = await write(cwd, "nested/delete.discard");
    const syncFile = await write(cwd, "delete.sync");
    const kept = await write(cwd, "nested/keep.txt", "keep");
    const sibling = await write(directory, "sibling-sentinel.txt", "outside matching root");
    for (const target of [asyncFile, syncFile]) assert.ok(path.resolve(target).startsWith(path.resolve(cwd) + path.sep));
    assert.equal(await rimraf("**/*.discard", { glob: { cwd, absolute: true } }), true);
    assert.equal(rimrafSync("*.sync", { glob: { cwd, absolute: true } }), true);
    await assert.rejects(stat(asyncFile), { code: "ENOENT" });
    await assert.rejects(stat(syncFile), { code: "ENOENT" });
    assert.equal(await readFile(kept, "utf8"), "keep");
    assert.equal(await readFile(sibling, "utf8"), "outside matching root");
  });
});

test("the actual Trapeze/xcode parser round-trips a copied native project and still generates project identifiers", async () => {
  await fixture(async (directory) => {
    const original = path.join(root, "ios/App/App.xcodeproj/project.pbxproj");
    const originalBytes = await readFile(original);
    const copy = path.join(directory, "project.pbxproj");
    await copyFile(original, copy);
    const { parsePbxProject } = require(path.join(root, "node_modules/@trapezedev/project/dist/util/pbx.js"));
    const project = await parsePbxProject(copy);
    assert.ok(project.hash.project.objects.PBXProject);
    const ids = Array.from({ length: 10 }, () => project.generateUuid());
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every((id) => /^[A-F0-9]{24}$/.test(id)));
    await writeFile(copy, project.writeSync());
    const reparsed = await parsePbxProject(copy);
    assert.deepEqual(Object.keys(reparsed.hash.project.objects.PBXProject), Object.keys(project.hash.project.objects.PBXProject));
    assert.deepEqual(await readFile(original), originalBytes);
  });
});

test("TypeScript-ESLint's actual parser and type-aware project matcher accept fixtures and preserve lint rules", async () => {
  await fixture(async (directory) => {
    const { ESLint } = require("eslint");
    const tseslint = require("typescript-eslint");
    await write(directory, "project-anchor.ts", "export {};\n");
    await write(directory, "tsconfig.json", JSON.stringify({ compilerOptions: { strict: true }, files: ["project-anchor.ts"] }));
    const eslint = new ESLint({ cwd: directory, overrideConfigFile: true, overrideConfig: [
      ...tseslint.configs.recommendedTypeChecked,
      { languageOptions: { parserOptions: { tsconfigRootDir: directory, projectService: { allowDefaultProject: ["*.ts"], defaultProject: "tsconfig.json" } } } },
    ] });
    const [valid] = await eslint.lintText("export const answer: number = 42;\n", { filePath: path.join(directory, "valid.ts") });
    assert.equal(valid.errorCount, 0, JSON.stringify(valid.messages));
    const [invalid] = await eslint.lintText("export const answer: any = 42;\n", { filePath: path.join(directory, "invalid.ts") });
    assert.ok(invalid.messages.some((message) => message.ruleId === "@typescript-eslint/no-explicit-any"));
  });
});
