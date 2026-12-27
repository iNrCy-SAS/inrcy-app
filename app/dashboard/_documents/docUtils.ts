import { readAccountCacheValue } from "@/lib/browserAccountCache";

export type LineItem = {
  id: string;
  label: string;
  qty: number;
  unitPrice: number; // HT
  vatRate: number; // 0, 5.5, 10, 20
};

export function uid(prefix = "l") {
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now()}`;
}

export function formatEuro(value: number, locale = "fr-FR") {
  return value.toLocaleString(locale, { style: "currency", currency: "EUR" });
}

export function round2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function calcLineHT(l: LineItem) {
  return round2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0));
}

export function calcLineTVA(l: LineItem, vatDispense = false) {
  if (vatDispense) return 0;
  return round2(calcLineHT(l) * ((Number(l.vatRate) || 0) / 100));
}

export function calcTotals(lines: LineItem[], vatDispense = false) {
  const totalHT = round2(lines.reduce((a, l) => a + calcLineHT(l), 0));
  const totalTVA = round2(lines.reduce((a, l) => a + calcLineTVA(l, vatDispense), 0));
  const totalTTC = round2(totalHT + totalTVA);
  return { totalHT, totalTVA, totalTTC };
}

export type DiscountKind = "percent" | "amount";

export function calcDiscountTTC(
  totalTTC: number,
  discountKind?: DiscountKind | null,
  discountValue?: number | null
) {
  const ttc = Number(totalTTC) || 0;
  const v = Math.max(0, Number(discountValue) || 0);
  if (!discountKind || v <= 0 || ttc <= 0) return 0;
  const raw =
    discountKind === "percent" ? (ttc * Math.min(100, v)) / 100 : v;
  return round2(Math.min(ttc, Math.max(0, raw)));
}

export function calcTotalsWithDiscount(
  lines: LineItem[],
  vatDispense = false,
  discountKind?: DiscountKind | null,
  discountValue?: number | null
) {
  const base = calcTotals(lines, vatDispense);
  const discountTTC = calcDiscountTTC(base.totalTTC, discountKind, discountValue);
  const totalDue = round2(Math.max(0, base.totalTTC - discountTTC));
  return { ...base, discountTTC, totalDue };
}

export function generateNumber(prefix: "FAC" | "DEV") {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const rand = String(Math.floor(Math.random() * 9000) + 1000);
  return `${prefix}-${y}${m}${day}-${rand}`;
}

export type DocKind = "facture" | "devis";

export type DocStatus =
  | "brouillon"
  | "envoye"
  | "paye"
  | "en_attente_paiement"
  | "accepte"
  | "annule";

export type DocRecord = {
  id: string;
  kind: DocKind;
  number: string;
  createdAtISO: string;
  dueAtISO?: string | null;
  clientName: string;
  clientAddress?: string;
  clientEmail?: string;
  status: DocStatus;
  lines: LineItem[];
  vatDispense?: boolean;
  validityDays?: number; // pour devis (ex: 30)
  // Cycle de vie léger pour la facture électronique
  isFinalized?: boolean;
  finalizedAtISO?: string | null;
  lockedAtISO?: string | null;
  // Remise commerciale (appliquée sur le TOTAL TTC)
  discountKind?: DiscountKind;
  discountValue?: number;
  discountDetails?: string;
  // Champs complémentaires (facture)
  paymentMethod?: string;
  paymentDetails?: string;
  notes?: string;
};

const LS_KEY = "inrcy_docs_v1";

export function loadDocs(): DocRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = readAccountCacheValue(LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as DocRecord[];
  } catch {
    return [];
  }
}
