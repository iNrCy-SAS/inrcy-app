import "server-only";
import { createHmac } from "node:crypto";
import { insertNotificationOnce } from "@/lib/notificationWriter";
import { enforceRateLimit, getClientIp } from "@/lib/rateLimit";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SITE_ADMIN_PILOT_ACCOUNT_ID } from "./siteAdminPilotPrincipal";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { staticSiteHash, staticSiteUuid } from "./siteStaticContracts";
import { verifySiteContactToken } from "./siteContactEndpoint";

const messages = {
  fr: [
    "Votre message a été transmis.",
    "Vérifiez votre nom, votre e-mail et votre message.",
    "Trop d’envois. Réessayez un peu plus tard.",
    "Le formulaire est momentanément indisponible.",
    "Ce formulaire est indisponible.",
    "Retourner au site",
  ],
  en: [
    "Your message has been sent.",
    "Check your name, email and message.",
    "Too many submissions. Try again later.",
    "The form is temporarily unavailable.",
    "This form is unavailable.",
    "Return to the website",
  ],
  de: [
    "Ihre Nachricht wurde übermittelt.",
    "Prüfen Sie Ihren Namen, Ihre E-Mail und Ihre Nachricht.",
    "Zu viele Anfragen. Versuchen Sie es später erneut.",
    "Das Formular ist vorübergehend nicht verfügbar.",
    "Dieses Formular ist nicht verfügbar.",
    "Zur Website",
  ],
  es: [
    "Tu mensaje se ha enviado.",
    "Revisa tu nombre, correo electrónico y mensaje.",
    "Demasiados envíos. Inténtalo más tarde.",
    "El formulario no está disponible temporalmente.",
    "Este formulario no está disponible.",
    "Volver al sitio",
  ],
  it: [
    "Il tuo messaggio è stato inviato.",
    "Controlla nome, e-mail e messaggio.",
    "Troppi invii. Riprova più tardi.",
    "Il modulo è temporaneamente indisponibile.",
    "Questo modulo non è disponibile.",
    "Torna al sito",
  ],
  pt: [
    "A sua mensagem foi enviada.",
    "Verifique o nome, o e-mail e a mensagem.",
    "Demasiados envios. Tente novamente mais tarde.",
    "O formulário está temporariamente indisponível.",
    "Este formulário não está disponível.",
    "Voltar ao site",
  ],
  nl: [
    "Je bericht is verstuurd.",
    "Controleer je naam, e-mailadres en bericht.",
    "Te veel inzendingen. Probeer het later opnieuw.",
    "Het formulier is tijdelijk niet beschikbaar.",
    "Dit formulier is niet beschikbaar.",
    "Terug naar de website",
  ],
  th: [
    "ส่งข้อความเรียบร้อยแล้ว",
    "โปรดตรวจสอบชื่อ อีเมล และข้อความ",
    "ส่งข้อความบ่อยเกินไป โปรดลองอีกครั้งภายหลัง",
    "แบบฟอร์มไม่พร้อมใช้งานชั่วคราว",
    "ไม่สามารถใช้แบบฟอร์มนี้ได้",
    "กลับไปยังเว็บไซต์",
  ],
  tr: [
    "Mesajınız iletildi.",
    "Adınızı, e-posta adresinizi ve mesajınızı kontrol edin.",
    "Çok fazla mesaj gönderdiniz. Lütfen daha sonra tekrar deneyin.",
    "Form geçici olarak kullanılamıyor.",
    "Bu form kullanılamıyor.",
    "Siteye dön",
  ],
  zh: [
    "您的留言已发送。",
    "请检查姓名、电子邮箱和留言。",
    "提交过于频繁，请稍后再试。",
    "表单暂时无法使用。",
    "此表单无法使用。",
    "返回网站",
  ],
} as const;
type Language = keyof typeof messages;
const receivedTitle: Record<Language, string> = {
  fr: "Message reçu depuis votre site web",
  en: "Message from your website",
  de: "Nachricht von Ihrer Website",
  es: "Mensaje recibido desde tu sitio web",
  it: "Messaggio ricevuto dal tuo sito web",
  pt: "Mensagem recebida pelo seu site",
  nl: "Bericht via je website",
  th: "ข้อความจากเว็บไซต์ของคุณ",
  tr: "Web sitenizden yeni bir mesaj aldınız",
  zh: "来自您网站的留言",
};
const language = (value: string | null): Language =>
  value && Object.hasOwn(messages, value) ? (value as Language) : "fr";
