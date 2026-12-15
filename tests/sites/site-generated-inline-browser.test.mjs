import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ACCOUNT,REVISION,choose,modules,require,ts} from './page-selection.fixture.mjs';

const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
const {chromium,expect}=require('@playwright/test');
const existing=fs.readFileSync(choose('tests/sites/new-project-from-dna-browser.test.mjs'),'utf8');
const harness=existing.slice(existing.indexOf('function designAsset('),existing.indexOf("\ntest('the recovered dashboard"));
const editor=existing.slice(existing.indexOf('async function prepareStudioBlockEdit('),existing.indexOf('async function openStudioBlockEdit('));
const setup=new Function('choose','ts','fs','path','dictionary','ACCOUNT','REVISION','entry','require','modules','drafts','createHash',
  harness+editor+';return prepareStudioBlockEdit;')(choose,ts,fs,path,dictionary,ACCOUNT,REVISION,'app/dashboard/sites/SiteQuickCreate.tsx',require,modules,
  modules()('app/dashboard/sites/siteQuickCreateDraft.ts'),createHash);

test('generated studio edits text in place, folds without losing it, inserts a section and takes a voice instruction without submitting it',async()=>{
 const browser=await chromium.launch();
 try {
  const page=await browser.newPage({viewport:{width:1480,height:960}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const {preview,writes,paid,unexpected}=await setup(page,{examples:true});
  const capture=async name=>{
   const folder=process.env.INRCY_SITE_INLINE_SCREENSHOTS;
   if(folder)await page.screenshot({path:path.join(folder,'generation-'+name+'.png')});
  };
  const button=name=>preview.getByRole('button',{name,exact:true});
  const section=preview.locator('#inrcy-section-home-1');
  const text=section.locator('p[data-site-inline]').first();
  const newText='De la première esquisse à la pose, notre atelier crée des meubles en bois massif adaptés à votre intérieur.';
  await preview.locator('#inrcy-section-home-2 h2').first().click();
  await expect(preview.locator('#quick-site-ai-scope')).toHaveValue('home:1');
  await section.locator('p.inrcy-site-lead').click();
  await expect(preview.locator('#quick-site-ai-scope')).toHaveValue('home:0');
  await expect(text).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(newText);
  const field=preview.getByLabel(dictionary.workspaceField_content,{exact:true});
  await expect(field).toHaveValue(newText);
  const publish=preview.getByRole('button',{name:dictionary.quickPublish});
  await expect(publish).toBeDisabled();
  page.once('dialog',dialog=>dialog.dismiss());
  await preview.locator('#quick-site-ai-scope').selectOption('home:1');
  await expect(preview.locator('#quick-site-ai-scope')).toHaveValue('home:0');
  await expect(field).toHaveValue(newText);
  page.once('dialog',dialog=>dialog.dismiss());
  await field.press('Escape');
  await expect(field).toHaveValue(newText);
  assert.equal(writes.length,0);
  await capture('texte');
  await page.setViewportSize({width:390,height:844});
  await expect(button(dictionary.save)).toBeInViewport();
  await capture('texte-mobile');
  await page.setViewportSize({width:1480,height:960});
  const initialWidth=(await section.boundingBox()).width;
  await button(dictionary.wpCollapse).click();
  await expect(field).toBeHidden();
  await expect(text).toHaveText(newText);
  assert.ok((await section.boundingBox()).width>initialWidth);
  await button(dictionary.wpExpand).click();
  await expect(field).toHaveValue(newText);
  await button(dictionary.save).click();
  await expect.poll(()=>writes.length).toBe(1);
  assert.equal(writes[0].project.pages[0].sections[0].body,newText);
  await expect(publish).toBeEnabled();
  await preview.getByTitle(dictionary.wpAnotherBlock).click();
  const title='Le choix des essences';
  await preview.getByLabel(dictionary.wpHeading,{exact:true}).fill(title);
  await preview.getByLabel(dictionary.wpParagraph,{exact:true}).fill('Chêne, frêne ou noyer, comparez le grain et les teintes à l’atelier avant de choisir votre bois.');
  await capture('bloc');
  await button(dictionary.wpAddBlock).click();
  await expect.poll(()=>writes.length).toBe(2);
  assert.equal(writes[1].project.pages[0].sections[1].title,title);
  await expect(preview.locator('#inrcy-section-home-2')).toContainText(title);
  await button(dictionary.siteEditAi).click();
  await page.evaluate(()=>{Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:class {
   start(){window.speech=this;this.onstart();}
   stop(){this.onend();}
  }});});
  const mic=preview.locator('[data-wordpress-dictation] button');
  const prompt=preview.locator('#quick-site-ai-edit');
  await mic.click();
  const instruction='Raccourcis ce texte et mets en avant le choix du bois à l’atelier.';
  await page.evaluate(transcript=>window.speech.onresult({results:[[{transcript}]]}),instruction);
  await expect(prompt).toHaveValue(instruction);
  await expect(preview.locator('form:has(#quick-site-ai-edit) > button[type="submit"]')).toBeDisabled();
  await mic.click();
  await expect(button(dictionary.quickApply)).toBeEnabled();
  assert.ok((await mic.boundingBox()).y>600);
  await capture('ia');
  assert.equal(writes.length,2);
  assert.deepEqual(paid,[]);
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});
