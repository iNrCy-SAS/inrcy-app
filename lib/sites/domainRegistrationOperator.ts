import "server-only";
import { domainHash } from "./domainLaunchState";
import { DomainPurchaseError, parseDomainRegistrant, registrationHash, registrationObject } from "./domainRegistrationContracts";
import type { DomainRegistrarClient } from "./domainRegistrarClient";

// Supplied by iNrCy on the server, never by the person selecting a domain.
// Only the exact registrar terms reviewed for the iNrCy account may be used.
export type DomainOperator = {
  contactId: number;
  organisationName: string;
  contactEmail: string;
  representativeConfirmed: true;
  waiveRetractationPeriod: true;
  acceptedContractHashes: string[];
};
export function readDomainOperator(raw = process.env.INRCY_DOMAIN_OPERATOR): DomainOperator | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!registrationObject(value) || !Number.isSafeInteger(value.contactId) || Number(value.contactId) <= 0 ||
        typeof value.organisationName !== "string" || !value.organisationName.trim() ||
        typeof value.contactEmail !== "string" || !value.contactEmail.includes("@") ||
        value.representativeConfirmed !== true || value.waiveRetractationPeriod !== true ||
        !Array.isArray(value.acceptedContractHashes) || !value.acceptedContractHashes.length ||
        !value.acceptedContractHashes.every(registrationHash)) return null;
    return value as DomainOperator;
  } catch { return null; }
}

export function requireDomainOperator(operator: DomainOperator | null, contractsHash?: string) {
  if (!operator || !operator.representativeConfirmed || !operator.waiveRetractationPeriod ||
      (contractsHash !== undefined && !operator.acceptedContractHashes.includes(contractsHash))) {
    throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_UNAVAILABLE", 503);
  }
  return operator;
}

export async function readOperatorContact(provider: DomainRegistrarClient, operator: DomainOperator, expectedHash?: string) {
  const contact = await provider.contact(operator.contactId);
  if (!registrationObject(contact) || contact.id !== operator.contactId || contact.legalForm !== "corporation" ||
      contact.organisationName !== operator.organisationName || contact.email !== operator.contactEmail ||
      !registrationObject(contact.address)) throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_UNAVAILABLE", 503);
  const a = contact.address;
  const parsed = parseDomainRegistrant({
    legalForm: contact.legalForm, firstName: contact.firstName, lastName: contact.lastName,
    organisationName: contact.organisationName, email: contact.email, phone: contact.phone, language: contact.language,
    address: {line1:a.line1, line2:a.line2 ?? null, city:a.city, zip:a.zip, country:a.country},
    nationalIdentificationNumber: contact.companyNationalIdentificationNumber ?? null, vat: contact.vat ?? null,
    legalAge: operator.representativeConfirmed, authorisedRepresentative: operator.representativeConfirmed,
    accuracyConfirmed: operator.representativeConfirmed,
  });
  if (expectedHash && domainHash(parsed) !== expectedHash)
    throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_PRICE_CHANGED");
  return parsed;
}
