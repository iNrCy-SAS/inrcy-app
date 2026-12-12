/* Real shared router and plan builder; no model, database or service stubs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './import-ai.fixture.mjs';
const load=modules(),router=load('lib/sites/siteGenerationPipelineContracts.ts'),planning=load('lib/sites/sitePagePlanning.ts');
function appearance(instruction){assert.deepEqual(router.resolveSiteRefinementStages(instruction),{scope:'design',stages:['direction'],recompose:false},instruction);assert.equal(router.siteRefinementModeConflicts(instruction,'design'),false,instruction);assert.equal(router.siteRefinementModeConflicts(instruction,'auto'),false,instruction);assert.equal(router.siteRefinementModeConflicts(instruction,'text'),true,instruction);}

test('French text colour refers to appearance and never requests writing or a false Design422',()=>{
 for(const instruction of ['Change la couleur du texte','Change la couleur de texte','Change les couleurs des textes','Modifie la couleur du titre','Mets le texte en noir'])appearance(instruction);
});
test('French plural colours alone choose one direction stage',()=>{
 for(const instruction of ['Change les couleurs','Change la couleur','Adapte les couleurs de la palette'])appearance(instruction);
});
test('a visual request can preserve an entire asset list and still specify a carousel or a colour field',()=>{
 for(const instruction of [
  'Conserve exactement les textes, les coordonnées, le logo et les 30 photos. Renforce le rythme de la page Accueil : compose le bloc « Trois outils au cœur de la plateforme » en carrousel photo natif, avec une vraie respiration et un aplat orange affirmé. Garde la toile blanche, le contraste lisible et la navigation des huit pages.',
  'Sur la page Accueil, transforme le bloc « Trois outils au cœur de la plateforme » en carrousel de galerie photo natif. Donne à ce bloc un aplat orange affirmé et davantage de respiration.',
  'Applique un aplat orange sur la page Accueil.',
  'Conserve exactement les textes, les coordonnées, les 30 photos et les titres. Utilise un carrousel.',
 ]) appearance(instruction);
});
test('editing the word for an artwork or its caption remains editorial',()=>{
 for(const instruction of [
  'Remplace le mot carrousel par galerie.',
  'Change le mot galerie en carrousel.',
  'Remplace le terme « en carrousel » par « avec un aplat ».',
  'Changez le terme « aplat » en « fond ».',
  'Réécris la légende du carrousel.',
 ]) {
  assert.deepEqual(router.resolveSiteRefinementStages(instruction),{scope:'text',stages:['writing'],recompose:false},instruction);
  assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true,instruction);
  assert.equal(router.siteRefinementModeConflicts(instruction,'text'),false,instruction);
 }
});
test('an active edit following an exact preservation clause still contributes its stage',()=>{
 for(const [instruction,expected] of [
  ['Conserve exactement les textes, compose ce bloc en carrousel puis réécris son titre.', ['direction','writing']],
  ['Conserve exactement les textes tout en améliorant le référencement. Crée un aplat orange.', ['direction','seo']],
  ['Remplace le mot carrousel par galerie et utilise un aplat orange.', ['direction','writing']],
  ['Conserve exactement les textes et remplace le mot « photo » par « galerie ». Compose un bloc en carrousel.', ['direction','writing']],
 ]) {
  assert.deepEqual(router.resolveSiteRefinementStages(instruction).stages,expected,instruction);
  assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true,instruction);
 }
});
test('English text color/colour singular and plural are appearance',()=>{
 for(const instruction of ['Change the text color','Change text colors','Change the text colour','Change text colours','Change the color of the text','Change colours of text','Use black text','Change the heading color'])appearance(instruction);
});
test('typography font and text-size requests consume appearance nouns before writing detection',()=>{
 for(const instruction of ['Change la typographie du texte','Change la police des titres','Agrandis la taille du texte','Change the text font','Change text size','Change typography','Change the font and layout colours'])appearance(instruction);
});
test('real French colour plus editorial edits remain two-stage mixed recompositions',()=>{
 for(const instruction of ['Change les couleurs et réécris le texte','Change la couleur du texte et reformule le contenu','Modifie la typographie et corrige les phrases']){assert.deepEqual(router.resolveSiteRefinementStages(instruction),{scope:'mixed',stages:['direction','writing'],recompose:true},instruction);assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true,instruction);assert.equal(router.siteRefinementModeConflicts(instruction,'text'),true,instruction);}
});
test('real English appearance plus rewrite remains mixed',()=>{
 for(const instruction of ['Change text colours and rewrite the text','Change the font and fix grammar','Change colors and rewrite copy']){assert.deepEqual(router.resolveSiteRefinementStages(instruction).stages,['direction','writing'],instruction);assert.equal(router.resolveSiteRefinementStages(instruction).recompose,true);assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true);}
});
test('simple French and English preserve-text clauses do not open a writing stage',()=>{
 for(const instruction of ['Ne change pas le texte, seulement les couleurs','Ne réécris pas les textes et change les couleurs','Garde le texte tel quel, change les couleurs','Do not change the text, only colors',"Don't rewrite the text, change the font",'Change les couleurs sans modifier le texte','Change text colours without rewriting the copy'])appearance(instruction);
});
test('a genuine text-only request remains writing and conflicts with Design',()=>{
 for(const instruction of ['Réécris le texte','Reformule les textes','Rewrite this text','Fix grammar in the copy']){assert.deepEqual(router.resolveSiteRefinementStages(instruction),{scope:'text',stages:['writing'],recompose:false},instruction);assert.equal(router.siteRefinementModeConflicts(instruction,'text'),false);assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true);}
});
test('preserved lists do not add writing or SEO to an art-direction request',()=>{
 for(const instruction of [
  'Donne au site une direction plus contemporaine et adaptée à une plateforme numérique : typographie sans empattement, compositions aérées et cartes de prestations structurées. Conserve le fond blanc, la palette issue de mon logo, les huit pages et tous les textes.',
  'Change la typographie, conserve les textes et le SEO.',
  'Adapte la typographie en gardant les textes, les titres et les balises SEO.',
  'Ne change pas les textes ni le référencement. Change les couleurs.',
  'Modernise la typographie sans modifier les contenus et le SEO.',
  'Use sans-serif typography. Keep the white background, the palette from my logo, all eight pages and all of the copy.',
  'Change the font and preserve existing content and metadata.',
  'Don’t change the text or the SEO, only change the layout.',
  'Change the layout and leave the copy and SEO alone.',
 ]) appearance(instruction);
});
test('a later editorial or SEO request still conflicts with explicit Design',()=>{
 for(const [instruction,expected] of [
  ['Conserve le texte et le SEO, change les couleurs puis réécris le titre.', ['direction','writing']],
  ['Modifie la typographie, garde le texte, et reformule les phrases.', ['direction','writing']],
  ['Change la typographie sans modifier les textes, mais améliore le SEO.', ['direction','seo']],
  ['Change la palette, conserve les pages et le texte doit être réécrit.', ['direction','writing']],
  ['Change the font and keep the text and SEO. Rewrite the copy.', ['direction','writing']],
  ['Change the layout, keep the current content, then update the SEO.', ['direction','seo']],
  ['Change the layout and keep optimising the SEO.', ['direction','seo']],
  ['Change the layout, keep the palette and the text needs rewriting.', ['direction','writing']],
 ]) {
  assert.deepEqual(router.resolveSiteRefinementStages(instruction).stages,expected,instruction);
  assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true,instruction);
 }
});
test('preserving artwork and SEO does not add either to an editorial request',()=>{
 for(const instruction of ['Réécris le texte. Garde le fond blanc, les trois pages et la typographie.',
  'Rewrite the copy, preserve the palette, the five pages, the layout and the SEO.']){
  assert.deepEqual(router.resolveSiteRefinementStages(instruction).stages,['writing']);
  assert.equal(router.siteRefinementModeConflicts(instruction,'text'),false);
 }
});
test('preserving meaning or an object keeps the following transformation active',()=>{
 for(const [instruction,stage] of [
  ['Change la typographie et conserve le sens en reformulant les phrases.','writing'],
  ['Change the layout and retain the meaning while rewriting the copy.','writing'],
  ['Change la typographie et conserve les textes tout en améliorant le SEO.','seo'],
  ['Change the layout, keep the copy while optimising metadata.','seo'],
  ['Change the layout, retain the text by rewriting it.','writing'],
  ['Change la typographie sans modifier le SEO tout en reformulant les phrases.','writing'],
  ['Change the layout without editing the text while optimising the SEO.','seo'],
  ['Change la typographie, conserve les textes et le SEO tout en reformulant les phrases.','writing'],
  ['Change the layout, keep the copy and SEO while rephrasing the contact text.','writing'],
 ]) {
  assert.deepEqual(router.resolveSiteRefinementStages(instruction).stages,['direction',stage],instruction);
  assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true,instruction);
 }
});
test('a colon extends a list only after an explicit preservation introduction',()=>{
 appearance('Change la typographie. Conserve les éléments suivants : les textes et le référencement.');
 appearance('Change the layout. Keep the following items: the text and SEO.');
 const mixed='Change la typographie. Conserve les éléments suivants : les textes et le référencement, puis réécris le titre.';
 assert.deepEqual(router.resolveSiteRefinementStages(mixed).stages,['direction','writing']);
 assert.equal(router.siteRefinementModeConflicts(mixed,'design'),true);
 assert.deepEqual(router.resolveSiteRefinementStages('Change the layout. Preserve the palette: rewrite the copy.').stages,['direction','writing']);
});
test('negating an edit suppresses its whole object, including pronouns, while the next requested action is retained',()=>{
 for(const ending of ['sans réécrire aucun texte','sans modifier le ton des textes','sans toucher à la rédaction des textes','sans toucher ni aux textes ni au SEO']){
  appearance('Change la typographie '+ending+'.');
  const active='Change la typographie '+ending+' tout en améliorant le référencement.';
  assert.deepEqual(router.resolveSiteRefinementStages(active).stages,['direction','seo']);
  assert.equal(router.siteRefinementModeConflicts(active,'design'),true);
 }
 for(const ending of ['without rewriting any text','without rewriting it','without changing any of the copy']){
  appearance('Change the layout '+ending+'.');
  const active='Change the layout '+ending+' while optimising SEO.';
  assert.deepEqual(router.resolveSiteRefinementStages(active).stages,['direction','seo']);
  assert.equal(router.siteRefinementModeConflicts(active,'design'),true);
 }
});
test('SEO metadata stays SEO-only while colour plus SEO cannot be mislabeled Design-only',()=>{
 const instruction='Optimise les titres SEO et metaDescription';assert.deepEqual(router.resolveSiteRefinementStages(instruction).stages,['seo']);assert.equal(router.siteRefinementModeConflicts(instruction,'seo'),false);
 const mixed='Change la couleur du texte et améliore le SEO';assert.deepEqual(router.resolveSiteRefinementStages(mixed),{scope:'mixed',stages:['direction','seo'],recompose:false});assert.equal(router.siteRefinementModeConflicts(mixed,'design'),true);
});
test('structural edits still recompose, ambiguity keeps three stages, and model/budget/page plans are unchanged',()=>{
 for(const instruction of ['Ajoute une FAQ dans cette page','Réorganise les sections']){assert.deepEqual(router.resolveSiteRefinementStages(instruction),{scope:'mixed',stages:['direction','writing'],recompose:true});assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true);}
 assert.deepEqual(router.resolveSiteRefinementStages('Améliore cet aperçu'),{scope:'mixed',stages:['direction','writing','seo'],recompose:true});
 for(let count=3;count<=8;count++){const ids=planning.planSitePagesForCount(count).pageIds,plan=router.sitePipelinePlan(ids,'fresh');assert.deepEqual(plan.pageIds,ids);assert.deepEqual(plan.stages.map(stage=>stage.model),['anthropic/claude-opus-5.5','anthropic/claude-opus-5.5','openai/gpt-6.1-sol']);assert.deepEqual(plan.stages.map(stage=>stage.timeoutMs),[90000,100000,40000]);assert.ok(plan.stages.reduce((sum,stage)=>sum+stage.maxOutputTokens,0)+Math.max(...plan.stages.map(stage=>stage.maxOutputTokens))<=54000);}
});
