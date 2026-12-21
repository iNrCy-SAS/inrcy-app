type Change = { field: string; value: string | string[] | number[] };

// Only narrow explicit instructions. Keep a free-form brief within the selected tab.
const color = /#[a-f0-9]{6}\b|\b(?:couleurs?|teinte|colou?rs?|bleu\w*|rouge\w*|vert\w*|noir\w*|blanc\w*|jaune\w*|rose|violet\w*|orange|beige|dor[eé]e?|gris\w*|turquoise|marine|bordeaux|blue|red|green|black|white|azul|blau|blauw|blu|renk|reng(?:i|ini)|mavi|yesil|kirmizi|siyah|beyaz|mor|sari|turuncu|lacivert|pembe|gri|turkuaz|bordo)\b|蓝色/u;
const alignment = /\b(?:centr\w*|center\w*|zentrier\w*|align\w*|position\w*|decal\w*|gauche|droite|left|right|ortala|ortaya|merkeze|saga|sola|hizala)\b|居中/u;
const size = /\b(?:taille|grossis|agrandi\w*|reduis|retrecis|plus (?:petit|grand|gros)|larger|smaller|bigger|font size|buyut|kucult|boyut(?:u|unu)?)\b/u;
const contentKeys = ["heroHeading","title","body","ctaLabel","items"];
const styleKeys = ["headingColor","bodyColor","ctaColor","headingAlign","bodyAlign","ctaAlign","headingSize","mediaSide","density","background"];

