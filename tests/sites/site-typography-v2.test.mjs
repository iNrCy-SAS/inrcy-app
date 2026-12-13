import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {modules} from './static-renderer.fixture.mjs';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const REPO=process.env.INRCY_TEST_REPO?path.resolve(process.env.INRCY_TEST_REPO):ROOT;
const directory=path.join(REPO,'ops/sites-typography');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('reviewed typography rebuilds byte-identically from complete local OFL assets and rejects a tampered font or license',async()=>{
 const {buildWebsiteTypography}=await import(pathToFileURL(path.join(directory,'build-font-css.mjs')).href);
 const provenance=JSON.parse(await fs.readFile(path.join(directory,'sources.json'),'utf8'));
 const generated=await buildWebsiteTypography(directory);
 assert.equal(generated.size,6);
 for(const [name,source] of generated){
  const file=await fs.readFile(path.join(REPO,'lib/sites',name),'utf8');
  assert.equal(file.replaceAll('\r\n','\n'),source,name);
 }
 const {SITE_TYPOGRAPHY_FACES:faces,SITE_TYPOGRAPHY_NOTICE:notice,SITE_TYPOGRAPHY_V2_CSS:css}=modules()('lib/sites/siteTypographyV2Fonts.ts');
 const rules=faces.join('\n');
 assert.equal(faces.length,4);assert.match(notice,/^\/\*[\s\S]*\*\/$/u);assert.ok(faces.every(rule=>/^@font-face\{[^}]+\}$/u.test(rule)));
 assert.equal(css,notice+'\n'+rules+'\n');
 assert.equal(Buffer.byteLength(css),provenance.cssBytes);assert.equal(sha(css),provenance.cssSha256);
 assert.ok(Buffer.byteLength(css)<262144,'the embedded typography must fit the host per-file ceiling; combined renderer CSS still needs its own bound');
 assert.ok(Buffer.byteLength(css)<1048576,'fonts must not consume the whole bundle ceiling');
 assert.doesNotMatch(rules,/@import|https?:|url\(\s*["']?(?!data:)/iu);
 assert.equal((rules.match(/@font-face\{/gu)??[]).length,4);
 assert.deepEqual(provenance.records.map(row=>row.file).sort(),['cormorantgaramond-latin-ext.woff2','cormorantgaramond-latin.woff2','dmsans-latin-ext.woff2','dmsans-latin.woff2']);
 const embedded=[...rules.matchAll(/src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\)/gu)].map(row=>Buffer.from(row[1],'base64'));
 assert.equal(embedded.length,4);
 const sourceFiles=new Set(['sources.json']);
 for(const [index,row] of provenance.records.entries()){
  const font=await fs.readFile(path.join(directory,'assets',row.file));
  assert.equal(font.subarray(0,4).toString(),'wOF2');assert.equal(font.length,row.bytes);assert.equal(sha(font),row.sha256);assert.deepEqual(embedded[index],font);
  const origin=new URL(row.url),stylesheet=new URL(row.cssUrl),licenseUrl=new URL(row.oflUrl);
  assert.equal(origin.protocol,'https:');assert.equal(origin.host,'fonts.gstatic.com');assert.ok(origin.pathname.endsWith('.woff2'));
  assert.equal(stylesheet.protocol,'https:');assert.equal(stylesheet.host,'fonts.googleapis.com');assert.equal(stylesheet.pathname,'/css2');
  const slug=row.family==='DM Sans'?'dmsans':'cormorantgaramond',licenseFile=slug+'-OFL.txt';
  assert.equal(licenseUrl.href,`https://raw.githubusercontent.com/google/fonts/main/ofl/${slug}/OFL.txt`);
  const license=await fs.readFile(path.join(directory,'assets',licenseFile),'utf8'),lf=license.replaceAll('\r\n','\n');
  assert.equal(sha(lf),row.oflLfSha256);
  const original=row.oflSourceLineEnding==='CRLF'?lf.replaceAll('\n','\r\n'):lf;
  assert.equal(sha(original),row.oflSha256);assert.match(original,/SIL OPEN FONT LICENSE Version 1\.1/u);
  assert.ok(notice.includes(original),'the entire downloaded notice and license must reach the immutable stylesheet');
  sourceFiles.add('assets/'+row.file);sourceFiles.add('assets/'+licenseFile);
 }
 const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'inrcy-typography-test-'));
 try{
  await fs.mkdir(path.join(temporary,'assets'));
  for(const file of sourceFiles)await fs.copyFile(path.join(directory,file),path.join(temporary,file));
  const licenseFiles=[...sourceFiles].filter(file=>file.endsWith('-OFL.txt'));
  for(const newline of ['\n','\r\n']){
   for(const file of licenseFiles){
    const text=await fs.readFile(path.join(directory,file),'utf8');
    await fs.writeFile(path.join(temporary,file),text.replaceAll('\r\n','\n').replaceAll('\n',newline));
   }
   assert.deepEqual(await buildWebsiteTypography(temporary),generated);
  }
  const altered=path.join(temporary,'assets',provenance.records[0].file),original=await fs.readFile(altered),changed=Buffer.from(original);changed[changed.length-1]^=1;await fs.writeFile(altered,changed);
  // Keep the real provenance/hash/byte-count metadata unchanged. Only the source binary is corrupt.
  await assert.rejects(buildWebsiteTypography(temporary),/TYPOGRAPHY_FONT_HASH/u);
  await fs.writeFile(altered,original);
  for(const file of licenseFiles){
   const license=path.join(temporary,file),text=await fs.readFile(license,'utf8');
   await fs.writeFile(license,text.replace('Copyright','CopyrighT')); // Keep length and the license heading intact.
   await assert.rejects(buildWebsiteTypography(temporary),/TYPOGRAPHY_LICENSE/u);
   await fs.writeFile(license,text);
  }
  const forged=structuredClone(provenance);forged.records[0].oflSha256='0'.repeat(64);
  await fs.writeFile(path.join(temporary,'sources.json'),JSON.stringify(forged));
  await assert.rejects(buildWebsiteTypography(temporary),/TYPOGRAPHY_LICENSE/u);
 }finally{
  const resolved=await fs.realpath(temporary),parent=await fs.realpath(os.tmpdir());
  assert.equal(path.dirname(resolved),parent);assert.ok(path.basename(resolved).startsWith('inrcy-typography-test-'));assert.equal((await fs.lstat(temporary)).isSymbolicLink(),false);
  await fs.rm(temporary,{recursive:true,force:true});
 }
});
