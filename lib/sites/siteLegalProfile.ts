/** Only details the professional explicitly includes in the public site enter its snapshot. */
export const siteLegalFieldLimits = {
  publisher: 150, form: 90, address: 260, registration: 180, capital: 80,
  vat: 60, director: 140, privacyContact: 180, privacyDetails: 1400,
} as const;
export type SiteLegalField = keyof typeof siteLegalFieldLimits;
export type SiteLegalProfile = Partial<Record<SiteLegalField, string>>;
export const siteLegalFields = Object.keys(siteLegalFieldLimits) as SiteLegalField[];

export function parseSiteLegalProfile(value: unknown): SiteLegalProfile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>, profile: SiteLegalProfile = {};
  if (Object.keys(source).some(key => !Object.hasOwn(siteLegalFieldLimits, key))) return null;
  for (const key of siteLegalFields) {
    const field = source[key];
    if (field === undefined || field === "") continue;
    if (typeof field !== "string" || field.length > siteLegalFieldLimits[key] || /[<>\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(field)) return null;
    const trimmed = field.trim();
    if (trimmed) profile[key] = trimmed;
  }
  return profile;
}

export function prefillSiteLegalProfile(row: Record<string, unknown>): SiteLegalProfile {
  const clean = (key: string) => typeof row[key] === "string" ? row[key].trim() : "";
  const form = clean("legal_form");
  const registration = [clean("siren"), clean("rcs_city") && "RCS " + clean("rcs_city")].filter(Boolean).join(" · ");
  const address = [clean("hq_address"), [clean("hq_zip"), clean("hq_city")].filter(Boolean).join(" "), clean("hq_country")].filter(Boolean).join(", ");
  return parseSiteLegalProfile({ publisher: clean("company_legal_name"), form: form === "AUTRE" ? clean("legal_form_other") : form,
    address, registration, capital: row.capital_dispense_ei ? "" : clean("capital_social"),
    vat: row.vat_dispense ? "" : clean("vat_number") }) ?? {};
}
