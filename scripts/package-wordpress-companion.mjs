import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { zipSync } from 'fflate';
import ts from 'typescript';

const name='inrcy-site-companion';
const root=new URL('../ops/wordpress-elementor/inrcy-elementor/',import.meta.url);
const template=new URL('../lib/sites/wordpressDesign.ts',import.meta.url);
const source = ts.transpileModule(readFileSync(template,'utf8').replaceAll('\r\n','\n'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const config={};
new Function('exports','require',source)(config,createRequire(template));
if (typeof config.builderCss !== 'string' || !config.builderCss.trim()) throw Error('Missing WordPress builder styles');
const generated=JSON.stringify({options:config.designOptions,css:config.themeCss,builderCss:config.builderCss},null,2)+'\n';
const files = ['inrcy-elementor.php','design.php','design.json','rank-math.php','native-seo.php','structure.php','spacing.php','appearance.php','page-trash.php','readme.txt'];
const zipPath=new URL('../public/sites/inrcy-elementor.zip',import.meta.url);
const check=process.argv.includes('--check');
const jsonPath=new URL('design.json',root);
if (check) {
  if (readFileSync(jsonPath,'utf8').replaceAll('\r\n','\n')!==generated) throw Error('Outdated WordPress design template');
} else writeFileSync(jsonPath,generated);
const zip=zipSync(Object.fromEntries(files.map(file => [name+'/'+(file==='inrcy-elementor.php'?name+'.php':file), Buffer.from(readFileSync(new URL(file,root),'utf8').replaceAll('\r\n','\n'))])),{level:9,mtime:new Date(2026,0,1)});
if(check) {
  if(!readFileSync(zipPath).equals(zip)) throw Error('Outdated WordPress companion ZIP');
} else {
  mkdirSync(new URL('.',zipPath),{recursive:true});
  writeFileSync(zipPath,zip);
}
console.log(name,files.length,zip.length,'bytes');