function fieldsIn(text: string, hero: boolean) {
  const keys = new Set<string>();
  const rest = text
    .replace(/\b(?:dugme(?:nin)?|buton(?:un)?) (?:metni(?:ni)?|arka plan(?:i|ini)?|yazisi(?:ni)?)\b/gu,"button")
    .replace(/\b(?:fond|couleur de fond) (?:du |de ce |de mon )bouton\b/gu,"couleur bouton")
    .replace(/\b(?:texte|libelle|titre|intitule) (?:du |de l['’])(?=bouton|appel a l['’]action|cta)/gu,"")
    .replace(/\b(?:sur[- ]?titre|eyebrow|kicker)\b/gu, () => { keys.add("title");return ""; });
  const image = /\b(?:photos?|images?|visuels?|pictures?|gorsel(?:i|in)?|fotografi?|resim|resmi)\b/u.test(rest);
  const background = /\b(?:fond|arriere[- ]plan|background|arka plan(?:i|ini)?|zemini?)\b/u.test(rest);
  const applyColor = color.test(rest) && !background;
  const align = alignment.test(rest);
  const applySize = size.test(rest);
  const words = /\b(?:raccourci\w*|reecri\w*|redige|reformule|simplifie|shorten|rewrite|kisalt|yeniden yaz|duzenle|sadelestir)\b/u.test(rest);
  function element(name:"heading"|"body"|"cta", label: string) {
    if (applyColor) keys.add(name+"Color");
    if (align && !image) keys.add(name+"Align");
    if (name==="heading" && applySize) keys.add("headingSize");
    if (words || (!applyColor && !align && !(name==="heading" && applySize))) keys.add(label);
  }
  if (/\b(?:boutons?|appel a l['’]action|cta|buttons?|boton|botao|pulsante|schaltflache|knop|dugme(?:yi|nin|si|sini)?|buton(?:u|un|unu)?)\b|按钮|ปุ่ม/u.test(rest)) element("cta","ctaLabel");
  if (/\b(?:titres?|h[12]|headline|titles?|heading|titulo|titolo|titel|baslik|basligi(?:ni|n)?)\b|标题|หัวข้อ/u.test(rest)) element("heading",hero?"heroHeading":"title");
  if (/\b(?:paragraphe|texte|description|introduction|accroche|body|paragraph|copy|text|texto|testo|tekst|metin|metni(?:ni|n)?|metne|paragrafi?|yazi(?:yi|nin)?|aciklama(?:yi)?)\b|文字|ข้อความ/u.test(rest)) element("body","body");
  if (/\b(?:liste|puces?|points? cles|items|bullets?|list|listeyi|maddeleri?)\b/u.test(rest)) keys.add("items");
  if (background) keys.add("background");
  if (!keys.size && !image && applyColor) {
    keys.add("background");
    if (!/\b(?:bloc|section|block|blok|bolum)\b/u.test(rest)) for (const key of ["headingColor","bodyColor","ctaColor"]) keys.add(key);
  }
  if (image) keys.add(align ? "mediaSide" : "photos");
  if (/\b(?:disposition|composition|mise en page|layout|mosaique|bento|carrousel|carousel|grille|grid|yerlesim|duzeni?|mozaik|izgara)\b/u.test(rest)) keys.add(hero?"heroLayout":"layout");
  if (/\b(?:densite|density|espacement|aeree?|compacte?|spacing|bosluk|yogunluk)\b/u.test(rest)) keys.add("density");
  if (/\b(?:style|design|apparence|ambiance|look|tasarimi?|gorunumu?)\b/u.test(rest)) {
    keys.add(hero?"heroLayout":"layout");
    for (const key of styleKeys) keys.add(key);
  }
  if (/\b(?:contenu|redaction|wording|content|icerik|icerigi)\b/u.test(rest)) for (const key of contentKeys) keys.add(key);
  return keys;
}

export function requestedBlockChanges(instruction:string, hero:boolean, changes:Change[]) {
  // Normalise the translated suggestions before stripping diacritics (including Thai vowel marks).
  const text = instruction.replaceAll("จัดหัวข้อไว้กึ่งกลาง","centre le titre")
    .replaceAll("เปลี่ยนปุ่มเป็นสีน้ำเงิน","bouton bleu").replaceAll("ย่อข้อความให้สั้นลง","raccourcis le texte")
    .normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replaceAll("ı","i")
    .replace(/«[^»]+»|“[^”]+”|"[^"]+"/gu," ");
  const protectedFields = new Set<string>();
  const clauses = text
    .replace(/\b(metni|metne|basligi|dugmeyi|butonu|gorseli|arka plani)\s+(?:degistirmeden|degistirme|koru|dokunmadan|dokunma)\b/gu,", keep $1, ")
    .replace(/\b(?:ve|ama|sonra)\s+(?=(?:dugme\w*|buton\w*|metni|basligi|gorseli|arka plan\w*|paragrafi)\b)/gu,", ")
    .replace(/\b(?:et|and)\s+(?=(?:(?:la|le|the)\s+)?(?:position|couleur|taille|color|colour|size|alignement)\b)/gu,", ").replace(/\b(?:et|mais|and|but|puis|then)\s+(?=(?:change|modifie|raccourcis|ajoute|mets|applique|reecris|remplace|redige|reformule|simplifie|shorten|edit|add|rewrite|replace|set|make|update|centre|aligne|place|decale|agrandis|reduis|garde|conserve|center|align)\b)/gu,", ");
  let protectedList = false, keepText = false;
  const protect = (clause: string) => {
    protectedList = true;
    const protectedKeys = fieldsIn(clause,hero);
    for (const key of protectedKeys) protectedFields.add(key);
    if (/\b(?:texte|text)\b/u.test(clause)) keepText = true;
    if (/\b(?:tout le texte|textes|all (?:the )?text|copy|mots|words|metni|metne)\b/u.test(clause)) {
      for (const key of contentKeys) protectedFields.add(key);
    }
    if (color.test(clause) && !protectedKeys.size) for (const key of ["background","headingColor","bodyColor","ctaColor"]) protectedFields.add(key);
    return " ";
  };
  // Continue a preservation list across commas, but stop at a new command.
  const request = clauses.replace(/[^,.;!?\n]+|[.;!?\n]/gu, clause => {
    if (protectedList && clause.trim().split(/\s+(?:et|ou|ni|and|or)\s+/u).every(label =>
      /^(?:(?:les?|la|the)\s+|l['’])?(?:titres?|sur[- ]?titre|textes?|paragraphes?|boutons?|visuels?|images?|photos?|couleurs?|fond|titles?|headings?|text|paragraphs?|buttons?|pictures?|colou?rs?|background|cta)$/u.test(label))) return protect(clause);
    protectedList = false;
    return clause.replace(/\b(?:sans (?:toucher|modifier|changer|reecrire|retoucher)|ne (?:change|modifie|touche|reecris) (?:pas|plus)|garde|conserve|preserve|keep|without (?:changing|editing|touching)|do not (?:change|edit|touch))\b.*/u,protect);
  });
  const requested = new Set<string>();
  const exact = new Map<string,string>();
  // An explicit replacement is still validated against the block schema and factual checks.
  const quoted = /^(?:remplace[rz]?|change[rz]?|renomme[rz]?|modifie[rz]?|replace|set)\s+(?:(?:uniquement|seulement|juste|only)\s+)?(?:(?:le|la|the)\s+)?(titre(?: principal)?|title|heading|texte du bouton|libellé du bouton|bouton|button label|texte|paragraphe|paragraph|text)\s+(?:(?:de ce bloc|du bloc|de cette section|of this block|of this section)\s+)?(?:par|en|to|with)\s*(?:«\s*([^»]+?)\s*»|“([^”]+)”|"([^"]+)")\s*[.,;!]?\s*(?:(?:conserve|garde|préserve|sans|ne|keep|preserve|without|do not)\b.*)?$/iu.exec(instruction.trim())
    ?? /^(başlığı|başlık|metni|paragrafı|düğme(?:nin)? metnini|buton(?:un)? metnini)\s*(?:«\s*([^»]+?)\s*»|“([^”]+)”|"([^"]+)")\s*(?:olarak (?:değiştir|ayarla)|yap|ile değiştir)\s*[.!]?$/iu.exec(instruction.trim());
  if (quoted) {
    const label=quoted[1].toLowerCase();
    const field=/bouton|button|düğme|buton/u.test(label)?"ctaLabel":/titre|title|heading|başl/u.test(label)?hero?"heroHeading":"title":"body";
    exact.set(field,quoted[2]??quoted[3]??quoted[4]);
  }
  for (const clause of request.split(/[,.;!?\n]/u)) {
    const hex = clause.match(/#[a-f0-9]{6}\b/gu) ?? [];
    const direction = clause.match(/\b(?:gauche|droite|left|right|centre\w*|center\w*|saga|sola|ortala|ortaya|merkeze)\b/gu) ?? [];
    for (const field of fieldsIn(clause,hero)) {
      requested.add(field);
      if (hex.length===1 && (field==="background" || field.endsWith("Color"))) exact.set(field,hex[0]);
      if (direction.length===1 && (field==="mediaSide" || field.endsWith("Align"))) {
        const value = ["gauche","left","sola"].includes(direction[0])?"left":["droite","right","saga"].includes(direction[0])?"right":"center";
        if (field!=="mediaSide" || value!=="center") exact.set(field,value);
      }
    }
  }
  const heading = hero ? "heroHeading" : "title";
  const onlyHeading = requested.size === 1 && requested.has(heading);
  // "Keep the text" protects all copy unless a distinct heading was explicitly
  // requested. Explicit protection of the heading or all words still wins.
  if (keepText) for (const key of contentKeys) if (key !== heading || !onlyHeading) protectedFields.add(key);
  const hasHeading = changes.some(change => change.field === heading);
  return changes.flatMap(change=>{
    // In a hero, title is the eyebrow. Some models use the generic title
    // field even for a request explicitly limited to the main heading.
    const field=hero && onlyHeading && !hasHeading && change.field==="title" ? heading : change.field;
    if (quoted && !exact.has(field)) return [];
    if (protectedFields.has(field) || (requested.size && !requested.has(field))) return [];
    return [{field,value:exact.get(field) ?? change.value}];
  });
}
