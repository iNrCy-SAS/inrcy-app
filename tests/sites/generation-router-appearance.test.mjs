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
test('SEO metadata stays SEO-only while colour plus SEO cannot be mislabeled Design-only',()=>{
 const instruction='Optimise les titres SEO et metaDescription';assert.deepEqual(router.resolveSiteRefinementStages(instruction).stages,['seo']);assert.equal(router.siteRefinementModeConflicts(instruction,'seo'),false);
 const mixed='Change la couleur du texte et améliore le SEO';assert.deepEqual(router.resolveSiteRefinementStages(mixed),{scope:'mixed',stages:['direction','seo'],recompose:false});assert.equal(router.siteRefinementModeConflicts(mixed,'design'),true);
});
test('structural edits still recompose, ambiguity keeps three stages, and model/budget/page plans are unchanged',()=>{
 for(const instruction of ['Ajoute une FAQ dans cette page','Réorganise les sections']){assert.deepEqual(router.resolveSiteRefinementStages(instruction),{scope:'mixed',stages:['direction','writing'],recompose:true});assert.equal(router.siteRefinementModeConflicts(instruction,'design'),true);}
 assert.deepEqual(router.resolveSiteRefinementStages('Améliore cet aperçu'),{scope:'mixed',stages:['direction','writing','seo'],recompose:true});
 for(let count=3;count<=8;count++){const ids=planning.planSitePagesForCount(count).pageIds,plan=router.sitePipelinePlan(ids,'fresh');assert.deepEqual(plan.pageIds,ids);assert.deepEqual(plan.stages.map(stage=>stage.model),['anthropic/claude-sonnet-5.5','anthropic/claude-opus-5.5','openai/gpt-6.2-sol']);assert.deepEqual(plan.stages.map(stage=>stage.timeoutMs),[45000,100000,40000]);assert.ok(plan.stages.reduce((sum,stage)=>sum+stage.maxOutputTokens,0)+Math.max(...plan.stages.map(stage=>stage.maxOutputTokens))<=54000);}
});
