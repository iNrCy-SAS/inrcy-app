import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium, webkit, type Locator, type Page } from "@playwright/test";
import ts from "typescript";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { normalizeMediaSoundtrackByChannel, readPublicationSoundtrackId } from "../../lib/mediaSoundtrackSelection.ts";
import { selectedSoundtrackStarts } from "../../lib/publicationSoundtrackStart.ts";
import { buildStorySequenceResumeByChannel } from "../../lib/publicationStorySequenceRetry.ts";

const require=createRequire(import.meta.url),read=(file:string)=>readFileSync(new URL(`../../${file}`,import.meta.url),"utf8");
const compile=(file:string)=>ts.transpileModule(read(file),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
const packageSource=(name:string,file:string)=>readFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)),"cjs",file),"utf8");
const modules={react:packageSource("react","react.production.js"),"react/jsx-runtime":packageSource("react","react-jsx-runtime.production.js"),"react-dom":packageSource("react-dom","react-dom.production.js"),"react-dom/client":packageSource("react-dom","react-dom-client.production.js"),scheduler:packageSource("scheduler","scheduler.production.js"),selector:compile("app/dashboard/_components/MediaSoundtrackSelector.tsx"),"./SoundtrackExplorer":compile("app/dashboard/_components/SoundtrackExplorer.tsx"),"@/lib/mediaSoundtrackSelection":compile("lib/mediaSoundtrackSelection.ts")};
const actual=runtimeModules(),catalogue=actual<typeof import("../../lib/boosterSoundtracks.ts")>("lib/boosterSoundtracks.ts").getBoosterSoundtrackCatalog();
const fixture=`
const sources=${JSON.stringify(modules)},messages=${read("messages/fr-FR/booster.json")},catalogue=${JSON.stringify(catalogue)},loaded={};
function require(name){
 if(name.endsWith('useInrAssistantLocalInterface'))return {useInrAssistantLocalInterface(){}};
 if(name.endsWith('.css'))return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
 if(name==='next-intl')return {useTranslations:()=> (key,args={})=>Object.entries(args).reduce((text,[name,value])=>text.replaceAll('{'+name+'}',String(value)),messages[key]||key)};
 if(loaded[name])return loaded[name].exports;if(!sources[name])throw Error('Unexpected music fixture module '+name);
 const module=loaded[name]={exports:{}};new Function('require','module','exports',sources[name])(require,module,module.exports);return module.exports;
}
const React=require('react'),Selector=require('selector').default,root=require('react-dom/client').createRoot(document.getElementById('root'));
window.activeAudio=new Set();window.audioEvents=[];window.selectionEvents=[];window.channelSelectionEvents=[];window.catalogueCalls=0;window.otherCalls=[];window.failPreview=false;window.catalogueFailure=false;window.maxPlaying=0;
HTMLMediaElement.prototype.play=function(){window.audioEvents.push({kind:'play',src:this.getAttribute('src')});if(window.failPreview)return Promise.reject(Error('Synthetic audio failure'));window.activeAudio.add(this);window.maxPlaying=Math.max(window.maxPlaying,window.activeAudio.size);return Promise.resolve()};
HTMLMediaElement.prototype.pause=function(){window.audioEvents.push({kind:'pause',src:this.getAttribute('src')});window.activeAudio.delete(this)};
HTMLMediaElement.prototype.load=function(){this.currentTime=0};
window.fetch=async(url,options)=>{if(url!=='/api/booster/soundtracks'){window.otherCalls.push(url);throw Error('No generation, media upload or native publication request allowed')}window.catalogueCalls++;if(options.credentials!=='same-origin')throw Error('Catalogue must use same-origin credentials');return Response.json(window.catalogueFailure?{ok:false}: {ok:true,soundtracks:catalogue},{status:window.catalogueFailure?503:200})};
let config={scopeKey:'actor:account-a',disabled:false,selectionLocked:false};
function Fixture(props){const [id,setId]=React.useState(null),[start,setStart]=React.useState(0);window.restoreSoundtrack=value=>setId(value);return React.createElement(Selector,{...props,soundtrackId:id,soundtrackStartMs:start,onChange:(value,ms=0)=>{window.selectionEvents.push(value);setId(value);setStart(ms)}})}
function PairFixture(props){const [selection,setSelection]=React.useState({facebook:null,instagram:null});return React.createElement('div',null,['facebook','instagram'].map(channel=>React.createElement('section',{'data-music-channel':channel,key:channel},React.createElement(Selector,{...props,compact:true,channelLabel:channel==='facebook'?'Facebook':'Instagram',scopeKey:props.scopeKey+':'+channel,selectionLocked:props.lockedChannel===channel,soundtrackId:selection[channel],onChange:id=>{window.channelSelectionEvents.push({channel,id});setSelection(previous=>({...previous,[channel]:id}))}}))))}
window.configure=patch=>{config={...config,...patch};root.render(React.createElement(config.paired?PairFixture:Fixture,config))};window.unmountFixture=()=>root.unmount();window.configure({});
`;
const css=read("app/dashboard/_components/MediaSoundtrackSelector.module.css")+read("app/dashboard/_components/SoundtrackExplorer.module.css");
// Match the application's reset instead of accidentally relying on the user
// agent's dialog margin:auto, which hid the production top-left positioning bug.
const html=`<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*,::before,::after{box-sizing:border-box;margin:0;padding:0}dialog{margin:0}${css}body{margin:0;padding:24px;background:#080c22;color:white;font:14px Arial}button,select{font-family:inherit}</style></head><body><div id="root"></div></body></html>`;
type FixtureState={activeAudio:Set<HTMLAudioElement>;audioEvents:Array<{kind:string;src:string|null}>;selectionEvents:Array<string|null>;channelSelectionEvents:Array<{channel:string;id:string|null}>;catalogueCalls:number;otherCalls:string[];failPreview:boolean;catalogueFailure:boolean;maxPlaying:number;configure:(patch:Record<string,unknown>)=>void;restoreSoundtrack:(id:string)=>void;unmountFixture:()=>void};

async function waitForCatalogue(page: Page) { await page.waitForFunction(expected => document.querySelector('dialog [role="listbox"]')?.querySelectorAll('[role="option"]').length === expected, catalogue.length + 2); }
async function chooseTrack(dialog: Locator, id: string | null) {
 await dialog.getByRole("option",{name:id?catalogue.find(track=>track.id===id)!.label:"Auto",exact:true}).click();
 assert.equal(await dialog.getByRole("listbox").isVisible(),true,"Selecting a track never collapses the permanent list");
}
async function selectedText(dialog: Locator) { return (await dialog.locator("[data-selected-soundtrack]").textContent())?.trim(); }

const epidemicTrack = "es-3672555065727732706f";
const mockEpidemic = (mode: "trial" | "scale" | "locked") => `
const mode='${mode}', id='${epidemicTrack}', studioUrl='https://hls-storage.epidemicsite.com/fixture.m3u8';
const makeTrack=(id,label)=>({id,label,description:'Fixture Artist · Jazz · 123 BPM',durationSeconds:24,
  ...(mode==='trial'||mode==='scale'&&window.consents.length>1 ? {audioPreview:'/api/booster/soundtracks/'+id+'/preview?v=24'} : {})});
window.queries=[]; window.filterRequests=[]; window.previews=[]; window.previewRequests=0; window.consents=[];window.hlsDestroyed=0;
window.fetch=async (url,options)=>{
  if(options.credentials!=='same-origin'||options.cache!=='no-store')throw Error('Missing private catalogue request');
  if(url==='/api/booster/soundtracks' && options.method==='POST'){
    window.consents.push(JSON.parse(options.body));
    return Response.json({ok:window.consents.length>1},{status:window.consents.length>1?200:503});
  }
  if(url==='/api/booster/soundtracks')return Response.json({ok:true,soundtracks:catalogue,epidemic:mode==='locked'?{mode}:{mode,accepted:mode==='trial',licenseVersion:mode==='scale'?'scale-fixture-version':undefined,licenseUrl:'https://www.epidemicsound.com/policy/scale-api-end-user-license/'}});
  if(url==='/api/booster/soundtracks/'+id+'/preview?v=24'){window.previewRequests++;return Response.json({ok:true,url:window.malicious?'https://epidemicsound.com.example.org/no.m3u8':studioUrl})}
  const params=new URL(url,'https://fixture.invalid').searchParams;
  if(params.get('provider')!=='epidemic')throw Error('Invalid music request');
  const term=params.get('q'), offset=params.get('offset'), genre=params.get('genre');
  const mood=params.get('mood'), tempo=params.get('tempo'), vocals=params.get('vocals');
  window.filterRequests.push({q:term,offset,genre,mood,tempo,vocals});
  window.queries.push(genre ? [term,offset,genre] : [term,offset]);
  if(term==='empty')return Response.json({ok:true,soundtracks:[],nextOffset:null});
  if(term==='outage')return Response.json({ok:false},{status:503});
  const skateLabel=['Skate Park Anthem',mood,tempo,vocals,term].filter(Boolean).join(' · ');
  const track=makeTrack(id,genre==='skate-punk' ? skateLabel : genre==='middle-east' ? 'Oud · '+(term||'Night Cafe') : term||'Night Cafe');
  if(params.get('id')===id)return Response.json({ok:true,soundtracks:[track],nextOffset:null});
  const genres=params.get('includeGenres')==='1' ? [{id:'skate-punk',name:'Skate-Punk'},{id:'jazz',name:'Jazz'},{id:'rock',name:'Rock'}] : undefined;
  const moods=params.get('includeGenres')==='1' ? [{id:'happy',name:'Happy'},{id:'laid-back',name:'Laid Back'}] : undefined;
  return Response.json({ok:true,genres,moods,soundtracks:offset==='20'?[track,makeTrack('es-414243','Second page')]:[track],nextOffset:offset==='20'?null:20});
};
HTMLMediaElement.prototype.canPlayType=()=>mode==='trial'?'probably':'';
Object.defineProperty(HTMLMediaElement.prototype,'src',{configurable:true,set(url){window.previews.push(url)}});
sources['hls.js']="module.exports={__esModule:true,default:class{static isSupported(){return true} static Events={ERROR:'error'}; on(){} attachMedia(){} loadSource(url){window.previews.push(url)} destroy(){window.hlsDestroyed++}}}";
window.configure({inline:true});
`;

