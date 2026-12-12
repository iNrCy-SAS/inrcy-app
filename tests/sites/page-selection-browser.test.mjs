import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { choose, require, ts, ast } from './page-selection.fixture.mjs';

test('the actual 4/6/8 Premium page picker is translated, readable on mobile and keyboard-operable without starting a request', { timeout: 60000 }, async () => {
 const statement = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'SitePageCountPicker'); assert.ok(statement);
 const dictionary = JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'), 'utf8')).siteWorkspace;
 const component = ts.transpileModule('const SITE_NEW_PAGE_COUNTS=[4,6,8];const css=new Proxy({},{get:(_,key)=>String(key)});' + statement.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
 const sources = { picker: component };
 for (const [name, file] of [['react','react.production.js'],['react/jsx-runtime','react-jsx-runtime.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js'],['scheduler','scheduler.production.js']]) {
  const packageName = name.startsWith('react-dom') ? 'react-dom' : name.startsWith('react') ? 'react' : name;
  sources[name] = fs.readFileSync(path.join(path.dirname(require.resolve(packageName + '/package.json')), 'cjs', file), 'utf8');
 }
 const code = `const sources=${JSON.stringify(sources)},dictionary=${JSON.stringify(dictionary)},cache={};function load(name){if(cache[name])return cache[name].exports;const fixtureModules=cache[name]={exports:{}};new Function('require','module','exports','process',sources[name])(load,fixtureModules,fixtureModules.exports,{env:{NODE_ENV:'production'}});return fixtureModules.exports;}const React=load('react'),Picker=load('picker').SitePageCountPicker,root=load('react-dom/client').createRoot(document.getElementById('root'));globalThis.events=[];globalThis.renderPicker=(initial=4,disabled=false)=>{function App(){const[count,setCount]=React.useState(initial);return React.createElement(Picker,{count,disabled,t:(key,values)=>dictionary[key].replace('{count}',values?.count??''),onChange(value){events.push(value);setCount(value);}});}root.render(React.createElement(App));};renderPicker();`;
 const css = fs.readFileSync(choose('app/dashboard/sites/SiteQuickCreate.module.css'), 'utf8');
 const { chromium, webkit } = require('@playwright/test');
 for (const browserType of [chromium, webkit]) {
  const browser = await browserType.launch({ headless: true });
  try {
   const page = await browser.newPage(), requests = [], errors = [];
   page.on('pageerror', error => errors.push(error.message)); await page.route('**/*', route => { requests.push(route.request().url()); return route.abort(); });
   await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:16px;background:#14233a;color:white;font:14px Arial}.quick{max-width:900px;margin:auto;height:auto}' + css + '</style></head><body><div id="root" class="quick"></div></body></html>');
   await page.addScriptTag({ content: code }); await page.locator('[data-site-page-picker]').waitFor();
   assert.equal(await page.getByRole('button', { name: '4 pages', exact: true }).getAttribute('aria-pressed'), 'true');
   assert.equal(await page.getByText(dictionary.pageCountIncluded, { exact: true }).isVisible(), true);
   const names = new Set(), descriptions = new Set();
   for (const count of [4,6,8]) {
    const option = page.getByRole('button', {name: count + ' pages', exact:true});
    const name = dictionary['siteProgramName' + count], description = dictionary['pagePlan' + count];
    assert.ok(name && description);
    assert.ok((await option.innerText()).includes(name));
    const descriptionText = await option.evaluate(button => button.getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id)?.textContent).join(' '));
    for (const value of [name,dictionary['createPagePrice'+count],dictionary.createSeoCoverage,dictionary['createSeo'+count]]) assert.ok(descriptionText.includes(value));
    await option.click();
    assert.equal(await option.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByRole('status').innerText(), description);
    names.add(name); descriptions.add(description);
   }
   assert.equal(names.size, 3); assert.equal(descriptions.size, 3);
   assert.deepEqual(await page.evaluate(() => events), [4,6,8]);
   for (const width of [320,390,768,1440]) {
    await page.setViewportSize({ width, height: 900 });
    const sizes = await page.locator('[data-site-page-picker] button').evaluateAll(elements => elements.map(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height, scroll: element.scrollWidth, inner: element.clientWidth })));
    assert.equal(sizes.length, 3); for (const size of sizes) { assert.ok(size.width >= 70 && size.height >= 38); assert.ok(size.scroll <= size.inner + 1); }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, browserType.name() + ' ' + width);
   }
   await page.getByRole('button', { name: '8 pages', exact: true }).focus(); await page.keyboard.press('Space');
   assert.equal(await page.getByRole('button', { name: '8 pages', exact: true }).getAttribute('aria-pressed'), 'true');
   assert.equal(await page.getByText(dictionary.pagePlan8, { exact: true }).isVisible(), true); assert.deepEqual(await page.evaluate(() => events), [4,6,8,8]);
   await page.getByRole('button', { name: '6 pages', exact: true }).click(); assert.equal(await page.getByText(dictionary.pagePlan6, { exact: true }).isVisible(), true);
   await page.getByLabel(dictionary.siteCompositionHelpTitle).focus(); await page.keyboard.press('Enter'); assert.equal(await page.getByText(dictionary.siteCompositionHelp, { exact: true }).isVisible(), true);
   await page.evaluate(() => renderPicker(6, true)); await page.waitForFunction(() => document.querySelector('fieldset').disabled);
   assert.equal(await page.getByRole('button', { name: '6 pages', exact: true }).getAttribute('aria-pressed'), 'true');
   const before = await page.evaluate(() => events.length); await page.getByRole('button', { name: '4 pages', exact: true }).evaluate(element => element.click()); assert.equal(await page.evaluate(() => events.length), before);
   assert.equal(await page.locator('[data-site-page-picker] button').evaluateAll(elements => elements.every(element => element.matches(':disabled'))), true);
   assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  } finally { await browser.close(); }
 }
});
