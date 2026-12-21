import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';
import { assertAiJsonMatchesSchema, doc, items, rejected, suggest } from './wordpress-widget-ai.fixture.mjs';

const {appearanceFields}=modules()('lib/sites/wordpressAppearanceIntent.ts');
const current={color:'#000000',background:'#ffffff',fontSize:24,lineHeight:150,align:'left'};
const output={widget:'above',style:{color:'#0055AA'}};
const values={above:current,below:{color:'#567890'}};
const fields={instruction:'Mets « Maçon à Saint-Saulve » en bleu.',collisions:[]};
const appearance=(patch={},options={})=>suggest({...fields,...patch},{values,output,...options},'appearance');

test('1.3 quoted list labels and calls to action target one widget without combining distinct rows',async()=>{
  const items=[
    {key:'list:text__first:0',widgetType:'icon-list',row:1,text:'Nos horaires'},
    {key:'list:text__second:0',widgetType:'icon-list',row:2,text:'Nous contacter'},
    {key:'cta:title:0',widgetType:'call-to-action',text:'Notre équipe'},
    {key:'cta:button:0',widgetType:'call-to-action',text:'Prendre rendez-vous'},
  ];
  const document={siteCompanion:'1.3.0',elementor:{...doc.elementor,items}};
  const {spacingBlocks,spacingIntent}=modules({'next-intl':{},'@/lib/inrcyDialog':{},'./wordPressReads':{},'./siteConnectionClient':{}})('app/dashboard/sites/WordPressSpacing.tsx');
  const parts=items.map(item=>({...item,elementorKey:item.key}));
  const blocks=spacingBlocks(parts,document.siteCompanion);
  assert.deepEqual([...blocks.keys()],['list','cta']);
  assert.equal(spacingBlocks(parts,'1.2.0').size,0);
  const preview=name=>spacingIntent('Mets « '+name+' » en bleu.',blocks,'list',[],true).widget;
  assert.equal(preview('horaires Nous contacter'),undefined);
  const change=(name,widget,patch={})=>appearance({instruction:'Mets « '+name+' » en bleu.',selected:null},
    {document:{...document,...patch},output:{...output,widget}});
  for(const [name,widget] of [['Nous contacter','list'],['Prendre rendez-vous','cta']]){
    assert.equal(preview(name),widget);
    const result=await change(name,widget);
    assert.deepEqual(result.events,['reserve','complete']);
    assert.equal(result.body.widget,widget);
    assert.equal(JSON.parse(result.calls[0].input).target.label,name);
    assert.doesNotMatch(result.calls[0].input,/__first|__second|Nos horaires/);
  }
  rejected(await change('horaires Nous contacter','list'),'SITE_NOTHING_TO_APPLY');
  rejected(await change('Nous contacter','list',{siteCompanion:'1.2.0'}),'SITE_CONTENT_UNSUPPORTED');
});

test('client and server recognise text colour, background, font, line height and alignment independently',()=>{
  for(const [command,expected] of [
    ['Mets ce titre en bleu',['color']],['Mets ce titre en rouge',['color']],['Mets ce titre en vert',['color']],
    ['Change la couleur du fond en bleu.',['background']],['Mets le texte en blanc sur fond bleu',['color','background']],
    ['AgrandiS ce titre',['fontSize']],['Mets le titre en 24px',['fontSize']],['Augmente l’interligne à 145 %',['lineHeight']],
    ['Aligne « Le ciel bleu » à droite',['align']],['Mets le titre en bleu sans changer le fond.',['color']],
    ['Replace « Le ciel bleu » par « Mer rouge »',[]],['Ajoute une marge de 24 px',[]],
    ['Make the heading larger and center it',['fontSize','align']],['Fondo rojo',['background']],
    ['Schriftgröße ändern',['fontSize']],['Alinhe o texto à esquerda',['align']],['Colore del titolo blu',['color']],
    ['Maak de tekst rood',['color']],['Yazı boyutunu değiştir',['fontSize']],['字体大小和行距',['fontSize','lineHeight']],
    ['เปลี่ยนขนาดข้อความ',['fontSize']],
    ['Change la police de ce titre en serif',['font']],['Mets une police sans empattements',['font']],
    ['Use a rounded font and center this heading',['align','font']],['Change la couleur de la police en bleu',['color']],
    ['Change la taille de la police',['fontSize']],['Change the font size',['fontSize']],['Change the font color',['color']],
    ['Mets la police en bleu',['color']],['Make the font larger',['fontSize']],['Mets la police à 22 px',['fontSize']],
  ])assert.deepEqual(appearanceFields(command),expected,command);
});

