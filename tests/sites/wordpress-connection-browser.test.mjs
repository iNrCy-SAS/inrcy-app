import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import path from 'node:path';
import { ACCOUNT, chromium, webkit, words, site, openFixture } from './wordpress-connection.fixture.mjs';

const button = (page, name) => page.getByRole('button', {name, exact:true});
const field = (page, name) => page.getByLabel(name, {exact:true});
const secret = 'A1B2 C3D4 E5F6 G7H8 I9J0 K1L2';
const panel = page => page.locator('[data-wordpress-connection]');
const screen = async (page, name) => {
  if (process.env.INRCY_WORDPRESS_SCREENSHOTS) await panel(page).screenshot({
    path:path.join(process.env.INRCY_WORDPRESS_SCREENSHOTS, 'wordpress-connexion-'+name+'.png')
  });
};
// Mirror the space left by the site header and the dashboard navigation.
const shell = page => page.addStyleTag({content:'body{background:#0b142c;font:14px Arial,sans-serif;color:#f1f5ff}main{height:calc(100dvh - 160px);box-sizing:border-box}'});

for (const engine of [chromium,webkit]) test(engine.name()+' shows the three WordPress fields, inline guide and reachable submit button across desktop, mobile and landscape', async () => {
  const browser = await engine.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,null,async()=>{});
    await shell(page);
    const submit = button(page, words.wpConnect);
    await submit.waitFor();
    for (const [width,height,fit,wide,shot] of [[1280,720,true,true,'ordinateur'],[390,844,true,false,'mobile'],[320,568,false,false],[844,390,false,true]]) {
      await page.setViewportSize({width,height});
      assert.equal(await panel(page).evaluate(el=>el.scrollWidth <= el.clientWidth + 1),true, width+'px overflow');
      if (fit) assert.equal(await panel(page).evaluate(el=>el.scrollHeight <= el.clientHeight + 1),true,width+'px unnecessary scroll');
      await submit.scrollIntoViewIfNeeded();
      const bounds = await panel(page).boundingBox(), action = await submit.boundingBox();
      assert.ok(action.y >= bounds.y - 1 && action.y + action.height <= bounds.y + bounds.height + 1, width+'px submit out of reach');
      assert.equal(await page.getByRole('complementary').isVisible(),wide);
      assert.equal(await button(page,words.workspacePasswordHelp).isVisible(),!wide);
      if (engine === chromium && shot) await screen(page,shot);
      if (width === 390) {
        const help = button(page,words.workspacePasswordHelp);
        await help.focus();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog',{name:words.workspacePasswordHelp});
        await dialog.waitFor();
        assert.equal(await dialog.getByRole('listitem').count(),3);
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'detached'});
        assert.ok(await help.evaluate(el=>document.activeElement===el));
      }
    }
    assert.deepEqual(requests.map(req=>req.method),['GET']);
    assert.deepEqual(errors,[]);
    await page.close();
    const connected = await openFixture(browser,{...site,siteName:'Ébénisterie du Parc'},async()=>{});
    await shell(connected.page);
    const header = panel(connected.page).locator('header').first();
    await header.waitFor();
    for (const width of [320,390,590,768]) {
      await connected.page.setViewportSize({width,height:844});
      const status = await header.getByText(words.connectionStatusConnected).boundingBox();
      const identity = await header.getByRole('heading').boundingBox();
      assert.ok(status.height<=20 && identity.width>=100,width+'px site name or connection status clipped');
    }
    assert.deepEqual(connected.errors,[]);
  } finally { await browser.close(); }
});

