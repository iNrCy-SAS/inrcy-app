import test from 'node:test';import assert from 'node:assert/strict';
import {modules,ACCOUNT} from './static-renderer.fixture.mjs';
const profile={logo_path:ACCOUNT+'/logo.png',logo_url:null};
function reader({row=profile,kit={logo:Buffer.from('unit-logo-bytes'),colors:['#FF0000','#880000','#FFFFFF'],sourceColors:['#FF0000','#880000','#FFFFFF'],hasOfficialPalette:true},error=null}={}){
 const calls=[],database={from(table){assert.equal(table,'profiles');return{select(columns){assert.equal(columns,'logo_path,logo_url');return this;},eq(key,value){assert.equal(key,'user_id');assert.equal(value,ACCOUNT);return this;},abortSignal(signal){assert.ok(signal instanceof AbortSignal);return this;},async maybeSingle(){return{data:row,error};}};}};
 const load=modules({'@/lib/supabaseAdmin':{supabaseAdmin:database},'@/lib/aiMediaBrandKit':{loadAiMediaBrandKit:async input=>{calls.push(input);return kit;}}})('lib/sites/siteBrandIdentity.ts').loadSiteBrandIdentity;
 return{load,calls};
}
test('current owned logo colors are supplied without binary, URL, fallback application palette or cached profile',async()=>{
 const real=reader(),value=await real.load(ACCOUNT);assert.deepEqual(value.colors,['#FF0000','#880000','#FFFFFF']);assert.equal(value.hasLogo,true);assert.match(value.logoVersion,/^[a-f0-9]{64}$/u);assert.equal(real.calls[0].requireFreshLogo,true);assert.deepEqual(Object.keys(value).sort(),['colors','hasLogo','logoVersion','version']);
 const noPalette=reader({kit:{logo:Buffer.from('monochrome logo'),colors:['#24b8ec','#8b5cf6','#f05a9d'],hasOfficialPalette:false}});assert.deepEqual((await noPalette.load(ACCOUNT)).colors,[]);
 const absent=reader({row:{logo_path:null,logo_url:null}});assert.deepEqual(await absent.load(ACCOUNT),{version:1,colors:[],logoVersion:null,hasLogo:false});assert.equal(absent.calls.length,0);
});
test('foreign ownership, unreadable current logos, database failures and an abort cannot silently become an invented brand',async()=>{
 for(const args of[{row:{logo_path:'90000000-0000-4000-8000-000000000009/logo.png'}},{row:{logo_path:ACCOUNT+'/../other.png'}},{kit:{logo:null,colors:[],hasOfficialPalette:false}},{error:{message:'private detail'}}])await assert.rejects(reader(args).load(ACCOUNT),/SITE_BRAND_IDENTITY_UNAVAILABLE/u);
 const aborted=new AbortController();aborted.abort();await assert.rejects(reader().load(ACCOUNT,aborted.signal));
 await assert.rejects(reader().load('invalid'),/SITE_BRAND_IDENTITY_UNAVAILABLE/u);
});

test('a real one-color logo keeps complementary media shades but Sites receives only its sampled brand color',async()=>{
 const {require}=await import('./static-renderer.fixture.mjs');const sharp=require('sharp');
 const logo=await sharp({create:{width:80,height:80,channels:4,background:{r:204,g:0,b:0,alpha:1}}}).png().toBuffer();
 const database={from(){return{select(){return this;},eq(){return this;},abortSignal(){return this;},async maybeSingle(){return{data:profile,error:null};}};},storage:{from(){return{async download(){return{data:new Blob([logo]),error:null};}};}}};
 const load=modules({'@/lib/supabaseAdmin':{supabaseAdmin:database},'@/lib/safeStorageSignedUrl':{createSafeStorageSignedUrl:async()=>null}});
 const kit=await load('lib/aiMediaBrandKit.ts').loadAiMediaBrandKit({accountId:ACCOUNT,profile:null,requireFreshLogo:true});
 assert.deepEqual(kit.sourceColors,['#cc0000']);assert.equal(kit.colors.length,3);assert.ok(kit.colors.includes('#930000'),'existing media palette retains its complementary shade');
 const identity=await load('lib/sites/siteBrandIdentity.ts').loadSiteBrandIdentity(ACCOUNT);
 assert.deepEqual(identity.colors,['#cc0000']);assert.ok(!identity.colors.includes('#930000'));assert.equal(identity.hasLogo,true);
});
