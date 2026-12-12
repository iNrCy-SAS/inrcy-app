// Deterministic transport double. The vocabulary and combinations are synthetic;
// this exercises structural, length and replay constraints without billing a provider.
const materials = ['bois', 'liège', 'papier', 'lin', 'verre', 'cuir', 'coton', 'feutre', 'bambou', 'pin', 'chêne', 'métal'];
const objects = ['plateau', 'panneau', 'rebord', 'pied', 'cadre', 'support', 'joint', 'tiroir', 'banc', 'dossier', 'montant', 'tabouret'];
const qualities = ['texture', 'profondeur', 'forme', 'couleur', 'surface', 'largeur', 'place', 'hauteur', 'stabilité', 'finition', 'lumière', 'souplesse'];
const positions = ['près du mur', 'contre la porte', 'au fond', 'sur le côté', 'devant la fenêtre', 'à proximité', 'dans le passage', 'près du seuil'];
const subjects = ['observez', 'décrivez', 'précisez', 'comparez', 'examinez', 'notez', 'explorez', 'considérez'];
export function samplePageCopy(page, blocks, pageIndex) {
  let state = 3983 + pageIndex * 131;
  const pick = array => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return array[Math.floor(state / 4294967296 * array.length)]; };
  const words = (page.id === 'home' || /^service/u.test(page.id) ? 1480 : 890) / blocks.length;
  const makeBody = () => {
    const sentences = [];
    let count = 0;
    while (count < words) {
      const verb = pick(subjects);
      const sentence = verb[0].toUpperCase()+verb.slice(1)+' la '+pick(qualities)+' du '+pick(objects)+' en '+pick(materials)+' '+pick(positions)+
        ', puis '+pick(subjects)+' la '+pick(qualities)+' du '+pick(objects)+' '+pick(positions)+'.';
      sentences.push(sentence);count += sentence.split(/\s+/u).length;
    }
    return sentences.join(' ');
  };
  const details=['Lire le besoin','Décider des priorités','Comparer les usages','Préparer les repères','Préciser les limites','Soumettre son projet'];
  return {id:page.id,title:page.title,sections:blocks.map((block,index)=>({type:block.type,title:page.title+' — '+details[index],
    body:makeBody(),items:[],cta:/^service/u.test(page.id)&&index===blocks.length-1 ? {action:'contact',label:'Échanger sur '+page.title.toLowerCase()} : null}))};
}
