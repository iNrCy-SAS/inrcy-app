type Change = { field: string; value: string | string[] | number[] };

// The provider may volunteer other valid changes in the same block. Only narrow an
// explicit request. Free-form directions and other languages still use the full tab.
function fieldsIn(text: string, hero: boolean) {
  const keys = new Set<string>();
  const rest = text
    .replace(/\b(?:(?:texte|libelle|titre|intitule) (?:du |de l['’])?)?(?:bouton|appel a l['’]action|cta|button(?: text| label)?)\b/gu, () => { keys.add("ctaLabel");return ""; })
    .replace(/\b(?:sur[- ]?titre|eyebrow|kicker)\b/gu, () => { keys.add("title");return ""; });
  if (/\b(?:titre|h1|headline|title|heading)\b/u.test(rest)) keys.add(hero?"heroHeading":"title");
  if (/\b(?:paragraphe|texte|description|introduction|accroche|body|paragraph|copy|text)\b/u.test(rest)) keys.add("body");
  if (/\b(?:liste|puces?|points? cles|items|bullets?|list)\b/u.test(rest)) keys.add("items");
  if (/\b(?:fond|arriere[- ]plan|background)\b/u.test(rest)) keys.add("background");
  if (/\b(?:photos?|images?|visuels?|pictures?)\b/u.test(rest)) keys.add("photos");
  if (/\b(?:disposition|composition|mise en page|layout|mosaique|bento|carrousel|carousel|grille|grid)\b/u.test(rest)) keys.add(hero?"heroLayout":"layout");
  if (/\b(?:densite|density|espacement|aer[ée]e?|compacte?|spacing)\b/u.test(rest)) keys.add("density");
  return keys;
}

export function requestedBlockChanges(instruction:string, hero:boolean, changes:Change[]) {
  const text = instruction.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase()
    .replace(/«[^»]+»|“[^”]+”|"[^"]+"/gu," ");
  const protectedFields = new Set<string>();
  const clauses = text.replace(/\b(?:et|mais|and|but)\s+(?=(?:change|modifie|raccourcis|ajoute|mets|applique|reecris|remplace|redige|reformule|simplifie|shorten|edit|add|rewrite|replace|set|make|update)\b)/gu,", ");
  const request = clauses.replace(/\b(?:sans (?:toucher|modifier|changer|reecrire|retoucher)|ne (?:change|modifie|touche|reecris) (?:pas|plus)|garde|conserve|preserve|keep|without (?:changing|editing|touching)|do not (?:change|edit|touch))\b[^,.;!?]*/gu,
    clause => {
      for (const key of fieldsIn(clause,hero)) protectedFields.add(key);
      if (/\b(?:texte|text|copy|mots|words)\b/u.test(clause)) for (const key of ["heroHeading","title","body","ctaLabel","items"]) protectedFields.add(key);
      return " ";
    });
  const requested = fieldsIn(request,hero);
  const colours = request.match(/#[a-f0-9]{6}\b/gu) ?? [];
  if (/\b(?:style|design|apparence|ambiance|look)\b/u.test(request)) {
    requested.add(hero?"heroLayout":"layout");requested.add("density");requested.add("background");
  }
  if (/\b(?:contenu|redaction|wording|content)\b/u.test(request)) {
    for (const key of ["heroHeading","title","body","ctaLabel","items"]) requested.add(key);
  }
  return changes.flatMap(change=>{
    const {field}=change;
    if (protectedFields.has(field) || (requested.size && !requested.has(field))) return [];
    if (field==="background" && requested.has("background") && colours.length===1) return [{field,value:colours[0]}];
    return [change];
  });
}
