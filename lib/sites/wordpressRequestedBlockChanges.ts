import "server-only";
import { parseFragment } from "parse5";
import { SiteApiError } from "./access";
import { gutenbergTextRanges } from "./wordpressGutenbergText";
import { wordPressBlockMap } from "./wordpressBlockMap";
import { changeBlock, type BlockItem, type BlockOperation, type BlockProof } from "./wordpressBlocks";
import { validateWordPressContentPatch, type WordPressContentDocument } from "./wordpressContent";

type Selection = {field:string;start:number;end:number;text:string;request:string};
type StructuralOperation = Exclude<BlockOperation,{kind:"image"|"link"}>;
type Plan = {operation:StructuralOperation;request:string;context:string;blockName:string|null;explicitColor?:string};
const unclear = ():never => { throw new SiteApiError("SITE_WORDPRESS_REQUEST_UNCLEAR",422); };
const unsupported = ():never => { throw new SiteApiError("SITE_WORDPRESS_REQUEST_UNSUPPORTED",422); };
const invalid = ():never => { throw new SiteApiError("SITE_AI_INVALID_RESPONSE",502); };
const normalize = (s:string) => s.normalize("NFC").trim().replace(/\s+/gu," ");
const plain = (s:string) => normalize(s).normalize("NFD").replace(/[\u0300-\u036f]/gu,"").toLowerCase().replaceAll("ı","i").replaceAll("’","'");
const quoted = /«([^»]*)»|“([^”]*)”|"([^"]*)"/gu;
const quoteText = (match:RegExpMatchArray) => normalize(match[1] ?? match[2] ?? match[3]);
const addType = /^(?:(?:r?ajoute[rz]?|insere[rz]?|cree[rz]?|redige[rz]?)(?:[- ]moi)?|add|append|insert|create|write) (?:un |une |a |an |l'|the )?(?:nouveau |nouvel |nouvelle |new |court |petit |short )?(?:bloc[k]? )?(paragraphe?|intertitre|sous[- ]titre|titre|heading|h2|bouton|button|cta|image|bloc[k]?(?: de texte)?|text block)\b/u;
const removeVerb = /^(?:supprime[rz]?|retire[rz]?|enleve[rz]?|efface[rz]?|delete|remove) /u;
const removeTarget = /^(?:ce |cet |cette |le |la |l'|the |this |selected |the selected )?(bloc[k]?|paragraphe?|intertitre|titre|heading|image|bouton|button|section|groupe|group)(?: selectionne[e]?)?(?: @)?$/u;
const moveVerb = /^(?:(?:re)?monte[rz]?|descends?|descendre|deplace[rz]?|bouge[rz]?|move|shift|raise|lower)\b/u;
const colorVerb = /^(?:passe[rz]?|mets?|mettre|change[rz]?|modifie[rz]?|applique[rz]?|colore[rz]?|recolore[rz]?|rends?|color|change|set|make|turn|paint|fond|couleur|background)\b/u;
const colorWords = /\b(?:fond|arriere[- ]plan|background|couleur|color|colour|colore[rz]?|recolore[rz]?|bleu|rouge|vert|jaune|rose|mauve|violet|orange|blanc|noir|gris|beige|dore|brun|turquoise|marine|bordeaux|indigo|corail|ivoire|red|green|blue|yellow|purple|pink|white|black|gr[ae]y|navy|brown|teal|gold)e?\b|#[a-f0-9]{3,8}\b/u;
const targetType = (name:string, type?:string) => {
  if (!type || /^bloc/u.test(type)) return true;
  if (/^paragrap/u.test(type)) return ["paragraph","p"].includes(name);
  if (/titre|heading/u.test(type)) return /^(?:heading|h[1-6])$/u.test(name);
  if (type==="image") return ["image","img"].includes(name);
  if (type==="button" || type==="bouton") return name==="button" || name==="a";
  return ["group","section","div","article"].includes(name);
};
const once = <T>(matches:T[]) => matches.length===1 ? matches[0] : unclear();

// Recognize the concrete examples shown by the translated assistant. Only
// the classifier uses these aliases. The provider receives the original request.
function blockCommand(request:string) {
  const command = plain(request.replace(quoted,"@")).replace(/^(?:peux[- ]tu |pourrais[- ]tu |pouvez[- ]vous |tu peux |je (?:veux|souhaite|voudrais) |merci de |please |could you |can you )/u,"")
    .replace(/[.!?。]+$/u,"").replace(/,? (?:stp|svp|s'il te plait|s'il vous plait|please)$/u,"").trim();
  const localized = command
    .replace(/^(?:anade un parrafo|aggiungi un paragrafo|adicione um paragrafo|fuge einen absatz hinzu|voeg een alinea toe|bir paragraf ekle|添加一个段落|เพิ่มย่อหน้า)/u,"add a paragraph ")
    .replace(/^(?:cambia el color del titulo|cambia il colore del titolo|altere a cor do titulo|andere die farbe der uberschrift|wijzig de kleur van de kop|basligin rengini degistir|更改标题颜色|เปลี่ยนสีหัวข้อ)/u,"change the heading color ");
  return localized.trim();
}

// Scope is resolved from the authenticated revision. The model never chooses
// a block, a destination, a URL, a destructive action or a CSS property.
export function siteRequestedBlockChanges(document:WordPressContentDocument, instruction:string, selection:Selection|null, objective?:"seo"):Plan|null {
  const marker = /^\[BLOCK:(0|[1-9]\d{0,5})\]\s+/u.exec(instruction);
  if (/^\[BLOCK:/iu.test(instruction) && !marker) return unclear();
  const request = selection?.request ?? instruction.slice(marker?.[0].length ?? 0).trim();
  if (marker && !request) return unclear();
  const command = blockCommand(request);
  const add = addType.exec(command), move = moveVerb.test(command);
  const remove = removeVerb.test(command) && /\b(?:bloc[k]?|paragraphe?|intertitre|titre|heading|image|bouton|button|section|groupe|group)\b/u.test(command);
  const color = colorVerb.test(command) && colorWords.test(command);
  if (!add && !move && !remove && !color) return marker ? unsupported() : null;
  if (objective || selection && selection.field!=="content") return unsupported();
  const {raw,rawTruncated,editableRanges} = document.content;
  if (raw===null || rawTruncated || !document.editableFields.includes("content") || document.status==="trash"
    || !["classic","gutenberg"].includes(document.editor.kind)) throw new SiteApiError("SITE_EDITOR_UNSUPPORTED",422);
  if (!add && /\b(?:tous|toutes|all|plusieurs|chaque|every)\b/u.test(command)
    || /\b(?:sauf|except|never|not|pas|jamais)\b|(?:\bet\b|\bpuis\b|\band\b|[,;]) (?:supprime|retire|efface|ajoute|insere|change|modifie|deplace|colore|passe|mets|move|add|remove|delete|set)/u.test(command)) return unclear();
  const map = document.content.blockMap ?? wordPressBlockMap(raw,editableRanges);
  const innermost = (start:number,end:number) => map.blocks.filter(b=>b.start<=start && end<=b.end).at(-1) ?? unsupported();
  const ranges = editableRanges ?? gutenbergTextRanges(raw);
  const read = ({start,end}:{start:number;end:number}) => {
    const node=parseFragment(raw.slice(start,end)).childNodes[0];
    return node && "value" in node ? normalize(node.value) : "";
  };
  const quotes = Array.from(request.matchAll(quoted),quoteText);
  const removeNoun = remove ? removeTarget.exec(command.replace(removeVerb,""))?.[1] : undefined;
  if (remove && (!removeNoun || !selection && !marker && !quotes.length)) return unclear();
  const noun = removeNoun ?? (!add ? /\b(paragraphe?|intertitre|titre|heading|bouton|button|image|section|groupe|group)\b/u.exec(command)?.[1] : undefined);
  let block:BlockItem|undefined;
  if (marker) block=once(map.blocks.filter(b=>b.start===Number(marker[1])));
  if (selection) block=innermost(selection.start,selection.end);
  if (add && /\b(?:avant|debut|before|beginning|start|top)\b/u.test(command)) return unsupported();
  const after = add && /\b(?:apres|after)\b/u.test(command);
  if (after && !block && !/ (?:apres|after) @/u.test(command)) return unclear();
  if ((!add || after) && quotes.length) {
    const needle = once(quotes);
    if (!needle) return unclear();
    const match = once(ranges.filter(r=>(!block || r.start>=block.start && r.end<=block.end) && read(r)===needle));
    const matched = innermost(match.start,match.end);
    if (block && block.start!==matched.start) return unclear();
    block=matched;
  }
  if (!block && !add) block=once(map.blocks.filter(b=>targetType(b.name,noun)));
  if (block && !targetType(block.name,noun)) return unclear();
  // A click on a text node must never delete or move an enclosing layout.
  if (block && !marker && ["section","article","group","columns","column","div","list","ul","ol","buttons","quote","blockquote"].includes(block.name)) return unclear();
  const start=block?.start ?? -1;
  let operation:StructuralOperation, explicitColor:string|undefined;
  if (add) {
    const type = /titre|heading|h2/u.test(add[1]) ? "heading" : /bouton|button|cta/u.test(add[1]) ? "button" : add[1]==="image" ? "image" : "paragraph";
    if (/\b(?:h[13-6]|seo|meta)\b/u.test(command) && type==="heading" || /^bloc/u.test(add[1]) && /^ (?:image|de galerie|de video|de code|html|de formulaire|de colonnes)\b/u.test(command.slice(add[0].length))) return unsupported();
    const urls = Array.from(request.matchAll(/(?:^|\s|["«“])((?:https:\/\/|\/(?!\/))[^\s<>»”"]*)/giu),m=>m[1]);
    if (urls.length && type!=="button" && type!=="image") return unsupported();
    const url = type==="button" || type==="image" ? once(urls) : "";
    operation={kind:"add",type,start,url,text:"…"};
  } else if (remove) operation={kind:"remove",start};
  else if (move) {
    const up=/^(?:(?:re)?monte[rz]?|raise)\b|\b(?:haut|dessus|up)\b/u.test(command);
    const down=/^(?:descends?|descendre|lower)\b|\b(?:bas|dessous|down)\b/u.test(command);
    if (up===down || /\d|\b(?:tout|first|last|deux|debut|fin|before|after|avant|apres)\b/u.test(command)) return unclear();
    operation={kind:up ? "up" : "down",start};
  } else {
    const background=/\b(?:fond|arriere[- ]plan|background)\b/u.test(command);
    if (/\b(?:bordure|border|ombre|shadow|theme|page|site)\b/u.test(command) || background && /\b(?:et|and)\b/u.test(command)) return unsupported();
    if (command.includes("#")) {
      const hex=once(command.match(/#[a-f0-9]{6}\b|#[a-f0-9]{3}\b/gu) ?? []);
      explicitColor=hex.length===4 ? "#"+Array.from(hex.slice(1),c=>c+c).join("") : hex;
    }
    operation={kind:"color",start,target:background ? "background" : "text",color:explicitColor ?? "#123456"};
  }
  // Refuse an impossible move, a protected style or a last-block deletion
  // before reserving a credit. The final operation is independently replayed.
  try { changeBlock(raw,map,document.editor.kind==="gutenberg",operation); }
  catch { return unsupported(); }
  const context = selection?.text ?? ranges.filter(r=>!block || r.start>=block.start && r.end<=block.end)
    .slice(0,30).map(read).join("\n").slice(0,3500);
  return {operation,blockName:block?.name ?? null,context,request,explicitColor};
}

export function resolveWordPressBlockResponse(document:WordPressContentDocument, plan:Plan, response:Record<string,unknown>) {
  if (!response || Object.keys(response).sort().join()!=="action,color,outcome,summary,text"
    || typeof response.summary!=="string" || response.summary.length>800) return invalid();
  if (response.outcome!=="ready") {
    if (response.action!==null || response.text!==null || response.color!==null) return invalid();
    if (response.outcome==="clarify") return unclear();
    if (response.outcome==="unsupported") return unsupported();
    if (response.outcome==="unchanged") throw new SiteApiError("SITE_NOTHING_TO_APPLY",422);
    return invalid();
  }
  let operation=plan.operation;
  if (response.action!==operation.kind || operation.kind!=="add" && response.text!==null
    || operation.kind!=="color" && response.color!==null || !response.summary.trim() || /[<>\u0000]/u.test(response.summary)) return invalid();
  if (operation.kind==="add") {
    if (typeof response.text!=="string" || !response.text.trim() || response.text.length>4000
      || /[\p{Cc}<>\[\]]|https?:\/\/|&(?:#\d+|#x[\da-f]+|[a-z]+);/iu.test(response.text)) return invalid();
    const facts = (s:string) => s.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}|\d+(?:[.,:]\d+)*(?:\s*[%€$£])?/giu) ?? [];
    const allowed = new Set(facts(plan.request.replace(operation.url,"")+" "+plan.context));
    if (facts(response.text).some(token=>!allowed.has(token))) return invalid();
    operation={...operation,text:response.text.trim()};
  } else if (operation.kind==="color") {
    if (typeof response.color!=="string" || !/^#[a-f0-9]{6}$/iu.test(response.color)
      || plan.explicitColor && response.color.toLowerCase()!==plan.explicitColor) return invalid();
    operation={...operation,color:response.color.toLowerCase()};
  }
  const blockProof:BlockProof={operation,reverse:false};
  const raw=document.content.raw!;
  try {
    const map=document.content.blockMap ?? wordPressBlockMap(raw,document.content.editableRanges);
    const content=changeBlock(raw,map,document.editor.kind==="gutenberg",operation);
    if (raw===content) throw new SiteApiError("SITE_NOTHING_TO_APPLY",422);
    const patch={content};
    validateWordPressContentPatch(document,patch,undefined,blockProof);
    return {patch,blockProof,summary:response.summary.trim()};
  } catch (error) {
    if (error instanceof SiteApiError) throw error;
    return invalid();
  }
}
