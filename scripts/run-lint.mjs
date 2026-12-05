import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = process.cwd();
const eslint = fileURLToPath(new URL("../node_modules/eslint/bin/eslint.js", import.meta.url));

// Every path from `eslint .` belongs to one batch. Only subtrees already
// checked by an earlier batch are excluded; the shared config still decides
// which files and rules apply. Separate processes release parser/AST memory
// between batches without increasing Node's heap or weakening a rule.
const batches = [
  { name: "app/api", args: ["app/api"] },
  { name: "app/dashboard", args: ["app/dashboard"] },
  { name: "app (remaining)", args: ["app", "--ignore-pattern", "app/api/**", "--ignore-pattern", "app/dashboard/**"] },
  { name: "lib", args: ["lib"] },
  { name: "tests/dashboard", args: ["tests/dashboard"] },
  { name: "tests/ai-media-generation", args: ["tests/ai-media-generation"] },
  { name: "tests/ai-assistant", args: ["tests/ai-assistant"] },
  { name: "tests (remaining)", args: ["tests", "--ignore-pattern", "tests/dashboard/**", "--ignore-pattern", "tests/ai-media-generation/**", "--ignore-pattern", "tests/ai-assistant/**"] },
  { name: "repository (remaining)", args: [".", "--ignore-pattern", "app/**", "--ignore-pattern", "lib/**", "--ignore-pattern", "tests/**"] },
];

let exitCode = 0;
for (const [index, batch] of batches.entries()) {
  console.log(`[lint] ${index + 1}/${batches.length}: ${batch.name}`);
  /** @type {Promise<number>} */
  const completed = new Promise((resolve) => {
    const child = spawn(process.execPath, [eslint, ...batch.args, "--max-warnings=0"], {
      cwd,
      env: process.env,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", (error) => {
      console.error(`[lint] Unable to start ESLint for ${batch.name}.`, error);
      resolve(2);
    });
    child.once("exit", (code, signal) => {
      if (signal) console.error(`[lint] ESLint for ${batch.name} stopped by signal ${signal}.`);
      resolve(code ?? 2);
    });
  });
  const code = await completed;
  // Keep checking the other batches, as a single lint of the repository would
  // report findings across all paths. Preserve ESLint's error severity/status.
  exitCode = Math.max(exitCode, code);
}
process.exitCode = exitCode;
