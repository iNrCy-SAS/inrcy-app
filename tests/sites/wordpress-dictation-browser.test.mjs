import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {ACCOUNT,chromium,webkit,site,doc,words,openFixture} from './wordpress-connection.fixture.mjs';
import {choose,modules} from './page-selection.fixture.mjs';

const booster=JSON.parse(fs.readFileSync(choose('messages/fr-FR/booster.json'),'utf8'));

async function recognition(page,prefixed=false) {
  await page.evaluate(prefixed=>{
    class Recognition {
      start() {
        window.speech=this;
        this.onstart?.();
        this.late=this.onresult;
      }
      emit(...segments) { this.onresult?.({results:segments.map(transcript=>[{transcript}])}); }
      stop() { if (this.final) this.emit(this.final); this.onend?.(); }
      abort() { this.aborted=true; }
    }
    for (const key of ['SpeechRecognition','webkitSpeechRecognition']) {
      Object.defineProperty(window,key,{configurable:true,value:key.startsWith('webkit')===prefixed?Recognition:undefined});
    }
  },prefixed);
}

for (const engine of [chromium,webkit]) test(engine.name()+' dictation updates the WordPress request in place without submitting it',async()=>{
  const browser=await engine.launch();
  try {
    const {page,requests,errors}=await openFixture(browser,site,()=>undefined);
    await page.setViewportSize({width:1280,height:800});
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.wordpressEditContent}).click();
    const input=page.getByLabel(words.workspaceInstruction);
    const mic=page.locator('[data-wordpress-dictation] button');
    const submit=page.getByRole('button',{name:words.workspaceGenerate});
    await input.fill('Mon titre.');
    await page.evaluate(()=>{
      for (const key of ['SpeechRecognition','webkitSpeechRecognition']) Object.defineProperty(window,key,{configurable:true,value:undefined});
    });
    await mic.click();
    await page.getByText(booster.voice_recording_unsupported,{exact:true}).waitFor();
    assert.ok(await input.isEnabled());
    await recognition(page,engine===webkit);
    await mic.click();
    assert.equal(await mic.getAttribute('aria-pressed'),'true');
    assert.ok(await submit.isDisabled());
    assert.ok(await input.isDisabled());
    assert.equal(await page.evaluate(()=>window.speech.lang),'fr-FR');
    await page.evaluate(()=>window.speech.emit('Raccour'));
    const waitForInput=text=>page.waitForFunction(text=>document.getElementById('wordpress-ai-instruction')?.value===text,text);
    await waitForInput('Mon titre. Raccour');
    await page.evaluate(()=>{window.speech.emit('Raccourcir','le texte');window.speech.final='Raccourcir le texte.';});
    await waitForInput('Mon titre. Raccourcir le texte');
    await mic.click();
    await waitForInput('Mon titre. Raccourcir le texte.');
    assert.ok(await submit.isEnabled());
    await mic.click();
    await page.evaluate(()=>window.speech.onerror({error:'not-allowed'}));
    await page.getByText(booster.voice_micro_permission_denied,{exact:true}).waitFor();
    await page.evaluate(()=>window.speech.late({results:[[{transcript:'trop tard'}]]}));
    assert.equal(await input.inputValue(),'Mon titre. Raccourcir le texte.');
    assert.ok(await input.isEnabled());
    await input.fill('a'.repeat(1995));
    await mic.click();
    await page.evaluate(()=>window.speech.emit('beaucoup trop long'));
    await page.getByText(booster.voice_text_truncated,{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'a'.repeat(1995)+' beau');
    assert.ok(await mic.isDisabled());
    assert.ok(await input.isEnabled());
    assert.deepEqual(requests.filter(req=>req.method!=='GET'),[]);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test('design dictation on mobile can be stopped and does not request an AI proposal',async()=>{
  const browser=await chromium.launch();
  try {
    const load=modules(), copy=load('app/dashboard/sites/wordPressDesignCopy.ts').designCopy('fr-FR');
    const slot={current:null,previous:null,canUndo:false,revision:'a'.repeat(64)};
    const document={...doc,url:'https://atelier.example/',design:{page:slot,site:slot,canSite:true,canPage:true}};
    const preview={...load('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview('<main><h1>Accueil</h1></main>',document.url),revision:doc.revision,scriptsDisabled:true};
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document};
      if(req.path.endsWith('/preview'))return {ok:true,accountId:ACCOUNT,preview};
    },undefined,true);
    await recognition(page);
    await page.getByRole('button',{name:'Design',exact:true}).first().click();
    const mic=page.locator('[data-wordpress-dictation] button');
    const propose=page.getByRole('button',{name:copy.ai,exact:true});
    await mic.click();
    assert.ok(await propose.isDisabled());
    await page.evaluate(()=>window.speech.emit('Un fond ivoire'));
    await mic.click();
    assert.ok(await propose.isEnabled());
    assert.equal(await page.getByLabel(copy.brief,{exact:true}).inputValue(),'Un fond ivoire');
    await mic.click();
    await page.evaluate(()=>window.setQuota(window.initialQuota));
    await page.waitForFunction(()=>window.speech.aborted);
    await page.evaluate(()=>window.speech.late({results:[[{transcript:'trop tard'}]]}));
    assert.deepEqual(requests.filter(req=>req.method!=='GET'),[]);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
