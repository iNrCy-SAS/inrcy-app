import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { modules, ACCOUNT, OTHER } from './import-ai.fixture.mjs';
import { action } from './page-selection.fixture.mjs';

const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const photo = (n, title, width = 1600, height = 900) => ({
  id: uuid(n), title, tags: [], width, height, original_file_name: title + '.jpeg', content_hash_sha256: String(n),
});
const load = modules();
const { shortlistSitePhotos, siteCollectionPhotoBrief } = load('lib/sites/sitePhotoDirection.ts');

test('the library shortlist opens wide, removes duplicate bytes and favors different subjects and formats', () => {
  const rows = [photo(1,'Outils atelier',800,1200),photo(2,'Atelier bois 01'),photo(3,'Atelier bois 02'),
    {...photo(4,'Projet renommé'),content_hash_sha256:'2'},photo(5,'Portrait décoratrice',700,700)];
  const items = shortlistSitePhotos(rows,3);
  assert.equal(items[0].id,uuid(2));
  assert.ok(items.some(item=>item.id===uuid(5)));
  assert.ok(!items.some(item=>[uuid(3),uuid(4)].includes(item.id)));
  assert.deepEqual(shortlistSitePhotos(rows,3),items);
  assert.equal(shortlistSitePhotos([photo(2,'Atelier bois 01'),photo(3,'Atelier bois 02')],8).length,1);
  assert.deepEqual(shortlistSitePhotos([],8),[]);
});

test('the actual suggestions read stays in the account, limits originals, rechecks identity and only returns previews', async () => {
  const calls = [], row = photo(1,'Atelier');
  const query = { async limit(n) { calls.push(['limit',n]); return {data:[row],error:null}; } };
  for (const method of ['select','eq','in','gt','lte','order']) query[method]=(...args)=>{calls.push([method,...args]);return query;};
  let accessCount=0, change=false;
  const service=modules({
    './creationAccess':{requireSiteCreationAccess:async()=>({accountId:change&&++accessCount===2?OTHER:ACCOUNT,actorId:ACCOUNT})},
    '@/lib/supabaseAdmin':{supabaseAdmin:{from(name){assert.equal(name,'pro_media_library');return query;}}},
    '@/lib/mediaLibraryContentUrl':{buildMediaLibraryContentUrl:id=>'/private-preview/'+id},
    './siteImages':{SiteImageError:Error},'./siteVideos':{},'@/lib/rateLimit':{},
  })('lib/sites/siteMedia.ts');
  const request = new Request('https://app.example.test/api/sites/media?selection=photos&accountId='+OTHER);
  const result=await service.listSiteMedia(request);
  assert.equal(result.accountId,ACCOUNT);
  assert.deepEqual(result.items[0],{id:row.id,kind:'image',title:'Atelier',width:1600,height:900,previewUrl:'/private-preview/'+row.id});
  for(const [key,value] of [['user_id',ACCOUNT],['is_active',true],['media_type','image'],['bucket_name','inrcy-pro-media']]){
    assert.ok(calls.some(args=>args[0]==='eq'&&args[1]===key&&args[2]===value));
  }
  assert.ok(calls.some(args=>args[0]==='limit'&&args[1]===80));
  assert.ok(!calls.find(args=>args[0]==='in'&&args[1]==='source')[2].includes('site_asset'));
  change=true; await assert.rejects(service.listSiteMedia(request),error=>error.code==='SITE_ACCOUNT_CHANGED');
});

test('creating a site never fetches or attaches suggested library assets and respects the explicit selection', async () => {
  const drafts=load('app/dashboard/sites/siteQuickCreateDraft.ts'), client=load('app/dashboard/sites/siteCreateMediaClient.ts');
  const image={id:uuid(1),alt:'Matière choisie',width:1600,height:900,source:'upload',url:'https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/'+ACCOUNT+'/site-assets/'+uuid(1)+'.webp'};
  for(const images of [[],[image]]){
    const initial=drafts.emptySiteQuickDraft(ACCOUNT),draftRef={current:{...initial,media:{...initial.media,images}}},pending=[],stop=Error('end at creation-plan');
    const scope={draftRef,pendingGeneration:()=>false,setConstructionRevision(){},
      run:task=>{const promise=task(AbortSignal.timeout(1000),()=>true);pending.push(promise);return promise.catch(()=>{});},setPhase(){},setStage(){},accountId:ACCOUNT,
      selectSiteCreateMedia:()=>assert.fail('automatic selection'),requestSiteJson:async(url)=>{assert.equal(url,'/api/sites/creation-plan');throw stop;}};
    action('generate',scope)([photo(2,'Arbitrary library photo')]);
    await assert.rejects(pending[0],error=>error===stop);
    assert.deepEqual(draftRef.current.media.images,images);
    const policy=client.siteCreationMediaPolicy(4,draftRef.current.media);assert.equal(policy.maxGeneratedImages,14-images.length);assert.equal(policy.placement,'manual');
    assert.deepEqual(drafts.parseSiteQuickDraft(draftRef.current,ACCOUNT).media.images,images);
  }
  const previous=drafts.emptySiteQuickDraft(ACCOUNT);delete previous.manualMedia;previous.media.images=[image];
  previous.imagePolicy=client.siteCreationMediaPolicy(4,previous.media);delete previous.imagePolicy.placement;
  const restored=drafts.parseSiteQuickDraft(previous,ACCOUNT);assert.deepEqual(restored.media.images,[]);assert.deepEqual(restored.reviewPhotos,[image]);assert.equal(restored.imagePolicy,null);
  assert.deepEqual(drafts.parseSiteQuickDraft(restored,ACCOUNT).reviewPhotos,[image]);
  assert.equal(drafts.parseSiteQuickDraft({...restored,reviewPhotos:[{...image,url:image.url.replace(ACCOUNT,OTHER)}]},ACCOUNT),null);
});