type FilterRequest = Record<"q"|"offset"|"genre"|"mood"|"tempo"|"vocals",string|null>;
type MusicWindow = FixtureState & {queries:Array<[string,string,string?]>;filterRequests:FilterRequest[];previews:string[];previewRequests:number;consents:unknown[];malicious:boolean;hlsDestroyed:number};
async function assertMusicSource(dialog: Locator, name: "Sons iNrCy" | "Catalogue", focused = false) {
 const tabs=dialog.getByRole("tablist");
 await tabs.waitFor();
 assert.equal(await tabs.getByRole("tab").count(),2);
 for(const name of ["Auto","Aucune"]) assert.ok(await dialog.getByRole("button",{name,exact:true}).isEnabled());
 const active=tabs.getByRole("tab",{name,exact:true,selected:true});
 const inactive=tabs.getByRole("tab",{name:name==="Catalogue"?"Sons iNrCy":"Catalogue",exact:true,selected:false});
 await active.waitFor();
 assert.equal(await active.evaluate(node=>(node as HTMLElement).tabIndex),0);
 assert.equal(await inactive.evaluate(node=>(node as HTMLElement).tabIndex),-1);
 if(focused) assert.ok(await active.evaluate(node=>document.activeElement===node),"Keyboard navigation moves focus to the active source");
 const panel=dialog.getByRole("tabpanel");
 assert.equal(await panel.count(),1);
 assert.equal(await dialog.getByRole("combobox",{name:"Genre musical",exact:true}).count(),name==="Catalogue"?1:0);
 const tabId=await active.getAttribute("id"),panelId=await panel.getAttribute("id");
 assert.ok(tabId && panelId);
 assert.equal(await active.getAttribute("aria-controls"),panelId);
 assert.equal(await panel.getAttribute("aria-labelledby"),tabId);
}
test("the compact selector keeps iNrCy on all plans and unlocks Epidemic Sound only after Premium consent",async()=>{
 const browser=await chromium.launch();
 try {
  for(const mode of ["trial","scale","locked"] as const){
   const page=await browser.newPage({viewport:mode==="trial"?{width:360,height:740}:{width:1280,height:840}});
   page.setDefaultTimeout(7500);
   const errors:string[]=[];
   page.on("pageerror",error=>errors.push(error.message));
   await page.route("**/*",route=>route.abort());
   await page.setContent(html);
   await page.addScriptTag({content:fixture+mockEpidemic(mode)});
   const trigger=page.locator('[data-selected-soundtrack][aria-haspopup="dialog"]');
   await trigger.click();
   const dialog=page.getByRole("dialog"),item=dialog.locator(`[data-track="${epidemicTrack}"]`);
   const privacy=dialog.getByRole("link",{name:/Confidentialité/});
   const localTab=dialog.getByRole("tab",{name:"Sons iNrCy",exact:true}),remoteTab=dialog.getByRole("tab",{name:"Catalogue",exact:true});
   await assertMusicSource(dialog,mode==="locked"?"Sons iNrCy":"Catalogue");
   assert.equal((await trigger.innerText()).trim(),"Auto");
   assert.equal(await dialog.getByRole("button",{name:"Auto",pressed:true}).count(),1);
   if(mode==="locked"){
    assert.equal(await dialog.getByRole("tabpanel").locator("[data-track]").count(),30);
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).queries),[]);
    await remoteTab.click();
    await assertMusicSource(dialog,"Catalogue");
    assert.equal(await dialog.locator("[data-music-consent]").count(),0);
    assert.equal(await dialog.getByRole("link",{name:/Découvrir Premium/}).getAttribute("href"),"/dashboard?panel=abonnement");
   }
   await item.waitFor();
   if(mode!=="trial"){
    assert.match(await item.innerText(),/Night Cafe/);
    assert.match(await item.innerText(),/Fixture Artist/);
    assert.equal(await item.locator("button,a").count(),0,"Metadata does not expose preview or selection controls");
    assert.equal(await page.evaluate(()=>(window as unknown as MusicWindow).previewRequests),0);
   }
   if(mode==="scale"){
    await dialog.getByRole("searchbox").fill("Jazz");
    await item.getByText("Jazz",{exact:true}).waitFor();
    await dialog.getByRole("button",{name:/Activer l’écoute/}).click();
    const consent=dialog.locator("[data-music-consent]");
    await consent.waitFor();
    assert.equal(await dialog.getByRole("link",{name:/Lire la licence/}).getAttribute("href"),"https://www.epidemicsound.com/policy/scale-api-end-user-license/");
    assert.equal(await privacy.getAttribute("href"),"https://www.epidemicsound.com/policy/v2/privacy-policy/");
    assert.equal(await privacy.getAttribute("rel"),"noopener noreferrer");
    assert.match(await consent.innerText(),/J’accepte la licence Epidemic Sound/);
    const notice=await consent.evaluate(el=>document.getElementById(el.getAttribute("aria-describedby") || "")?.innerText || "");
    assert.match(notice,/propres vidéos.*agences.*campagnes pour des tiers/);
    assert.match(notice,/sociétés affiliées.*inférieur à 25 millions de dollars US.*dernier exercice/);
    await page.setViewportSize({width:320,height:640});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.setViewportSize({width:1280,height:840});
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).consents),[]);
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).queries),[["","0"],["Jazz","0"]]);
    await consent.click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(await item.locator("button,a").count(),0);
    await consent.click();
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).consents),Array(2).fill({acceptEpidemic:true,licenseVersion:"scale-fixture-version"}));
    await item.getByRole("button",{name:/Écouter Jazz/}).waitFor();
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).queries),[["","0"],["Jazz","0"],["Jazz","0"]],"Unlock refreshes the same search");
   }
   await item.waitFor();
   assert.equal(await privacy.count(),mode==="scale"?1:0);
   assert.equal(await dialog.locator("[data-music-consent]").count(),0);
   assert.match(await item.innerText(),/Fixture Artist/);
   assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   assert.equal(await dialog.getByRole("link",{name:/Epidemic Sound/}).count(),1);
   if(process.env.INRCY_MUSIC_LAYOUT_PROOF) await page.screenshot({path:`${process.env.INRCY_MUSIC_LAYOUT_PROOF}-epidemic-${mode}.png`});
   const search=dialog.getByRole("searchbox");
   assert.equal(await search.getAttribute("placeholder"),"Titre, artiste ou style");
   const genre=dialog.getByRole("combobox",{name:"Genre musical",exact:true});
   assert.equal(await genre.inputValue(),"");
   assert.equal(await genre.locator('option[value="middle-east"]').textContent(),"Oriental · Moyen-Orient");
   if(mode==="scale"){
    await search.fill("");
    await item.getByText("Night Cafe",{exact:true}).waitFor();
   }
   await dialog.getByRole("button",{name:"Afficher plus de morceaux"}).click();
   await dialog.getByText("Second page").waitFor();
   assert.equal(await item.count(),1,"duplicate IDs across result pages are removed");
   const lastQuery=()=>page.evaluate(()=>(window as unknown as MusicWindow).queries.at(-1));
   assert.deepEqual(await lastQuery(),["","20"]);
   await genre.selectOption({label:"Oriental · Moyen-Orient"});
   await item.getByText("Oud · Night Cafe",{exact:true}).waitFor();
   assert.equal(await genre.inputValue(),"middle-east");
   assert.deepEqual(await lastQuery(),["","0","middle-east"],"Changing genre resets pagination");
   assert.equal(await dialog.getByText("Second page").count(),0);
   assert.equal(await item.getByRole("button",{name:/Écouter/}).count(),mode==="locked"?0:1);
   assert.equal(await item.getByRole("button",{name:/Choisir/}).count(),mode==="scale"?1:0);
   await search.fill("Desert");
   await item.getByText("Oud · Desert",{exact:true}).waitFor();
   assert.deepEqual(await lastQuery(),["Desert","0","middle-east"]);
   await genre.selectOption("");
   await item.getByText("Desert",{exact:true}).waitFor();
   assert.equal(await genre.inputValue(),"");
   assert.deepEqual(await lastQuery(),["Desert","0"]);
   await search.fill("oriental");
   await item.getByText("Oud · Night Cafe",{exact:true}).waitFor();
   assert.ok(await search.isVisible());
   assert.equal(await search.inputValue(),"oriental");
   assert.deepEqual(await lastQuery(),["","0","middle-east"],"The French alias searches by genre without restricting track titles");
   assert.deepEqual(await page.evaluate(()=>{const state=window as unknown as MusicWindow;return [state.previewRequests,state.selectionEvents]}),[0,[]]);
   await search.fill("");
   await item.getByText("Night Cafe",{exact:true}).waitFor();
   assert.equal(await dialog.getByRole("button",{name:/^(Énergie|Détente|Cinéma|Acoustique|Électro)$/}).count(),0);
   assert.equal(await genre.locator('option[value="skate-punk"]').textContent(),"Skate-Punk");
   await genre.selectOption({label:"Skate-Punk"});
   await item.getByText("Skate Park Anthem",{exact:true}).waitFor();
   assert.deepEqual(await lastQuery(),["","0","skate-punk"]);
   const filters=dialog.getByRole("button",{name:/Filtres/});
   const mood=dialog.getByRole("combobox",{name:"Ambiance",exact:true});
   const tempo=dialog.getByRole("combobox",{name:"Tempo",exact:true});
   const vocals=dialog.getByRole("combobox",{name:"Voix",exact:true});
   assert.equal(await filters.getAttribute("aria-expanded"),"false");
   await filters.click();
   assert.equal(await filters.getAttribute("aria-expanded"),"true");
   await mood.selectOption("laid-back");
   await tempo.selectOption("fast");
   await vocals.selectOption("NONE");
   const lastFilters=()=>page.evaluate(()=>(window as unknown as MusicWindow).filterRequests.at(-1));
   const chosenFilters={q:"",offset:"0",genre:"skate-punk",mood:"laid-back",tempo:"fast",vocals:"NONE"};
   await item.getByText("Skate Park Anthem · laid-back · fast · NONE",{exact:true}).waitFor();
   assert.deepEqual(await lastFilters(),chosenFilters);
   await search.fill("Sunset");
   await item.getByText("Skate Park Anthem · laid-back · fast · NONE · Sunset",{exact:true}).waitFor();
   assert.deepEqual(await lastFilters(),{...chosenFilters,q:"Sunset"});
   assert.equal(await item.getByRole("button",{name:/Écouter/}).count(),mode==="locked"?0:1);
   assert.equal(await item.getByRole("button",{name:/Choisir/}).count(),mode==="scale"?1:0);
   await dialog.getByRole("button",{name:/Réinitialiser/}).click();
   await item.getByText("Night Cafe",{exact:true}).waitFor();
   assert.deepEqual(await lastFilters(),{q:"",offset:"0",genre:null,mood:null,tempo:null,vocals:null});
   assert.equal(await filters.getAttribute("aria-expanded"),"true");
   for(const field of [search,genre,mood,tempo,vocals]) assert.equal(await field.inputValue(),"");
   await filters.click();
   assert.equal(await filters.getAttribute("aria-expanded"),"false");
   for(const field of [mood,tempo,vocals]) assert.ok(await field.isHidden());
   await genre.selectOption("skate-punk");
   await item.getByText("Skate Park Anthem",{exact:true}).waitFor();
   await genre.selectOption({label:"Tous les genres"});
   await item.getByText("Night Cafe",{exact:true}).waitFor();
   assert.equal(await genre.inputValue(),"");
   assert.deepEqual(await lastQuery(),["","0"]);
   await search.fill("skate");
   await dialog.getByRole("button",{name:"Skate-Punk",exact:true}).click();
   await item.getByText("Skate Park Anthem",{exact:true}).waitFor();
   assert.equal(await genre.inputValue(),"skate-punk");
   assert.equal(await search.inputValue(),"");
   assert.deepEqual(await lastQuery(),["","0","skate-punk"]);
   await genre.selectOption("");
   await item.getByText("Night Cafe",{exact:true}).waitFor();
   await search.fill("empty");
   await dialog.getByText(/Aucun morceau trouvé/).waitFor();
   await search.fill("Funk & Jazz");
   await item.getByText("Funk & Jazz").waitFor();
   assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).queries.at(-1)),["Funk & Jazz","0"]);
   if(mode==="locked"){
    assert.equal(await item.locator("button,a").count(),0);
    await page.setViewportSize({width:320,height:640});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.INRCY_MUSIC_LAYOUT_PROOF) await page.screenshot({path:`${process.env.INRCY_MUSIC_LAYOUT_PROOF}-epidemic-locked-mobile.png`});
    await page.keyboard.press("Escape");
    await page.evaluate(id=>(window as unknown as MusicWindow).restoreSoundtrack(id),epidemicTrack);
    await trigger.getByText("Night Cafe").waitFor();
    assert.equal(await page.locator(".inlineRoot .preview").isDisabled(),true);
    await trigger.click();
    await assertMusicSource(dialog,"Sons iNrCy");
    assert.equal(await dialog.getByRole("tabpanel").locator("[data-track]").count(),30);
    await dialog.getByRole("status").filter({hasText:"Night Cafe"}).waitFor();
    await localTab.press("ArrowRight");
    await assertMusicSource(dialog,"Catalogue",true);
    await item.waitFor();
    assert.equal(await item.locator("button,a").count(),0);
    assert.deepEqual(await page.evaluate(()=>{const state=window as unknown as MusicWindow;return [state.previewRequests,state.consents,state.selectionEvents]}),[0,[],[]]);
    await localTab.click();
    const local=dialog.locator(`[data-track="${catalogue[0].id}"]`);
    await local.getByRole("button",{name:/Écouter/}).click();
    await page.waitForFunction(()=>(window as unknown as MusicWindow).activeAudio.size===1);
    await local.getByRole("button",{name:/Choisir/}).click();
    await dialog.getByRole("button",{name:"Auto"}).click();
    await dialog.getByRole("button",{name:"Aucune"}).click();
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[catalogue[0].id,null,"none"]);
    assert.deepEqual(errors,[]);
    await page.close();
    continue;
   }
   await page.evaluate(()=>{(window as unknown as MusicWindow).malicious=true;});
   await item.getByRole("button",{name:/Écouter/}).click();
   await dialog.getByRole("alert").waitFor();
   assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).previews),[]);
   await page.evaluate(()=>{(window as unknown as MusicWindow).malicious=false;});
   await item.getByRole("button",{name:/Écouter/}).click();
   await page.waitForFunction(()=>(window as unknown as MusicWindow).activeAudio.size===1);
   assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).previews),["https://hls-storage.epidemicsite.com/fixture.m3u8"]);
   assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[]);
   await page.locator("audio").evaluate(element=>{
    Object.defineProperty(element,"currentTime",{configurable:true,writable:true,value:24.1});
    element.dispatchEvent(new Event("timeupdate"));
   });
   await page.waitForFunction(()=>(window as unknown as MusicWindow).activeAudio.size===0);
   const choose=item.getByRole("button",{name:/Choisir/});
   if(mode==="trial"){
    assert.equal(await choose.count(),0);
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).consents),[]);
    await localTab.click();
    await assertMusicSource(dialog,"Sons iNrCy");
    await dialog.locator(`[data-track="${catalogue[0].id}"]`).getByRole("button",{name:/Choisir/}).click();
    assert.equal(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents.at(-1)),catalogue[0].id);
   } else {
    assert.equal(await page.evaluate(()=>(window as unknown as MusicWindow).hlsDestroyed),1);
    await choose.click();
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[epidemicTrack]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.equal((await trigger.innerText()).trim(),"Funk & Jazz");
    await trigger.click();
    await assertMusicSource(dialog,"Catalogue");
    await item.waitFor();
    await search.fill("outage");
    const alert=dialog.getByRole("alert");
    await alert.waitFor();
    assert.match(await alert.innerText(),/iNrCy/);
    await dialog.getByRole("button",{name:"Aucune"}).click();
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[epidemicTrack,"none"]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await page.evaluate(id=>(window as unknown as MusicWindow).restoreSoundtrack(id),catalogue[0].id);
    await trigger.getByText(catalogue[0].label).waitFor();
    await trigger.click();
    await assertMusicSource(dialog,"Catalogue");
    await item.waitFor();
    await dialog.getByRole("status").filter({hasText:catalogue[0].label}).waitFor();
    await remoteTab.press("Home");
    await assertMusicSource(dialog,"Sons iNrCy",true);
    await localTab.press("End");
    await assertMusicSource(dialog,"Catalogue",true);
    await remoteTab.press("ArrowLeft");
    await assertMusicSource(dialog,"Sons iNrCy",true);
    assert.equal(await dialog.getByRole("tabpanel").locator('[data-track]:not([data-track^="es-"])').count(),30);
    await dialog.locator(`[data-track="${catalogue[0].id}"]`).getByRole("button",{name:/Choisir/,pressed:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[epidemicTrack,"none"],"Reopening a local draft never rewrites the selection");
    await dialog.getByRole("button",{name:"Auto"}).click();
    assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[epidemicTrack,"none",null]);
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }
 } finally { await browser.close(); }
});

