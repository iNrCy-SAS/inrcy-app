import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {modules,project as legacy,input,ACCOUNT,SITE,PUB,require} from './static-renderer.fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';
import {runtime,STATE} from './generation-pipeline.fixture.mjs';
const load=modules(), api=load('lib/sites/generatedSiteSeo.ts');
const {parseGeneratedSite}=load('lib/sites/generatedProject.ts');
const {staticSiteMetadata}=load('lib/sites/siteStaticRenderer.ts');
const {buildStaticSiteBundle:build}=load('lib/sites/siteStaticBundle.ts');
const {parse}=require('parse5');
const sha=value=>createHash('sha256').update(value).digest('hex');

test('only measurable SEO fixes reach durable staging, while explicit metadata and photo copy can change without raising the score',async()=>{
  class SiteApiError extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
  const {selectedSeoPage}=runtime().load('lib/sites/siteGenerationMultimodel.ts');
  const state=structuredClone(STATE), access={accountId:ACCOUNT,actorId:ACCOUNT};
  const failures=[],staged=[];
  let output;
  const execution={
    identity:{},pipelineIdentity:()=>({}),markExternal:async()=>{},markProvider:async()=>{},bindCredit:async()=>{},
    fail:async value=>failures.push(value),stageResult:async result=>staged.push(result),
    complete:async()=>({status:'completed',draft:{project:staged.at(-1)},recovery:{dnaRevision:'a'.repeat(64)}}),
  };
  const local=modules({
    './access':{SiteApiError,requireSiteMutation:async()=>null,readSiteBody:r=>r.json()},
    './creationAccess':{requireSiteCreationAccess:async()=>access},
    './siteCreationProject':{parseSiteCreationProjectRequest:()=>({revision:'a'.repeat(64),answers:{}}),readSiteCreationGenerationContext:async()=>({state})},
    './siteAccountBase':{assertSiteBaseProject:async()=>{}},
    './siteGenerationJournal':{beginSiteGenerationJournal:async()=>({execution,snapshot:{creditState:'not_started'}})},
    './siteGenerationJournalCredits':{reserveSiteGenerationCredits:async()=>({receipt:{state:'not_required'}})},
    './siteGenerationMultimodel':{selectedSeoPage,generateSiteWithModels:async options=>{await options.beforeCall();return output;}},
    './siteGenerationPipelineStore':{createSitePipelineStore:()=>({})},
    './siteBrandIdentity':{loadSiteBrandIdentity:async()=>({})},
    './siteImages':{assertSiteProjectImages:async()=>{}},'@/lib/supabaseAdmin':{supabaseAdmin:{}},
  });
  const {refineSiteProject}=local('lib/sites/siteRefinement.ts');
  const run=(project,field,values)=>{
    output=field==='metadata'?{seo:{pages:[{id:'home',title:values[0],description:values[1]}]}}:{correction:{field,values}};
    return refineSiteProject(new Request('https://app.example/api/sites/refine',{method:'POST',
      body:JSON.stringify({project,instruction:'[GENERATED_SEO:home:'+field+'] Préciser le texte.',refinementMode:'seo'})}));
  };
  const declined=async(...args)=>{
    const saved=staged.length,rejected=failures.length;
    await assert.rejects(run(...args),{code:'SITE_AI_INVALID_RESPONSE'});
    assert.equal(staged.length,saved);
    assert.equal(failures.length,rejected+1);
    assert.deepEqual(failures.at(-1),{outcome:'known_failed',definitiveFailure:true,errorCode:'SITE_AI_INVALID_RESPONSE'});
  };
  const title='Proposition personnalisée',description='Notre proposition personnalisée répond à votre besoin de suivi. Chaque étape reste claire, du premier échange à la livraison.';
  const source=api.withGeneratedPageSeo(legacy({count:3}),'home',{title,description:'Notre projet'});
  const score=value=>api.auditGeneratedSiteSeo(value).pages[0].score;
  const improved=(await run(source,'description',[description])).project;
  assert.ok(score(improved)>score(source));
  const alternate=description.replace('répond à','prend en compte');
  await declined(improved,'description',[description]);
  await declined(improved,'description',[alternate]);
  await declined(improved,'description',['Les jardiniers vous présentent leurs plantes et fleurs en boutique et vous guident dans les soins des arbres.']);
  await declined(improved,'metadata',[title,description]);
  await declined(improved,'metadata',[title,description.replace('besoin','  besoin')]);
  const reworded=(await run(improved,'metadata',[title,alternate])).project;
  assert.equal(score(reworded),score(improved));
  assert.equal(staticSiteMetadata(reworded,'home').description,alternate);
  const photos=native(),alts=load('lib/sites/generatedSeoCorrections.ts').pageImageDescriptions(photos,'home').map(([,alt])=>alt);
  await declined(photos,'imageAlt',alts);
  assert.ok((await run(photos,'imageAlt',alts.map(alt=>alt+' en détail'))).project);
  assert.equal(staged.length,3);
  const dynamic=dynamicCommunication();
  await declined(dynamic,'headings',['Pilotez vos outils depuis un seul endroit']);
  const corrected=(await run(dynamic,'headings',['La création et la diffusion de vos contenus avec iNrCy'])).project;
  assert.equal(score(corrected),100);
  assert.equal(corrected.pages[0].title,dynamic.pages[0].title);
  assert.equal(corrected.pages[0].sections[0].presentation.heroHeading,'La création et la diffusion de vos contenus avec iNrCy');
});
function native(){
  const p=compositionProject('graphic',true),recipe=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
  p.creationProgram={version:2,id:recipe.id};p.designIdentity='dynamic';p.designSystem=load('lib/sites/siteDesignSystems.ts').siteDesignSystemFor(4,'dynamic').id;
  p.pages=recipe.pages.map(({id})=>({...structuredClone(p.pages.find(page=>page.id===id)??p.pages[1]),id,navLabel:{home:'Accueil',services:'Nos offres',about:'L’atelier',contact:'Contact'}[id]??id}));
  p.artDirection.sections=recipe.pages.map(({id})=>({...structuredClone(p.artDirection.sections.find(page=>page.pageId===id)??p.artDirection.sections[1]),pageId:id}));
  return p;
}
function dynamicCommunication(){
 const p=native(),home=p.pages[0];
 home.title='Votre communication multicanale, en un espace';
 Object.assign(home.sections[0],{title:'Jusqu’à 14 canaux de visibilité pour les professionnels',
   body:'Artisans, commerçants, indépendants, TPE et PME : vous voulez rester visibles sans y passer vos journées. iNrCy réunit la création, la diffusion et le suivi de vos contenus.',
   presentation:{heroHeading:'Pilotez votre communication depuis un seul espace',headingAlign:'center'}});
 Object.assign(home.sections[1],{title:'Ce que vous pouvez faire avec iNrCy',
   body:'Préparez vos publications, puis organisez votre communication selon vos besoins et le temps disponible. Vous choisissez les dates et les formats. Vous pouvez créer, diffuser et suivre vos contenus sur les canaux de votre choix. Le calendrier vous aide à préparer la semaine.'});
 Object.assign(home.sections[2],{title:'Une idée le matin, publiée le soir',
   body:'Commencez par une photo de votre travail et un court texte. Adaptez votre message à chaque canal. Relisez le résultat avec votre équipe puis suivez les réactions des lecteurs.'});
 return api.withGeneratedPageSeo(p,'home',{title:'Plateforme de communication multicanale pour pros | iNrCy',
   description:'Artisans, commerçants, indépendants et PME : découvrez comment créer, diffuser et suivre vos contenus depuis un seul espace, sur les canaux de votre choix.'});
}
test('dynamic home page repairs the rendered hero H1 only, checks alternatives before staging and replays the chosen text',async()=>{
 const source=dynamicCommunication(),before=api.auditGeneratedSiteSeo(source).pages[0];
 const issue=before.findings.find(item=>item.code==='topicAlignment');
 assert.equal(issue.value,'SEO 2/5 · H1 1/5');
 assert.equal(issue.target,'headings');assert.equal(before.score,82);
 const best='La création et la diffusion de vos contenus avec iNrCy';
 const expected={values:[best]};
 const {applyGeneratedSeoCorrection,selectGeneratedSeoH1}=load('lib/sites/generatedSeoCorrections.ts');
 assert.equal(selectGeneratedSeoH1(source,'home',[before.h1[0],source.pages[0].sections[1].title,'Votre outil de pilotage']),null);
 const pipeline={executeSitePipeline:async options=>{
   const task=options.task('seo',{}),input=JSON.parse(task.input);
   assert.deepEqual(input.current,before.h1);
   assert.equal(input.page.title,before.h1[0]);
   assert.equal(input.page.alignment,issue.value);
   assert.equal(input.page.seoTitle,before.title.value);
   assert.equal(input.page.sections[0].body,source.pages[0].sections[0].body);
   assert.equal(task.schema.properties.values.maxItems,3);
   assert.throws(()=>task.validate({values:['Votre outil de pilotage']}),{code:'SITE_AI_INVALID_RESPONSE'});
   const validated=task.validate({values:['La diffusion de vos contenus sur 999 canaux','Votre outil de pilotage',best]});
   assert.deepEqual(validated,expected);
   assert.deepEqual(task.validate(validated),expected);
 }};
 const local=runtime({overrides:{'lib/sites/siteGenerationPipeline.ts':pipeline}});
 const {generateSiteWithModels}=local.load('lib/sites/siteGenerationMultimodel.ts');
 const {validateSiteTextFragments}=local.load('lib/sites/siteGeneration.ts');
 const result=await generateSiteWithModels({source,mode:'seo',pageIds:source.pages.map(page=>page.id),brand:{colors:[]},
   instruction:'[GENERATED_SEO:home:headings] Corrige cette page.',system:'',briefInput:'{"brief":{"language":"fr"}}',
   validateFragments:values=>validateSiteTextFragments(values,STATE)});
 assert.deepEqual(result.correction,{field:'headings',...expected});
 const updated=applyGeneratedSeoCorrection(source,'home',result.correction);
 const after=api.auditGeneratedSiteSeo(updated).pages[0];
 assert.equal(after.score,100);
 assert.deepEqual(after.h1,[best]);
 const wanted=structuredClone(source);
 wanted.pages[0].sections[0].presentation.heroHeading=best;
 assert.deepEqual(updated,wanted);
});
for(const field of ['title','description'])test('agency '+field+' alignment selects the only safe measured AI gain and replays it without editing visible text',async()=>{
 const project=native(),about=project.pages.find(page=>page.id==='about');
 about.title='Les coulisses de notre activité';about.navLabel='L’agence';
 Object.assign(about.sections[0],{title:'Notre métier au quotidien',presentation:{heroHeading:'Notre équipe de communication créative'},
   body:'Notre équipe accompagne les professionnels dans la préparation de leur communication. Nous écoutons vos attentes puis nous définissons ensemble les sujets utiles pour présenter vos activités à vos clients.'});
 Object.assign(about.sections[1],{title:'Préparer les publications',
   body:'Nous préparons le calendrier de vos publications en fonction de vos événements et de votre actualité. Vous choisissez les dates et les formats. Nous adaptons les textes et les illustrations aux différents canaux de diffusion.'});
 Object.assign(about.sections[2],{title:'Relire les textes ensemble',
   body:'Avant chaque publication, nous partageons une version de travail avec vous. Vous pouvez nous envoyer vos remarques et préciser les éléments à ajouter. Nous vérifions les dernières corrections avant de mettre en ligne les contenus approuvés.'});
 const relevant={title:'Notre équipe prépare vos publications et vos textes',
   description:'Notre équipe accompagne les professionnels dans leur communication et prépare avec eux le calendrier de leurs publications.'};
 const weak={title:'Communication numérique locale pour entreprises indépendantes',
   description:'Le marketing numérique renforce la notoriété des entreprises indépendantes et de leurs marques dans les villes voisines.'};
 const source=api.withGeneratedPageSeo(project,'about',{...relevant,[field]:weak[field]});
 const snapshot=structuredClone(source),before=api.auditGeneratedSiteSeo(source).pages.find(page=>page.id==='about');
 const issue=before.findings.find(item=>item.code===(field==='title'?'topicAlignment':'descriptionAlignment'));
 assert.equal(issue.status,'warning');assert.equal(issue.target,field);
 assert.deepEqual(before.h1,[about.sections[0].presentation.heroHeading]);
 if(field==='title'){
   assert.equal(issue.value,'SEO 1/5 · H1 2/3');
   assert.equal(before.score,82);
 }
 const unsafe=relevant[field].replace('équipe','équipe de 999');
 const ineffective=weak[field].replace('numérique','digital');
 const expected={values:[relevant[field]]};
 const pipeline={executeSitePipeline:async options=>{
   const task=options.task('seo',{}),input=JSON.parse(task.input);
   assert.equal(input.page.id,'about');
   assert.equal(input.page.title,before.h1[0]);
   assert.equal(input.page.alignment,issue.value);
   assert.deepEqual(input.current,[weak[field]]);
   assert.equal(task.schema.properties.values.minItems,1);
   assert.equal(task.schema.properties.values.maxItems,3);
   for(const candidate of [unsafe,ineffective,weak[field]]){
     assert.throws(()=>task.validate({values:[candidate]}),{code:'SITE_AI_INVALID_RESPONSE'});
   }
   const selected=task.validate({values:[unsafe,ineffective,relevant[field]]});
   assert.deepEqual(selected,expected);
   assert.deepEqual(task.validate(selected),expected);
 }};
 const local=runtime({overrides:{'lib/sites/siteGenerationPipeline.ts':pipeline}});
 const {generateSiteWithModels}=local.load('lib/sites/siteGenerationMultimodel.ts');
 const {validateSiteTextFragments}=local.load('lib/sites/siteGeneration.ts');
 const result=await generateSiteWithModels({source,mode:'seo',pageIds:source.pages.map(page=>page.id),brand:{colors:[]},
   instruction:'[GENERATED_SEO:about:'+field+'] Corrige cette page.',system:'',briefInput:'{"brief":{"language":"fr"}}',
   validateFragments:values=>validateSiteTextFragments(values,STATE)});
 assert.deepEqual(result.correction,{field,...expected});
 const {applyGeneratedSeoCorrection}=load('lib/sites/generatedSeoCorrections.ts');
 const updated=applyGeneratedSeoCorrection(source,'about',result.correction);
 const after=api.auditGeneratedSiteSeo(updated).pages.find(page=>page.id==='about');
 assert.equal(after.findings.find(item=>item.code===issue.code).status,'pass');
 assert.ok(after.score>before.score);assert.equal(after.score,100);
 assert.deepEqual(source,snapshot);
 const wanted=structuredClone(snapshot);
 wanted.seo.pages.find(page=>page.id==='about')[field]=relevant[field];
 assert.deepEqual(updated,wanted);
});
function nodes(html){const all=[];const walk=node=>{if(node.tagName)all.push(node);for(const child of node.childNodes??[])walk(child);};walk(parse(html));return all;}
const attr=(node,key)=>node.attrs.find(a=>a.name===key)?.value;
const content=node=>(node.childNodes??[]).map(child=>child.value??content(child)).join('');