test('eight photographs use eight distinct shot types and section-specific subjects with stable retries', () => {
  const section=n=>({type:n?'services':'hero',title:'Bloc '+n,body:'Description de '+n,items:['Objet '+n],cta:null});
  const project={title:'Atelier',pages:[0,1,2].map(n=>({title:'Page '+n,sections:[0,1,2,3].map(section)}))};
  const briefs=Array.from({length:8},(_,index)=>siteCollectionPhotoBrief(project,index,10));
  assert.equal(new Set(briefs.map(brief=>brief.description.split(' — ').at(-1))).size,8);
  assert.match(briefs[1].direction,/Bloc 1.+Objet 1/u);
  assert.deepEqual(briefs[5],siteCollectionPhotoBrief(project,5,10));
  assert.equal(createHash('sha256').update(JSON.stringify(Array.from({length:10},(_,i)=>siteCollectionPhotoBrief(project,i,10)))).digest('hex'),
    '609e4c360148a7e5ac45e036481c77982905c6d6a3ba5546dddd6afba0ca3380');
});

test('three-page craft and eight-page software programs photograph their actual subjects in the published slot order', () => {
  const {siteCreationProgram,siteProgramPhotoSlots}=load('lib/sites/siteCreationPrograms.ts');
  for(const [size,title,body,expected,irrelevant] of [
    [3,'Menuiserie','Assemblages en chêne massif',/matière|outil|pièces|texture|travail/iu,/logiciel|interface|cartes vierges/iu],
    [8,'Logiciel de publication','Retouche et programmation des visuels',/logiciel|support|usage|service|contexte/iu,/assemblage|outil et matière/iu],
    [6,'Conseil en stratégie','Audit et préparation des décisions',/échange|pistes|rencontre|priorités|classement/iu,/assemblage|interface/iu],
  ]){
    const program=siteCreationProgram(size),target=size*4-2;
    const project={title,tagline:body,language:'fr',creationProgram:{version:1,id:program.id},pages:program.pages.map(page=>({
      id:page.id,title:title+' '+page.id,sections:[{type:'story',title,body,items:[body]}],
    }))};
    const slots=siteProgramPhotoSlots(program,target);
    const briefs=slots.map((slot,i)=>siteCollectionPhotoBrief(project,i,target));
    for (const [i,brief] of briefs.entries()) {
      assert.match(brief.direction,expected); assert.doesNotMatch(brief.direction,irrelevant);
      assert.ok(brief.direction.includes(project.pages.find(page=>page.id===slots[i].page.id).title));
      assert.ok(brief.direction.includes(body)); assert.ok(brief.direction.length<=400);
      if(size===8)assert.match(brief.direction,/Aucune interface reconstituée/u);
    }
    assert.equal(new Set(briefs.map(brief=>brief.direction)).size,target);
    assert.ok(briefs[0].direction.includes(program.pages[0].framing));
    assert.deepEqual(briefs,slots.map((_,i)=>siteCollectionPhotoBrief(project,i,target)));
    const lights=['luxury','dynamic','authentic'].map(designIdentity=>siteCollectionPhotoBrief({...project,designIdentity},0,target));
    assert.equal(new Set(lights.map(brief=>brief.direction)).size,3);
    assert.ok(lights.every(brief=>brief.description===briefs[0].description && brief.direction.includes(body)));
  }
});

test('photo suppression, replacement and swap preserve or update explicit block references correctly', () => {
  const {removeSiteImage,replaceSiteImage,promoteSiteGalleryImage}=load('app/dashboard/sites/siteImagesClient.ts');
  const p={pages:[{sections:[{presentation:{imageIds:['a','b'],background:'#fff'}},{title:'Unchanged'}]}],
    visuals:{hero:{id:'a'},gallery:[{id:'b'},{id:'c'}],logo:{id:'logo'}}};
  const swapped=promoteSiteGalleryImage(p,'b');assert.deepEqual(swapped.pages,p.pages);assert.deepEqual(swapped.visuals.gallery.map(item=>item.id),['a','c']);
  const replaced=replaceSiteImage(p,{id:'b'},'hero');assert.deepEqual(replaced.pages[0].sections[0].presentation.imageIds,['b']);
  const removed=removeSiteImage(replaced,'b');assert.deepEqual(removed.pages[0].sections[0].presentation,{imageIds:[],background:'#fff'});
  assert.deepEqual(removed.pages[0].sections[1],p.pages[0].sections[1]);assert.deepEqual(removed.visuals.logo,p.visuals.logo);
});
