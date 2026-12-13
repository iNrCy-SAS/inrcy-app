import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

// Locally regenerate from france-geojson's two national "-avec-outre-mer" files and
// "communes-version-simplifiee.geojson". The published site needs neither files nor an API.
const [regionFile, departmentFile, communeFile, destination] = process.argv.slice(2);
if (!destination) throw Error('Expected region, department, commune GeoJSON paths, then output TypeScript path.');
const inputs = await Promise.all([regionFile,departmentFile,communeFile].map(f=>fs.readFile(f)));
const [regions,departments,communes] = inputs.map(bytes=>JSON.parse(bytes.toString('utf8')).features);
assert.equal(regions.length,18);
assert.equal(departments.length,101);
const key = s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/gu,'');
const communeNames = new Set(communes.map(f=>key(f.properties.nom)));

function simplify(ring, start, end) {
  const [x,y]=ring[start], [lastX,lastY]=ring[end];
  const dx=lastX-x, dy=lastY-y, length=dx*dx+dy*dy;
  let max=1.5*1.5, split=-1;
  for (let i=start+1;i<end;i++) {
    const [px,py]=ring[i];
    const fraction=length ? Math.min(1,Math.max(0,((px-x)*dx+(py-y)*dy)/length)) : 0;
    const squared=(px-x-fraction*dx)**2+(py-y-fraction*dy)**2;
    if (squared>max) { max=squared; split=i; }
  }
  if (split===-1) return [ring[start],ring[end]];
  return [...simplify(ring,start,split).slice(0,-1),...simplify(ring,split,end)];
}

function silhouette({type,coordinates}) {
  const rings = type==='MultiPolygon' ? coordinates.flat() : coordinates;
  const points=rings.flat();
  let west=Infinity,east=-Infinity,north=-Infinity,south=Infinity;
  for (const [lon,lat] of points) {
    west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);north=Math.max(north,lat);
  }
  const longitudeScale=Math.cos((north+south)*Math.PI/360);
  const width=(east-west)*longitudeScale, height=north-south;
  const scale=236/Math.max(width,height);
  const x=128-width*scale/2, y=128-height*scale/2;
  const paths=[];
  for (const source of rings) {
    const ring=source.map(([lon,lat])=>[x+(lon-west)*longitudeScale*scale,y+(north-lat)*scale]);
    const reduced=simplify(ring,0,ring.length-1).slice(0,-1).map(pair=>pair.map(Math.round).join(' '));
    if (new Set(reduced).size>=3) paths.push('M'+reduced.join(' ')+'Z');
  }
  assert.ok(paths.length);
  return paths.join('');
}

const rows=[];
for (const [kind,features] of [['region',regions],['department',departments]]) {
  for (const feature of features) {
    const {nom:name,code}=feature.properties;
    rows.push([kind,code,name,name!=='Paris'&&communeNames.has(key(name)),silhouette(feature.geometry)]);
  }
}
const hashes=inputs.map(b=>createHash('sha256').update(b).digest('hex'));
const doc='// Derived illustrations. IGN ADMIN EXPRESS COG 2018 and INSEE COG 2018, converted by Grégoire David (Licence Ouverte).\\n'
  +'// Source: https://github.com/gregoiredavid/france-geojson (regions/departements avec outre-mer, communes version simplifiee).\\n'
  +'// Source SHA-256, in that order: '+hashes.join(', ')+'. Rebuild with scripts/generate-site-france-contours.mjs.\\n';
await fs.writeFile(destination,doc.replaceAll('\\n','\n')+'export const siteFranceContours: readonly (readonly ["region" | "department", string, string, boolean, string])[] = [\n'+rows.map(row=>'  '+JSON.stringify(row)+',').join('\n')+'\n];\n');