test('page quality distinguishes measured content defects from sound HTML and keeps draft noindex intentional',()=>{
  const source=legacy({count:3}),before=structuredClone(source);
  const paragraph='Notre atelier fabrique des meubles en bois pour les maisons et les bureaux. Nous choisissons le chêne, dessinons les plans, assemblons les pièces et réalisons des finitions adaptées à chaque usage.';
  const distinct=[paragraph,'Les dimensions sont relevées sur place avant de préparer le devis. Le client reçoit les plans et les informations sur les matériaux pour vérifier la proposition et organiser la livraison.','Le mobilier peut intégrer des rangements, des étagères ou une table de travail. Un échange avec notre équipe permet de préciser les couleurs, les contraintes et les possibilités d’entretien.'];
  source.pages[0].title='Notre atelier de meubles en bois';
  source.pages[0].sections.forEach((section,index)=>{section.body=distinct[index];});
  source.pages[1].sections.forEach((section,index)=>{section.body='Banane '.repeat(130).trim();section.title='Présentation '+index;});
  source.pages[2].sections.forEach((section,index)=>{section.body=`Pour contacter la boutique, écrivez à notre équipe en indiquant votre disponibilité. Nous préparons le rendez-vous et répondons par téléphone pour confirmer les horaires et le lieu de rencontre ${index}.`;});
  source.seo={version:2,pages:source.pages.map(page=>({id:page.id,title:'Atelier de meubles en bois sur mesure',description:'Notre atelier fabrique des meubles en bois pour votre maison. Découvrez nos matériaux, nos plans et les finitions choisies pour votre mobilier.'}))};
  const old=structuredClone(source),audit=api.auditGeneratedSiteSeo(source,{indexable:false}),good=audit.pages[0],poor=audit.pages[1];
  assert.deepEqual(source,old,'read-only audit never edits the draft');assert.deepEqual(before.pages.map(page=>page.id),source.pages.map(page=>page.id));
  const indexing=good.findings.find(f=>f.code==='indexability');
  assert.equal(indexing.status,'pass');assert.equal(indexing.category,'information');assert.equal(indexing.weight,0);assert.ok(!indexing.blocking);assert.equal(good.quality.blockers,0);assert.notEqual(good.quality.level,'blocked');assert.equal(good.quality.version,2);
  assert.equal(poor.findings.find(f=>f.code==='textRepetition').status,'fail');assert.ok(poor.score<good.score,`${poor.score} < ${good.score}`);assert.equal(poor.quality.level,'poor');assert.ok(poor.quality.contentScore<poor.quality.technicalScore);
  assert.equal(good.score,good.quality.score);assert.ok(good.quality.known<=good.quality.total);assert.ok(good.quality.technicalScore>=90);
  const live=api.auditGeneratedSiteSeo(source,{indexable:true});assert.equal(live.pages[0].findings.find(f=>f.code==='indexability').status,'pass');assert.equal(live.pages[0].quality.blockers,0);
  for(let index=0;index<live.pages.length;index++)assert.deepEqual(live.pages[index].quality,audit.pages[index].quality,'draft noindex and indexable publication have the same content quality');
});

