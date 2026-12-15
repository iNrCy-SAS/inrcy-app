import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

class SiteApiError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}
const ready = text => ({outcome:'ready',summary:'Texte plus précis.',text});
const structural = (action,text=null,color=null) => ({outcome:'ready',summary:'Proposition à relire.',action,text,color});
const intro = '<!-- wp:heading -->\n<h2>🪵 Menuiserie</h2>\n<!-- /wp:heading -->\n';
const phrase = 'Création &amp; pose';
const block = '<!-- wp:paragraph -->\r\n<p id="identifiant">Nos <strong>  ' + phrase + '  </strong> sur mesure.</p>\r\n<!-- /wp:paragraph -->\n';
const source = intro + block + block;
const field = raw => ({raw, rendered:raw});
const command = (raw, text, name = 'content', start = raw.lastIndexOf(text)) =>
  `[WP:${name}:${start}:${start + text.length}] Rends ce texte plus précis.`;

async function fixture(raw = source) {
  const calls = [], reservations = [];
  const record = {id:12,type:'page',status:'publish',slug:'accueil',title:field('Notre entreprise'),
    excerpt:field('Résumé du projet'),content:field(raw),meta:{}};
  const session = {siteUrl:'https://atelier.example',capabilities:{editPages:true,publishPages:true,unfilteredHtml:true},
    redact:value=>value,containsSecret:()=>false,async get(){return {status:200,data:structuredClone(record)};}};
  const query = {select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},async maybeSingle(){return {data:{},error:null};}};
  let answer;
  const load = modules({
    '@/lib/supabaseAdmin':{supabaseAdmin:{from:()=>query}},
    '@/lib/aiGatewayClient':{aiGenerateJSON:async options=>{calls.push(options);return answer;}},
    '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({}),getAiFeaturePolicy:()=>({maxOutputTokens:4500})},
    './access':{SiteApiError}, './siteWordPressStorage':{}, '@/lib/oauthCrypto':{},
    '@/lib/sites/wordpress':{WordPressConnectorError:class extends Error{},withWordPressRestSession:(_credentials,_opts,fn)=>fn(session)},
  });
  const connector = load('lib/sites/wordpressContent.ts');
  const doc = await connector.readWordPressContent({}, {id:12,kind:'pages'});
  const ai = load('lib/sites/siteImprovementAi.ts');
  const request = (instruction, response = ready('Fabrication & pose'), document = doc, objective) => {
    answer = response;
    return ai.generateSiteImprovement('account',document,instruction,'fr',undefined,async()=>{reservations.push(calls.length);},objective);
  };
  return {calls,reservations,request,doc};
}

