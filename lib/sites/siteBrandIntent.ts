type Background = "white" | "light" | "dark";
type RequestedBackground = Background | "avoid-dark" | `#${string}`;
type Request = { background: RequestedBackground | null; paletteChange: boolean | null; namedColor: boolean | null };

// Scope color/tone to the object it describes. A black heading on a white page
// is not an instruction to paint the page black.
const backgrounds = "fond|arriere[- ]plan|background|site|website|page|theme|mode|fondo|sfondo|fundo|hintergrund(?:farbe)?|achtergrond(?:kleur)?|tema";
const links = "en|de|color|colour|couleur|est|soit|doit|etre|is|should|be|to|in|a|auf|ist|soll|sein|moet|zijn";
const tones: Record<Background, string> = {
  white: "blanc(?:he)?|white|blanco|bianco|branco|weiss(?:e[rsnm]?)?|wit(?:te)?",
  light: "clair(?:e)?|light|claro|chiaro|hell(?:e[rsnm]?)?|licht(?:e)?",
  dark: "noir(?:e)?|sombre|fonce(?:e)?|anthracite|dark|black|negro|oscuro|nero|scuro|preto|escuro|schwarz(?:e[rsnm]?)?|dunk(?:el|le[rsnm]?)|zwart(?:e)?|donker(?:e)?",
};
const eastAsian: Record<Background, string> = {
  white: "白色?|白い|สีขาว|ขาว", light: "浅色?|淺色?|สีอ่อน|อ่อน", dark: "黑色?|黒色?|深色|暗色|สีดำ|ดำ|สีเข้ม|เข้ม",
};

const backgroundsByTone = (Object.keys(tones) as Background[]).map(tone => {
  const noun = "(?:" + backgrounds + ")", color = "(?:" + tones[tone] + ")";
  const localNoun = "(?:背景(?:色)?|พื้นหลัง)", localTone = "(?:" + eastAsian[tone] + ")";
  const words = "\\b(?:" + noun + "(?:\\s+(?:" + links + ")){0,3}\\s+" + color + "|" + color + "\\s+" + noun + ")\\b";
  const adjacent = localNoun + "\\s*(?:设为|設為|为|為|เป็น)?\\s*" + localTone + "|" + localTone + "\\s*" + localNoun;
  return { tone, pattern: new RegExp(words + "|" + adjacent, "gu") };
});

const paletteVerb = "chang(?:e|er|es|ez|ing)|remplac(?:e|er|ez)|ignor(?:e|er|ez)|replace|switch|cambi(?:a|ar)|sostituisci|mudar|mude|altere|ander(?:e|n)|verander(?:en)?|vervang";
const determiner = "la|le|les|ma|mes|sa|ses|nos|de|des|du|the|my|our|brand|colour|color|el|los|las|il|i|a|as|o|os|die|das|der|deine|de|het|mijn";
const paletteNoun = "charte(?: graphique)?|palette|couleurs?|colou?rs?|paleta|colores|tavolozza|colori|cores|farbpalette|farben|kleurenpalet|kleuren";
const paletteRequest = new RegExp("\\b(?:(?:" + paletteVerb + ")(?:\\s+(?:pas|jamais))?(?:\\s+(?:" + determiner + ")){0,4}\\s+(?:" + paletteNoun + ")|(?:nouvelle|new|nueva|nuova|nova|neue|nieuw)\\s+(?:" + paletteNoun + "))\\b|(?:更改|更换|更換|修改)(?:品牌)?(?:配色|色板)|เปลี่ยนชุดสี", "gu");
const keepPalette = new RegExp("\\b(?:garde|gardez|conserve|conservez|preserve|keep|retain|mantener|conserva|behalte|behoud)(?:\\s+(?:" + determiner + ")){0,4}\\s+(?:" + paletteNoun + ")\\b", "u");
const backgroundHex = new RegExp("\\b(?:" + backgrounds + ")(?:\\s+(?:" + links + ")){0,3}\\s+(#[a-f0-9]{6})\\b", "gu");
const backgroundColon = new RegExp("\\b(" + backgrounds + ")\\s*[:：]\\s*", "gu");
const namedColor = /\b(?:rouge|orange|jaune|vert|bleu|violet|rose|red|yellow|green|blue|purple|pink)\b|#[a-f0-9]{6}\b/gu;
const negation = /\b(?:ne|pas|jamais|sans|aucune?|non|evit(?:e|er|ez)|refus(?:e|er)|ni|au lieu|plutot que|no|not|never|avoid|without|don['’]t|instead of|rather than|sin|nunca|evita|senza|mai|nao|sem|nicht|kein(?:e[rsnm]?)?|nie|ohne|vermeid\w*|niet|geen|nooit|zonder)\b|(?:不要|不用|禁止|别用|別用|ไม่ใช้|ไม่ต้อง|ไม่เอา|ห้าม)/u;
const trailingBan = /^\s*(?:est\s+|is\s+)?(?:interdit[e]?|a eviter|a proscrire|non souhaite|prohibit(?:ed)?|forbidden|not allowed|to avoid|verboten|prohibido|vietato|proibido|verboden)\b/u;

function isNegated(clause: string, match: RegExpMatchArray) {
  const prefix = clause.slice(0, match.index).split(/\s+/u).slice(-7).join(" ");
  const suffix = clause.slice(match.index! + match[0].length);
  return negation.test(prefix + " " + match[0]) || trailingBan.test(suffix);
}

function readRequest(input: string): Request {
  const normalized = input.normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC").toLowerCase()
    .replace(/ß/gu, "ss").replace(backgroundColon, "$1 ");
  let background: RequestedBackground | null = null, forbidsDark = false;
  let paletteChange: boolean | null = null, color: boolean | null = null;
  for (const clause of normalized.split(/[.,;:!?\n，。；]+|\b(?:mais|but|pero|aber|maar|mas)\b/gu)) {
    const matches = backgroundsByTone.flatMap(({ tone, pattern }) =>
      [...clause.matchAll(pattern)].map(match => ({ tone, match }))).sort((a, b) => a.match.index! - b.match.index!);
    for (const { tone, match } of matches) {
      if (tone === "dark" && /^\s+(?:et blanc|and white)\b/u.test(clause.slice(match.index! + match[0].length))) continue;
      if (isNegated(clause, match)) {
        if (tone === "dark") forbidsDark = true;
      } else {
        background = tone;
      }
    }
    for (const match of clause.matchAll(backgroundHex)) {
      if (!isNegated(clause, match)) background = match[1] as `#${string}`;
    }
    for (const match of clause.matchAll(paletteRequest)) {
      // Changing text/background colors does not authorize replacing the logo accent.
      if (/^\s+(?:(?:du|des|de la|of the|del)\s+)?(?:texte|text|fond|background|titres?|headings?)\b/u.test(clause.slice(match.index! + match[0].length))) continue;
      paletteChange = !isNegated(clause, match);
    }
    if (keepPalette.test(clause)) paletteChange = false;
    for (const match of clause.matchAll(namedColor)) color = !isNegated(clause, match);
  }
  if (forbidsDark && background !== "white" && background !== "light") background = "avoid-dark";
  return { background, paletteChange, namedColor: color };
}

export function siteBrandIntent(instruction: string, visualDirection = "") {
  const request = readRequest(instruction), preferences = readRequest(visualDirection);
  return { background: request.background ?? preferences.background,
    paletteChange: request.paletteChange ?? preferences.paletteChange ?? false,
    namedColor: request.namedColor ?? preferences.namedColor ?? false };
}
