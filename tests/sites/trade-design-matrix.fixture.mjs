import assert from 'node:assert/strict';
import {STATE} from './generation-pipeline.fixture.mjs';
import {samplePageCopy} from './long-form-writing.fixture.mjs';
import {SITE,PUB,project as staticProject,require} from './static-renderer.fixture.mjs';

const trades = [
  {name:'Brin de Sève', profession:'Fleuriste', sector:'[[SECTOR:commerce_boutique]] fleuriste', zone:'Angers', accent:'#773756',
    offers:['Bouquets de saison','Fleurs séchées','Décors de table'], need:'Accorder les fleurs au lieu de réception',
    details:['les pétales','les tiges','le feuillage','la corolle','le vase','les boutons','le bouquet','le ruban'],
    criteria:['la saison','la hauteur','la palette','le parfum','la texture','le volume','le diamètre','la lumière'],
    contexts:['la table','le buffet','le salon','la jardinière','la cérémonie','la réception','le vase','le comptoir']},
  {name:'Lueur Câblée', profession:'Électricien', sector:'[[SECTOR:artisan_btp]] electricien', zone:'Tours', accent:'#285686',
    offers:['Éclairage intérieur','Tableaux électriques','Prises murales'], need:'Décrire les usages de chaque pièce',
    details:['le luminaire','la prise','le tableau','la pièce','le plafonnier','la commande','le circuit','la lampe'],
    criteria:['la disposition','la distance','la position','la pièce','la hauteur','la lumière','la demande','la finition'],
    contexts:['le séjour','le bureau','le palier','la chambre','le couloir','la cuisine','la salle','la lecture']},
  {name:'Perspective Commune', profession:'Consultant', sector:'[[SECTOR:services_entreprises]] consultant', zone:'Lille', accent:'#35644C',
    offers:['Diagnostic organisationnel','Ateliers collectifs','Cartographie des rôles'], need:'Rendre lisibles les décisions de chaque équipe',
    details:['le besoin','la réunion','la décision','le dossier','la demande','le rôle','le calendrier','le sujet'],
    criteria:['le contexte','la fréquence','la priorité','la durée','la portée','la décision','la séquence','le périmètre'],
    contexts:['la direction','la réunion','le groupe','le projet','le dossier','la séance','la synthèse','le calendrier']},
];
const labels={home:'Accueil',about:'Présentation',area:'Secteur',faq:'Vos questions',contact:'Contact'};
const offerIds=['services','service2','service3'];
const identity={luxe:'luxury',dynamique:'dynamic',authentique:'authentic'};
const {parse}=require('next/dist/compiled/node-html-parser');
const normal=s=>s.toLocaleLowerCase('fr');

/** Transport replies are deterministic. Plan selection, contextual prompts,
 * factual and structural validators, bundle output and link targets are real. */