const passageFixture=(durationSeconds:number)=>mockEpidemic("scale")
    .replace("accepted:mode==='trial'","accepted:true")
    .replace("window.consents.length>1 ?","true ?")
    .replace("durationSeconds:24","durationSeconds:24,sourceSeconds:180")+
    `const baseFetch=window.fetch;
    window.fetch=(url,options)=>url.endsWith('&peaks=1')?Promise.resolve(Response.json({ok:true,peaks:[8,40,120,23]})):baseFetch(url,options);
    Object.defineProperty(HTMLMediaElement.prototype,"currentTime",{configurable:true,writable:true,value:0});
    window.configure({durationSeconds:${durationSeconds}});`;

test("touching the waveform in WebKit keeps both markers linked as photos change",async()=>{
 const browser=await webkit.launch();
 try {
  const page=await browser.newPage({hasTouch:true,viewport:{width:1024,height:820}});
  await page.route("**/*",route=>route.abort());
  await page.setContent(html);
  await page.addScriptTag({content:fixture+passageFixture(6)});
  await page.locator('[data-selected-soundtrack][aria-haspopup="dialog"]').tap();
  const dialog=page.getByRole("dialog"),passage=dialog.locator("[data-passage]");
  await dialog.locator('[data-track="'+epidemicTrack+'"]').getByRole("button",{name:/Choisir/}).tap();
  const start=passage.getByRole("slider",{name:"Début du passage"});
  const end=passage.getByRole("slider",{name:"Fin du passage"});
  for(const width of [1024,390]){
   await page.setViewportSize({width,height:820});
   await start.press("Home");
   await passage.scrollIntoViewIfNeeded();
   // Touch the actual peak. WebKit cancels the gesture if the SVG receives capture first.
   const peak=(await passage.locator(".wave rect").nth(2).boundingBox())!;
   await page.touchscreen.tap(peak.x+peak.width/2,peak.y+peak.height/2);
   await page.waitForFunction(()=>Number(document.querySelector<HTMLInputElement>("[data-passage] input[type=range]")?.value)>90000);
   const offset=Number(await start.inputValue());
   assert.ok(Math.abs(offset-105750)<1500);
   for(const seconds of [3,6,15,6]){
    await page.evaluate(durationSeconds=>(window as unknown as MusicWindow).configure({durationSeconds}),seconds);
    await passage.getByText("Passage musical · "+seconds+" s").waitFor();
    assert.equal(Number(await start.inputValue()),offset);
    assert.equal(Number(await end.inputValue()),offset+seconds*1000);
    assert.ok(await passage.evaluate(el=>el.clientWidth+1>=el.scrollWidth));
   }
  }
 } finally {await browser.close();}
});