test('rejects invalid addresses and passwords locally, clears the secret and opens pages after a successful verification',async()=>{
  const browser = await chromium.launch();
  try {
    let count = 0, release;
    const response = new Promise(resolve=>{release=resolve;});
    const {page,requests,errors} = await openFixture(browser,null,async req=>{
      if (req.method !== 'POST') return;
      if (++count === 1) return {ok:false,code:'SITE_AUTH_FAILED',error:'remote error '+secret};
      await response;
      return {ok:true,connection:site};
    });
    const url = field(page,words.connectUrl), user = field(page,words.connectUsername);
    const password = field(page,words.connectPassword), submit = button(page,words.wpConnect);
    await submit.click();
    assert.equal(await url.getAttribute('aria-invalid'),'true');
    await user.fill('atelier');
    await password.fill('ordinary password');
    for (const invalid of ['http://atelier.example','https://atelier.example/wp-admin/', 'https://atelier.example/?page=about']) {
      await url.fill(invalid); await submit.click();
      await page.getByText(words.connectionErrorInvalidUrl).waitFor();
    }
    await url.fill(site.siteUrl);
    await submit.click();
    await page.getByText(words.wordpressAccessPasswordFormat).waitFor();
    assert.equal(await password.inputValue(),'');
    assert.equal(requests.length,1);
    await password.fill(secret);
    await button(page,words.showPassword).click();
    assert.equal(await password.getAttribute('type'),'text');
    await submit.click();
    await page.getByText(words.connectionErrorAuth).waitFor();
    assert.equal(await password.inputValue(),'');
    assert.equal(await password.getAttribute('type'),'password');
    assert.equal(await url.inputValue(),site.siteUrl);
    assert.equal(await user.inputValue(),'atelier');
    assert.equal(await page.getByText('remote error').count(),0);
    assert.ok(await password.evaluate(el=>document.activeElement===el));
    await password.fill(secret);
    await submit.click();
    await page.waitForFunction(()=>window.connectionInteraction.busy);
    assert.ok(await button(page,words.connectBusy).isDisabled());
    assert.equal(await password.inputValue(),'');
    assert.ok(await password.isDisabled());
    await page.waitForFunction(()=>document.querySelector('form[aria-busy=true]'));
    assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.body.innerText,location.href]).includes('A1B2')),false);
    release();
    await page.getByRole('button',{name:/Accueil/}).waitFor();
    assert.equal(await panel(page).getAttribute('data-wp-screen'),'pages');
    assert.equal(count,2);
    assert.deepEqual(await page.evaluate(()=>window.connectionInteraction),{dirty:false,busy:false});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test('a revoked connection offers disconnect, then a clean login without an access dashboard',async()=>{
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,{...site,status:'needs_attention',lastErrorCode:'SITE_AUTH_FAILED'},async req=>{
      if (req.method==='DELETE') return {ok:true,accountId:ACCOUNT,disconnected:true};
    });
    await shell(page);
    await page.getByText(words.connectionErrorAuth).waitFor();
    assert.equal(requests.length,1);
    for(const label of [words.workspaceContent,words.connectionReplace,words.connectionRetest,words.workspacePermissionDetails,words.wordpressAccessTitle]){
      assert.equal(await button(page,label).count(),0);
    }
    await button(page,words.wpDisconnect).click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    await button(page,words.wpConnect).waitFor();
    assert.equal(await field(page,words.connectPassword).inputValue(),'');
    assert.deepEqual(requests.map(req=>req.method),['GET','DELETE']);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test('a malformed or unavailable connection state can only be refreshed before the form is enabled',async()=>{
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,null,async(req,route,all)=>{
      if (all.length===1) return {ok:true};
      if (all.length===2) return {ok:true,accountId:ACCOUNT,connection:site,persistence:{ready:false}};
      if (all.length===3) return {ok:true,accountId:ACCOUNT,connection:null,persistence:{ready:false}};
    });
    await page.getByText(words.connectionLoadError).waitFor();
    assert.equal(await button(page,words.wpConnect).count(),0);
    await button(page,words.connectionRetry).click();
    await page.getByText(words.connectionErrorStorage).waitFor();
    assert.equal(await button(page,words.workspaceContent).count(),0);
    await button(page,words.connectionRetry).click();
    await button(page,words.wpConnect).waitFor();
    assert.ok(await button(page,words.wpConnect).isDisabled());
    await button(page,words.connectionRetry).click();
    await page.getByText(words.connectionErrorStorage).waitFor({state:'detached'});
    await button(page,words.wpConnect).waitFor();
    assert.ok(await button(page,words.wpConnect).isEnabled());
    assert.deepEqual(requests.map(req=>req.method),['GET','GET','GET','GET']);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

for(const engine of [chromium,webkit])test(engine.name()+' retains six known rows through a same-scope refresh timeout but clears them on a confirmed refusal',async()=>{
  const browser=await engine.launch();
  try{
    let failure=null,hold=false,release;
    const {page,requests,errors}=await openFixture(browser,site,async(request,route)=>{
      if(request.path==='/api/sites/wordpress'){
        if(hold)await new Promise(resolve=>{release=resolve;});
        if(failure==='malformed')return {ok:true,accountId:ACCOUNT,connection:site};
        if(failure==='html-refusal'){await route.fulfill({status:403,contentType:'text/html',body:'Forbidden'});return false;}
        if(failure)return {ok:false,code:failure};
      }
      if(request.path.endsWith('/content'))return {ok:true,accountId:ACCOUNT,kind:request.query.get('kind'),page:1,perPage:10,totalPages:1,
        items:request.query.get('kind')==='posts'?[]:Array.from({length:6},(_,index)=>({id:12+index,title:`Page ${index+1}`,slug:`page-${index+1}`,status:'publish',modifiedAt:'2026-12-01T10:00:00Z'}))};
    });
    const rows=page.locator('[data-wordpress-list] article');
    await expect(rows).toHaveCount(6);
    failure='SITE_TIMEOUT';hold=true;
    await page.evaluate(()=>window.reopenSite());
    await expect.poll(()=>Boolean(release)).toBe(true);
    assert.equal(await rows.count(),6,'known rows remain visible while their connection refresh is pending');
    hold=false;release();
    await page.getByText(words.connectionErrorTimeout,{exact:true}).waitFor();
    assert.equal(await rows.count(),6,'a transient refresh failure must not unmount the known list');
    failure=null;await button(page,words.connectionRetry).click();
    await page.getByText(words.connectionErrorTimeout,{exact:true}).waitFor({state:'detached'});
    await expect(rows).toHaveCount(6);
    failure='SITE_PERMISSION_DENIED';await page.evaluate(()=>window.reopenSite());
    await page.getByText(words.connectionLoadError,{exact:true}).waitFor();
    assert.equal(await rows.count(),0,'a confirmed permission refusal still removes private rows');
    failure='SITE_TIMEOUT';hold=true;release=null;
    await button(page,words.connectionRetry).click();
    await expect.poll(()=>Boolean(release)).toBe(true);
    assert.equal(await rows.count(),0,'retrying after a refusal cannot temporarily resurrect private rows');
    hold=false;release();
    await page.getByText(words.connectionLoadError,{exact:true}).waitFor();
    assert.equal(await rows.count(),0,'a later timeout cannot resurrect a snapshot cleared by a refusal');
    for(const refusal of ['malformed','SITE_REQUEST_FAILED','html-refusal']){
      failure=null;await button(page,words.connectionRetry).click();
      await expect(rows).toHaveCount(6);
      failure=refusal;await page.evaluate(()=>window.reopenSite());
      await page.getByText(words.connectionLoadError,{exact:true}).waitFor();
      assert.equal(await rows.count(),0,`${refusal} never receives transient-error retention`);
    }
    assert.equal(requests.filter(request=>request.method!=='GET').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

for (const engine of [chromium,webkit]) test(engine.name()+' offers the local Companion ZIP before connection and verifies activation after connecting without changing WordPress',async()=>{
  const browser=await engine.launch();
  try{
    const connection={...site,siteUrl:'https://atelier.example/blog/'};
    const installUrl=connection.siteUrl+'wp-admin/plugin-install.php?tab=upload';
    let status='missing';
    const {page,requests,errors}=await openFixture(browser,null,request=>{
      if(request.path.endsWith('/companion'))return {ok:true,accountId:ACCOUNT,action:status==='active'?'active':'manual',status};
      if(request.method==='POST')return {ok:true,accountId:ACCOUNT,connection};
    },undefined,true);
    await page.setViewportSize({width:390,height:844});
    const start=page.locator('[data-wp-companion-start]');
    const zip=start.getByRole('link',{name:'Télécharger le ZIP'});
    await expect(zip).toHaveAttribute('href','/sites/inrcy-elementor.zip');
    await expect(zip).toHaveAttribute('download','inrcy-site-companion.zip');
    const url=field(page,words.connectUrl),dialog=page.getByRole('dialog',{name:'Extension iNrCy'});
    await url.fill('https://user:pass@atelier.example/');
    await button(start,'Mode d’emploi').click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('a[target="_blank"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    await url.fill(connection.siteUrl);
    await expect(url).toHaveValue(connection.siteUrl);
    await button(start,'Mode d’emploi').click();
    await expect(dialog).toContainText('Installer maintenant');
    await expect(dialog).toContainText('Activer');
    await expect(dialog).toContainText('mot de passe d’application');
    await expect(dialog.locator('a[target="_blank"]')).toHaveAttribute('href',installUrl);
    await expect(dialog.locator('a[target="_blank"]')).toHaveAttribute('rel','noopener noreferrer');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    const checks=()=>requests.filter(req=>req.path.endsWith('/companion'));
    assert.equal(checks().length,0);
    await field(page,words.connectUsername).fill('atelier');
    await field(page,words.connectPassword).fill(secret);
    await button(page,words.wpConnect).click();
    const banner=page.locator('[data-wp-companion-check]');
    await expect(banner).toHaveAttribute('data-wp-companion-check','missing');
    await expect(page.getByRole('button',{name:/Accueil/})).toBeVisible();
    assert.equal(await panel(page).evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await button(banner,'Installer l’extension').click();
    await expect(dialog.locator('[data-wordpress-download]')).toBeVisible();
    await expect(dialog.locator('a[target="_blank"]')).toHaveAttribute('href',installUrl);
    await expect(dialog.locator('a[download]')).toHaveAttribute('href','/sites/inrcy-elementor.zip');
    status='active';
    await button(dialog,'Vérifier l’activation').click();
    await expect(dialog).toContainText('Extension activée');
    await expect(dialog.locator('a[target="_blank"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    assert.deepEqual(checks().map(req=>[req.method,req.query.get('connectionId'),req.query.get('connectionVersion')]),Array(2).fill(['GET',site.id,String(site.version)]));
    assert.deepEqual(requests.filter(req=>req.method!=='GET').map(req=>req.path),['/api/sites/wordpress']);
    assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.body.innerText,location.href]).includes('A1B2')),false);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('existing connections retain access and inspect Companion only when requested, with specific install, update and activation instructions',async()=>{
  const browser=await chromium.launch();
  try{
    let status='update';
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path.endsWith('/companion'))return {ok:true,accountId:ACCOUNT,action:'manual',status};
    },undefined,true);
    await expect(page.getByRole('button',{name:/Accueil/})).toBeVisible();
    const guide=button(page,'Extension iNrCy'),dialog=page.getByRole('dialog',{name:'Extension iNrCy'});
    const checks=()=>requests.filter(req=>req.path.endsWith('/companion'));
    assert.equal(checks().length,0);
    await guide.click();
    await expect(dialog).toContainText('Remplacer la version actuelle');
    status='inactive';
    await button(dialog,'Vérifier l’activation').click();
    await expect(dialog).toContainText('Activez-la dans WordPress');
    await expect(dialog.locator('a[target="_blank"]')).toHaveAttribute('href',site.siteUrl+'/wp-admin/plugins.php');
    await expect(dialog.locator('a[download]')).toHaveCount(0);
    status='unverified';
    await button(dialog,'Vérifier l’activation').click();
    await expect(dialog).toContainText('administrateur WordPress');
    status='detected';
    await button(dialog,'Vérifier l’activation').click();
    await expect(dialog).toContainText('Extension détectée');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button',{name:/Accueil/})).toBeVisible();
    assert.equal(checks().length,4);
    assert.ok(requests.every(req=>req.method==='GET'));
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