test('generated content comparisons find real repeated paragraphs across pages without counting headings or navigation',()=>{
  const source=legacy({count:3}),same='Notre équipe prépare chaque intervention avec soin. Les matériaux sont contrôlés, les étapes sont expliquées et les documents sont remis au client avant la livraison du projet.';
  source.pages[0].sections.forEach(section=>{section.body=same;});source.pages[1].sections.forEach(section=>{section.body=same;});
  source.pages[2].sections.forEach((section,index)=>{section.body=`Horaires de visite et rendez-vous ${index}. Appelez la boutique pour connaître les disponibilités de notre équipe et organiser votre venue. Le parking et les transports permettent de rejoindre facilement les locaux.`;});
  const audit=api.auditGeneratedSiteSeo(source),home=audit.pages[0],contact=audit.pages[2];
  assert.equal(home.findings.find(f=>f.code==='paragraphDuplication').status,'fail');
  assert.deepEqual(home.findings.find(f=>f.code==='duplicateContent').relatedPages,['services']);
  assert.equal(home.findings.find(f=>f.code==='duplicateContent').status,'fail');assert.equal(contact.findings.find(f=>f.code==='duplicateContent').status,'pass');
  source.pages[1].sections.forEach((section,index)=>{section.body='Une présentation utile.';section.title=source.pages[0].sections[index].title;});
  assert.equal(api.auditGeneratedSiteSeo(source).pages[1].findings.find(f=>f.code==='duplicateContent').status,'unknown','short text and identical headings cannot prove prose duplication');
});