test('font suggestions use preset-only schemas, preserve other styles and never charge on 1.1 or a downgrade',async()=>{
  const document={siteCompanion:'1.2.0'};
  const request={instruction:'Utilise une police serif sur « Maçon à Saint-Saulve »'};
  const suggestion={widget:'above',style:{font:'serif'}};
  rejected(await appearance(request),'SITE_CONTENT_UNSUPPORTED');
  for(const [name,font] of [['serif','serif'],['sans serif','sans'],['arrondie','rounded'],['neo','neo']]){
    const proposal={widget:'above',style:{font}};
    const payload={instruction:'Utilise une police '+name+' sur « Maçon à Saint-Saulve »'};
    const result=await appearance(payload,{document,output:proposal});
    assert.deepEqual(result.events,['reserve','complete']);
    assert.deepEqual(result.body.style,{...current,font});
    const schema=result.calls[0].responseSchema.schema;
    assert.doesNotThrow(()=>assertAiJsonMatchesSchema(proposal,schema));
    for(const bad of ['Arial','font-family:serif','url(https://example.invalid)',font==='neo'?'sans':'neo']){
      assert.throws(()=>assertAiJsonMatchesSchema({...proposal,style:{font:bad}},schema));
    }
  }
  const released=['reserve','release'];
  rejected(await appearance(request,{document,output:{widget:'above',style:{font:'neo'}}}),'SITE_NOTHING_TO_APPLY',released);
  rejected(await appearance(request,{document,output:{widget:'above',style:{font:'Arial'}}}),'SITE_AI_INVALID_RESPONSE',released);
  rejected(await appearance(request,{document,output:suggestion,changed:{siteCompanion:'1.1.0'}}),'SITE_CONTENT_CHANGED',released);
  rejected(await appearance(request,{document,values:{above:{...current,font:'serif'}}}),'SITE_NOTHING_TO_APPLY');
});

test('one colour suggestion respects the quoted heading, never edits text, preserves the other settings and costs one edit',async()=>{
  const result=await appearance();
  assert.equal(result.status,200);
  assert.deepEqual(result.body,{ok:true,accountId:ACCOUNT,settingsRevision:'b'.repeat(64),widget:'above',style:{...current,color:'#0055aa'}});
  assert.deepEqual(result.events,['reserve','complete']);
  assert.deepEqual(result.paths,Array(2).fill('inrcy-site/v1/pages/12/appearance'));
  assert.equal(result.calls.length,1);
  const [call]=result.calls;
  assert.equal(call.responseSchema.strict,true);
  const input=JSON.parse(call.input);
  assert.deepEqual(input.current,current);
  assert.deepEqual(input.fields,['color']);
  assert.equal(input.target.widget,'above');
  assert.doesNotMatch(call.input,/567890|confidentiel|Corps non communiqué|never-send|private profile|Autres travaux/u);
  const schema=call.responseSchema.schema;
  assert.doesNotThrow(()=>assertAiJsonMatchesSchema(output,schema));
  assert.doesNotThrow(()=>assertAiJsonMatchesSchema({widget:null,style:null},schema));
  for (const bad of [{...output,css:'body{}'},{...output,widget:'below'},{...output,style:{align:'center'}},
    {...output,style:{...output.style,background:'#abcd12'}},{...output,style:{color:'red'}}]) {
    assert.throws(()=>assertAiJsonMatchesSchema(bad,schema));
  }
});

test('a selected text widget accepts a new complete style for a post, or a single specific background or size',async()=>{
  for(const [instruction,style] of [
    ['Mets le fond en #abc',{background:'#aabbcc'}],['Mets le titre en 26px',{fontSize:26}],
    ['Mets le texte en blanc sur fond bleu, 28px, centré, interligne 140 %',
      {color:'#ffffff',background:'#135bad',fontSize:28,align:'center',lineHeight:140}],
  ]){
    const patch={widget:'below',style};
    const result=await appearance({instruction,kind:'posts'},{document:{kind:'posts'},values:{},output:patch});
    assert.deepEqual(result.body,{ok:true,accountId:ACCOUNT,settingsRevision:'b'.repeat(64),...patch});
    assert.deepEqual(result.paths,Array(2).fill('inrcy-site/v1/posts/12/appearance'));
    assert.doesNotThrow(()=>assertAiJsonMatchesSchema(patch,result.calls[0].responseSchema.schema));
  }
});

