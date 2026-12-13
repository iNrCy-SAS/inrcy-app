import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,require} from './static-renderer.fixture.mjs';
const render=modules()('lib/sites/siteContactForm.ts').renderSiteContactForm;
const host='https://app.inrcy.com',action=host+'/api/sites/contact/835cd268-d134-4f18-a76f-b21ba72e338a/c1.'+'a'.repeat(43);

test('only a published site capability enables sending, for every supported language',()=>{
  assert.equal(render({language:'fr'}),'');
  for(const language of ['fr','en','de','es','it','nl','pt','th','zh','tr']){
    const project={designSystem:'luxe-4',language};
    assert.match(render(project),/method="dialog"/);
    assert.match(render(project),/type="submit" disabled/);
    const live=render(project,action);
    assert.ok(live.includes('method="post" action="'+action+'"'));
    assert.ok(live.includes('name="lang" value="'+language+'"'));
    assert.ok(live.includes('type="email"')&&live.includes('name="message"')&&live.includes('href="#inrcy-privacy"'));
    assert.doesNotMatch(live,/type="submit" disabled|undefined/);
    assert.throws(()=>render(project,'https://example.net/contact'));
  }
});

test('the native form validates fields, posts them in the body and leaves the offline preview inert',async()=>{
  const browser=await require('playwright').chromium.launch();
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const sent=[];let live=false;
    await page.route('**/*',async route=>{
      if(route.request().url()==='https://studio.example.test/contact/'){
        return route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'+render({designSystem:'dynamique-8',language:'fr'},live?action:undefined)});
      }
      assert.equal(route.request().url(),action);
      assert.equal(route.request().method(),'POST');
      sent.push(new URLSearchParams(route.request().postData()));
      return route.fulfill({contentType:'text/plain',body:'Received'});
    });
    await page.goto('https://studio.example.test/contact/');
    assert.equal(await page.getByRole('button',{name:'Envoyer le message'}).isDisabled(),true);
    await page.getByLabel('Votre nom').fill('Exemple QA');
    await page.getByLabel('Votre nom').press('Enter');
    assert.equal(sent.length,0);
    live=true;await page.reload();
    const submit=page.getByRole('button',{name:'Envoyer le message'});
    await submit.click();assert.equal(sent.length,0);
    await page.getByLabel('Votre nom').fill('Exemple QA');
    await page.getByLabel('Votre e-mail').fill('visiteur@example.test');
    await page.getByLabel('Votre message').fill('Une question sur cette prestation.');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await Promise.all([page.waitForURL(action),submit.click()]);
    assert.deepEqual(Object.fromEntries(sent[0]),{lang:'fr',website:'',name:'Exemple QA',email:'visiteur@example.test',message:'Une question sur cette prestation.'});
  }finally{await browser.close();}
});
