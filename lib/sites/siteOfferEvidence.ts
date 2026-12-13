/** A public offer slot must have a distinct source. Three substrings of one
 * service, or towns listed in a business description, cannot fill three slots. */
type OfferSource = { services?: readonly string[]; serviceAreas?: readonly string[]; description?: string | null; offerNotes?: string };
const normal = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const contains = (text: string, label: string) => (" " + text + " ").includes(" " + label + " ");
const delimiter = /\s*[,;|•、，；\n]\s*|\s+(?:et|ou|and|or|und|oder|y|o|e)\s+|[和及與与]|และ/iu;
const offerCue = /(?<![\p{L}])(?:propos(?:e|ons|ées?|és?)|offr(?:e|ons)|prestations?|services?|spécialités?|offer(?:s|ing)?|provides?|bieten|bietet|leistungen|aanbod|bieden|ofrecemos|ofrece|servicios|oferecemos|serviços|offriamo|servizi)(?![\p{L}])\s*[:：]?\s*|(?:提供|服务|服務|ให้บริการ)\s*[:：]?\s*/iu;
const locationCue = /(?<![\p{L}])(?:à|près de|autour de|intervenons|desservons|secteur|zone|situé|implanté|based in|located in|serving|near|ubicado|sede|ansässig|gevestigd)\s|地区|地區|พื้นที่/iu;
const startsWithArea = /^\s*(?:à|au|aux|en|sur|in|around|near|für|für den Raum|cerca de|nei pressi di)\s/iu;

export function siteOfferEvidence(source: OfferSource): string[] {
  const named = [...new Set((source.services ?? []).map(normal).filter(Boolean))];
  const areas = new Set((source.serviceAreas ?? []).map(normal));
  const evidence = [...named];
  // Protect a named compound before splitting conjunctions in surrounding prose.
  const namedPatterns = named.sort((a, b) => b.length - a.length).map(name =>
    new RegExp("(?<![\\p{L}\\p{N}])" + name.split(" ").join("[^\\p{L}\\p{N}]+") + "(?![\\p{L}\\p{N}])", "giu"));
  for (const [text, notes] of [[source.description, false], [source.offerNotes, true]] as const) {
    if (!text) continue;
    for (const sentence of text.split(/[.!?。！？]+/u)) {
      const cue = offerCue.exec(sentence);
      let list = cue ? sentence.slice(cue.index + cue[0].length) : sentence;
      if (!list.trim() || startsWithArea.test(list) || !cue && locationCue.test(list)) continue;
      for (const known of namedPatterns) list = list.replace(known, "\u0000");
      if (cue && /aanbod|bieden/iu.test(cue[0])) list = list.replace(/\s+(?:en|of)\s+/giu, ",");
      const entries = list.split(delimiter).map(entry => entry.trim()).filter(Boolean);
      // Besides explicit offer prose, a bare enumeration is an accepted source.
      if (!cue && !notes && (entries.length < 2 || entries.some(entry => entry.split(" ").length > 8))) continue;
      for (const raw of entries) {
        if (raw.includes("\u0000")) continue;
        const entry = normal(raw);
        if (entry && !areas.has(entry) && !evidence.some(known => contains(entry, known) || contains(known, entry))) evidence.push(entry);
      }
    }
  }
  return evidence;
}

export function distinctSiteOfferLabels(labels: readonly string[], evidence: readonly string[]): boolean {
  const choices = labels.map(label => evidence.flatMap((source, index) => contains(source, normal(label)) ? [index] : []))
    .sort((a, b) => a.length - b.length);
  const assign = (position: number, used: number[]): boolean => position === choices.length
    || choices[position].some(index => !used.includes(index) && assign(position + 1, [...used, index]));
  return new Set(labels.map(normal)).size === labels.length && assign(0, []);
}