test('a static icon-box or image-box keeps title and description separate and selects one whole box',async()=>{
  const box=[
    {key:'card:title_text:0',text:'Une expertise complète'},
    {key:'card:description_text:1',text:'et vos allées.'},
    {key:'card:title_text:1',text:'en maçonnerie'},
    {key:'card:description_text:0',text:'Nous entretenons vos jardins'},
    {key:'photo:description_text:0',text:'Terrasse en bois sur mesure'},
  ];
  const document={elementor:{...doc.elementor,items:[...items,...box]}};
  for(const [widget,kind,label] of [
    ['card','title_text','Une expertise complète en maçonnerie'],
    ['card','description_text','Nous entretenons vos jardins et vos allées.'],
    ['photo','description_text','Terrasse en bois sur mesure'],
  ]){
    const result=await appearance({instruction:'Passe « '+label+' » en bleu',selected:'below'},{document,output:{widget,style:output.style}});
    assert.deepEqual(result.body,{ok:true,accountId:ACCOUNT,settingsRevision:'b'.repeat(64),widget,style:{color:'#0055aa'}});
    const input=JSON.parse(result.calls[0].input);
    assert.deepEqual(input.target,{widget,kind,label,quoted:true,selected:false,collision:false});
    const spacing=await suggest({instruction:'Ajoute une marge sous « '+label+' »',selected:'below',collisions:[]},
      {document,output:{widget,gap:16}});
    assert.deepEqual(spacing.body,{ok:true,accountId:ACCOUNT,settingsRevision:'b'.repeat(64),widget,gap:16});
  }
  rejected(await appearance({instruction:'Mets « maçonnerie Nous entretenons » en bleu'},{document}),'SITE_NOTHING_TO_APPLY');
});

test('no UI-supplied style, layout hints, invented targets, requests outside the widget or impossible explicit values',async()=>{
  for(const patch of [{collisions:['above']},{style:{color:'#112233'}},{widget:'above'},{confirm:true}]){
    rejected(await appearance(patch),'SITE_INVALID_REQUEST');
  }
  for(const instruction of ['Modifie le paragraphe','Mets tout le site en bleu','Mets le titre en 8px','Passe à 97px',
    'Interligne 90 %','Interligne 221 %','Mets la couleur #11223344','Change la couleur de « Absent » en vert']){
    rejected(await appearance({instruction}),'SITE_NOTHING_TO_APPLY');
  }
  rejected(await appearance({instruction:'Mets le titre en bleu',selected:null}),'SITE_NOTHING_TO_APPLY');
  rejected(await appearance({instruction:'Mets le titre Maçon à Saint Saulve en bleu',selected:'below'}),'SITE_NOTHING_TO_APPLY');
  rejected(await appearance({instruction:'Mets la couleur en #000 sur « Maçon à Saint-Saulve »'}),'SITE_NOTHING_TO_APPLY');
  rejected(await appearance({instruction:'Mets « Maçon à Saint-Saulve » en 24 px'}),'SITE_NOTHING_TO_APPLY');
});

test('unrequested changes, invalid values and instructions ignored by the model cannot be billed',async()=>{
  const released=['reserve','release'];
  for(const style of [{...output.style,align:'left'},{...output.style,css:'body{}'},{fontSize:18},{color:'red'},{color:'#fff'},null]){
    rejected(await appearance({},{output:{...output,style}}),'SITE_AI_INVALID_RESPONSE',released);
  }
  rejected(await appearance({},{output:{...output,widget:'below'}}),'SITE_AI_INVALID_RESPONSE',released);
  rejected(await appearance({},{output:{widget:null,style:null}}),'SITE_NOTHING_TO_APPLY',released);
  rejected(await appearance({},{output:{...output,style:{color:current.color}}}),'SITE_NOTHING_TO_APPLY',released);
  rejected(await appearance({},{output:{...output,style:{color:'#eeeeee'}}}),'SITE_NOTHING_TO_APPLY',released);
  rejected(await appearance({instruction:'Colorie « Maçon à Saint-Saulve » en #aabbcc'}),'SITE_NOTHING_TO_APPLY',released);
  rejected(await appearance({instruction:'Mets ce titre en 28px'},{output:{widget:'below',style:{fontSize:32}}}),'SITE_NOTHING_TO_APPLY',released);
});

test('an appearance suggestion rechecks account, permissions, document and independent style revisions before charging',async()=>{
  for(const [options,code] of [
    [{switched:true},'SITE_ACCOUNT_CHANGED'],[{reconnected:true},'SITE_CONNECTION_CHANGED'],
    [{changed:{revision:'e'.repeat(64)}},'SITE_CONTENT_CHANGED'],[{changed:{permissions:{publish:false}}},'SITE_PERMISSION_DENIED'],
    [{changedSpacing:{revision:'a'.repeat(64)}},'SITE_CONTENT_CHANGED'],[{changedSpacing:{values:{above:{align:'center'}}}},'SITE_CONTENT_CHANGED'],
    [{latePending:true},'SITE_RECONCILIATION_REQUIRED'],[{providerFailure:true},'SITE_AI_UNAVAILABLE'],
  ])rejected(await appearance({},options),code,['reserve','release']);
  const style=await appearance({},{duplicate:true});
  rejected(style,'SITE_CHANGE_STATE_CONFLICT',['reserve']);
  const spacing=await suggest({},{duplicate:true});
  assert.notEqual(style.billing[0].key,spacing.billing[0].key);
});