test("music passage selection follows the clip from the waveform to playback",async()=>{
 const browser=await chromium.launch();
 try {
  const page=await browser.newPage({viewport:{width:1440,height:940}});
  page.setDefaultTimeout(7500);
  const errors:string[]=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/*",route=>route.abort());
  await page.setContent(html);
  await page.addScriptTag({content:fixture+passageFixture(8)});
  const trigger=page.locator('[data-selected-soundtrack][aria-haspopup="dialog"]');
  await trigger.click();
  const dialog=page.getByRole("dialog"),slider=dialog.getByRole("slider",{name:"Début du passage"});
  const row=dialog.locator('[data-track="'+epidemicTrack+'"]');
  await row.getByRole("button",{name:/Choisir/}).click();
  await slider.waitFor();
  assert.ok((await dialog.boundingBox())!.width>=900);
  // The range is usable immediately, before the independent peaks request resolves.
  await dialog.locator(".wave rect").nth(3).waitFor({state:"attached"});
  assert.equal(await dialog.locator(".wave rect").count(),4);
  const rect=(await slider.boundingBox())!;
  await page.mouse.move(rect.x+rect.width/90,rect.y+10);
  await page.mouse.down();
  await page.mouse.move(rect.x+rect.width*(47/180),rect.y+10,{steps:10});
  assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[epidemicTrack]);
  await page.mouse.up();
  assert.ok(Math.abs(Number(await slider.inputValue())-45000)<=200);
  assert.deepEqual(await page.evaluate(()=>(window as unknown as MusicWindow).selectionEvents),[epidemicTrack,epidemicTrack]);
  const before=Number(await slider.inputValue());
  await slider.press("ArrowRight");
  const finish=dialog.getByRole("slider",{name:"Fin du passage"});
  const startTime=dialog.locator('label[data-edge="start"] input'),endTime=dialog.locator('label[data-edge="end"] input');
  assert.equal(await dialog.getByRole("slider").count(),2);
  assert.equal(await dialog.getByRole("button",{name:/Avancer d|Reculer d/}).count(),0);
  assert.equal(Number(await finish.inputValue()),before+8100);
  await finish.press("ArrowRight");
  assert.equal(Number(await slider.inputValue()),before+200);
  await endTime.fill(String((before+9100)/1000).replace(".",","));
  await endTime.press("Enter");
  const ms=before+1100;
  assert.equal(Number(await slider.inputValue()),ms);
  assert.equal(await page.evaluate(()=>(window as unknown as MusicWindow).previewRequests),0);
  await dialog.getByRole("button",{name:"Écouter le passage"}).click();
  await page.waitForFunction(()=>(window as unknown as MusicWindow).activeAudio.size===1);
  const audio=page.locator("audio");
  assert.equal(await audio.evaluate(e=>{e.dispatchEvent(new Event("loadedmetadata"));return (e as HTMLMediaElement).currentTime;}),ms/1000);
  const advance=async (seconds:number)=>audio.evaluate((e,value)=>{(e as HTMLMediaElement).currentTime=value;e.dispatchEvent(new Event("timeupdate"));return (window as unknown as MusicWindow).activeAudio.size;},seconds);
  assert.equal(await advance(ms/1000+7.8),1);
  assert.equal(await advance(ms/1000+8),0);
  await page.keyboard.press("Escape");
  await trigger.click();
  assert.equal(Number(await slider.inputValue()),ms);
  await page.setViewportSize({width:360,height:740});
  await page.evaluate(()=>(window as unknown as MusicWindow).configure({durationSeconds:6}));
  await dialog.getByText("Passage musical · 6 s").waitFor();
  await endTime.fill("00:30.0");
  await endTime.press("Enter");
  assert.equal(await startTime.inputValue(),"00:24.0");
  assert.equal(await finish.inputValue(),"30000");
  await startTime.fill("00:67");
  await startTime.press("Enter");
  assert.equal(await slider.inputValue(),"24000");
  await endTime.fill("48");
  await endTime.press("Escape");
  assert.equal(await endTime.inputValue(),"00:30.0");
  const marker=(edge:string)=>dialog.locator('.wave [data-edge="'+edge+'"]');
  const orange=(await marker("end").boundingBox())!;
  const mobileRail=(await slider.boundingBox())!;
  await page.mouse.move(orange.x,orange.y+orange.height-4);
  await page.mouse.down();
  await page.mouse.move(orange.x+mobileRail.width/6,orange.y+orange.height-4);
  await page.mouse.up();
  assert.ok(Math.abs(Number(await slider.inputValue())-54000)<1000);
  assert.equal(Number(await finish.inputValue())-Number(await slider.inputValue()),6000);
  await page.evaluate(()=>(window as unknown as MusicWindow).configure({durationSeconds:3}));
  await dialog.getByText("Passage musical · 3 s").waitFor();
  await finish.press("Home");
  assert.equal(await startTime.inputValue(),"00:00.0");
  assert.equal(await endTime.inputValue(),"00:03.0");
  const blue=(await marker("start").boundingBox())!,right=(await marker("end").boundingBox())!;
  assert.ok(blue.height>=40 && right.height>=40 && blue.x+blue.width<right.x);
  assert.equal(await marker("start").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(98, 194, 255)");
  assert.equal(await marker("end").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(255, 175, 89)");
  await page.evaluate(()=>(window as unknown as MusicWindow).configure({durationSeconds:8,reelDurationSeconds:6}));
  await dialog.getByText("Reel · 6 s / Story · 8 s").waitFor();
  assert.equal(await endTime.inputValue(),"00:08.0");
  await endTime.fill("2");
  await endTime.press("Enter");
  assert.equal(await startTime.inputValue(),"02:54.0");
  assert.equal(await endTime.inputValue(),"00:02.0");
  await dialog.getByText(/En boucle/).waitFor();
  await endTime.fill("2.5");
  await endTime.press("Enter");
  assert.equal(await startTime.inputValue(),"02:54.5");
  assert.equal(await endTime.inputValue(),"00:02.5");
  await startTime.fill(String(ms/1000));
  await startTime.press("Enter");
  await page.evaluate(()=>(window as unknown as MusicWindow).configure({durationSeconds:45,reelDurationSeconds:undefined}));
  await dialog.getByText(/Passage musical · 30 s/).waitFor();
  assert.equal(Number(await slider.inputValue()),ms,"Capping the duration never caps the start in a long track");
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await dialog.getByRole("tab",{name:"Sons iNrCy"}).click();
  await dialog.locator('[data-track="'+catalogue[0].id+'"]').getByRole("button",{name:/Choisir/}).click();
  assert.equal(await slider.inputValue(),"0");
  await slider.press("End");
  assert.equal(await slider.inputValue(),"23900");
  await dialog.getByText(/En boucle/).waitFor();
  await dialog.getByRole("button",{name:"Auto"}).click();
  assert.equal(await slider.count(),0);
  assert.equal(await page.evaluate(()=>(window as unknown as MusicWindow).previewRequests),1);
  assert.deepEqual(errors,[]);
 } finally { await browser.close(); }
});

test("the real compact selector stays centered under the app reset, offers Auto, Aucune and the full catalogue and stops previews on every lifecycle boundary",async()=>{
 const browser=await chromium.launch({headless:true});
 try{for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport}),errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));await page.route("**/*",route=>route.abort());await page.setContent(html);await page.addScriptTag({content:fixture});
  const trigger=page.locator('button[aria-haspopup="dialog"]'),dialog=page.getByRole("dialog");await trigger.waitFor();
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).catalogueCalls),0);
  await trigger.click();await dialog.waitFor();await waitForCatalogue(page);
  const select=dialog.getByRole("listbox"),preview=dialog.locator(".preview");
  assert.equal(await selectedText(dialog),"Auto");assert.equal(await dialog.getByRole("radio").count(),0);assert.equal(await preview.count(),1);assert.equal(await preview.isDisabled(),true);
  const bounds=await dialog.boundingBox();assert.ok(bounds);
  assert.ok(Math.abs(bounds.x+bounds.width/2-viewport.width/2)<=3,`Dialog must be horizontally centered after margin reset: ${JSON.stringify(bounds)}`);
  assert.ok(Math.abs(bounds.y+bounds.height/2-viewport.height/2)<=3,`Dialog must be vertically centered after margin reset: ${JSON.stringify(bounds)}`);
  assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=viewport.width+1&&bounds.y+bounds.height<=viewport.height+1);
  assert.ok(bounds.height<=Math.min(600,viewport.height-24),"The permanent music catalogue must fit in a compact modal");
  assert.equal(await select.isVisible(),true);assert.equal(await dialog.getByRole("combobox").count(),0,"The list is visible immediately without a second opener");
  assert.equal(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.INRCY_MUSIC_LAYOUT_PROOF)await page.screenshot({path:`${process.env.INRCY_MUSIC_LAYOUT_PROOF}-${viewport.width}.png`});
  await chooseTrack(dialog,catalogue[0].id);await preview.click();assert.equal(await preview.getAttribute("aria-pressed"),"true");
  await preview.click();assert.equal(await preview.getAttribute("aria-pressed"),"false");assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);
  await preview.click();await chooseTrack(dialog,catalogue[1].id);assert.equal(await preview.getAttribute("aria-pressed"),"false");assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);await preview.click();
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),1);assert.equal(await page.locator("audio").count(),1);
  assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[catalogue[0].id,catalogue[1].id]);
  await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);assert.equal(await trigger.evaluate(element=>element===document.activeElement),true);
  await trigger.click();await dialog.waitFor();assert.equal(await selectedText(dialog),catalogue[1].label);
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).catalogueCalls),1,"A reopened selector retains its validated catalogue");
  await chooseTrack(dialog,null);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[catalogue[0].id,catalogue[1].id,null]);assert.equal(await preview.isDisabled(),true);
  await chooseTrack(dialog,catalogue[0].id);await preview.click();await page.evaluate(()=>(window as unknown as FixtureState).configure({scopeKey:"actor:account-b"}));await dialog.waitFor({state:"hidden"});
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);
  await trigger.click();await dialog.waitFor();await waitForCatalogue(page);await preview.click();
  await page.evaluate(()=>(window as unknown as FixtureState).configure({disabled:true}));await dialog.waitFor({state:"hidden"});assert.equal(await trigger.isDisabled(),true);assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);
  await page.evaluate(()=>(window as unknown as FixtureState).configure({disabled:false,selectionLocked:true}));await trigger.click();await dialog.waitFor();
  assert.equal(await select.getAttribute("aria-disabled"),"true");
  await dialog.locator("header button").click();await page.evaluate(()=>(window as unknown as FixtureState).configure({selectionLocked:false}));await trigger.click();await dialog.waitFor();
  await preview.click();await page.evaluate(()=>(window as unknown as FixtureState).unmountFixture());
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0,"Unmount must stop the captured audio even after React clears its ref");
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).maxPlaying),1);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close()}
});