test('only links to another project page validate internal linking and only exact generic labels are flagged',()=>{
  const source=legacy({count:3}),services=source.pages[1];
  services.sections.forEach(section=>{section.cta={action:'services',label:'Découvrir nos services'};});
  const read=()=>api.auditGeneratedSiteSeo(source,{baseUrl:'https://preview.example.fr/sites/atelier/'}).pages[1];
  const finding=(page,code)=>page.findings.find(item=>item.code===code);
  const before=read();
  assert.equal(before.links.internal,3,'same-page links still appear in the raw inventory');
  assert.equal(finding(before,'internalLinks').status,'warning');
  assert.equal(finding(before,'internalLinks').value,0);
  services.sections[0].cta={action:'contact',label:'Cliquez ici !'};
  const generic=read();
  assert.equal(finding(generic,'internalLinks').status,'pass');
  assert.equal(finding(generic,'internalLinks').value,1);
  assert.equal(finding(generic,'linkText').status,'warning');
  assert.equal(finding(generic,'linkText').value,1);
  assert.equal(generic.links.unlabelled,0);
  services.sections[0].cta.label='En savoir plus sur nos rendez-vous';
  const specific=read();
  assert.equal(finding(specific,'linkText').status,'pass');
  assert.ok(specific.quality.contentScore>generic.quality.contentScore);
});

test('the site slogan is not duplicate prose and typography alone cannot disguise copied paragraphs',()=>{
  const source=legacy({count:3});
  source.tagline='Votre atelier de création artisanale accompagne vos projets de mobilier et de décoration en bois.';
  source.pages.forEach(page=>page.sections.forEach(section=>{section.body='Une présentation utile.';section.items=[];}));
  const inspect=()=>api.auditGeneratedSiteSeo(source).pages.map(page=>page.findings.find(item=>item.code==='duplicateContent'));
  assert.ok(inspect().every(finding=>finding.status==='unknown'));
  const shared='L’atelier fabrique les meubles, puis ajuste chaque étagère aux dimensions du logement. Les portes sont montées sur place.';
  source.pages[0].sections[0].body=shared;
  source.pages[1].sections[0].body=shared.toUpperCase().replace('’',"'").replace(',', '…').replace('.', ' !');
  const [home,services,contact]=inspect();
  assert.equal(home.status,'fail');
  assert.deepEqual(home.relatedPages,['services']);
  assert.deepEqual(services.relatedPages,['home']);
  assert.equal(contact.status,'unknown');
  source.pages[1].sections[1].body='Les plans sont dessinés avec vous.';
  source.pages[1].sections[2].body='La quincaillerie est choisie sur catalogue.';
  assert.equal(inspect()[1].status,'pass','short original paragraphs count towards total content');
});

test('lexical topic checks inspect prose independently and retain unknowns when evidence is insufficient',()=>{
  const source=legacy({count:3});source.seo={version:2,pages:source.pages.map(page=>({id:page.id,title:'Réparation automobile et moteurs diesel',description:'Entretien de voitures, vidange des moteurs diesel et réparation de carrosserie dans notre garage automobile spécialisé.'}))};
  source.pages[0].title='Réparation automobile et moteurs diesel';
  source.pages[0].sections.forEach((section,index)=>{section.body=`Le fleuriste prépare des bouquets de roses et de tulipes pour les anniversaires. Les compositions sont choisies en boutique selon les couleurs, la saison, les parfums et le budget prévu ${index}.`;});
  let audit=api.auditGeneratedSiteSeo(source);assert.equal(audit.pages[0].findings.find(f=>f.code==='topicAlignment').status,'warning');assert.equal(audit.pages[0].findings.find(f=>f.code==='descriptionAlignment').status,'warning');assert.notEqual(audit.pages[0].quality.level,'good');
  source.pages[0].sections.forEach(section=>{section.body='Merci.';});audit=api.auditGeneratedSiteSeo(source);assert.equal(audit.pages[0].findings.find(f=>f.code==='topicAlignment').status,'unknown');assert.equal(audit.pages[0].findings.find(f=>f.code==='textRepetition').status,'unknown');assert.ok(audit.pages[0].quality.known<audit.pages[0].quality.total);
});

test('generated audits count Chinese and Thai words without requiring spaces',()=>{
  for(const [language,body] of [['zh','我们设计实用的木制家具并选择耐用材料。客户可以讨论颜色尺寸和交付时间。工匠完成组装检查表面并解释日常保养方法。'],['th','เราออกแบบเฟอร์นิเจอร์ไม้และเลือกวัสดุที่เหมาะสมลูกค้าสามารถพูดคุยเรื่องสีขนาดและเวลาจัดส่งช่างประกอบตรวจพื้นผิวและอธิบายวิธีดูแลรักษา']]){
    const source=legacy({count:3});source.language=language;source.pages.forEach(page=>page.sections.forEach(section=>{section.body=body;}));
    const audit=api.auditGeneratedSiteSeo(source);assert.ok(audit.pages[0].wordCount>20,language);assert.equal(audit.pages[0].findings.find(f=>f.code==='language').status,'pass',language);
  }
});

