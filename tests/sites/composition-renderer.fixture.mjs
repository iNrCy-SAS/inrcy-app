import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { project } from './static-renderer.fixture.mjs';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const BASE = process.env.INRCY_TEST_REPO ?? ROOT;
export const require = createRequire(path.join(BASE, 'package.json'));
const ts = require('typescript');
const roots = [ROOT, ...JSON.parse(process.env.INRCY_SITE_COMPOSITION_DEPS ?? '[]'), BASE];
export const choose = relative => roots.map(root => path.join(root, relative)).find(file => fs.existsSync(file));
export function modules() {
  const cache = new Map();
  function load(relative) {
    relative = relative.replaceAll('\\', '/');
    const filename = choose(relative);
    if (!filename) throw Error('MISSING_REAL_MODULE:' + relative);
    if (cache.has(relative)) return cache.get(relative).exports;
    const fixtureModules = { exports: {} }; cache.set(relative, fixtureModules);
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    new Function('module', 'exports', 'require', compiled)(fixtureModules, fixtureModules.exports, id => {
      if (id === 'server-only') return {};
      if (id.startsWith('@/')) return load(id.slice(2) + '.ts');
      if (id.startsWith('.')) return load(path.posix.normalize(path.posix.join(path.posix.dirname(relative), id + '.ts')));
      return require(id);
    });
    return fixtureModules.exports;
  }
  return load;
}
export function compositionProject(direction = 'editorial', media = true) {
  const result = project({ media, count: 6 });
  result.palette.background = '#ffffff';
  const choices = {
    editorial: { concept: 'editorial', hero: 'editorial', typography: 'serif-sans', header: 'minimal', signature: 'quiet', grid: 'asymmetric', rhythm: 'alternating' },
    immersive: { concept: 'immersive', hero: 'fullbleed', typography: 'modern-sans', header: 'framed', signature: 'contrast', grid: 'even', rhythm: 'consistent' },
    graphic: { concept: 'graphic', hero: 'panorama', typography: 'architectural', header: 'split', signature: 'expressive', grid: 'stacked', rhythm: 'progressive' },
  }[direction];
  result.pages.forEach(page => {
    page.sections[0].title = 'Le point de départ de votre projet';
    page.sections[0].body = 'Une intention précise, expliquée dans cette ouverture unique.';
    page.sections[0].items = ['Votre objectif avant toute proposition'];
    page.sections[2].items = ['Définir votre besoin', 'Préparer la proposition', 'Faire le point ensemble'];
    if (page.id === 'contact') page.sections = [page.sections[0], { type: 'contact', title: 'Parlons de votre projet', body: 'Présentez votre besoin et les points que vous souhaitez éclaircir.', items: [], cta: null }];
    if (page.id === 'faq') page.sections = [page.sections[0], { type: 'story', title: 'Comment préparer le premier échange ?', body: 'Rassemblez vos attentes et les informations utiles à votre projet.', items: [], cta: null }, { type: 'story', title: 'Comment préciser la suite ?', body: 'Les prochaines étapes se définissent avec vous, à partir de votre besoin.', items: [], cta: null }];
  });
  result.artDirection = { version: 2, ...choices, spacing: 'balanced', imageFrame: 'square', imagePosition: 'center', detail: 'line', sections: result.pages.map(page => ({ pageId: page.id, opening: page.id === 'home' ? 'lead' : 'compact', layouts: page.sections.map((_, index) => index === 0 ? 'statement' : page.id === 'contact' ? 'contact' : page.id === 'faq' ? 'accordion' : index === 1 ? 'bento' : 'steps'), density: page.sections.map((_, index) => index === 0 ? 'brief' : 'balanced'), media: page.sections.map((_, index) => page.id === 'contact' || page.id === 'faq' || index === 0 ? 'none' : index === 1 ? 'feature' : 'gallery') })) };
  return result;
}