test("the music list is visible immediately, keeps four rows inside the modal and never closes after selection, preview or blur",async t=>{
 const browser=await chromium.launch({headless:true});
 try{for(const viewport of [{width:1280,height:900},{width:1280,height:720},{width:390,height:844},{width:844,height:390}]){
  const page=await browser.newPage({viewport,hasTouch:true}),errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));await page.route("**/*",route=>route.abort());await page.setContent(html);await page.addScriptTag({content:fixture});
  await page.locator('button[aria-haspopup="dialog"]').click();const dialog=page.getByRole("dialog");await dialog.waitFor();await waitForCatalogue(page);
  const summary=dialog.locator("[data-selected-soundtrack]"),list=dialog.getByRole("listbox"),preview=dialog.locator(".preview");await list.waitFor();
  assert.equal(await dialog.getByRole("combobox").count(),0,"No collapsed dropdown remains inside the modal");
  const summaryBounds=await summary.boundingBox(),listBounds=await list.boundingBox(),dialogBounds=await dialog.boundingBox();assert.ok(summaryBounds&&listBounds&&dialogBounds);
  assert.ok(listBounds.y>=summaryBounds.y+summaryBounds.height,"The bounded list stays below its selection summary");
  assert.ok(listBounds.x>=dialogBounds.x&&listBounds.x+listBounds.width<=dialogBounds.x+dialogBounds.width&&listBounds.y>=dialogBounds.y&&listBounds.y+listBounds.height<=dialogBounds.y+dialogBounds.height,"The entire list remains inside the modal");
  assert.ok(listBounds.y>=0&&listBounds.y+listBounds.height<=viewport.height,"The list cannot extend outside the screen");assert.ok(listBounds.height<=176,"At most four full rows and a small scroll cue are visible");
  const dimensions=await list.evaluate(element=>({client:element.clientHeight,scroll:element.scrollHeight,visible:[...element.children].filter(option=>{const row=option.getBoundingClientRect(),box=element.getBoundingClientRect();return row.top>=box.top&&row.bottom<=box.bottom}).length}));
  assert.ok(dimensions.scroll>dimensions.client,"All catalogue choices are available through an internal scrollbar");assert.ok(dimensions.visible<=4);if(viewport.height>=720)assert.equal(dimensions.visible,4);
  assert.equal(await dialog.locator("select").count(),0,"No operating-system popup can cover the screen");
  await list.focus();await list.press("End");assert.ok(await list.evaluate(element=>element.scrollTop>0));await list.press("Enter");assert.equal(await list.isVisible(),true);assert.equal(await selectedText(dialog),catalogue.at(-1)!.label);
  assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[catalogue.at(-1)!.id]);
  await preview.click();assert.equal(await list.isVisible(),true,"Previewing does not hide the list");assert.equal(await preview.getAttribute("aria-pressed"),"true");
  await list.focus();await list.press("Home");await list.press("ArrowDown");await list.press("Enter");
  assert.equal(await selectedText(dialog),"Aucune");assert.equal(await preview.isDisabled(),true);
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);
  assert.equal(await dialog.locator(".trackDescription").textContent(),JSON.parse(read("messages/fr-FR/booster.json")).publication_music_none_description);
  await list.press("ArrowDown");await list.press("Enter");assert.equal(await selectedText(dialog),catalogue[0].label);assert.equal(await list.isVisible(),true);
  await page.keyboard.type(catalogue[2].label.slice(0,3));await list.press("Enter");assert.equal(await selectedText(dialog),catalogue[2].label,"Typing moves to a matching track before Enter selects it");
  const target=dialog.getByRole("option",{name:catalogue[1].label,exact:true});await target.scrollIntoViewIfNeeded();const targetBounds=await target.boundingBox();assert.ok(targetBounds);await page.touchscreen.tap(targetBounds.x+targetBounds.width/2,targetBounds.y+targetBounds.height/2);assert.equal(await selectedText(dialog),catalogue[1].label);assert.equal(await list.isVisible(),true);
  await preview.focus();assert.equal(await list.isVisible(),true,"Moving focus away from the list never collapses it");
  t.diagnostic(JSON.stringify({viewport,list:listBounds,visibleRows:dimensions.visible,catalogue:catalogue.length}));if(process.env.INRCY_MUSIC_DROPDOWN_PROOF)await page.screenshot({path:`${process.env.INRCY_MUSIC_DROPDOWN_PROOF}-${viewport.width}-${viewport.height}.png`});
  await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);await page.close();
 }}finally{await browser.close()}
});

