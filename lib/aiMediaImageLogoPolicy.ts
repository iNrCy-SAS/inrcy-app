import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";

export type AiMediaImageLogoRequest = {
  kind: string; operation?: string; creationMode?: string; source?: string;
  freePrompt?: string; idea?: string; aiInstruction?: string; logoMode?: string;
  useBusinessDna?: boolean; inspirationImagesCount?: number;
  inspirationImages?: readonly unknown[];
};

export function aiMediaLogoBrief(request: AiMediaImageLogoRequest) {
  if (request.operation === "modify") return request.aiInstruction || "";
  return request.creationMode === "free" ? request.freePrompt || "" : [request.idea, request.aiInstruction].join("\n");
}

/** Optional brand defaults can be omitted. An explicit request needs a readable asset. */
export function resolveAiMediaProfileLogo(request: AiMediaImageLogoRequest, companyName = "") {
  const isFree = request.creationMode === "free";
  const brief = aiMediaLogoBrief(request);
  const isImage = request.kind === "image";
  const hasImageReference = isImage && (request.inspirationImagesCount ?? request.inspirationImages?.length ?? 0) > 0;
  const policy = getAiMediaFreeBrandPolicy(brief, companyName, isFree ? request.useBusinessDna : true, { hasImageReference });
  const explicit = isImage && isAiMediaProfileLogoApplicationRequested(brief, companyName);
  const requested = isImage && request.operation === "modify" ? explicit
    : isFree ? policy.useLogo : explicit || (request.logoMode !== "none" && policy.useLogo);
  return { requested, required: requested && /\blogo\b/i.test(brief), policy, brief };
}

export function resolveAiMediaImageLogoRequest(request: AiMediaImageLogoRequest, companyName = "") {
  return request.kind === "image" && resolveAiMediaProfileLogo(request, companyName).requested;
}

