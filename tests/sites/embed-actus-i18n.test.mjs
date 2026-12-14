import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {modules} from './import-ai.fixture.mjs';
const load=modules(),render=load('app/embed/actus/_lib/render.ts').renderEmbedHtml,getLabels=load('app/embed/actus/_lib/i18n.ts').getEmbedActusLabels;
const OPTIONS={title:'Actualités',articles:[],layout:'carousel',font:'site',theme:'custom',accent:'#264c44'};
const ARTICLES=[{title:'Titre article ORIGINAL — unchanged',content:'Contenu original à conserver, English text and 中文.\n\n'+('Du contenu rédigé par le professionnel, sans traduction automatique. '.repeat(8)),images:['https://images.example.test/photo-a.webp','https://images.example.test/photo-b.webp'],created_at:'2026-12-11T12:00:00Z',cta:'https://example.test/article'},
 {title:'',content:'Second original article body.',video_url:'https://images.example.test/video.mp4',created_at:'2026-12-11T12:00:00Z'}];
const esc=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
const script=html=>{const code=html.match(/<script>([\s\S]*?)<\/script>/u)?.[1];assert.ok(code);return code;};
const content=html=>[...html.matchAll(/class="newsContent[^"]*">([\s\S]*?)<\/div>/gu)].map(match=>match[1]);
function toggle(code){let opened=false,click;const button={textContent:'',addEventListener:(event,fn)=>{assert.equal(event,'click');click=fn;},setAttribute(){}};
 const block={getAttribute:()=>opened?'true':'false',setAttribute:(_name,value)=>{opened=value==='true';},querySelector:selector=>selector==='[data-toggle]'?button:{classList:{toggle(){}}}};
 const document={getElementById:()=>null,images:[],addEventListener(){},querySelectorAll:selector=>selector==='[data-collapsible]'?[block]:[]},window={parent:{},addEventListener(){},setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){}};
 vm.runInNewContext(code,{document,window,setTimeout:()=>0,requestAnimationFrame:()=>{}},{timeout:1000});assert.equal(typeof click,'function');return()=>{click();return button.textContent;};
}
test('ten explicit languages localize effective widget controls, empty state, media fallbacks and dates',()=>{
 const titles={fr:'Actualités',en:'News',de:'Neuigkeiten',es:'Noticias',it:'Notizie',nl:'Nieuws',pt:'Notícias',th:'ข่าวสาร',zh:'最新动态',tr:'Haberler'};
 for(const [language,title]of Object.entries(titles)){const labels=getLabels(language),html=render({...OPTIONS,language,articles:ARTICLES}),empty=render({...OPTIONS,language});assert.match(html,new RegExp('<html lang="'+language+'">'));assert.ok(html.includes('<h1 class="title">'+esc(title)+'</h1>'));assert.ok(empty.includes(esc(labels.emptyTitle)));assert.ok(empty.includes(esc(labels.emptyBody)));
  for(const key of ['newsNavigation','newsPrevious','newsNext','photoNavigation','photoPrevious','photoNext'])assert.ok(html.includes('aria-label="'+esc(labels[key])+'"'),language+':'+key);
  for(const key of ['more','learnMore','imageUnavailable','videoUnavailable','article'])assert.ok(html.includes(esc(labels[key])),language+':'+key);
  assert.ok(html.includes('aria-label="'+esc(labels.photo)+' 1"'));assert.ok(html.includes(new Intl.DateTimeFormat(labels.locale,{day:'2-digit',month:'long',year:'numeric'}).format(new Date(ARTICLES[0].created_at))));
  const click=toggle(script(html));assert.equal(click(),labels.less);assert.equal(click(),labels.more);assert.doesNotThrow(()=>new Function(script(html)));
  if(language!=='fr'){assert.doesNotMatch(empty,/Aucune actualité|prochaines publications/u);assert.doesNotMatch(html,/aria-label="Actualité précédente"|>Voir plus<|>Vidéo indisponible</u);}
 }
});
test('article title body links and contact copy are not translated in any layout or language',()=>{
 for(const layout of ['list','grid','compact','carousel']){const baseline=render({...OPTIONS,layout,articles:ARTICLES}),original=JSON.stringify(ARTICLES);for(const language of ['fr','en','de','es','it','nl','pt','th','zh','tr']){const html=render({...OPTIONS,layout,language,articles:ARTICLES});assert.deepEqual(content(html),content(baseline));assert.ok(html.includes(ARTICLES[0].title));assert.ok(html.includes('href="https://example.test/article"'));assert.equal(JSON.stringify(ARTICLES),original);}}
 assert.ok(render({...OPTIONS,language:'en',title:'Mon titre personnalisé'}).includes('<h1 class="title">Mon titre personnalisé</h1>'));
});
test('historical no-language widget keeps exact French HTML bytes for normal frame IDs',()=>{
 const baseline={'inrcy-embed':'c15dc0469f7c69b3813fdaf7b75873cac2a42cda0c28e0ea9526d81286842bcd','inrcy-site-news':'96db4cd6d285f643a0d7f662a345d4bd1dad537f088f0f7de790c76b3ec2d623','frame-001':'43204caa9339f9ef97829df909bc3a0b8c707f7a6b7be86b6b20fb1fab27ced3'};
 for(const[frameId,sha]of Object.entries(baseline)){const html=render({...OPTIONS,frameId});assert.equal(createHash('sha256').update(html).digest('hex'),sha);assert.equal(render({...OPTIONS,frameId,language:'fr'}),html);assert.equal(render({...OPTIONS,frameId,language:'unsupported'}),html);}
});
test('localized JS labels preserve JSON/script escaping while frame IDs remain inert exact data',()=>{
 const payload="'</script><script>window.__LABEL_EXECUTED__=1</script><>&\u2028\u2029",labels={...getLabels('en'),more:payload,less:payload,imageUnavailable:payload},injected=modules({'./i18n':{getEmbedActusLabels:()=>labels}})('app/embed/actus/_lib/render.ts').renderEmbedHtml;
 for(const frameId of ['inrcy-site-news',payload]){const html=injected({...OPTIONS,language:'en',articles:ARTICLES,frameId}),code=script(html);assert.equal((html.match(/<script>/gu)??[]).length,1);assert.doesNotMatch(html,/<script>window\.__LABEL_EXECUTED__/u);assert.ok(code.includes('\\u003c'));assert.ok(code.includes('\\u003e'));assert.ok(code.includes('\\u0026'));assert.ok(code.includes('\\u2028'));assert.ok(code.includes('\\u2029'));const click=toggle(code);assert.equal(click(),payload);assert.equal(click(),payload);const literal=code.match(/var EMBED_ID=(.*?);var root=/u)?.[1];assert.equal(JSON.parse(literal),frameId);assert.doesNotThrow(()=>new Function(code));}
});
