import {readFileSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const BASE=process.env.INRCY_TEST_REPO??ROOT;
export const require=createRequire(path.join(BASE,'package.json'));
const ts=require('typescript');
export function modules(stubs={}){
 const cache=new Map();
 const resolveFile=filename=>[filename,filename+'.ts',filename+'.tsx'].find(existsSync);
 function load(relative){
  let filename=path.isAbsolute(relative)?relative:path.join(ROOT,relative);
  const fromBase=path.relative(BASE,filename);
  if(!fromBase.startsWith('..')&&!path.isAbsolute(fromBase))filename=resolveFile(path.join(ROOT,fromBase))??filename;
  filename=resolveFile(filename)??resolveFile(path.join(BASE,path.relative(ROOT,filename)))??filename;
  if(cache.has(filename))return cache.get(filename).exports;
  const file=readFileSync(filename,'utf8'),result={exports:{}};cache.set(filename,result);
  const compiled=ts.transpileModule(file,{fileName:filename,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  new Function('module','exports','require',compiled)(result,result.exports,id=>{
   if(Object.hasOwn(stubs,id))return stubs[id];
   if(id==='server-only')return{};
   if(id.endsWith('.css'))return new Proxy({},{get:(_,key)=>String(key)});
   if(id.startsWith('@/'))return load(id.slice(2));
   if(id.startsWith('.'))return load(path.resolve(path.dirname(filename),id));
   return require(id);
  });return result.exports;
 }return load;
}
export const SITE='10000000-0000-4000-8000-000000000001',PUB='20000000-0000-4000-8000-000000000002',ACCOUNT='30000000-0000-4000-8000-000000000003';
/** The renderer validates canonical storage URLs. Keep their hosts unreachable
 * throughout the context, including popups, workers and media preloading.
 * A test can still fulfill its local HTML, API or image with page.route(). */
export async function newOfflineSitePage(browser, options = {}) {
 const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
 await context.route('**/*', route => route.abort());
 return context.newPage();
}
export function project({design='editorial',count=6,media=false}={}){
 const ids=count===3?['home','services','contact']:['home','services','about','approach','faq','contact'];
 const result={id:'local-static-fixture',generatedAt:'2026-12-11T00:00:00.000Z',title:'Atelier indépendant — Services professionnels',tagline:'Des solutions claires pour votre projet.',language:'fr',tone:'warm',design,palette:{background:'#fbf6ed',surface:'#ffffff',text:'#2a2926',accent:'#264c44'},
  pages:ids.map(id=>({id,title:{home:'Un savoir-faire à votre service',services:'Nos services',about:'Notre atelier',approach:'Notre approche',faq:'Questions fréquentes',contact:'Contactez notre atelier'}[id],sections:['hero','services','process'].map((type,index)=>({type,title:['Un projet bien accompagné','Des services adaptés','Un déroulement clair'][index],body:'Nous étudions votre besoin et préparons une proposition personnalisée. Chaque étape reste claire, du premier échange à la livraison.',items:index===1?['Conseil et accompagnement','Préparation et réalisation','Suivi de votre projet']:[],cta:{label:index===0?'Découvrir nos services':'Parlons de votre projet',action:index===0?'services':'contact'}}))})),contact:{email:'bonjour@example.test',phone:'+33 1 23 45 67 89'},publicationAllowed:false};
 if(media){const imageId='40000000-0000-4000-8000-000000000004',galleryId='50000000-0000-4000-8000-000000000005',videoId='60000000-0000-4000-8000-000000000006',base=`https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/${ACCOUNT}/site-assets/`;
  result.visuals={hero:{id:imageId,url:base+imageId+'.webp',alt:'Notre atelier lumineux',width:1200,height:800,source:'upload'},gallery:[{id:galleryId,url:base+galleryId+'.webp',alt:'Un projet de notre atelier',width:1000,height:800,source:'upload'}]};
  result.video={id:videoId,url:base+videoId+'.mp4',alt:'Présentation de notre atelier',width:1280,height:720,durationSeconds:12,source:'upload'};
 }return result;
}
export function input(overrides={}){return{project:project(),baseUrl:'https://atelier.example.test/',indexable:false,siteId:SITE,publicationId:PUB,version:1,...overrides};}