export async function verifyTradeDesignMatrix(harness){
  for(const [tradeIndex,example] of trades.entries())for(const style of Object.keys(identity))for(const size of [4,6,8]){
    const trade={...example,offers: size===4?example.offers.slice(0,3-tradeIndex):example.offers};
    const edition=style+'-'+size, landmark=edition+' / '+trade.name;
    const label=id=>trade.offers[offerIds.indexOf(id)]??labels[id];
    const title=id=>id==='home'?trade.name:label(id);
    const sentence=(pick,verb)=>verb[0].toUpperCase()+verb.slice(1)+' '+pick(trade.details)+' selon '+pick(trade.criteria)+', puis '+pick(['comparez','décrivez','examinez','précisez'])+' '+pick(trade.details)+' pour '+pick(trade.contexts)+'.';
    const {f,ids,options,editorial}=harness(size,(stage,value)=>{
      if(stage==='direction'){
        for(const page of value.pages)page.navLabel=label(page.id);
        value.palette.accent=trade.accent;
      }else if(stage==='seo'){
        for(const page of value.pages){
          page.title=title(page.id)+' | '+(page.id==='home'?trade.profession:trade.name);
          page.description=trade.name+' présente ses prestations à '+trade.zone+'. '+trade.need+' : préparez vos questions avant de prendre contact.';
        }
      }else{
        const id=stage.slice(6),structure=value.pages[0].sections;
        const page=samplePageCopy({id,title:title(id)},structure,ids.indexOf(id),'brief-v4',sentence);
        if(id==='home'){
          const services=page.sections.find(s=>s.type==='services');services.items=[...trade.offers];
          page.sections.find(s=>s.type==='story').items=[trade.need,trade.zone];
        }
        value.title=trade.name;value.tagline=trade.need;value.pages=[page];
      }
      return value;
    });
    const state=structuredClone(STATE),fields=state.questionnaire.fields;
    for(const [key,value] of Object.entries({companyName:trade.name,description:trade.profession+' à '+trade.zone,
      services:trade.offers,serviceAreas:[trade.zone],visualDirection:'[iNrCy design: '+identity[style]+']',pages:ids}))fields[key].value=value;
    const business={company_name:trade.name,sector:trade.sector,services:trade.offers,intervention_zones:[trade.zone],ai_memory:{customerNeeds:[trade.need]}};
    const profile=f.h.load('lib/aiGenerationProfile.ts').buildNormalizedAiGenerationProfile({business});
    const dna=f.h.load('lib/sites/siteEditorialDna.ts').siteEditorialDna(profile,business);
    assert.equal(dna.businessFacts.profession,trade.profession,landmark);
    const question=f.h.load('lib/sites/siteTradeContext.ts').siteTradeContext(dna,'writing','services').visitorQuestion;
    assert.ok(question,landmark);
    const gen=f.h.load('lib/sites/siteGeneration.ts'),prompt=gen.siteGenerationPrompt(state,'',ids,undefined,true,dna.businessFacts);
    const generated=await f.run({...options,brand:{version:1,colors:[trade.accent],hasLogo:false,logoVersion:null},
      system:prompt.system,briefInput:prompt.input,editorialDna:dna,
      validateFragments:(strings,rich)=>gen.validateSiteTextFragments(strings,state,undefined,rich?dna.businessFacts:undefined),
      validate:(value,rich,long)=>gen.validateSiteGeneratedText(value,state,ids,undefined,true,false,rich?dna.businessFacts:undefined,true,long)});
    assert.equal(generated.designSystem,edition,landmark);
    assert.equal(generated.palette.accent.toUpperCase(),trade.accent.toUpperCase(),landmark);
    assert.deepEqual(generated.pages.map(p=>p.id),ids);
    if(size>4)assert.deepEqual(generated.pages.filter(p=>offerIds.includes(p.id)).map(p=>p.navLabel),trade.offers,landmark);
    assert.ok(f.h.requests.every(r=>JSON.stringify(r.body).includes(trade.need)),landmark+' brief forwarded');
    assert.ok(f.h.requests.filter(r=>r.body.text.format.name.includes('_write_')).every(r=>JSON.stringify(r.body).includes(question)),landmark+' professional writing angle');
    assert.equal(f.h.requests.length,size+2,landmark+' expected paid boundaries');
    const withPhotos=!(tradeIndex===2&&size===4);
    const project={...staticProject(),...generated,contact:{email:'bonjour'+tradeIndex+'@example.test',phone:null},serviceAreas:[trade.zone]};
    const allowedImages=new Set();
    if(withPhotos){
      project.visuals=staticProject({media:true}).visuals;
      for(const img of [project.visuals.hero,...project.visuals.gallery]){
        img.alt=trade.profession+' – '+trade.offers[0];allowedImages.add(img.url);
      }
    }
    const bundle=f.h.load('lib/sites/siteStaticBundle.ts').buildStaticSiteBundle({project,siteId:SITE,publicationId:PUB,baseUrl:'https://metier.example.test/',indexable:false,version:1});
    const files=new Map(bundle.files.map(file=>[file.path,file.content]));
    const documents=new Map(bundle.pages.map(page=>[page.url,parse(files.get(page.path))]));
    let images=0;
    const renderedOffers=new Set();
    for(const [pageIndex,route] of bundle.pages.entries()){
      const doc=documents.get(route.url),main=doc.querySelector('main'),copy=generated.pages[pageIndex];
      assert.equal(editorial.siteLongFormCopyIssue(copy,'fr',generated.pages.slice(0,pageIndex)),null,landmark+'/'+route.key);
      assert.equal(doc.querySelectorAll('h1').length,1,landmark);
      assert.equal(doc.querySelector('h1').text,copy.title,landmark);
      for(const [index,section] of copy.sections.entries()){
        if(section.type!=='hero')assert.ok(doc.querySelector('#inrcy-section-'+copy.id+'-'+(index+1)),landmark+'/'+copy.id+'/'+index);
      }
      assert.ok(main.querySelector('a[href]'));
      for(const a of main.querySelectorAll('a[href]')){
        const href=new URL(a.getAttribute('href'),route.url);
        if(href.origin!=='https://metier.example.test'||allowedImages.has(href.href))continue;
        const fragment=href.hash;href.hash='';const destination=documents.get(href.href);
        assert.ok(destination,landmark+' missing '+href);
        if(fragment)assert.ok(destination.querySelector(fragment),landmark+' missing '+fragment);
      }
      for(const img of doc.querySelectorAll('img[src]')){
        assert.ok(allowedImages.has(img.getAttribute('src')),landmark+' undocumented image');images++;
      }
      for(const offer of trade.offers)if(normal(main.text).includes(normal(offer)))renderedOffers.add(offer);
      assert.equal(doc.querySelector('.inrcy-social'),null,landmark+' fabricated social profiles');
      assert.doesNotMatch(doc.text,/Atelier Silex|Marque exemple|Banc et patères|Livraison gratuite|Notre équipe certifiée/u);
      for(const other of trades.filter(other=>other!==example))assert.ok(!doc.text.includes(other.name)&&!doc.text.includes(other.zone),landmark+' cross-account copy');
      for(const absent of example.offers.filter(offer=>!trade.offers.includes(offer)))assert.ok(!doc.text.includes(absent),landmark+' invented offer');
      if(route.key==='contact')assert.ok(main.querySelector('form[aria-labelledby]')&&main.querySelector('a[href="mailto:'+project.contact.email+'"]'),landmark+' contact');
    }
    assert.deepEqual(renderedOffers,new Set(trade.offers),landmark+' professional offers');
    assert.equal(images>0,withPhotos,landmark);
  }
}