/** The unchecked path retains its original policy. Checked ADN adds overridable brand defaults. */
export function getAiMediaFreeBrandPolicy(prompt: string, companyName = "", useBusinessDna = false, context: { hasImageReference?: boolean } = {}) {
  const normalized = prompt.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const company = companyName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const companyNamed = company.length > 2 && new RegExp(`(?:^|[^a-z0-9])${company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`).test(normalized);
  const profileLogoNamed = /\blogo\b[^.!?\n,]{0,100}\b(?:profil|profile|adn)\b|\b(?:profil|profile)\b[^.!?\n,]{0,45}\blogo\b|\blogo\s+(?:officiel|enregistre|sauvegarde)\b|\b(?:official|saved|registered)\s+logo\b/.test(normalized)
    || /\blogo\b\s*[,;:.!?]\s*(?:utilise[rz]?|reprends?|reprendre)\s+celui\s+(?:du|de mon|de notre)\s+(?:profil|compte|adn)\b/.test(normalized);
  const useCompanyContext = useBusinessDna === true || companyNamed || profileLogoNamed || /\b(?:mon|notre|ma|mes|nos)\s+(?:entreprise|marque|activite|societe|commerce|logo|charte|couleurs|site)\b|\b(?:my|our)\s+(?:company|business|brand|logo|colors|website)\b|\badn\b/.test(normalized);
  // Negations attach to the named object, not every later word in the clause:
  // “sans texte, avec notre logo” and “ne pas oublier le logo” are requests.
  const exclusion = (object: string) => {
    const removal = "(?:retir(?:e|es|er|ez)|supprim(?:e|es|er|ez)|enlev(?:e|es|er|ez)|ot(?:e|es|er|ez)|omet(?:tre|s|tez)|remove|omit)";
    const determiners = "(?:(?:le|la|les|de|du|des|mon|ma|notre|nos|mes|ce|cet|cette|ces|the|any|our|my)\\s+)*";
    const element = `${determiners}(?:${object})\\b`;
    // A request to keep an existing mark must not become an exclusion just
    // because “pas le logo” occurs after a negated removal verb.
    const kept = new RegExp(`\\b(?:(?:(?:ne\\s+|n['’])?${removal}\\s+(?:pas|jamais|plus))|(?:(?:ne\\s+)?(?:pas|jamais)|sans|without|never|do\\s+not|don't)\\s+${removal})\\s+${element}`, "g");
    const scoped = normalized.replace(kept, " ");
    const removeInstruction = `${removal}(?:[- ](?:moi|nous))?\\s+(?:(?:simplement|uniquement|completement|totalement|definitivement|bien)\\s+)*`;
    return new RegExp(`\\b(?:sans|aucune?|no|without|(?:pas|jamais)\\s+(?:(?:ajouter|mettre|afficher|inclure|utiliser|integrer|add|include|show|use)\\s+)?|${removeInstruction})\\s*${element}|\\b(?:${object})\\b\\s*(?:officiel\\s*)?(?:est\\s+)?(?:interdit|exclu|absent|a\\s+(?:retirer|supprimer|enlever|oter))\\b`).test(scoped);
  };
  const logoExcluded = exclusion("logos?");
  const colorsExcluded = exclusion("charte|couleurs?|palette|brand colors");
  // “Ne crée pas un nouveau logo, utilise celui du profil” requests the
  // existing file. A prohibition on inventing it is not a redesign request.
  const redesignBrief = normalized.replace(/\b(?:(?:(?:ne\s+|n['’])?)(?:cree|creer|dessine|dessiner|invente|inventer|concois|concevoir)\s+(?:pas|jamais)|(?:ne\s+)?(?:pas|jamais)\s+(?:creer|dessiner|inventer|concevoir)|(?:do not|don't|never)\s+(?:create|draw|invent|design))\s+(?:(?:un|de|a|any)\s+)?(?:(?:nouveau|nouvel|new)\s+)?logo\b/g, "");
  const newLogo = /\b(?:nouveau|nouvel|new)\s+logo\b|\b(?:creer|dessiner|concevoir|create|design)\s+(?:un|a|my|mon|notre)\s+logo\b/.test(redesignBrief);
  const logoOwner = normalized.match(/\blogo(?:\s+(?:officiel|enregistre|sauvegarde|official|saved|registered))*\s+(?:d['’]|de |du |des |of )([^.!?\n,]+)/)?.[1] || "";
  const ownLogoOwner = /^(?:mon|notre|ma|mes|nos|l['’]entreprise|la marque|l['’]agence|profil|profile|compte|adn)\b/.test(logoOwner) || Boolean(company && logoOwner.startsWith(company));
  const profileOwner = normalized.match(/\b(?:profil|profile|compte|account)\s+(?:de\s+|du\s+|des\s+|d['’]|of\s+)([^.!?\n,]+)/)?.[1] || "";
  const externalProfile = Boolean(profileOwner && !/^(?:mon|notre|my|our)\s+(?:entreprise|societe|marque|company|business)\b/.test(profileOwner) && !(company && profileOwner.startsWith(company)));
  const otherLogo = externalProfile || /\b(?:autre logo|logo (?:fourni|(?:ci[- ]?)?joint|importe|de reference))\b|\blogo\b[^.!?\n,]{0,70}\b(?:mon|notre|un|autre|my|our|another)\s+(?:client|cliente|partenaire|customer|partner)\b/.test(normalized) || Boolean(logoOwner && !ownLogoOwner);
  const otherPalette = useBusinessDna && /#[0-9a-f]{3,8}\b|\b(?:noir et blanc|black and white|monochrome)\b|\b(?:palette|charte|couleurs?|tons?)\b[^.!?\n]{0,35}\b(?:rouge|bleu|vert|jaune|orange|rose|violet|noir|blanc|red|blue|green|pink|purple|black|white)\b/.test(normalized);
  const noBranding = useBusinessDna && /\b(?:sans|aucun|no|without)\s+(?:identite de marque|branding)\b/.test(normalized);
  // Keeping a logo already in a supplied image is not an instruction to add
  // the account asset a second time. An explicit application of the profile
  // asset remains a separate request.
  const preserveSourceLogo = context.hasImageReference === true &&
    /\b(?:(?:conserv(?:e|er|ez)|gard(?:e|er|ez)|preserv(?:e|er|ez)|keep|preserve)\b[^.!?\n,]{0,60}|(?:ne\s+|n['’])?(?:retir(?:e|er|ez)|supprim(?:e|er|ez)|enlev(?:e|er|ez))\s+(?:pas|jamais)\s+(?:(?:le|les|mon|notre|nos|mes)\s+)*)logos?\b/.test(normalized) &&
    !(profileLogoNamed && /\b(?:ajoute[r]?|mets?|mettre|integre[r]?|insere[r]?|applique[r]?|remplace[r]?|add|put|insert|apply|replace)\b[^.!?\n]{0,160}\blogo\b/.test(normalized));
  const useLogo = useCompanyContext && (useBusinessDna || /\blogo\b/.test(normalized)) && !logoExcluded && !newLogo && !otherLogo && !noBranding && !preserveSourceLogo;
  const useBrandColors = useCompanyContext && !colorsExcluded && !otherPalette && !noBranding && (useBusinessDna || /\b(?:charte|couleurs? (?:de |d['’])?(?:mon|notre|ma|la) (?:marque|entreprise|logo)|mes couleurs|nos couleurs)\b/.test(normalized));
  return { useCompanyContext, useLogo, useBrandColors };
}

/** The saved profile logo is an image default only with checked ADN.
 * Explicit exclusions, a different client's logo or a logo-design brief still
 * take precedence. Film branding and source-image modifications stay opt-in. */
export function usesAiMediaAutomaticImageLogo(request: AiMediaGenerationRequest, companyName = "") {
  return request.kind === "image" && request.operation !== "modify" &&
    request.source === "studio" && request.creationMode === "free" &&
    request.useBusinessDna === true &&
    getAiMediaFreeBrandPolicy(request.freePrompt || "", companyName, true, { hasImageReference: (request.inspirationImages?.length || 0) > 0 }).useLogo;
}

/** Modifier has no automatic branding: only an explicit application request
 * may load the account's logo. Keeping/removing an existing mark is an edit of
 * the source image, not permission to add the profile logo again. */
export function isAiMediaProfileLogoApplicationRequested(prompt: string, companyName = "") {
  if (!getAiMediaFreeBrandPolicy(prompt, companyName, false).useLogo) return false;
  const normalized = prompt.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /\b(?:ajoute[r]?|mets?|mettre|integre[r]?|insere[r]?|utilise[r]?|reprend[rs]?|reprendre|applique[r]?|remplace[r]?|corrige[r]?|affiche[r]?|pose[r]?|colle[r]?|veux|voudrais|add|put|insert|use|apply|replace|include|want)\b[^.!?\n]{0,160}\blogo\b|\blogo\b[^.!?\n]{0,100}\b(?:a ajouter|a integrer|a utiliser|a remplacer)\b/.test(normalized)
    && !/\b(?:conserve[r]?|garde[r]?|preserve|keep)\b[^.!?\n,]{0,35}\blogo\b/.test(normalized)
    && !/\b(?:ne\s+)?(?:pas|jamais|not|never)\s+(?:ajouter|mettre|integrer|inserer|utiliser|reprendre|appliquer|remplacer|afficher|poser|coller|add|put|insert|use|apply|replace)\b/.test(normalized);
}