test('one selected native text uses UTF-16 offsets and preserves all other bytes, including duplicate text',async()=>{
  const f = await fixture();
  const result = await f.request(command(source,phrase));
  assert.deepEqual(result.patch,{content:intro + block + block.replace(phrase,'Fabrication &amp; pose')});
  assert.deepEqual(f.reservations,[0]);
  assert.equal(f.calls.length,1);
  const call = f.calls[0], input = JSON.parse(call.input);
  assert.equal(input.text,'Création & pose');
  assert.equal(input.tag,'STRONG');
  assert.equal(input.request,'Rends ce texte plus précis.');
  assert.doesNotMatch(call.input,/identifiant|Menuiserie|Notre entreprise|Résumé du projet|sur mesure|\[WP:/u);
  assert.equal(call.feature,'sites.improve');
  assert.equal(call.responseSchema.strict,true);
});

const p = text=>'<!-- wp:paragraph -->\n<p>'+text+'</p>\n<!-- /wp:paragraph -->';
const first=p('Notre atelier'), last=p('Notre équipe'), paragraphs=first+'\n\n'+last;
const selected = (raw,text,request)=>command(raw,text).replace('Rends ce texte plus précis.',request);

test('AI appends a native block or inserts after the selected block without sharing the rest of the page',async()=>{
  const f=await fixture(paragraphs);
  const added=await f.request('Ajoute un paragraphe sur nos réalisations.',structural('add','Bois & lumière'));
  assert.equal(added.patch.content,paragraphs+'\n\n'+p('Bois &amp; lumière'));
  assert.deepEqual(added.blockProof,{operation:{kind:'add',start:-1,type:'paragraph',text:'Bois & lumière',url:''},reverse:false});
  const heading=await f.request(selected(paragraphs,'Notre atelier','Ajoute un titre.'),structural('add','Nos créations'));
  assert.equal(heading.patch.content,first+'\n\n<!-- wp:heading -->\n<h2 class="wp-block-heading">Nos créations</h2>\n<!-- /wp:heading -->\n\n'+last);
  assert.equal(heading.blockProof.operation.start,0);
  assert.equal(JSON.parse(f.calls[1].input).context,'Notre atelier');
  assert.doesNotMatch(f.calls[1].input,/Notre équipe|wp:paragraph|\[WP:|start/u);
  assert.deepEqual(f.calls[1].responseSchema.schema.properties.action.enum,['add',null]);
  assert.deepEqual(f.reservations,[0,1]);
  const button=await f.request('[BLOCK:0] Ajoute un bouton de contact vers /contact',structural('add','Contactez-nous'));
  assert.match(button.patch.content,/href="\/contact">Contactez-nous<\/a>/u);
  const image=await f.request('Ajoute une image https://atelier.example/p.jpg de notre atelier',structural('add','Notre atelier'));
  assert.match(image.patch.content,/src="https:\/\/atelier.example\/p.jpg" alt="Notre atelier"/u);
});

test('AI colors, rearranges and removes only the requested block, including selected parent and image',async()=>{
  const f=await fixture(paragraphs);
  const down=await f.request('[BLOCK:0] Déplace ce bloc vers le bas',structural('down'));
  assert.equal(down.patch.content,last+'\n\n'+first);
  const deleted=await f.request('Supprime le paragraphe « Notre équipe »',structural('remove'));
  assert.equal(deleted.patch.content,first+'\n\n');
  const colored=await f.request(selected(paragraphs,'Notre atelier','Passe le fond en #1aB.'),structural('color',null,'#11AABB'));
  assert.deepEqual(colored.blockProof.operation,{kind:'color',start:0,target:'background',color:'#11aabb'});
  assert.match(colored.patch.content,/"color":\{"background":"#11aabb"\}/u);
  assert.match(colored.patch.content,/background-color:#11aabb/u);
  assert.ok(colored.patch.content.endsWith(last));
  const html='<section><p>Texte</p><p>Autre</p></section>';
  const image='<img src="/photo.jpg" alt="Panorama">';
  const g=await fixture(html+image);
  const move=await g.request('[BLOCK:0] Descends cette section',structural('down'));
  assert.equal(move.patch.content,image+html);
  const remove=await g.request('[BLOCK:'+html.length+'] Supprime cette image.',structural('remove'));
  assert.equal(remove.patch.content,html);
  const blue=await g.request('Passe le texte « Autre » en bleu',structural('color',null,'#0000ff'));
  assert.equal(blue.patch.content,html.replace('<p>Autre','<p style="color:#0000ff">Autre')+image);
});

test('protected Gutenberg markup and duplicate targets stay out of an AI change',async()=>{
  const hidden='<!-- wp:html --><script>window.privateCode="secret"</script><form><p>Privé</p></form><!-- /wp:html -->';
  const raw=hidden+first+'\n\n'+first+'\n\n'+last;
  const f=await fixture(raw);
  const global=await f.request('Ajoute un paragraphe de présentation',structural('add','Notre métier'));
  assert.equal(global.patch.content,raw+'\n\n'+p('Notre métier'));
  assert.doesNotMatch(f.calls[0].input,/privateCode|Privé|secret/u);
  const local=await f.request(selected(raw,'Notre atelier','Supprime ce bloc.'),structural('remove'));
  assert.equal(local.patch.content,hidden+first+'\n\n\n\n'+last);
  await assert.rejects(f.request('Supprime le paragraphe «Notre atelier»',structural('remove')),{code:'SITE_WORDPRESS_REQUEST_UNCLEAR'});
  assert.equal(f.calls.length,2);
});

test('AI structural intent and scope must be unambiguous before credit reservation',async()=>{
  const f=await fixture(paragraphs);
  for (const instruction of ['[BLOCK:1] Supprime ce bloc','[BLOCK:0] Ne supprime pas ce bloc','[BLOCK:0] Change le texte',
    '[BLOCK:0] Supprime ce bloc et ajoute un titre','Supprime le paragraphe','Supprime le paragraphe « Introuvable »',
    'Déplace le paragraphe vers le bas','[BLOCK:0] Supprime cette image','[BLOCK:0] Monte ce bloc',
    '[BLOCK:0] Ajoute un bouton','[BLOCK:0] Ajoute une image javascript:alert(1)','Ajoute un titre H1',
    '[BLOCK:0] Ajoute un paragraphe [WP:title:0:1]','[BLOCK:0] [BLOCK:0] Descends ce bloc',
    selected(paragraphs,'Notre atelier','Supprime le paragraphe « Notre équipe »')]) {
    await assert.rejects(f.request(instruction,structural('remove')),error=>/^SITE_WORDPRESS_REQUEST_(?:UNCLEAR|UNSUPPORTED)$/u.test(error.code),instruction);
  }
  await assert.rejects(f.request('[BLOCK:0] Supprime ce bloc',structural('remove'),f.doc,'seo'),{code:'SITE_WORDPRESS_REQUEST_UNSUPPORTED'});
  await assert.rejects(f.request('[BLOCK:0] Supprime ce bloc',structural('remove'),{...f.doc,editor:{kind:'elementor'}}),{code:'SITE_EDITOR_UNSUPPORTED'});
  assert.equal(f.reservations.length,0);
  assert.equal(f.calls.length,0);
});

test('all localized assistant examples use the requested action and preserve the original language',async()=>{
  const f=await fixture(intro.replace('<h2>','<h2 class="wp-block-heading">')+first);
  for (const [add,heading] of [
    ['Ajoute un paragraphe','Change la couleur du titre'],
    ['Add a paragraph','Change the heading colour'],
    ['Añade un párrafo','Cambia el color del título'],
    ['Aggiungi un paragrafo','Cambia il colore del titolo'],
    ['Adicione um parágrafo','Altere a cor do título'],
    ['Füge einen Absatz hinzu','Ändere die Farbe der Überschrift'],
    ['Voeg een alinea toe','Wijzig de kleur van de kop'],
    ['Bir paragraf ekle','Başlığın rengini değiştir'],
    ['添加一个段落','更改标题颜色'],
    ['เพิ่มย่อหน้า','เปลี่ยนสีหัวข้อ'],
  ]) {
    const added=await f.request(add,structural('add','Le travail du bois'));
    assert.equal(added.blockProof.operation.type,'paragraph',add);
    assert.equal(JSON.parse(f.calls.at(-1).input).request,add);
    const changed=await f.request(heading,structural('color',null,'#336699'));
    assert.deepEqual(changed.blockProof.operation,{kind:'color',start:0,target:'text',color:'#336699'},heading);
    assert.equal(JSON.parse(f.calls.at(-1).input).request,heading);
  }
});

test('AI cannot introduce arbitrary markup, new facts, a new target or a different action',async()=>{
  const f=await fixture(paragraphs), add='[BLOCK:0] Ajoute un paragraphe';
  for (const response of [structural('remove'),structural('add','<img src=x>'),structural('add','[shortcode]'),structural('add','Tarif 42 €'),
    structural('add','https://foreign.example/'),structural('add','Texte','#ffffff'),{...structural('add','Texte'),start:0},
    {...structural('add','Texte'),url:'javascript:alert(1)'},{...structural('add','Texte'),outcome:'unsupported'}]) {
    await assert.rejects(f.request(add,response),{code:'SITE_AI_INVALID_RESPONSE'});
  }
  for (const color of ['#333333','red','url(x)','red!important',null]) {
    await assert.rejects(f.request('[BLOCK:0] Passe le texte en #ffffff',structural('color',null,color)),{code:'SITE_AI_INVALID_RESPONSE'});
  }
  for (const [outcome,code] of [['clarify','SITE_WORDPRESS_REQUEST_UNCLEAR'],['unsupported','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],['unchanged','SITE_NOTHING_TO_APPLY']]) {
    await assert.rejects(f.request(add,{...structural(null),outcome}),{code});
  }
});

test('classic HTML, plain text, title and excerpt stay independently selectable, even on an Elementor post',async()=>{
  const html = '<p>Voir <a href="/contact">notre atelier</a>.</p>';
  const f = await fixture(html);
  assert.deepEqual((await f.request(command(html,'notre atelier'),ready('nos réalisations'))).patch,
    {content:'<p>Voir <a href="/contact">nos réalisations</a>.</p>'});
  for (const name of ['title','excerpt']) {
    const raw = f.doc[name].raw;
    const result = await f.request(command(raw,raw,name),ready('Nos créations'),{...f.doc,editor:{kind:'elementor'}});
    assert.deepEqual(result.patch,{[name]:'Nos créations'});
  }
  const plain = await fixture('   Menuiserie  ');
  assert.deepEqual((await plain.request(command(plain.doc.content.raw,'Menuiserie'),ready('Agencement'))).patch,
    {content:'   Agencement  '});
});

test('mixed Gutenberg posts do not expose protected text or scripts to the model, even on long pages',async()=>{
  const protectedSection = '<!-- wp:html --><script>window.privateCode = "opaque";</script><form><h1>Privé</h1></form><!-- /wp:html -->';
  const raw = protectedSection + intro + block;
  const f = await fixture(raw);
  assert.ok(f.doc.content.editableRanges.length);
  await assert.rejects(f.request(command(raw,'Privé')),{code:'SITE_WORDPRESS_REQUEST_UNCLEAR'});
  await assert.rejects(f.request(command(raw,'opaque')),{code:'SITE_WORDPRESS_REQUEST_UNCLEAR'});
  assert.equal(f.reservations.length,0);
  const result = await f.request(command(raw,phrase));
  assert.deepEqual(result.patch,{content:raw.replace(phrase,'Fabrication &amp; pose')});
  assert.doesNotMatch(f.calls[0].input,/privateCode|opaque|Privé|Menuiserie/u);
  const global = {outcome:'ready',summary:'Titre affiné.',alignment:null,patch:{title:'Nouvelle présentation',excerpt:null,content:null}};
  await f.request('Améliore le titre de la page.',global);
  assert.doesNotMatch(f.calls[1].input,/privateCode|opaque|Privé/u);
  assert.ok(!JSON.parse(f.calls[1].input).allowedFields.includes('content'));
  const long = raw + '<!-- wp:paragraph --><p>' + 'Long texte. '.repeat(1200) + '</p><!-- /wp:paragraph -->';
  const g = await fixture(long);
  assert.deepEqual((await g.request(command(long,phrase))).patch,{content:long.replace(phrase,'Fabrication &amp; pose')});
  assert.doesNotMatch(g.calls[0].input,/Long texte|privateCode/u);
});

test('invalid targets fail before any reservation and never fall back to general edits',async()=>{
  const f = await fixture();
  for (const marker of ['[WP:content:0:1]', '[WP:title:-1:2]', '[WP:title:0:0]', '[WP:content:0:9000000]',
    '[WP:slug:0:5]', '[WP:excerpt:1:2]', '[WP:content:3:2]', '[WP:title:0:16] [WP:excerpt:0:16]']) {
    await assert.rejects(f.request(marker + ' Améliore.'),{code:'SITE_WORDPRESS_REQUEST_UNCLEAR'});
  }
  for (const text of ['identifiant','wp:heading','Création','&amp;','<strong>',phrase + '  </strong> sur mesure.']) {
    await assert.rejects(f.request(command(source,text)),{code:'SITE_WORDPRESS_REQUEST_UNCLEAR'});
  }
  for (const override of [{editor:{kind:'elementor'}},{editor:{kind:'unknown'}},{editableFields:['title']},
    {status:'trash'},{content:{...f.doc.content,rawTruncated:true}},{content:{...f.doc.content,raw:null}}]) {
    await assert.rejects(f.request(command(source,phrase),undefined,{...f.doc,...override}),{code:'SITE_EDITOR_UNSUPPORTED'});
  }
  const valid = command(source,phrase);
  await assert.rejects(f.request(valid.slice(0,valid.indexOf(']') + 1)),{code:'SITE_WORDPRESS_REQUEST_UNCLEAR'});
  assert.equal(f.reservations.length,0);
  assert.equal(f.calls.length,0);
});

test('a provider cannot return another field, inject markup, alter amounts, add URLs or blank a selected text',async()=>{
  const raw = '<p>Notre forfait à 40 €</p>';
  const f = await fixture(raw);
  const instruction = command(raw,'Notre forfait à 40 €');
  for (const response of [ready('Tarif 50 €'),ready(''),ready('<a>40 €</a>'),ready('[code] 40 €'),ready('40 € https://site.test'),
    ready('40 € &lt;script&gt;'),ready('40 € courriel@example.com'),ready('40 € ' + 'x'.repeat(8000)),
    {...ready('Tarif 40 €'),patch:{title:'Autre titre'}}, {outcome:'unsupported',summary:'Non',text:'40 €'}]) {
    await assert.rejects(f.request(instruction,response),{code:'SITE_AI_INVALID_RESPONSE'});
  }
  await assert.rejects(f.request(instruction, ready('Notre forfait à 40 €')),{code:'SITE_NOTHING_TO_APPLY'});
  for (const [outcome,code] of [['clarify','SITE_WORDPRESS_REQUEST_UNCLEAR'],['unsupported','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],['unchanged','SITE_NOTHING_TO_APPLY']]) {
    await assert.rejects(f.request(instruction,{outcome,summary:'Aucun changement.',text:null}),{code});
  }
  assert.deepEqual((await f.request(instruction,ready('Notre offre à 40 €'))).patch,{content:'<p>Notre offre à 40 €</p>'});
});
