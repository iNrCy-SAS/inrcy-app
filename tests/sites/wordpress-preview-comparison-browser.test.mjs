import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {choose,require,ts} from './page-selection.fixture.mjs';

const {chromium,webkit}=require('@playwright/test');
const js=ts.transpileModule(fs.readFileSync(choose('app/dashboard/sites/sitePreview.ts'),'utf8'),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
}).outputText;

async function comparison(engine,run) {
  const browser=await engine.launch();
  try {
    const page=await browser.newPage({viewport:{width:390,height:700}});
    const network=[],errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',route=>{network.push(route.request().url());return route.abort();});
    await page.addScriptTag({content:'window.exports={};'+js});
    const show=async(before,after,side='after')=>{
      const source=await page.evaluate(([before,after,side])=>{
        return window.exports.sitePreviewDocument(side==='before'?before:after,'https://atelier.example/','Vide',{side,other:side==='before'?after:before});
      },[before,after,side]);
      assert.match(source,/img-src 'none'/u);
      await page.setContent(source);
      assert.equal(await page.locator('a[href],script[src],img,iframe,style[media],form,svg,[onclick],[onload],[srcset],[href],[src]').count(),0);
      assert.ok(await page.locator('[style]').evaluateAll(nodes=>nodes.every(node=>Array.from(node.style).every(key=>
        ['color','background-color'].includes(key) && /^rgb\(\d+, \d+, \d+\)$/u.test(node.style.getPropertyValue(key))))));
      assert.equal(await page.evaluate(()=>document.body.scrollWidth <= window.innerWidth),true);
    };
    await run({show,page});
    assert.deepEqual(network,[]);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}

for(const engine of [chromium,webkit])test(engine.name()+' compares URL, query, fragment and alt explicitly without prefetch, navigation or active HTML',async()=>{
  await comparison(engine,async({show,page})=>{
    const unchanged='<h2 class="has-text-align-center">Menuiserie</h2>';
    const label='Mon devis';
    const risk='<script>evil()</script><style>@import url("https://track.example/css")</style><iframe src="https://track.example/frame"></iframe>';
    const before=unchanged+'<p>Voir <a href="/offres?canal=1&amp;ct=2#atelier">'+label+'</a></p><img src="/ancien.jpg" alt="Atelier">'+risk;
    const after=unchanged+'<p>Voir <a href="/offres?canal=1&amp;ct=3#atelier" onclick="evil()">'+label+'</a></p>'
      +'<img style="background:url(https://track.example/css)" srcset="https://track.example/photo" src="https://media.example/nouveau.jpg?v=2&amp;t=1" alt="&lt;img src=bad&gt; &amp; pose">'+risk;
    const value=key=>page.locator('[data-inrcy-attribute="'+key+'"] bdi').textContent();
    await show(before,after,'before');
    assert.equal(await value('href'),'/offres?canal=1&ct=2#atelier');
    assert.equal(await value('src'),'/ancien.jpg');
    assert.equal(await value('alt'),'Atelier');
    await show(before,after);
    assert.equal(await value('href'),'/offres?canal=1&ct=3#atelier');
    assert.equal(await value('src'),'https://media.example/nouveau.jpg?v=2&t=1');
    assert.equal(await value('alt'),'<img src=bad> & pose');
    assert.equal(await page.locator('[data-inrcy-change=after]').count(),2);
    assert.equal(await page.locator('h2').evaluate(node=>getComputedStyle(node).textAlign),'center');
    assert.equal(await page.locator('h2[data-inrcy-change]').count(),0);
    await show(before,before.replace('alt="Atelier"','alt=""'));
    assert.equal(await value('alt'),'""');
    assert.equal(await page.locator('[data-inrcy-change=after]').count(),1);
    assert.equal(await page.locator('[data-inrcy-attribute=href]').count(),0);
    await show('<a href="/x">Lien</a>','<a href="javascript:alert(1)">Lien</a><img src="https://u:pass@example.org/secrets">');
    assert.equal(await value('href'),'⛔');
    assert.equal(await value('src'),'⛔');
    assert.doesNotMatch(await page.locator('body').innerHTML(),/pass|javascript:|alert\(/u);
  });
});

for(const engine of [chromium,webkit])test(engine.name()+' compares exact hex colors and paragraphs without loading source styles',async()=>{
  await comparison(engine,async({show,page})=>{
    const controls='<p style="color:#76abfe">Ne change pas</p>';
    const before=controls+'<!-- wp:paragraph --><p style="color:#FFCA23">Le titre</p><!-- /wp:paragraph -->'
      +'<div><a href="/offres">Mon devis</a></div>';
    const after=before.replace('#FFCA23','#dc2513;background-image:url(https://track.example/css);--x:url(https://track.example/x)')
      .replace('<a href','<a style="color:var(--x);background-color:#247CAA" href');
    await show(before,after,'before');
    assert.equal(await page.locator('[data-inrcy-attribute="color"] bdi').textContent(),'#ffca23');
    await show(before,after);
    assert.equal(await page.locator('[data-inrcy-change]').count(),2);
    assert.equal(await page.locator('[data-inrcy-attribute="color"] bdi').textContent(),'#dc2513');
    assert.equal(await page.locator('[data-inrcy-attribute="background-color"] bdi').textContent(),'#247caa');
    assert.equal(await page.locator('p').nth(1).evaluate(node=>getComputedStyle(node).color),'rgb(220, 37, 19)');
    assert.equal(await page.locator('a').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(36, 124, 170)');
    assert.doesNotMatch(await page.locator('body').innerHTML(),/track\.example|--x/u);
    await show(before,before+'<!-- wp:paragraph --><p>Notre atelier</p><!-- /wp:paragraph -->');
    assert.equal(await page.locator('p[data-inrcy-change=after]').textContent(),'Notre atelier');
    assert.equal(await page.locator('p[data-inrcy-change=after]').getAttribute('data-inrcy-operation'),'+');
    await show('Une offre\n\nContact','Une offre\n\nAutre contact');
    assert.equal(await page.locator('[data-inrcy-change]').textContent(),'Autre contact');
  });
});

test('a Gutenberg insertion or deletion keeps surrounding blocks unchanged and a move shows its original and final positions',async()=>{
  await comparison(chromium,async({show,page})=>{
    const first='<!-- wp:heading --><h2>Accueil</h2><!-- /wp:heading -->', next='<p>Nos offres</p>', last='<p>Contact</p>';
    const inserted='<div class="wp-block-buttons"><div class="wp-block-button"><a href="/prendre-rdv">Réserver</a></div></div>';
    const base=first+next+last, more=first+inserted+next+last;
    await show(base,more);
    assert.equal(await page.locator('[data-inrcy-change=after]').count(),1);
    assert.equal(await page.locator('a').getAttribute('data-inrcy-operation'),'+');
    await show(more,base,'before');
    assert.equal(await page.locator('a').getAttribute('data-inrcy-operation'),'−');
    await show(more,base);
    assert.equal(await page.locator('[data-inrcy-change]').count(),0);
    const moved=first+last+next;
    for (const side of ['before','after']) {
      await show(base,moved,side);
      assert.equal(await page.locator('p').filter({hasText:'Nos offres'}).getAttribute('data-inrcy-operation'),'2 → 3');
      assert.equal(await page.locator('p').filter({hasText:'Contact'}).getAttribute('data-inrcy-operation'),'3 → 2');
      assert.equal(await page.locator('h2[data-inrcy-change]').count(),0);
    }
  });
});
