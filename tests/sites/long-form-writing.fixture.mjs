// Deterministic transport double. The vocabulary and combinations are synthetic;
// this exercises structural, length and replay constraints without billing a provider.
const materials = ['bois', 'liège', 'papier', 'lin', 'verre', 'cuir', 'coton', 'feutre', 'bambou', 'pin', 'chêne', 'métal'];
const objects = ['plateau', 'panneau', 'rebord', 'pied', 'cadre', 'support', 'joint', 'tiroir', 'banc', 'dossier', 'montant', 'tabouret'];
const qualities = ['texture', 'profondeur', 'forme', 'couleur', 'surface', 'largeur', 'place', 'hauteur', 'stabilité', 'finition', 'lumière', 'souplesse'];
const positions = ['près du mur', 'contre la porte', 'au fond', 'sur le côté', 'devant la fenêtre', 'à proximité', 'dans le passage', 'près du seuil'];
const subjects = ['observez', 'décrivez', 'précisez', 'comparez', 'examinez', 'notez', 'explorez', 'considérez'];
export function samplePageCopy(page, blocks, pageIndex, edition='brief-v4', tradeSentence) {
  let state = 3983 + pageIndex * 131;
  const pick = array => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return array[Math.floor(state / 4294967296 * array.length)]; };
  const primary=page.id==='home' || /^service/u.test(page.id);
  const isShort=type=>['hero','cta','contact'].includes(type);
  const shortBlocks=blocks.filter(block=>isShort(block.type)).length;
  const target=edition==='brief-v4' ? (primary?460:page.id==='contact'?125:215) : edition==='concise-v2' ? (primary?1000:450) : (primary?750:330);
  const shortWords=edition==='brief-v4'?20:35;
  const wordsFor=type=>edition==='legacy'?(primary?1480:890)/blocks.length:isShort(type)?shortWords:(target-shortWords*shortBlocks)/Math.max(1,blocks.length-shortBlocks);
  const makeBody = type => {
    const sentences = [];
    let count = 0;
    while (count < wordsFor(type)-(edition==='legacy'?0:9)) {
      const verb = pick(subjects);
      const sentence = tradeSentence ? tradeSentence(pick, verb) : verb[0].toUpperCase()+verb.slice(1)+' la '+pick(qualities)+' du '+pick(objects)+' en '+pick(materials)+' '+pick(positions)+
        ', puis '+pick(subjects)+' la '+pick(qualities)+' du '+pick(objects)+' '+pick(positions)+'.';
      sentences.push(sentence);count += sentence.split(/\s+/u).length;
    }
    if(edition==='legacy')return sentences.join(' ');
    const paragraphs=[];
    const perParagraph=edition==='brief-v4'?2:3;
    for(let i=0;i<sentences.length;i+=perParagraph)paragraphs.push(sentences.slice(i,i+perParagraph).join(' '));
    return paragraphs.join('\n\n');
  };
  const details=['Lire le besoin','Décider des priorités','Comparer les usages','Préparer les repères','Préciser les limites','Soumettre son projet'];
  return {id:page.id,title:page.title,sections:blocks.map((block,index)=>({type:block.type,title:page.title+' — '+details[index],
    body:makeBody(block.type),items:[],cta:/^service/u.test(page.id)&&index===blocks.length-1 ? {action:'contact',label:'Échanger sur '+page.title.toLowerCase()} : null}))};
}
