import {readFileSync} from 'node:fs';
import {createHash, createHmac} from 'node:crypto';
import {ACCOUNT} from './import-ai.fixture.mjs';

const original = JSON.parse(readFileSync(new URL('./published-site-historical.fixture.json', import.meta.url), 'utf8'));
const testKey = 'local-test-only-import-provenance-secret';
const digest = value => createHash('sha256').update(value).digest('hex');

/** Reconstruct the persisted V1 test shape independently of production; no input file or conversion. */
export function historicalTestSource(project, secret = testKey, accountId = ACCOUNT) {
 const facts={title:project.title,tagline:project.tagline,language:project.language,
  pages:project.pages.map(p=>({id:p.id,title:p.title,sections:p.sections.map(s=>({title:s.title,body:s.body,items:[...s.items]}))})),
  contact:{...project.contact}};
 const sourceHash=digest('an approved historical public source'),approvedAt='2026-12-11T00:00:00.000Z',factsHash=digest(JSON.stringify(facts));
 const signature=createHmac('sha256',secret).update(JSON.stringify(['inrcy-approved-site-import:v1',accountId,sourceHash,project.id,approvedAt,factsHash])).digest('hex');
 return {...project,importSource:{version:1,accountId,sourceHash,projectId:project.id,approvedAt,facts,factsHash,signature}};
}
export function publishedLegacyProject() { return historicalTestSource(structuredClone(original)); }