test("a saved track outside the current catalogue remains explicit and unchanged until an enabled choice is selected",async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();await page.route("**/*",route=>route.abort());await page.setContent(html);await page.addScriptTag({content:fixture});
  await page.evaluate(()=>(window as unknown as FixtureState).restoreSoundtrack("legacy-saved-track"));await page.locator('button[aria-haspopup="dialog"]').click();const dialog=page.getByRole("dialog");await dialog.waitFor();
  await page.waitForFunction(expected=>document.querySelector('dialog [role="listbox"]')?.querySelectorAll('[role="option"]').length===expected,catalogue.length+3);
  const marker=JSON.parse(read("messages/fr-FR/booster.json")).publication_music_previous;assert.equal(await selectedText(dialog),marker);
  assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[],"A catalogue update cannot silently replace a saved soundtrack");
  const control=dialog.getByRole("listbox");await control.focus();assert.equal(await dialog.getByRole("option",{name:marker,exact:true}).getAttribute("aria-disabled"),"true");
  await control.press("Home");await control.press("ArrowDown");await control.press("ArrowDown");await control.press("Enter");assert.equal(await selectedText(dialog),catalogue[0].label,"Keyboard navigation skips the unavailable marker");
  assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[catalogue[0].id]);
  await page.evaluate(()=>(window as unknown as FixtureState).restoreSoundtrack("legacy-saved-track"));await page.evaluate(()=>(window as unknown as FixtureState).configure({selectionLocked:true}));await page.waitForFunction(()=>document.querySelector('dialog [role="listbox"]')?.getAttribute('aria-disabled')==='true');
  assert.equal(await control.getAttribute("aria-disabled"),"true");assert.equal(await selectedText(dialog),marker);assert.equal(await dialog.locator(".preview").isDisabled(),true);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[catalogue[0].id]);
  assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);await page.close();
 }finally{await browser.close()}
});

test("preview or catalogue failures remain local and cannot trigger generation or publish requests",async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();await page.route("**/*",route=>route.abort());await page.setContent(html);await page.addScriptTag({content:fixture});
  await page.locator('button[aria-haspopup="dialog"]').click();const dialog=page.getByRole("dialog");await dialog.waitFor();await waitForCatalogue(page);
  await chooseTrack(dialog,catalogue[0].id);await page.evaluate(()=>(window as unknown as FixtureState).failPreview=true);await dialog.locator(".preview").click();await dialog.getByRole("alert").waitFor();
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);assert.equal(await dialog.locator('.preview[aria-pressed="true"]').count(),0);
  await dialog.locator("header button").click();await page.evaluate(()=>{const fixture=window as unknown as FixtureState;fixture.catalogueFailure=true;fixture.configure({scopeKey:"failed-catalogue"})});
  await page.locator('button[aria-haspopup="dialog"]').click();await dialog.waitFor();await dialog.getByRole("alert").waitFor();assert.equal(await dialog.getByRole("listbox").isVisible(),true);assert.equal(await dialog.getByRole("option").count(),3);assert.equal(await dialog.getByRole("option",{name:JSON.parse(read("messages/fr-FR/booster.json")).publication_music_selected,exact:true}).getAttribute("aria-disabled"),"true","A failed reload retains the saved selection marker without offering an unverified track");assert.equal(await dialog.locator(".preview").isDisabled(),true);
  assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[catalogue[0].id]);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);
  await page.close();
 }finally{await browser.close()}
});

test("Facebook and Instagram selectors preserve independent choices and only one instance can play a preview",async()=>{
 const browser=await chromium.launch({headless:true});
 try{for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport}),errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));await page.route("**/*",route=>route.abort());await page.setContent(html);await page.addScriptTag({content:fixture});await page.evaluate(()=>(window as unknown as FixtureState).configure({paired:true}));
  const facebook=page.locator('[data-music-channel="facebook"] button[aria-haspopup="dialog"]'),instagram=page.locator('[data-music-channel="instagram"] button[aria-haspopup="dialog"]');await facebook.waitFor();
  await facebook.click();let dialog=page.getByRole("dialog");await waitForCatalogue(page);
  await chooseTrack(dialog,catalogue[0].id);await dialog.locator(".preview").click();assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),1);
  await instagram.evaluate(element=>(element as HTMLButtonElement).click());await page.waitForFunction(()=>document.querySelector('dialog[open] h2')?.textContent?.includes('Instagram'));
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0,"Opening the other channel stops and closes the first preview");assert.equal(await page.locator('dialog[open]').count(),1);
  dialog=page.getByRole("dialog");await waitForCatalogue(page);await chooseTrack(dialog,catalogue[1].id);await dialog.locator(".preview").click();
  await dialog.locator("header button").click();await facebook.click();dialog=page.getByRole("dialog");assert.equal(await selectedText(dialog),catalogue[0].label);await dialog.locator("header button").click();
  await instagram.click();dialog=page.getByRole("dialog");assert.equal(await selectedText(dialog),catalogue[1].label);await chooseTrack(dialog,null);await dialog.locator("header button").click();
  assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).channelSelectionEvents),[{channel:"facebook",id:catalogue[0].id},{channel:"instagram",id:catalogue[1].id},{channel:"instagram",id:null}]);
  await page.evaluate(()=>(window as unknown as FixtureState).configure({lockedChannel:"facebook"}));await facebook.click();dialog=page.getByRole("dialog");assert.equal(await dialog.getByRole("listbox").getAttribute("aria-disabled"),"true");await dialog.locator("header button").click();await instagram.click();dialog=page.getByRole("dialog");assert.notEqual(await dialog.getByRole("listbox").getAttribute("aria-disabled"),"true");await dialog.locator("header button").click();
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).maxPlaying),1);assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close()}
});

