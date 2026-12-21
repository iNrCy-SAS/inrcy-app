import type { WidgetFont, WidgetStyle } from "./wordpressWidgetStyle";

// A quoted heading identifies the widget. Colours, sizes or alignment inside
// that heading are not instructions to restyle it.
export const appearanceCommand = (instruction: string) => instruction
  .replace(/[«“"「][^»”"」\n]+[»”"」]/gu, " ").normalize("NFKD").toLowerCase()
  .replace(/[\u0300-\u036f]/gu, "").replace(/ı/gu, "i").replace(/ß/gu, "ss").replace(/\s+/gu, " ")
  .replace(/\b(?:sans (?:modifier|changer|toucher|alterer)|without (?:touching|changing|altering))\b[^,;.!?]*/gu, " ").trim();

const swatch = /#[a-f0-9]{3}(?:[a-f0-9]{3})?\b|\b(?:bleue?s?|rouges?|verte?s?|jaunes?|orange|roses?|violette?s?|violets?|noire?s?|blancs?|blanches?|grise?s?|marron|beige|doree?|turquoise|bordeaux|marine|fuchsia|pourpre|ocre|indigo|corail|cyan|magenta|blue|red|green|yellow|pink|purple|violet|black|white|gr[ae]y|brown|gold|navy|azul|roja?s?|rojo|verde|amarill[oa]|negr[oa]|blanc[oa]|ross[oa]|giall[oa]|ner[oa]|bianc[oa]|blu|vermelh[oa]|branc[oa]|pret[oa]|amarel[oa]|blau|rot|grun|gelb|schwarz|weiss|blauw|rood|groen|geel|zwart|wit|mavi|kirmizi|yesil|sari|siyah|beyaz)\b|[红蓝绿黄橙粉紫黑白灰金]色?|สี(?:แดง|น้ำเงิน|ฟ้า|เขียว|เหลือง|ดำ|ขาว)/gu;

// A preset explicitly named in the instruction cannot be substituted by
// another one. Consume "sans serif" before looking for the standalone serif.
export function requestedWidgetFonts(instruction: string): WidgetFont[] {
  const command = appearanceCommand(instruction);
  const requested: WidgetFont[] = [];
  const sans = /\b(?:sans[- ]serif|sans empattements?|system-ui|sans serifas?|serifenlos)\b|无衬线/gu;
  const rest = command.replace(sans, "");
  const family = /\b(?:police|font|typographie|typeface)\b/u.test(command);
  if (rest !== command || family && /\b(?:systeme?|moderne?)\b/u.test(command) || /\b(?:police|font) sans\b/u.test(command)) requested.push("sans");
  if (/\b(?:serif(?:as?)?|a empattements?|avec empattements?|georgia)\b|衬线/u.test(rest)
    || family && /\beditoriale?\b/u.test(command)) requested.push("serif");
  if (/\btrebuchet(?: ms)?\b/u.test(command) || family && /\b(?:rounded|arrondie?)\b/u.test(command)) requested.push("rounded");
  if (/\b(?:neo|arial narrow)\b/u.test(command) || family && /\b(?:graphique|graphic)\b/u.test(command)) requested.push("neo");
  return requested;
}

export function appearanceFields(instruction: string): (keyof WidgetStyle)[] {
  const command = appearanceCommand(instruction);
  const fields: (keyof WidgetStyle)[] = [];
  const background = /\b(?:fond|arriere[- ]plan|background|backdrop|fondo|sfondo|fundo|hintergrund\w*|achtergrond\w*|arka plan\w*|zemin)\b|背景|พื้นหลัง/u.test(command);
  const colours = command.match(swatch)?.length ?? 0;
  const foreground = /\b(?:couleurs?|colou?rs?|colores?|cor|cores|farbe\w*|kleur\w*|renk\w*|reng\w*|teinte|recolou?r\w*)\b|颜色|สี/u.test(command);
  const textColour = /\b(?:couleur (?:du |de la |de l )?(?:texte|titre|police)|(?:text|font|heading) colou?r|color (?:del|del testo|de) (?:texto|titulo|testo)|cor do texto|schriftfarbe|textfarbe|tekstkleur|yazi rengi)\b|(?:文字|字体|文本)颜色|สีข้อความ/u.test(command);
  if (textColour || (background ? colours >= 2 : foreground || colours > 0)) fields.push("color");
  if (background) fields.push("background");
  const line = /\b(?:interlignes?|(?:espace|espacement|hauteur) (?:de |des |entre les )?lignes?|line[- ]?(?:height|spacing)|interlineado|interlinea|entrelinha\w*|zeilen(?:abstand|hohe)|regel(?:hoogte|afstand)|satir (?:araligi|yuksekligi))\b|行(?:距|高)|ระยะห่างบรรทัด/u.test(command);
  const size = /\b(?:taille|agrandi\w*|grossi\w*|rapetiss\w*|retreci\w*|redui\w* (?:le titre|ce titre|le texte|ce texte)|plus (?:grand|gros|petit)\w*|(?:font|text)[- ]?size|bigger|larger|smaller|enlarge|shrink|tamano|agranda\w*|mas grande|dimensione|ingrandisci|rimpicciolisci|tamanho|maior|menor|schriftgrosse|vergrosser\w*|grosser|kleiner|lettergrootte|groter|boyut\w*|buyut\w*|kucult\w*)\b|字号|字体大小|放大|缩小|ขนาด(?:ตัวอักษร|ข้อความ)/u.test(command);
  if (size || (!line || /\d+\s*%/u.test(command)) && /\d+\s*(?:px|pixels?)\b/u.test(command)
    && !/\b(?:marge|espace|espacement|spacing|margin|padding|gap)\b/u.test(command)) fields.push("fontSize");
  if (/\b(?:align\w*|centr\w*|cent[ae]r\w*|a (?:gauche|droite)|(?:to the )?(?:left|right)|aline\w*|izquierda|derecha|alline\w*|sinistra|destra|alinh\w*|esquerda|direita|zentrier\w*|ausricht\w*|uitlijn\w*|hizala\w*|ortala\w*)\b|对齐|居中|จัด(?:ชิด|กึ่งกลาง)/u.test(command)) fields.push("align");
  if (line) fields.push("lineHeight");
  // Colour/size alone must not trigger a family change ("font size", "couleur de police").
  const family = command.replace(/\b(?:(?:couleur|taille) (?:de |de la )?police|font[- ]?(?:size|colou?r)|(?:taille|couleur) (?:du |de la )?caractere)\b|字体(?:大小|颜色)/gu, " ");
  const typeface = /\b(?:police|typographie|typeface|font(?:[- ]family)?|schriftart|lettertype|tipografia|fuente|fonte|tipo di carattere|yazi tipi)\b|字体|แบบอักษร/u.test(family);
  if (requestedWidgetFonts(instruction).length || typeface && (!fields.length || /\b(?:change\w* (?:la |the )?(?:police|font)|font[- ]family|typographie|typeface)\b/u.test(family))) fields.push("font");
  return fields;
}