test('a relevant heading does not conceal an unrelated native search title',()=>{
  const source=legacy({count:3});source.pages[0].title='Conseils pour la construction de terrasses';
  source.pages[0].sections.forEach((section,index)=>{section.body=`Nos conseils expliquent les étapes de construction des terrasses en bois. Les clients choisissent les matériaux, les dimensions et les finitions adaptées au terrain. Le projet comprend les fondations, les lames, les fixations et les délais de réalisation ${index}.`;});
  source.seo={version:2,pages:source.pages.map(page=>({id:page.id,title:'Boulangerie artisanale pains frais croissants pâtisserie Paris',description:'Des conseils pour la construction des terrasses en bois, les matériaux et les dimensions à choisir pour préparer votre projet et ses finitions.'}))};
  const result=api.auditGeneratedSiteSeo(source).pages[0],topic=result.findings.find(item=>item.code==='topicAlignment');
  assert.equal(topic.status,'warning');assert.match(topic.value,/^SEO 0\//u);assert.notEqual(result.quality.level,'good');
});

test('reviewed SEO is an exact immutable per-page edit and freezing defaults leaves every other effective listing unchanged',()=>{
  for(const source of [legacy(),native()]){
    source.seo={pages:source.pages.map(page=>({id:page.id,title:'Atelier — Une même présentation',description:'Présentation des créations de notre atelier et de ses services.'}))};
    const before=structuredClone(source),effective=source.pages.map(page=>staticSiteMetadata(source,page.id));
    const next=api.withGeneratedPageSeo(source,'home',{title:'Atelier & créations « sur mesure »',description:'Découvrez nos créations et nos services. Contactez notre atelier pour préparer votre projet.'});
    assert.ok(next);assert.equal(next.seo.version,2);assert.deepEqual(source,before);assert.deepEqual(next.pages,source.pages);assert.deepEqual(next.visuals,source.visuals);
    assert.deepEqual(staticSiteMetadata(next,'home'),{title:'Atelier & créations « sur mesure »',description:'Découvrez nos créations et nos services. Contactez notre atelier pour préparer votre projet.'});
    for(let i=1;i<source.pages.length;i++)assert.deepEqual(staticSiteMetadata(next,source.pages[i].id),{title:effective[i].title,description:effective[i].description});
    assert.deepEqual(parseGeneratedSite(JSON.parse(JSON.stringify(next))),next,'marker survives stored JSON roundtrip');
    const duplicate=api.withGeneratedPageSeo(next,next.pages[1].id,{title:next.seo.pages[0].title});
    assert.equal(staticSiteMetadata(duplicate,next.pages[1].id).title,next.seo.pages[0].title,'never silently rewrites a reviewed title');
    assert.equal(api.auditGeneratedSiteSeo(duplicate).pages[1].findings.find(f=>f.code==='duplicateTitle').status,'warning');
  }
});

test('SEO draft validation refuses markup, controls, unknown fields, wrong pages, empty/overlong metadata and unknown versions',()=>{
  const source=legacy();
  for(const patch of [{},{title:''},{title:' x '},{title:'x'.repeat(71)},{description:'x'.repeat(171)},{title:'<script>alert(1)</script>'},{title:'abc\nxyz'},{title:'abc\u202Exyz'},{canonical:'https://evil.example'},{robots:'index'}, {title:undefined}])assert.equal(api.withGeneratedPageSeo(source,'home',patch),null);
  assert.equal(api.withGeneratedPageSeo(source,'service3',{title:'No matching page'}),null);
  const next=api.withGeneratedPageSeo(source,'home',{title:'Une page validée'});assert.equal(parseGeneratedSite({...next,seo:{...next.seo,version:3}}),null);
  assert.equal(Object.hasOwn(parseGeneratedSite(source),'seo'),false,'legacy JSON remains marker-free');
});

test('emitted publication HTML contains precisely the reviewed metadata, canonical, sharing and schema with verified manifest hashes',()=>{
  const source=native(),edited=api.withGeneratedPageSeo(source,'home',{title:'Atelier & mobilier « sur mesure »',description:'Découvrez l’atelier et ses créations. Présentez votre projet et échangez avec nous pour préparer sa réalisation.'});
  for(const indexable of [true,false]){
    const bundle=build(input({project:edited,indexable,baseUrl:'https://atelier.example.test/fr/site/'}));
    const manifestFile=bundle.files.find(file=>file.path==='inrcy-manifest.json'),manifest=JSON.parse(manifestFile.content);
    assert.equal(sha(manifestFile.content),bundle.manifestHash);assert.equal(manifest.projectHash,sha(JSON.stringify(parseGeneratedSite(edited))));
    for(const page of bundle.pages){
      const file=bundle.files.find(file=>file.path===page.path),tree=nodes(file.content),meta=staticSiteMetadata(edited,page.key);
      assert.deepEqual(tree.filter(n=>n.tagName==='title').map(content),[meta.title]);
      assert.deepEqual(tree.filter(n=>n.tagName==='meta'&&attr(n,'name')==='description').map(n=>attr(n,'content')),[meta.description]);
      assert.deepEqual(tree.filter(n=>n.tagName==='link'&&attr(n,'rel')==='canonical').map(n=>attr(n,'href')),[page.url]);
      assert.deepEqual(tree.filter(n=>n.tagName==='meta'&&attr(n,'name')==='robots').map(n=>attr(n,'content')),[indexable?'index, follow':'noindex, nofollow']);
      for(const name of ['og:title','twitter:title'])assert.deepEqual(tree.filter(n=>n.tagName==='meta'&&(attr(n,'property')===name||attr(n,'name')===name)).map(n=>attr(n,'content')),[meta.title]);
      const graph=JSON.parse(content(tree.find(n=>n.tagName==='script'&&attr(n,'type')==='application/ld+json')))['@graph'];assert.equal(graph.find(n=>n['@id']===page.url+'#webpage').description,meta.description);
      assert.equal(manifest.files.find(entry=>entry.path===file.path).sha256,sha(file.content));
    }
    const audit=api.auditGeneratedSiteSeo(edited,{baseUrl:'https://atelier.example.test/fr/site/',indexable});assert.equal(audit.pages[0].title.value,edited.seo.pages[0].title);assert.equal(audit.pages[0].indexable,indexable);assert.equal(audit.pages[0].findings.find(f=>f.code==='indexability').status,'pass');
    assert.equal(audit.pages[0].h1.length,1);assert.equal(audit.pages[0].canonicalUrl,bundle.pages[0].url);
  }
});

test('headings and existing verified image alt edits alter only their content targets while preserving search listings and media URLs',()=>{
  const source=native();source.pages[0].sections[0].presentation={heroHeading:'Ancien titre visible'};
  const old=api.auditGeneratedSiteSeo(source),h=api.withGeneratedPageHeadings(source,'home',{h1:'Nouveau titre principal',sections:[{index:1,title:'Des prestations présentées clairement'}]});
  assert.ok(h);const audit=api.auditGeneratedSiteSeo(h);assert.deepEqual(audit.pages[0].h1,['Nouveau titre principal']);assert.equal(h.pages[0].sections[1].title,'Des prestations présentées clairement');assert.equal(audit.pages[0].title.value,old.pages[0].title.value);
  assert.equal(api.withGeneratedPageHeadings(source,'home',{sections:[{index:99,title:'Invalid'}]}),null);assert.equal(api.withGeneratedPageHeadings(source,'home',{h1:'x'.repeat(81)}),null);
  const image=source.visuals.hero,changed=api.withGeneratedImageAlt(source,image.id,'Vue de l’atelier et de ses établis');assert.ok(changed);assert.equal(changed.visuals.hero.url,image.url);assert.equal(changed.visuals.hero.alt,'Vue de l’atelier et de ses établis');assert.deepEqual(changed.pages,source.pages);
  assert.equal(api.withGeneratedImageAlt(source,'unknown-id','Une image'),null);assert.equal(api.withGeneratedImageAlt(source,image.id,'<img src=x>'),null);assert.equal(api.withGeneratedImageAlt(source,image.id,'x'.repeat(201)),null);
});

test('publication audit verifies the served edited HTML and refuses a changed SEO head against the immutable manifest',async()=>{
  const edited=api.withGeneratedPageSeo(native(),'home',{title:'Le titre réellement publié',description:'Découvrez les créations de notre atelier et échangez avec nous pour préparer votre projet sur mesure.'});
  const baseUrl='https://atelier.example.test/',bundle=build(input({project:edited,indexable:true,baseUrl})),files=new Map(bundle.files.map(file=>[file.path,file.content]));let tamper=false;
  const remote=async url=>{
    let path=bundle.pages.find(page=>page.url===url)?.path;
    if(url.endsWith('/inrcy-manifest.json'))path='inrcy-manifest.json';
    if(url.endsWith('/sitemap.xml'))path='sitemap.xml';if(url.endsWith('/robots.txt'))path='robots.txt';
    if(new URL(url).pathname.startsWith('/direct/assets/'))path='assets/'+url.split('/').at(-1);
    assert.ok(files.has(path),'only application-issued publication URLs are requested');
    const text=files.get(path);return {status:200,headers:new Headers(),text:tamper&&path==='index.html'?text.replace('<title>Le titre réellement publié</title>','<title>Un titre remplacé hors de l’application</title>'):text};
  };
  const audit=modules({'./remoteHttp':{requestPublicHttpsText:remote,requestPublicHttpsJsonText:remote,requestPublicHttpsCssText:remote}})('lib/sites/siteStaticAudit.ts');
  const row={status:'applied',site_id:SITE,id:PUB,version:1,project:edited,project_hash:sha(JSON.stringify(parseGeneratedSite(edited))),base_url:baseUrl,indexable:true,pages:bundle.pages,manifest_hash:bundle.manifestHash};
  assert.match(await audit.auditStaticDomainPublication(baseUrl,row,AbortSignal.timeout(10000)),/^[a-f0-9]{64}$/u);
  tamper=true;await assert.rejects(audit.auditStaticDomainPublication(baseUrl,row,AbortSignal.timeout(10000)),{code:'SITE_DOMAIN_RECONCILIATION_REQUIRED'});
});

test('existing draft save/readback retains reviewed SEO through the guarded CAS payload without publishing',async()=>{
  const draftKey=randomUUID(),prepareKey=randomUUID(),publicationKey=randomUUID(),edited=api.withGeneratedPageSeo(legacy(),'home',{title:'Titre gardé après enregistrement'}),calls=[];
  let version=0;class SiteApiError extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
  const access={accountId:ACCOUNT,actorId:ACCOUNT};
  const db={rpc(name,args){calls.push({name,args});return {abortSignal:async()=>{
    if(args.p_expected_draft_version!==version)return {error:{message:'SITE_DRAFT_CONFLICT'}};
    version++;return {data:{id:randomUUID(),draftKey,prepareKey,publicationKey,version,project:JSON.parse(args.p_project_serialized),projectHash:args.p_project_hash,domainContext:null,publicationExpectedVersion:null,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}};
  }};}};
  const drafts=modules({'./access':{SiteApiError,siteId:v=>v},'./creationAccess':{requireSiteCreationAccess:async()=>access},'./siteAdminDatabase':{siteAdminDatabase:db},'@/lib/multicompte/server':{},'@/lib/supabaseAdmin':{supabaseAdmin:{}},'./sitePublishedProjectGuard':{requirePublishedFileReference:async()=>undefined}})('lib/sites/preflightDrafts.ts');
  const request=new Request('https://app.example/api/sites/drafts'),body={draftKey,prepareKey,publicationKey,project:edited,projectHash:sha(JSON.stringify(edited)),domainContext:null,expectedDraftVersion:0};
  const saved=await drafts.saveSitePreflightDraft(request,body);assert.equal(saved.draft.project.seo.version,2);assert.equal(saved.draft.project.seo.pages[0].title,'Titre gardé après enregistrement');assert.equal(calls[0].name,'site_creation_draft_save');assert.equal(calls[0].args.p_account_id,ACCOUNT);
  await assert.rejects(drafts.saveSitePreflightDraft(request,body),{code:'SITE_CONFLICT'});assert.equal(calls.filter(call=>/publish|deploy/u.test(call.name)).length,0);
});
test('the real refinement client accepts only alt changes on pictures rendered by the requested page',async()=>{
 const project=parseGeneratedSite(native()),{applyGeneratedSeoCorrection,pageImageDescriptions}=load('lib/sites/generatedSeoCorrections.ts');
 const assets=pageImageDescriptions(project,'home');
 assert.ok(assets.length);
 const after=applyGeneratedSeoCorrection(project,'home',{field:'imageAlt',values:assets.map((_,i)=>'Notre atelier, vue '+(i+1))});
 assert.ok(after);assert.notDeepEqual(project.visuals,after.visuals);
 let response;
 const client=modules({
  './siteConnectionClient':{SiteConnectionRequestError:class extends Error{constructor(code){super(code);this.code=code;}},requestSiteJson:async()=>response},
  './siteGenerationRecoveryClient':{requestRecoverableSiteGeneration:async()=>({result:response,draft:{},journal:{}})},
 })('app/dashboard/sites/siteCreateClient.ts');
 for(const recovery of [undefined,{}]){
  const refine=(candidate,field='imageAlt')=>{
   response={ok:true,version:1,dnaRevision:'a'.repeat(64),accountId:ACCOUNT,persisted:true,project:candidate};
   return client.refinePreview({accountId:ACCOUNT,dnaRevision:response.dnaRevision,answers:{},project,
    instructions:'[GENERATED_SEO:home:'+field+'] Corriger cette page.',refinementMode:'seo',recovery,signal:AbortSignal.timeout(3000)});
  };
  assert.deepEqual((await refine(after)).project,after);
  await assert.rejects(refine(after,'metadata'),{code:'SITE_INVALID_RESPONSE'});
  const changed=structuredClone(after);changed.visuals.hero.width+=1;
  await assert.rejects(refine(changed),{code:'SITE_INVALID_RESPONSE'});
  const unrelated=structuredClone(after);unrelated.pages[1].title='Autre prestation';
  await assert.rejects(refine(unrelated),{code:'SITE_INVALID_RESPONSE'});
  const other=[project.visuals.hero,...project.visuals.gallery].find(image=>!assets.some(([id])=>id===image.id));
  assert.ok(other);
  await assert.rejects(refine(api.withGeneratedImageAlt(after,other.id,'Autre page')),{code:'SITE_INVALID_RESPONSE'});
 }
});

test('targeted AI corrections preserve unrelated metadata, pages, links and layout, never trusting model IDs',()=>{
 const {applyGeneratedSeoCorrection:apply,seoCorrectionSpec:spec}=load('lib/sites/generatedSeoCorrections.ts');
 const p=native(),old=structuredClone(p),home=p.pages[0];
 const description='Découvrez le travail de notre atelier et les prestations proposées pour votre projet à chaque étape.';
 const result=apply(p,home.id,{field:'description',values:[description]});
 assert.equal(staticSiteMetadata(result,home.id).description,description);
 assert.equal(staticSiteMetadata(result,home.id).title,staticSiteMetadata(p,home.id).title);
 assert.deepEqual(result.pages,parseGeneratedSite(p).pages);
 for(const field of ['headings','content']){
  const current=spec(p,home.id,field).current;const values=current.map((_,i)=>'Notre atelier et ses services '+(i+1));
  const next=apply(p,home.id,{field,values});
  assert.ok(next);assert.deepEqual(next.pages.slice(1),parseGeneratedSite(p).pages.slice(1));
  assert.equal(field==='content'?next.pages[0].sections[0].body:next.pages[0].title,values[0]);
  assert.equal(apply(p,home.id,{field,values:[...values,'extra']}),null);
 }
 const alts=spec(p,home.id,'imageAlt').current;
 if(alts.length){const updated=apply(p,home.id,{field:'imageAlt',values:alts.map(()=>'Vue de l’atelier')});assert.ok(updated);assert.deepEqual(updated.pages,parseGeneratedSite(p).pages);}
 assert.equal(apply(p,home.id,{field:'title',values:['<b>Invalide</b>']}),null);
 assert.deepEqual(p,old);
});

test('a remaining issue on one of four pages cannot round the whole site up to 100',()=>{
 const pages=['home','services','about','contact'].map(id=>({id,score:100,quality:{level:'good'},findings:[]}));
 assert.equal(api.summarizeGeneratedSeoPages([]).score,null);
 assert.equal(api.summarizeGeneratedSeoPages(pages).score,100);
 pages[1].findings=[{weight:1,status:'warning',code:'imageAlt'}];
 pages[1].score=99;
 const summary=api.summarizeGeneratedSeoPages(pages);
 assert.equal(summary.score,99);
 assert.equal(summary.lowestPageId,'services');
 assert.equal(summary.issues,1);
 pages[1].score=100;
 assert.equal(api.summarizeGeneratedSeoPages(pages).score,99);
});

test('draft summary and editor reuse the same measured audit but a changed project, base URL or indexability invalidates the view',()=>{
 const p=legacy({media:true});
 const first=api.readGeneratedSiteSeo(p),summary=api.generatedSiteSeoSummary(p);
 assert.equal(api.readGeneratedSiteSeo(p),first);
 const pages=first.pages;
 assert.equal(summary.score,Math.round(pages.reduce((total,page)=>total+page.score,0)/pages.length));
 assert.equal(summary.pages,pages.length);
 assert.equal(summary.issues,pages.flatMap(page=>page.findings).filter(item=>item.weight>0 && ['fail','warning'].includes(item.status)).length);
 assert.equal(pages.find(page=>page.id===summary.lowestPageId).score,Math.min(...pages.map(page=>page.score)));
 p.pages[0].title='Atelier et réalisations sur mesure';
 const updated=api.readGeneratedSiteSeo(p);
 assert.notEqual(updated,first);
 assert.equal(updated.pages[0].h1[0],p.pages[0].title);
 const live=api.readGeneratedSiteSeo(p,{baseUrl:'https://atelier.example.fr/',indexable:true});
 assert.equal(live.pages[0].indexable,true);
 assert.equal(live.pages[0].canonicalUrl,'https://atelier.example.fr/');
 assert.equal(api.readGeneratedSiteSeo(p,{baseUrl:'https://atelier.example.fr/',indexable:false}).pages[0].indexable,false);
 p.pages[1].sections.forEach(section=>{section.body='Merci.';section.items=[];});
 assert.equal(api.generatedSiteSeoSummary(p).score,null,'insufficient evidence is never averaged as a confirmed site grade');
});

test('a browser without Intl.Segmenter can suggest a complete sentence from a long section',()=>{
 const descriptor=Object.getOwnPropertyDescriptor(Intl,'Segmenter');
 Object.defineProperty(Intl,'Segmenter',{configurable:true,value:undefined});
 try {
  const {suggestGeneratedSeoListing:suggest}=load('lib/sites/generatedSeoCorrections.ts');
  const p=legacy({count:3}),page=p.pages[0];
  page.title='Repair and maintenance for wooden furniture';
  const sentence='Our workshop repairs and maintains your wooden chairs and tables with carefully selected replacement parts for each piece.';
  page.sections[0].body=sentence+' We also advise you on the most suitable finishes for your antique furniture.';
  const source=api.withGeneratedPageSeo(p,'home',{description:'Furniture'});
  const proposal=suggest(source,'home','description','description');
  assert.equal(proposal?.value,sentence);
  assert.ok(proposal.after>proposal.before);
 } finally {
  if(descriptor)Object.defineProperty(Intl,'Segmenter',descriptor);
  else Reflect.deleteProperty(Intl,'Segmenter');
 }
});

test('free suggestions reuse actual site text, show only measured gains and never save or change other pages',()=>{
 const {suggestGeneratedSeoListing:suggest}=load('lib/sites/generatedSeoCorrections.ts');
 const p=legacy({count:3}),page=p.pages[0];
 page.title='Réparation des meubles en bois';
 page.sections[0].body='Notre atelier assure la réparation des meubles en bois. Nous remplaçons les pièces usées et adaptons les finitions à chaque meuble.';
 const source=api.withGeneratedPageSeo(p,'home',{title:'Réparation',description:'Mobilier'});
 const original=structuredClone(source);
 for(const field of ['title','description']){
  const proposal=suggest(source,'home',field,field);
  assert.ok(proposal,field);
  assert.equal(proposal.value,field==='title'?page.title:page.sections[0].body);
  assert.ok(proposal.after>proposal.before);
  const applied=api.withGeneratedPageSeo(source,'home',{[field]:proposal.value});
  const reviewed=api.auditGeneratedSiteSeo(applied).pages[0];
  assert.equal(proposal.after,reviewed.score);
  assert.equal(reviewed.findings.find(item=>item.code===field).status,'pass');
  assert.equal(suggest(applied,'home',field,field),null);
  assert.deepEqual(applied.pages,source.pages);
  assert.deepEqual(applied.seo.pages.slice(1),source.seo.pages.slice(1));
 }
 assert.deepEqual(source,original);
 const unsuitable=api.withGeneratedPageSeo(legacy({count:3}),'home',{description:'À revoir'});
 assert.equal(suggest(unsuitable,'home','description','description'),null,'copying another page’s description is not a fix');
});

test('rendered heading and ALT evidence targets the affected section or asset, leaving generic photo names out of AI prompts',()=>{
 const {pageImageDescriptions}=load('lib/sites/generatedSeoCorrections.ts');
 const p=legacy({media:true});
 p.pages[0].sections[1].title='Votre titre ici';
 p.pages[0].sections[2].cta.label='En savoir plus';
 p.visuals.gallery[0].alt='IMG_1234.jpg';
 const inspect=()=>api.auditGeneratedSiteSeo(p).pages[0].findings;
 let findings=inspect();
 const heading=findings.find(item=>item.code==='headingOrder');
 assert.equal(heading.status,'warning');
 assert.equal(heading.target,'headings');
 assert.equal(heading.sectionIndex,1);
 assert.deepEqual(heading.examples,['Votre titre ici']);
 const photo=findings.find(item=>item.code==='imageAlt');
 assert.equal(photo.status,'warning');assert.equal(photo.imageId,p.visuals.gallery[0].id);
 assert.ok(!pageImageDescriptions(p,'home').some(([id])=>id===photo.imageId));
 assert.equal(findings.find(item=>item.code==='linkText').sectionIndex,2);
 assert.equal(findings.find(item=>item.code==='paragraphDuplication').sectionIndex,2);
 p.pages[0].sections[1].title=p.pages[0].sections[0].title+' !';
 findings=inspect();
 assert.equal(findings.find(item=>item.code==='headingOrder').status,'warning');
 const empty=api.auditGeneratedSiteSeo(legacy()).pages[0].findings.find(item=>item.code==='imageAlt');
 assert.deepEqual([empty.weight,empty.status],[0,'unknown']);
});

test('contradictory activity in a rendered section cannot be solved by copying it into prose or using a placeholder',()=>{
 const {applyGeneratedSeoCorrection:apply,seoCorrectionSpec:spec}=load('lib/sites/generatedSeoCorrections.ts');
 const p=legacy({count:3}),page=p.pages[0];
 page.title='Votre entreprise de plomberie à Nantes';
 page.sections[1].title='Pourquoi choisir votre jardinier pour entretenir votre jardin ?';
 page.sections[1].body='Notre plombier intervient sur les canalisations, les robinets et la tuyauterie de votre maison à Nantes.';
 const source=api.withGeneratedPageSeo(p,'home',{title:'Plombier à Nantes pour votre maison'});
 const before=api.auditGeneratedSiteSeo(source).pages[0];
 assert.equal(before.findings.find(item=>item.code==='headingOrder').sectionIndex,1);
 const headings=spec(source,'home','headings').current,paragraphs=spec(source,'home','content').current;
 const change=(field,values)=>apply(source,'home',{field,values});
 assert.equal(change('content',paragraphs.map((value,i)=>i===1?value+' Le jardinier intervient aussi.':value)),null);
 const replace=title=>change('headings',headings.map(value=>value===page.sections[1].title?title:value));
 assert.equal(replace('Nos prestations'),null);
 const repaired=replace('Pourquoi choisir votre plombier à Nantes ?');
 assert.ok(repaired);
 const after=api.auditGeneratedSiteSeo(repaired).pages[0];
 assert.ok(after.score>before.score);assert.equal(after.findings.find(item=>item.code==='headingOrder').status,'pass');
 assert.deepEqual(repaired.pages[0].sections.map(item=>item.body),paragraphs);
});

test('the AI contract follows effective metadata, protects facts and freezes historical fallback descriptions when editing prose',()=>{
 const {applyGeneratedSeoCorrection:apply,seoCorrectionSpec:spec}=load('lib/sites/generatedSeoCorrections.ts');
 const p=legacy({count:3});
 p.pages[0].sections[0].body='Le premier rendez-vous dure 45 minutes. Ensemble, nous examinons les plans et les finitions proposées.';
 const listing=staticSiteMetadata(p,'home');
 assert.deepEqual(spec(p,'home','description').current,[listing.description]);
 assert.deepEqual(spec(p,'home','title').avoid,p.pages.slice(1).map(item=>staticSiteMetadata(p,item.id).title));
 const values=spec(p,'home','content').current;
 assert.equal(apply(p,'home',{field:'content',values:values.map(item=>item.replace('45','25'))}),null);
 assert.equal(apply(p,'home',{field:'content',values,pageId:'contact'}),null);
 const updated=apply(p,'home',{field:'content',values:values.map(item=>item.replace('Ensemble','Avec vous'))});
 assert.ok(updated);assert.deepEqual(staticSiteMetadata(updated,'home'),listing);
 assert.deepEqual(updated.pages.slice(1),p.pages.slice(1));
 const current=native(),hero=current.pages[0].sections.find(section=>section.type==='hero');
 assert.ok(hero);hero.presentation={heroHeading:'Un titre principal spécifique pour notre atelier'};
 const visible=spec(current,'home','headings');
 assert.equal(visible.current[0],hero.presentation.heroHeading);
 assert.ok(!visible.indices.includes(current.pages[0].sections.indexOf(hero)),'a paragraph above H1 must not be rewritten as a heading');
 assert.ok(visible.indices.length>0);
 const repeatedIndex=visible.indices[0];
 hero.title=current.pages[0].sections[repeatedIndex].title;
 const repeated=spec(current,'home','headings');
 assert.deepEqual(repeated.indices,visible.indices,'a hero kicker identical to a later H2 must stay out of the selected fields');
 assert.ok(repeated.guidance.includes(visible.indices.map(index=>index+1).join(', ')));
 const change=apply(current,'home',{field:'headings',values:repeated.current.map((value,index)=>index===1?'Les créations proposées par notre atelier':value)});
 assert.equal(change.pages[0].sections[repeatedIndex].title,'Les créations proposées par notre atelier');
 assert.equal(change.pages[0].sections.find(section=>section.type==='hero').title,hero.title);
});
