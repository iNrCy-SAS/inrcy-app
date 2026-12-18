const SIGNOFF_LINE_RE = /^(?:cordialement|bien à vous|bien cordialement|à bientôt|a bient[oô]t|au plaisir|merci(?: d[’']avance)?|merci d’avance|bonne journée|bonne journee|bon week-end|bonne soirée|bonne soiree)[\s,;:!.-]*$/i;
const CONTACT_LINE_RE = /^(t[ée]l(?:[ée]phone)?|e-?mail|site|adresse|portable|mobile)\s*:\s*(.+)$/i;
const PHONE_LINE_RE = /^\+?\d[\d\s().-]*\d$/;
const EMAIL_LINE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SITE_LINE_RE = /^(?:https?:\/\/)?(?:[\p{L}\d-]+\.)+[\p{L}]{2,}(?::\d+)?(?:[/?#]\S*)?$/iu;
const ADDRESS_LINE_RE = /^(?:\d{5}\s+\p{L}|(?:\d+\s+(?:(?:bis|ter)\s+)?)?(?:rue|quai|avenue|boulevard|place|allée|chemin|impasse|route|cours|square|passage|lotissement|av\.?|bd\.?)\s+\S)/iu;
const PLACEHOLDER_CONTACT_RE = /^(?:\{\{\s*(?:prenom|nom|nom_complet|nom_entreprise|telephone|email|adresse|code_postal|ville|site_url|facebook_url|gmb_url)\s*\}\}[\s,|•—–-]*)+$/i;

function normalizeLines(input: string): string[] {
  return String(input || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""));
}

function isPhoneNumber(value: string): boolean {
  return PHONE_LINE_RE.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, ""));
}

function isCompanyIdentityLine(line: string, followsSignoff: boolean): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  // An emoji, a number or a hyphen alone can also start a final call to action.
  const contact = trimmed.replace(/^(?:📞|✉|📍)\uFE0F?\s*/u, "");
  const labeled = CONTACT_LINE_RE.exec(contact);
  if (labeled) {
    const [, label, value] = labeled;
    if (PLACEHOLDER_CONTACT_RE.test(value)) return true;
    switch (label.toLowerCase()) {
      case "site": return SITE_LINE_RE.test(value);
      case "email":
      case "e-mail": return EMAIL_LINE_RE.test(value);
      case "adresse": return ADDRESS_LINE_RE.test(value);
      default: return isPhoneNumber(value);
    }
  }
  if (isPhoneNumber(contact)) return true;
  if (trimmed.startsWith("✉") && EMAIL_LINE_RE.test(contact)) return true;
  if (trimmed.startsWith("📍") && ADDRESS_LINE_RE.test(contact)) return true;
  if (PLACEHOLDER_CONTACT_RE.test(contact)) return true;
  if (/^l[’']?[ée]quipe\s+\{\{\s*nom_entreprise\s*\}\}$/i.test(trimmed)) return true;

  // Both "Name — Company" and "Text — Telephone" can be authored content.
  // Require a sign-off directly BEFORE these ambiguous lines.
  if (!followsSignoff) return false;
  const team = /^l[’']?[ée]quipe\s+(.+)$/iu.exec(trimmed);
  if (team) return /^(?:\p{Lu}|\p{Ll}\p{Lu})[\p{L}\p{M}\d '&.’-]{1,79}$/u.test(team[1]);
  const pair = /^\p{Lu}[\p{L}\p{M}'’.-]+(?:\s+\p{Lu}[\p{L}\p{M}'’.-]+)+\s+[—–-]\s+(.+)$/u.exec(trimmed);
  return !!pair && (isPhoneNumber(pair[1]) || /^\p{Lu}[\p{L}\p{M}\d '&.’-]{1,79}$/u.test(pair[1]));
}

function findTemplateSignatureLine(lines: string[]): number | null {
  let end = lines.length - 1;

  while (end >= 0 && !lines[end].trim()) end -= 1;
  if (end < 0) return null;

  let start = end;
  let hasIdentity = false;
  let hasSignoff = false;

  while (start >= 0) {
    const trimmed = lines[start].trim();
    if (!trimmed) {
      if (hasIdentity || hasSignoff) {
        start -= 1;
        break;
      }
      start -= 1;
      continue;
    }

    const identity = isCompanyIdentityLine(trimmed, SIGNOFF_LINE_RE.test(lines[start - 1]?.trim() ?? ""));
    const signoff = SIGNOFF_LINE_RE.test(trimmed);

    if (!identity && !signoff) break;

    hasIdentity = hasIdentity || identity;
    hasSignoff = hasSignoff || signoff;
    start -= 1;
  }

  return hasIdentity || hasSignoff ? start + 1 : null;
}

/** Offset in the text with CRLF normalized to LF, before the detected signature. */
export function findTemplateSignatureOffset(body: string): number | null {
  const source = String(body || "").replace(/\r\n/g, "\n");
  const line = findTemplateSignatureLine(normalizeLines(source));
  if (line === null) return null;
  return source.split("\n").slice(0, line).join("\n").trimEnd().length;
}

export function stripTemplateSignatureBlock(body: string): string {
  const lines = normalizeLines(body);
  const line = findTemplateSignatureLine(lines);
  return (line === null ? lines : lines.slice(0, line)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