const escape = (text: string) =>
  text.replace(/&/gu, "&amp;").replace(/"/gu, "&quot;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
function result(status: number, lang: Language, url?: string, retry?: string | null) {
  const copy = messages[lang],
    title = copy[status === 200 ? 0 : status === 429 ? 2 : status === 503 ? 3 : status === 404 ? 4 : 1];
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  if (retry && /^\d+$/u.test(retry)) headers.set("Retry-After", retry);
  return new Response(
    '<!doctype html><html lang="' +
      lang +
      '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
      title +
      "</title><style>body{margin:0;padding:clamp(28px,8vw,100px);background:#faf9f7;color:#232323;font:1rem/1.5 system-ui}main{max-width:40rem;margin:10vh auto}h1{font-size:clamp(1.7rem,5vw,3rem);line-height:1.15}a{display:inline-block;padding:.65rem 0;color:#153e71}a:focus-visible{outline:3px solid currentColor;outline-offset:3px}</style></head><body><main><h1>" +
      title +
      "</h1>" +
      (url ? '<a href="' + escape(url) + '">' + copy[5] + "</a>" : "") +
      "</main></body></html>",
    { status, headers }
  );
}
function verifiedBase(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.search &&
      !u.hash &&
      u.pathname.endsWith("/") &&
      u.href === value
    );
  } catch {
    return false;
  }
}
async function destination(siteId: string, token: string, signal: AbortSignal) {
  const pilot = verifySiteContactToken(siteId, SITE_ADMIN_PILOT_ACCOUNT_ID, token);
  const table = pilot ? "site_static_" : "inrcy_pro_site_static_";
  const { data: site, error } = await siteAdminDatabase
    .from(table + "sites")
    .select(
      "id,account_id,provider,state,technical_url,domain_state,domain_proof_hash,public_domain,public_url,version,current_publication_id"
    )
    .eq("id", siteId)
    .abortSignal(signal)
    .maybeSingle();
  if (!pilot && (error?.code === "42P01" || error?.code === "PGRST205")) return null;
  if (error) throw Error("SITE_CONTACT_UNAVAILABLE");
  if (
    !site ||
    site.id !== siteId ||
    !staticSiteUuid(site.account_id) ||
    site.provider !== "ovh_static" ||
    site.state !== "ready" ||
    !Number.isSafeInteger(site.version) ||
    Number(site.version) < 1 ||
    !staticSiteUuid(site.current_publication_id) ||
    !verifySiteContactToken(siteId, site.account_id, token)
  )
    return null;
  const { data: current, error: publicationError } = await siteAdminDatabase
    .from(table + "publications")
    .select("id,account_id,site_id,status,phase,version,base_url,site_language:project->>language")
    .eq("id", site.current_publication_id)
    .eq("site_id", siteId)
    .eq("account_id", site.account_id)
    .abortSignal(signal)
    .maybeSingle();
  if (publicationError) throw Error("SITE_CONTACT_UNAVAILABLE");
  if (
    !current ||
    current.id !== site.current_publication_id ||
    current.site_id !== siteId ||
    current.account_id !== site.account_id ||
    current.status !== "applied" ||
    current.phase !== "applied" ||
    current.version !== site.version ||
    !verifiedBase(current.base_url)
  )
    return null;
  const custom =
    site.domain_state === "live" &&
    staticSiteHash(site.domain_proof_hash) &&
    current.base_url === site.public_url &&
    current.base_url === "https://" + site.public_domain + "/";
  if (current.base_url !== site.technical_url && !custom) return null;
  return {
    accountId: site.account_id as string,
    url: current.base_url as string,
    lang: language(current.site_language),
  };
}
const maxBytes = 48 * 1024;
class InvalidForm extends Error {
  constructor(readonly status: number) {
    super();
  }
}
async function readForm(request: Request) {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/x-www-form-urlencoded"
  )
    throw new InvalidForm(415);
  if (Number(request.headers.get("content-length")) > maxBytes) throw new InvalidForm(413);
  const reader = request.body?.getReader();
  if (!reader) throw new InvalidForm(400);
  let length = 0;
  const buffers: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new InvalidForm(413);
      }
      buffers.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const form = new URLSearchParams(Buffer.concat(buffers).toString("utf8"));
  const keys = [...form.keys()];
  if (
    new Set(keys).size !== keys.length ||
    keys.some((k) => !["name", "email", "message", "website", "lang"].includes(k))
  )
    throw new InvalidForm(400);
  return form;
}
function clean(value: string | null, max: number, multiline = false) {
  const text = (value ?? "").replace(/\r\n?/gu, "\n").trim().normalize("NFC");
  if (
    !text ||
    text.length > max ||
    [...text].some((c) => {
      const n = c.charCodeAt(0);
      return n === 127 || (n < 32 && !(multiline && (n === 9 || n === 10)));
    })
  )
    return null;
  return text;
}
export async function receiveSiteContact(request: Request, site: string, token: string) {
  let lang: Language = language(request.headers.get("accept-language")?.slice(0, 2).toLowerCase() ?? null),
    back: string | undefined;
  try {
    if (!staticSiteUuid(site) || !/^c1\.[A-Za-z0-9_-]{43}$/u.test(token)) return result(404, lang);
    const siteId = site.toLowerCase(),
      ip = getClientIp(request);
    const perIp = await enforceRateLimit({
      name: "site_contact_ip",
      identifier: ip,
      limit: 12,
      window: "10 m",
      fallbackLimit: 3,
      failClosed: true,
    });
    if (perIp) return result(perIp.status, lang, undefined, perIp.headers.get("Retry-After"));
    const owner = await destination(
      siteId,
      token,
      AbortSignal.any([request.signal, AbortSignal.timeout(8000)])
    );
    if (!owner) return result(404, lang);
    back = owner.url;
    lang = owner.lang;
    const form = await readForm(request);
    if (form.has("lang")) lang = language(form.get("lang"));
    if (form.get("website")?.trim()) return result(200, lang, back);
    const name = clean(form.get("name"), 120),
      email = clean(form.get("email"), 254),
      message = clean(form.get("message"), 3000, true);
    if (
      !name ||
      !email ||
      !message ||
      !/^\S+@[^\s@]+\.[^\s@]+$/u.test(email) ||
      email.indexOf("@") !== email.lastIndexOf("@")
    )
      return result(400, lang, back);
    const perSite = await enforceRateLimit({
      name: "site_contact_owner",
      identifier: siteId,
      limit: 90,
      window: "1 h",
      fallbackLimit: 16,
      failClosed: true,
    });
    if (perSite) return result(perSite.status, lang, back, perSite.headers.get("Retry-After"));
    const key = createHmac("sha256", process.env.INRCY_WIDGETS_SIGNING_SECRET!)
      .update(JSON.stringify([siteId, owner.accountId, name, email.toLowerCase(), message]))
      .digest("hex");
    // The existing notification RPC atomically deduplicates per owner. Public
    // submissions never enter the email digest delivery queue.
    const dedupeKey = "site_contact:" + key;
    const saved = await insertNotificationOnce({
      user_id: owner.accountId,
      category: "information",
      kind: "site_contact_message",
      title: receivedTitle[owner.lang],
      body: name + " · " + email + "\n\n" + message,
      dedupe_key: dedupeKey,
      meta: { site_id: siteId },
    });
    if (!saved.inserted && !saved.data) {
      // The recipient guard and ON CONFLICT both return null. A retry succeeds
      // only if the previous message actually exists for this account.
      const { data, error } = await supabaseAdmin
        .from("notifications")
        .select("id")
        .eq("user_id", owner.accountId)
        .eq("dedupe_key", dedupeKey)
        .abortSignal(AbortSignal.timeout(6000))
        .maybeSingle();
      if (error || !data?.id) return result(503, lang, back);
    }
    return result(200, lang, back);
  } catch (error) {
    return result(error instanceof InvalidForm ? error.status : 503, lang, back);
  }
}
