import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, BASE, require } from './static-renderer.fixture.mjs';

const ts = require('typescript');
const compiled = new Map();
const choose = relative => [ROOT, BASE].map(root => path.join(root, relative)).find(existsSync);

/** Collect the actual client entry and its emitted local imports. Type-only imports disappear during compilation. */
export function browserPreviewSources(...entries) {
  const sources = {};
  function collect(file) {
    if (Object.hasOwn(sources, file)) return;
    if (!compiled.has(file)) {
      const js = ts.transpileModule(readFileSync(choose(file), 'utf8'), {
        fileName: file,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      }).outputText;
      const dependencies = [];
      for (const {fileName: name} of ts.preProcessFile(js, true, true).importedFiles) {
        if (name.endsWith('.css') || (!name.startsWith('.') && !name.startsWith('@/'))) continue;
        const base = name.startsWith('@/') ? name.slice(2) : path.posix.join(path.posix.dirname(file), name);
        const target = [base+'.ts', base+'.tsx'].find(choose);
        if (!target) throw new Error('Unresolved preview dependency '+name+' from '+file);
        dependencies.push(target);
      }
      compiled.set(file, {js, dependencies});
    }
    const {js, dependencies} = compiled.get(file);
    sources[file] = js;
    for (const dependency of dependencies) collect(dependency);
  }
  for (const entry of entries) collect(entry);
  return sources;
}
