import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, unlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, request } from 'node:http';
import { compositionProject } from './composition-renderer.fixture.mjs';
import { ACCOUNT, SITE, PUB, modules } from './static-renderer.fixture.mjs';

test('public availability hashes the served split styles of a signed edition and rejects a missing or corrupted font sheet', async t => {
  const load=modules(), recipe=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
  const example=compositionProject('editorial',true);
  example.pages=recipe.pages.map(page=>example.pages.find(item=>item.id===page.id));
  example.artDirection.sections=recipe.pages.map(page=>example.artDirection.sections.find(item=>item.pageId===page.id));
  Object.assign(example,{creationProgram:{version:2,id:recipe.id},designIdentity:'luxury',designSystem:'luxe-4'});
  const project=load('lib/sites/generatedProject.ts').parseGeneratedSite(example);
  assert.equal(project.designSystem,'luxe-4');
  const baseUrl='https://s-native-001.inrcy.fr/direct/sites/'+SITE+'/current/';
  const bundle=load('lib/sites/siteStaticBundle.ts').buildStaticSiteBundle({project,baseUrl,indexable:false,siteId:SITE,publicationId:PUB,version:1});
  const manifest=JSON.parse(bundle.files.find(f=>f.path==='inrcy-manifest.json').content);
  const styles=['assets/site.css','assets/type-sans.css','assets/type-editorial.css'];
  assert.deepEqual(manifest.files.filter(f=>f.path.startsWith('assets/')).map(f=>f.path),styles);

  const root=await mkdtemp(path.join(tmpdir(),'inrcy-style-audit-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const urls=new Map(),reads=[];
  for(const file of bundle.files){
    const url=file.path.startsWith('assets/') ? new URL(file.path.slice(7),manifest.assetsBaseUrl)
      : new URL(file.path.replace(/(?:^|\/)index\.html$/u,match=>match.startsWith('/')?'/':''),baseUrl);
    urls.set(url.pathname,file.path);
    const disk=path.join(root,file.path);
    await mkdir(path.dirname(disk),{recursive:true});await writeFile(disk,file.content);
  }
  const server=createServer(async(req,res)=>{
    const file=urls.get(req.url);
    if(!file){res.writeHead(404).end();return;}
    reads.push(file);
    try {
      const body=await readFile(path.join(root,file));
      const type=file.endsWith('.css')?'text/css':file.endsWith('.json')?'application/json':file.endsWith('.html')?'text/html':file.endsWith('.xml')?'application/xml':'text/plain';
      res.writeHead(200,{'content-type':type+'; charset=utf-8'}).end(body);
    } catch {res.writeHead(404,{'content-type':'text/plain'}).end('Missing resource');}
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const port=server.address().port;
  const access={accountId:ACCOUNT,actorId:ACCOUNT,canManageInfrastructure:true};
  const site={id:SITE,account_id:ACCOUNT,actor_id:ACCOUNT,version:1,current_publication_id:PUB};
  const publication={id:PUB,site_id:SITE,account_id:ACCOUNT,actor_id:ACCOUNT,project,project_hash:manifest.projectHash,version:1,status:'applied',phase:'applied',manifest_hash:bundle.manifestHash,base_url:baseUrl,indexable:false,pages:bundle.pages};
  // Keep the production verifier, URL validation, MIME/UTF-8 transport and
  // availability wiring. Route only its HTTPS socket to this loopback origin.
  const runtime=modules({
    './creationAccess':{requireSiteCreationAccess:async()=>access,requireSiteCreationRecoveryAccess:async()=>access},
    './siteStaticStore':{staticHttpsUrl:u=>u.startsWith('https://'),readStaticState:async()=>({site,publication})},
    '@/lib/mailNetworkTarget':{resolveMailNetworkTarget:async hostname=>({hostname,address:'5.135.23.164',family:4})},
    'node:https':{request(options,callback){
      assert.equal(options.headers.Host,new URL(baseUrl).hostname);
      assert.equal(options.method,'GET');assert.equal(options.rejectUnauthorized,true);
      return request({hostname:'127.0.0.1',port,path:options.path,headers:options.headers,signal:options.signal},callback);
    }},
  });
  const verify=()=>runtime('lib/sites/siteStaticAvailability.ts').verifyStaticSiteAvailability(new Request('https://app.example.test/api/sites/direct/verify?publicationId='+PUB));
  const main=await readFile(path.join(root,styles[0]),'utf8');
  const imports=[...main.matchAll(/@import url\("\.\/([^"]+)"\);/gu)].map(match=>'assets/'+match[1]);
  assert.deepEqual(imports,styles.slice(1));
  assert.doesNotMatch(main,/@font-face/u);
  for(const file of imports){
    const bytes=await readFile(path.join(root,file)),expected=manifest.files.find(f=>f.path===file);
    assert.equal(bytes.length,expected.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),expected.sha256);
    const font=bytes.toString('utf8');
    assert.match(font,/@font-face/u);
    const payloads=[...font.matchAll(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/gu)];
    assert.ok(payloads.length>0,file);
    for(const [,encoded] of payloads)assert.equal(Buffer.from(encoded,'base64').toString('ascii',0,4),'wOF2');
  }
  assert.equal((await verify()).publicVerified,true);
  assert.deepEqual(reads.filter(f=>f.endsWith('.css')),styles);
  for(const file of imports){
    const disk=path.join(root,file),original=await readFile(disk);
    await unlink(disk);
    assert.equal((await verify()).publicVerified,false,file+' missing');
    const altered=Buffer.from(original);altered[altered.length-1]=altered.at(-1)===32?10:32;
    await writeFile(disk,altered);
    assert.equal((await verify()).publicVerified,false,file+' changed by one byte');
    await writeFile(disk,original);
    assert.equal((await verify()).publicVerified,true,file+' restored');
  }
});
