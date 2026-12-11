import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const directory=path.dirname(fileURLToPath(import.meta.url));
const sha=value=>createHash('sha256').update(value).digest('hex');
const profiles={
 'DM Sans':{slug:'dmsans',alias:'iNrCy Site Sans',weights:'400 800'},
 'Cormorant Garamond':{slug:'cormorantgaramond',alias:'iNrCy Site Editorial',weights:'400 700'}
};
/** Local, deterministic rebuild. No network, runtime filesystem dependency or external font request. */
export async function buildWebsiteTypography(base=directory){
 const provenance=JSON.parse(await fs.readFile(path.join(base,'sources.json'),'utf8'));
 if(provenance.profile!=='self-contained-website-typography-v2'||provenance.records.length!==4)throw Error('TYPOGRAPHY_PROFILE');
 const faces=[],licenses=[],seen=new Set();
 for(const row of provenance.records){
  const profile=profiles[row.family];
  if(!profile||row.alias!==profile.alias||row.weights!==profile.weights||!['latin','latin-ext'].includes(row.subset)
    ||row.file!==profile.slug+'-'+row.subset+'.woff2'||seen.has(row.file)
    ||!/^U\+[A-Fa-f0-9?, -]+(?:,\s*U\+[A-Fa-f0-9?, -]+)*$/u.test(row.unicodeRange))throw Error('TYPOGRAPHY_SOURCE');
  seen.add(row.file);
  const font=await fs.readFile(path.join(base,'assets',row.file));
  if(font.length!==row.bytes||font.length>131072||font.subarray(0,4).toString()!=='wOF2'||sha(font)!==row.sha256)throw Error('TYPOGRAPHY_FONT_HASH');
  const license=await fs.readFile(path.join(base,'assets',profile.slug+'-OFL.txt'),'utf8');
  const canonical=license.replaceAll('\r\n','\n');
  if(sha(canonical)!==row.oflLfSha256||!canonical.includes('SIL OPEN FONT LICENSE Version 1.1')
    ||!['LF','CRLF'].includes(row.oflSourceLineEnding))throw Error('TYPOGRAPHY_LICENSE');
  // The published stylesheet contains each complete notice in its original download format.
  const original=row.oflSourceLineEnding==='CRLF'?canonical.replaceAll('\n','\r\n'):canonical;
  if(sha(original)!==row.oflSha256)throw Error('TYPOGRAPHY_LICENSE');
  if(!licenses.some(item=>item.family===row.family))licenses.push({family:row.family,text:original});
  faces.push(`@font-face{font-family:"${profile.alias}";font-style:normal;font-weight:${profile.weights};font-display:swap;src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2");unicode-range:${row.unicodeRange}}`);
 }
 const css='/* Locally embedded OFL fonts. No request to Google or another third party at runtime.\n'+licenses.map(item=>item.text).join('\n\n')+'\n*/\n'+faces.join('\n')+'\n';
 if(Buffer.byteLength(css)>210000||sha(css)!==provenance.cssSha256)throw Error('TYPOGRAPHY_CSS_HASH');
 return '/** Generated from reviewed OFL WOFF2 assets. Rebuild source: ops/sites-typography/build-font-css.mjs. */\nexport const SITE_TYPOGRAPHY_V2_CSS = '+JSON.stringify(css)+';\n';
}
async function main(){
 const target=path.resolve(directory,'../../lib/sites/siteTypographyV2Fonts.ts');
 const expected=await buildWebsiteTypography();
 if(process.argv.slice(2).join(' ')==='--write')await fs.writeFile(target,expected);
 else if(process.argv.length!==2&&process.argv.slice(2).join(' ')!=='--check')throw Error('TYPOGRAPHY_ARGUMENTS');
 if(await fs.readFile(target,'utf8')!==expected)throw Error('TYPOGRAPHY_GENERATED_OUTDATED');
 console.log(JSON.stringify({typography:'current',families:2,subsets:4,runtimeExternalRequests:0,generatedBytes:Buffer.byteLength(expected)}));
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)await main();
