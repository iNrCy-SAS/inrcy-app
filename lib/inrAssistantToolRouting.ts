import { inrAssistantRoutingText, inrAssistantRequiredTools, inrAssistantRequestClauses, isInrAssistantAdvertisingRequest, isInrAssistantAttachedFileRequest } from "./inrAssistantTaskPolicy.ts";
import { INR_ASSISTANT_COMMANDS, inrAssistantSettingTargets, type InrAssistantCommandFamily } from "./inrAssistantCommandRegistry.ts";
export { inrAssistantRoutingText, inrAssistantRequiredTools, inrAssistantTaskOutcome } from "./inrAssistantTaskPolicy.ts";
export { verifiedInrAssistantCapabilityLimit } from "./inrAssistantCapabilities.ts";
export type InrAssistantToolFamily = InrAssistantCommandFamily;

/** Select schemas for an explicit reference to the current media selection.
 * Client IDs remain untrusted: native tools and the UI protocol verify ownership
 * and the exact selection again before producing any browser command. */
export function inrAssistantSelectionToolHints(message: string, screen?: {
  pathname: string;
  selectedMediaIds?: string[];
  selectionOverflow?: boolean;
}): string[] {
  if (screen?.pathname !== "/dashboard/mediatheque" || screen.selectionOverflow ||
      !screen.selectedMediaIds?.length || screen.selectedMediaIds.length > 25 ||
      new Set(screen.selectedMediaIds).size !== screen.selectedMediaIds.length ||
      screen.selectedMediaIds.some(id => !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))) return [];
  const hints = new Set<string>();
  if (/\b(?:ne|pas|sans|jamais|si|not|never|if)\b/.test(inrAssistantRoutingText(message))) return [];
  for (const clause of inrAssistantRequestClauses(message)) {
    if (/\b(?:ne|pas|sans|jamais|si|not|never|if)\b/.test(clause)) continue;
    if (/^telecharge(?:z|r)?\b.{0,60}\bselection\b/.test(clause)) hints.add("prepareMediaDownload");
    if (/^supprime(?:z|r)?\b.{0,60}\bselection\b/.test(clause)) hints.add("applyMediaDeletion");
  }
  return [...hints];
}

/** This only limits schema cost. It never grants a right or authorizes an action. */
export function selectInrAssistantToolFamilies(latest: string, recentUserMessages: string[] = []): Set<InrAssistantToolFamily> {
  const text = inrAssistantRoutingText([latest, ...recentUserMessages.slice(-2)].join(" ")).slice(0, 12_000);
  const families = new Set<InrAssistantToolFamily>();
  if (/\b(?:images?|videos?|photos?|medias?|visuel|affiche|flyer|studio|dessin|illustration|retouch|fond|logo)\b|图片|视频|รูป|วิดีโอ/.test(text)) families.add("media");
  if (/inrsend|inr.send/.test(text)) families.add("publication");
  if (/\b(?:publications?|publie|publier|poste[rz]?|posts?|booster|program(?:me|mer|mation)|calendrier editorial|schedule|publish|brouillons?|contenu(?:s)?|redige)\b|发布|โพสต์/.test(text)) families.add("publication");
  if (/\b(?:adn|dna|ctas?|configuration|reglages?|emoji|consignes?|horaires|valeurs|missions?|connecter|connexion|canaux|canal|vouvoiement|tutoiement|ton|tone)\b|appels? a l.action|设置|企业|连接|บริษัท|เชื่อมต่อ/.test(text) ||
    /\b(?:bouton|appeler|call)\b.{0,70}\b(?:facebook|instagram|google|site|telephone)\b|\b(?:telephone|site)\b.{0,70}\bbouton\b/.test(text) ||
    /\b(?:telephone|numero|site|website|lien).{0,70}\b(?:partout|tous|toutes|contenus|publications)\b/.test(text) ||
    /\b(?:complete|remplis|modifie|ajoute|change|mets).{0,60}\b(?:entreprise|business|services|prestations|ton|tone|style)\b/.test(text)) families.add("business");
  if (/\b(?:identite|profession|metier|societe|adresse|postal|ville|telephone|profil|google|facebook|instagram|linkedin|pinterest|threads|snapchat|blue\s?sky|bsky|daily\s?motion|tiktok|youtube|twitter)\b/.test(text)) families.add("business");
  if (/\b(?:abonnement|abonner|souscrire|souscription|resilier|resiliation|facturation|standard|premium|founder|stripe|agents?|automatisation|planning|rapport|bilan|active|desactive)\b|订阅|สมัคร/.test(text)) families.add("management");
  if (/\b(?:crm|clients?|prospects?|contacts?|agenda|rendez.vous|rdv|calendar|campagnes?|email|emails?|mail|mails|newsletter|courriel|fidelis|propuls|reputation|avis|mediatheque|tags?)\b|评论|邮件|客户|อีเมล/.test(text)) families.add("workspace");
  if ([latest, ...recentUserMessages.slice(-2)].flatMap(inrAssistantRequestClauses).some(clause => !isInrAssistantAttachedFileRequest(clause) && /\b(?:crm|devis|factures?|encaisser|clients?|prospects?|contacts?)\b/.test(clause))) families.add("commercial");
  if (isInrAssistantAdvertisingRequest(latest) || recentUserMessages.slice(-2).some(isInrAssistantAdvertisingRequest)) families.add("advertising");
  if (/notification|inr.?badge|qr.code|\bpreferences\b|(?:reglag|parametr|configur|criteres?|defaut).{0,65}(?:studio|generateur|calendar|agenda|devis|facture|tiktok)|(?:studio|generateur|calendar|agenda|devis|facture|tiktok).{0,65}(?:reglag|parametr|configur|criteres?|defaut)/.test(text)) families.add("settings");
  if (inrAssistantSettingTargets(text).length) families.add("settings");
  if (/\bap-[a-f0-9]{12}\b/.test(text)) families.add("workspace");
  // Every tracked goal must expose its implementing family. Never duplicate
  // the command catalogue with a second, drifting list of keyword gates.
  for (const name of inrAssistantRequiredTools(latest)) {
    const family=INR_ASSISTANT_COMMANDS[name]?.family;
    if (family) families.add(family);
  }
  return families;
}