test("an unavailable music icon remains visible and explains its restriction on hover, focus and touch without opening a chooser",async()=>{
 const browser=await chromium.launch({headless:true});
 try{for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport,hasTouch:true});await page.route("**/*",route=>route.abort());await page.setContent(html);await page.addScriptTag({content:fixture});
  await page.evaluate(()=>(window as unknown as FixtureState).configure({unavailableHint:"Réservé aux Stories et Reels"}));
  const trigger=page.locator('button.trigger'),hint=page.getByRole("tooltip");await trigger.waitFor();
  assert.equal(await trigger.isVisible(),true);assert.equal(await trigger.getAttribute("aria-disabled"),"true");
  await trigger.hover();await hint.waitFor({state:"visible"});assert.equal(await hint.textContent(),"Réservé aux Stories et Reels");
  await page.mouse.move(0,0);await trigger.focus();await hint.waitFor({state:"visible"});
  await page.evaluate(()=>{(document.activeElement as HTMLElement|null)?.blur()});await page.mouse.move(0,0);
  const bounds=await trigger.boundingBox();assert.ok(bounds);await page.touchscreen.tap(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await hint.waitFor({state:"visible"});
  await page.keyboard.press("Enter");assert.equal(await page.getByRole("dialog").count(),0);
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).catalogueCalls),0);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents),[]);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);
  await page.close();
 }}finally{await browser.close()}
});

test("inline music offers a bounded downward dropdown and preview beside it without creating a second modal",async()=>{
 const browser=await chromium.launch({headless:true});
 try{for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport,hasTouch:true}),errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await page.route('**/*',route=>route.abort());await page.setContent(html);await page.addScriptTag({content:fixture});
  await page.evaluate(()=>(window as unknown as FixtureState).configure({inline:true,channelLabel:'Facebook'}));
  const field=page.locator('[data-soundtrack-inline]'),combo=field.getByRole('combobox'),preview=field.locator('.preview');await combo.waitFor();
  await page.waitForFunction(()=>(window as unknown as FixtureState).catalogueCalls===1);
  assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await preview.isDisabled(),true);
  await combo.click();const list=field.getByRole('listbox');await list.waitFor();assert.equal(await list.getByRole('option').count(),catalogue.length+2);
  const buttonBounds=await combo.boundingBox(),listBounds=await list.boundingBox(),previewBounds=await preview.boundingBox();assert.ok(buttonBounds&&listBounds&&previewBounds);
  assert.ok(listBounds.y>=buttonBounds.y+buttonBounds.height-1,'The dropdown opens below its field');assert.ok(listBounds.height<=176);assert.ok(listBounds.x>=0&&listBounds.x+listBounds.width<=viewport.width+1);
  assert.ok(previewBounds.x>=buttonBounds.x+buttonBounds.width-1,'Playback stays next to the choice');
  await list.focus();await list.press('End');await list.press('Enter');assert.equal(await combo.textContent(),catalogue.at(-1)!.label);assert.equal(await combo.getAttribute('aria-expanded'),'true','Selecting a track keeps the list available');
  await preview.click();assert.equal(await preview.getAttribute('aria-pressed'),'true');assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),1);assert.equal(await list.isVisible(),true,'Listening leaves the choice list open');
  await list.focus();await list.press('Home');await list.press('ArrowDown');await list.press('Enter');assert.equal(await combo.textContent(),'Aucune');assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);
  assert.equal(await preview.isDisabled(),true);assert.equal(await list.getByRole('option',{name:'Aucune',exact:true}).getAttribute('aria-selected'),'true');
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).selectionEvents.at(-1)),'none');
  await combo.press('ArrowDown');await combo.press('Enter');assert.equal(await combo.textContent(),catalogue[0].label);
  await page.evaluate(()=>(window as unknown as FixtureState).restoreSoundtrack('legacy-saved-track'));const marker=JSON.parse(read('messages/fr-FR/booster.json')).publication_music_previous;
  assert.equal(await list.getByRole('option',{name:marker,exact:true}).getAttribute('aria-disabled'),'true');await list.press('Home');await list.press('ArrowDown');await list.press('ArrowDown');await list.press('Enter');assert.equal(await combo.textContent(),catalogue[0].label);
  await list.focus();await page.keyboard.press('Escape');assert.equal(await combo.getAttribute('aria-expanded'),'false');assert.equal(await combo.evaluate(element=>element===document.activeElement),true);
  await page.evaluate(()=>(window as unknown as FixtureState).configure({unavailableHint:'Réservé aux Stories et Reels'}));await page.waitForFunction(()=>document.querySelector('[data-soundtrack-inline] [role="combobox"]')?.getAttribute('aria-disabled')==='true');assert.equal(await preview.isDisabled(),true);assert.equal(await combo.textContent(),catalogue[0].label,'Classic preserves the configured soundtrack');
  await combo.evaluate(element=>(element as HTMLButtonElement).click());assert.equal(await combo.getAttribute('aria-expanded'),'false');assert.equal(await page.getByRole('dialog').count(),0);
  await page.evaluate(()=>(window as unknown as FixtureState).configure({unavailableHint:undefined,selectionLocked:true}));assert.equal(await combo.getAttribute('aria-disabled'),'true');assert.equal(await preview.isDisabled(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);await page.close();
 }}finally{await browser.close()}
});

test("inline channel previews remain exclusive and stop when the account, lock or mounted editor changes",async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();await page.route('**/*',route=>route.abort());await page.setContent(html);await page.addStyleTag({content:'[data-music-channel]{margin-bottom:200px}'});await page.addScriptTag({content:fixture});await page.evaluate(()=>(window as unknown as FixtureState).configure({inline:true,paired:true}));
  const facebook=page.locator('[data-music-channel="facebook"]'),instagram=page.locator('[data-music-channel="instagram"]');
  for(const [field,track] of [[facebook,catalogue[0]],[instagram,catalogue[1]]] as const){await field.getByRole('combobox').click();await field.getByRole('option',{name:track.label,exact:true}).click();await field.locator('.preview').click();assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),1);}
  assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).maxPlaying),1);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).channelSelectionEvents),[{channel:'facebook',id:catalogue[0].id},{channel:'instagram',id:catalogue[1].id}]);
  await page.evaluate(()=>(window as unknown as FixtureState).configure({scopeKey:'actor:account-b'}));await page.waitForFunction(()=>(window as unknown as FixtureState).activeAudio.size===0);
  await instagram.locator('.preview').click();await page.evaluate(()=>(window as unknown as FixtureState).configure({lockedChannel:'instagram'}));await page.waitForFunction(()=>(window as unknown as FixtureState).activeAudio.size===0);
  assert.equal(await instagram.getByRole('combobox').getAttribute('aria-disabled'),'true');await facebook.locator('.preview').click();await page.evaluate(()=>(window as unknown as FixtureState).unmountFixture());assert.equal(await page.evaluate(()=>(window as unknown as FixtureState).activeAudio.size),0);
  assert.equal(await page.getByRole('dialog').count(),0);assert.deepEqual(await page.evaluate(()=>(window as unknown as FixtureState).otherCalls),[]);await page.close();
 }finally{await browser.close()}
});

// The complete inline channel-options layout is exercised with the actual
// Validation board in booster-validation-layout-browser.test.mts.

