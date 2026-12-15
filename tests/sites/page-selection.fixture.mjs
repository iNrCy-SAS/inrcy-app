import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const BASE = process.env.INRCY_TEST_REPO ?? ROOT;
export const require = createRequire(path.join(BASE, 'package.json')), ts = require('typescript');
const roots = [ROOT, ...JSON.parse(process.env.INRCY_SITE_UI_DEPS ?? '[]'), BASE];
export const choose = relative => roots.map(root => path.join(root, relative)).find(fs.existsSync);
export const ACCOUNT = '30000000-0000-4000-8000-000000000003', REVISION = 'a'.repeat(64);
export class RequestError extends Error { constructor(code) { super(code); this.code = code; } }
export function modules(stubs = {}) {
 const cache = new Map();
 function load(relative) {
  relative = relative.replaceAll('\\', '/'); if (cache.has(relative)) return cache.get(relative).exports;
  const file = choose(relative); if (!file) throw Error('MISSING_REAL_MODULE:' + relative);
  const fixtureModules = { exports: {} }; cache.set(relative, fixtureModules);
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  new Function('module', 'exports', 'require', compiled)(fixtureModules, fixtureModules.exports, id => {
   if (Object.hasOwn(stubs, id)) return stubs[id];
   if (id === 'server-only') return {};
   if (id.endsWith('.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
   const extension = /\.(?:ts|tsx|mjs)$/u.test(id) ? '' : '.ts';
   if (id.startsWith('@/')) return load(id.slice(2) + extension);
   if (id.startsWith('.')) return load(path.posix.normalize(path.posix.join(path.posix.dirname(relative), id + extension)));
   return require(id);
  }); return fixtureModules.exports;
 } return load;
}
export const source = fs.readFileSync(choose('app/dashboard/sites/SiteQuickCreate.tsx'), 'utf8');
export const ast = ts.createSourceFile('SiteQuickCreate.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
export function action(name, scope) {
 let declaration; function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) declaration = node; ts.forEachChild(node, visit); } visit(ast);
 if (!declaration) throw Error('MISSING_REAL_ACTION:' + name);
 scope={studio:false,onAiEditsRefresh:undefined,isLegacyFileSite:modules()('lib/sites/siteLegacyFileProject.ts').isLegacyFileSite,...scope};
 if(name!=='sitePhotoFunding'&&!scope.sitePhotoFunding)scope.sitePhotoFunding=action('sitePhotoFunding',{});
 if(name==='editExistingSite')scope={emptySiteCreateMedia:()=>({images:[],video:null,useAi:true}),setRevisionMedia(){},...scope};
 const compiled = ts.transpileModule('const selected=' + declaration.initializer.getText(ast) + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
 return new Function(...Object.keys(scope), compiled + 'return selected;')(...Object.values(scope));
}
export const PRESETS = [['home','services','contact'],['home','services','area','contact'],['home','services','service2','service3','contact'],['home','services','service2','service3','area','contact'],['home','services','service2','service3','area','faq','contact'],['home','services','service2','service3','area','about','faq','contact']];
export const LEGACY = ['home','services','about','approach','faq','contact'];
