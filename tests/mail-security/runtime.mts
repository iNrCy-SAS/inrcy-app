import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as net from "node:net";
import ts from "typescript";
import * as errors from "../../lib/mailConnectionErrors.ts";

export type Dict = Record<string, unknown>;
export function evaluate<T>(file: string, modules: Dict, bindings: Dict = {}): T {
  return evaluateSource<T>(readFileSync(file, "utf8"), modules, bindings);
}
export function evaluateSource<T>(source: string, modules: Dict, bindings: Dict = {}): T {
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  new Function("exports", "require", ...Object.keys(bindings), compiled)(exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency ${name}`);
    return modules[name];
  }, ...Object.values(bindings));
  return exports as T;
}

type Answer = { address: string; family: number };
export type NetworkApi = {
  isPublicMailAddress(address: string): boolean;
  validateMailHost(host: unknown): string;
  validateMailPort(port: unknown): number;
  resolveMailNetworkTarget(host: unknown, port: unknown): Promise<{ hostname: string; address: string; family: 4 | 6; port: number }>;
};
export function networkRuntime(lookup: (host: string, options: unknown) => Promise<Answer[]> = async () => {
  throw new Error("External DNS is forbidden in this fixture");
}, bindings: Dict = {}) {
  return evaluate<NetworkApi>("lib/mailNetworkTarget.ts", {
    "server-only": {}, "node:net": net, "node:dns/promises": { lookup }, "@/lib/mailConnectionErrors": errors,
  }, bindings);
}