test("actual Booster payloads preserve per-channel draft choices and filter publish or schedule music to generated Meta media",()=>{
 const source=ts.createSourceFile("BoosterDraftAndSubmission.tsx",[read("app/dashboard/booster/publier/PublishModal.tsx"),read("app/dashboard/booster/publier/publicationDraftSession.ts"),read("app/dashboard/booster/publier/publicationSubmission.ts"),read("app/dashboard/booster/publier/publicationSubmissionPayload.ts")].join("\n"),ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
 const contexts=new Map<string,ts.ObjectLiteralExpression>(),expressions=new Map<string,ts.Expression>();let restoration:ts.Expression|undefined;
 const visit=(node:ts.Node)=>{
  if(ts.isVariableDeclaration(node)&&node.initializer){const name=node.name.getText(source);if(name==="nextSoundtrackByChannel")restoration=node.initializer;if(["channelUsesGeneratedSoundtrack","canConfigureChannelSoundtrack","getPublicationSoundtracks","getPublicationSoundtrackStarts"].includes(name))expressions.set(name,node.initializer)}
  if(ts.isObjectLiteralExpression(node)&&node.properties.some(property=>(ts.isShorthandPropertyAssignment(property)||ts.isPropertyAssignment(property))&&property.name.getText(source)==="soundtrackByChannel")){
   const parent=node.parent;
   if(ts.isCallExpression(parent)&&parent.expression.getText(source)==="JSON.stringify"&&node.properties.some(property=>ts.isShorthandPropertyAssignment(property)&&property.name.text==="soundtrackByChannel"))contexts.set("snapshot",node);
   if(ts.isCallExpression(parent)&&parent.expression.getText(source)==="trackEvent"&&parent.arguments[0]?.getText(source)==='"publish"')contexts.set("publish",node);
   if(ts.isPropertyAssignment(parent)&&parent.name.getText(source)==="payload"&&node.properties.some(property=>ts.isPropertyAssignment(property)&&property.name.getText(source)==="status"&&property.initializer.getText(source)==='"draft"'))contexts.set("draft",node);
   if(ts.isPropertyAssignment(parent)&&parent.name.getText(source)==="publishPayload")contexts.set("schedule",node);
  }
  ts.forEachChild(node,visit);
 };visit(source);
 assert.deepEqual([...contexts.keys()].sort(),["draft","publish","schedule","snapshot"]);
 const evaluate=(expression:string,scope:Record<string,unknown>)=>{
  const code=ts.transpileModule(`const value=(${expression});`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  return new Function(...Object.keys(scope),`${code}\nreturn value;`)(...Object.values(scope));
 };
 const reference="11111111-1111-4111-8111-111111111111",summary={entries:[{channel:"instagram",ok:false,status:"failed",retryable:true,story_sequence_resume_ref:reference}]};
 const selection={facebook:catalogue[3].id,instagram:catalogue[7].id};assert.ok(expressions.has("channelUsesGeneratedSoundtrack")&&expressions.has("getPublicationSoundtracks"));
 const isGenerated=(modes:Record<string,string>,facebookPlacement:string,instagramPlacement:string,facebookStoryEnabled=false,instagramStoryEnabled=false)=>evaluate(expressions.get("channelUsesGeneratedSoundtrack")!.getText(source),{resolveChannelMediaMode:(channel:string)=>modes[channel]||"images",facebookPublicationPlacement:facebookPlacement,instagramPublicationPlacement:instagramPlacement,facebookStoryEnabled,instagramStoryEnabled}) as (channel:string)=>boolean;
 const select=(predicate:(channel:string)=>boolean,soundtrackByChannel:Record<string,string|null>)=>evaluate(expressions.get("getPublicationSoundtracks")!.getText(source),{channelUsesGeneratedSoundtrack:predicate,soundtrackByChannel,readPublicationSoundtrackId}) as (channels:string[])=>Record<string,string|null>;
 const mixedChannels=["facebook","instagram","gmb","threads","tiktok"],eligible=isGenerated({},"reel","story");
 assert.deepEqual(mixedChannels.map(eligible),[true,true,false,false,false]);
 assert.deepEqual(select(eligible,{})(mixedChannels),{facebook:"none",instagram:"none"});
 assert.deepEqual(select(eligible,{instagram:null})(mixedChannels),{facebook:"none",instagram:null});
 assert.deepEqual(select(isGenerated({facebook:"video",instagram:"video"},"reel","story"),{})(mixedChannels),{});
 const canConfigure=(mode:string,placement:string)=>evaluate(expressions.get('canConfigureChannelSoundtrack')!.getText(source),{resolveChannelMediaMode:()=>mode,facebookPublicationPlacement:placement,instagramPublicationPlacement:placement,facebookStoryEnabled:false,instagramStoryEnabled:false}) as (channel:string)=>boolean;
 assert.equal(canConfigure('none','reel')('facebook'),true,'Music can be prepared before images are selected');assert.equal(canConfigure('video','reel')('facebook'),false);assert.equal(canConfigure('none','classic')('facebook'),false);assert.equal(canConfigure('images','reel')('threads'),false);assert.equal(isGenerated({facebook:'none'},'reel','story')('facebook'),false,'Preparing a choice never enables generated audio without images');
 assert.deepEqual(select(isGenerated({facebook:"video"},"reel","feed"),selection)(mixedChannels),{});
 assert.deepEqual(select(isGenerated({},"feed","feed",true),selection)(mixedChannels),{facebook:selection.facebook});
 assert.deepEqual(select(eligible,{facebook:null,instagram:selection.instagram})(mixedChannels),{facebook:null,instagram:selection.instagram});
 for(const [name,node] of contexts){
  const properties=node.properties.filter(property=>(ts.isPropertyAssignment(property)||ts.isShorthandPropertyAssignment(property))&&["soundtrackByChannel","soundtrackStartMsByChannel","storySequenceResumeByChannel"].includes(property.name.getText(source)));
  for(const soundtrackByChannel of [selection,{facebook:null,instagram:selection.instagram},{facebook:'none',instagram:null},{facebook:selection.facebook,instagram:'none'}]){
   const soundtrackStartMsByChannel={facebook:1301,instagram:2399},getPublicationSoundtracks=select(eligible,soundtrackByChannel);
   const getPublicationSoundtrackStarts=evaluate(expressions.get("getPublicationSoundtrackStarts")!.getText(source),{soundtrackStartMsByChannel,getPublicationSoundtracks,selectedSoundtrackStarts});
   const payload=evaluate(`({${properties.map(property=>property.getText(source)).join(",")}})`,{soundtrackByChannel,soundtrackStartMsByChannel,getPublicationSoundtracks,getPublicationSoundtrackStarts,options:{retryPreviousSummary:summary},buildStorySequenceResumeByChannel,publishTargetChannels:mixedChannels,groupChannels:["instagram","gmb","threads","tiktok"]});
   assert.deepEqual(payload.soundtrackStartMsByChannel,name==="schedule"||name==="publish"?{
     ...(name==="publish"&&soundtrackByChannel.facebook===selection.facebook?{facebook:1301}:{}),
     ...(soundtrackByChannel.instagram===selection.instagram?{instagram:2399}:{}),
   }:soundtrackStartMsByChannel);
   assert.deepEqual(payload.soundtrackByChannel,name==="schedule"?{instagram:soundtrackByChannel.instagram}:soundtrackByChannel,`${name} must preserve independent music and explicit null Auto without extending non-Meta channels`);
   if(name==="publish")assert.deepEqual(payload.storySequenceResumeByChannel,{instagram:reference});
  }
 }
 assert.ok(restoration);
 for(const [payload,expected] of [
  [{soundtrackByChannel:selection},selection],
  [{soundtrackId:selection.facebook},{facebook:selection.facebook,instagram:selection.facebook}],
  [{soundtrackId:selection.facebook,soundtrackByChannel:{facebook:null}},{facebook:null,instagram:selection.facebook}],
  [{soundtrackByChannel:{instagram:"https://external.invalid/audio.wav"}},{facebook:"none",instagram:"none"}],
  [{},{facebook:"none",instagram:"none"}],
  [{soundtrackByChannel:{facebook:null}},{facebook:null,instagram:"none"}],
  [{soundtrackId:null},{facebook:null,instagram:null}],
  [{soundtrackId:selection.facebook,soundtrackByChannel:{facebook:"none",instagram:null}},{facebook:"none",instagram:null}],
 ] as const){
  const restored=evaluate(restoration.getText(source),{payload,normalizeMediaSoundtrackByChannel});assert.deepEqual(restored,expected);
 }
 assert.match(source.text,/setSoundtrackByChannel\(nextSoundtrackByChannel\)/);
 assert.match(source.text,/isSoundtrackLocked=\{\(channel\) => Boolean\(publicationSummaryForActions\?\.entries\?\.some\(entry => entry\.channel === channel && publicationStorySequenceResumeRef\(entry\.story_sequence_resume_ref\)\)\)\}/);
 const contentPanel=read('app/dashboard/booster/publier/components/PublishContentEditorPanel.tsx');assert.doesNotMatch(contentPanel,/renderChannelSoundtrack|data-publish-content-soundtrack/);
 const board=read('app/dashboard/booster/publier/components/PublishValidationBoard.tsx');assert.match(board,/<MediaSoundtrackSelector inline/);assert.match(board,/soundtrackByChannel\?\.\[musicChannel\]/);assert.match(board,/onChange=\{\(id, startMs\) => onSoundtrackChange\(musicChannel, id, startMs\)\}/);
 assert.match(board,/soundtrackStartMsByChannel\?\.\[musicChannel\]/);
 assert.match(source.text,/onSoundtrackChange=\{\(channel, id, startMs\) => \{\s+setSoundtrackByChannel\(current => \(\{ \.\.\.current, \[channel\]: id \}\)\);\s+setSoundtrackStartMsByChannel\(current => \(\{ \.\.\.current, \[channel\]: readSoundtrackStartMs\(id, startMs\) \}\)\)/);

});
