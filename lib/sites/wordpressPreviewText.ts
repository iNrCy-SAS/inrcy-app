// wptexturize and French typography filters can alter punctuation in the REST
// response and the public theme. Both sides already decoded HTML entities once.
// Never strip accents, fold case or match a substring of a different text.
export function normalizedText(text: string): string {
  return text.normalize("NFC")
    .replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"')
    .replace(/«[\u00a0\u202f ]?/gu, '"').replace(/[\u00a0\u202f ]?»/gu, '"')
    .replace(/…/gu, "...").replace(/\s+/gu, " ").trim()
    .replace(/ (?:–|-) /gu, " - ");
}
