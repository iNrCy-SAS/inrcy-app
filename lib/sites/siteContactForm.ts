import type { SiteGeneratedProject } from "./generationContracts";
import { staticSiteEscape as e } from "./siteStaticRendererV1";

const labels = {
  fr:["Envoyer un message","Votre nom","Votre e-mail","Votre message","Envoyer le message","L’envoi sera disponible sur le site publié."],
  en:["Send a message","Your name","Your email","Your message","Send message","Sending is available on the published site."],
  de:["Eine Nachricht schreiben","Ihr Name","Ihre E-Mail-Adresse","Ihre Nachricht","Nachricht senden","Der Versand ist auf der veröffentlichten Website verfügbar."],
  es:["Enviar un mensaje","Tu nombre","Tu correo electrónico","Tu mensaje","Enviar mensaje","El envío estará disponible en el sitio publicado."],
  it:["Invia un messaggio","Il tuo nome","La tua e-mail","Il tuo messaggio","Invia il messaggio","L’invio sarà disponibile sul sito pubblicato."],
  nl:["Een bericht sturen","Je naam","Je e-mailadres","Je bericht","Bericht versturen","Versturen kan op de gepubliceerde website."],
  pt:["Enviar uma mensagem","O seu nome","O seu e-mail","A sua mensagem","Enviar mensagem","O envio estará disponível no site publicado."],
  th:["ส่งข้อความ","ชื่อของคุณ","อีเมลของคุณ","ข้อความของคุณ","ส่งข้อความ","คุณจะส่งข้อความได้เมื่อเว็บไซต์เผยแพร่แล้ว"],
  tr: ["Mesaj gönderin", "Adınız", "E-posta adresiniz", "Mesajınız", "Mesajı gönder", "Site yayımlandığında bu formdan mesaj gönderebilirsiniz."],
  zh:["发送留言","您的姓名","您的电子邮箱","您的留言","发送留言","网站发布后即可发送留言。"]
} as const;
const privacyText = {
  fr:["Votre nom, votre e-mail et votre message sont transmis au professionnel via iNrCy pour qu’il puisse vous répondre.","Politique de confidentialité"],
  en:["Your name, email and message are sent to the business through iNrCy so it can reply.","Privacy policy"],
  de:["Name, E-Mail und Nachricht werden über iNrCy an das Unternehmen übermittelt, damit es antworten kann.","Datenschutzerklärung"],
  es:["Tu nombre, correo y mensaje se envían al profesional a través de iNrCy para que pueda responderte.","Política de privacidad"],
  it:["Il tuo nome, l’e-mail e il messaggio vengono inviati al professionista tramite iNrCy per consentirgli di rispondere.","Informativa sulla privacy"],
  nl:["Je naam, e-mail en bericht worden via iNrCy naar het bedrijf verstuurd, zodat het kan antwoorden.","Privacyverklaring"],
  pt:["O seu nome, e-mail e mensagem são enviados ao profissional através da iNrCy para que lhe possa responder.","Política de privacidade"],
  th:["ชื่อ อีเมล และข้อความของคุณจะถูกส่งถึงผู้ประกอบการผ่าน iNrCy เพื่อให้สามารถตอบกลับได้","นโยบายความเป็นส่วนตัว"],
  tr: ["Adınız, e-posta adresiniz ve mesajınız, talebinizi yanıtlayabilmesi için iNrCy üzerinden işletmeye iletilir.", "Gizlilik politikası"],
  zh:["您的姓名、电子邮箱和留言将通过 iNrCy 发送给商家，以便其回复。","隐私政策"]
} as const;
export function renderSiteContactForm(project: SiteGeneratedProject, action?: string) {
  if (!project.designSystem) return "";
  if (action !== undefined && !/^https:\/\/app\.inrcy\.com\/api\/sites\/contact\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/c1\.[A-Za-z0-9_-]{43}$/u.test(action)) throw Error("SITE_STATIC_INVALID_CONTACT_ACTION");
  const [heading,name,email,message,send,preview]=labels[project.language];
  const [notice,privacy]=privacyText[project.language];
  const grid="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,198px),1fr));gap:18px 24px";
  const label="display:grid;gap:6px;min-width:0;font:600 1rem/1.45 var(--site-font-body)";
  const input="box-sizing:border-box;width:100%;min-height:44px;padding:.72em .85em;border:1px solid currentColor;border-radius:4px;background:var(--site-bg);color:var(--site-text);font:400 1rem/1.45 var(--site-font-body)";
  return '<section class="inrcy-site-contact-form" style="padding:clamp(20px,4vw,56px);background:var(--site-surface);color:var(--site-card-text)">'
    +'<h2 id="inrcy-contact-title" tabindex="-1" style="margin:0 auto .65em">'+e(heading)+'</h2>'
    +'<form '+(action?'method="post" action="'+e(action)+'"':'method="dialog"')+' aria-labelledby="inrcy-contact-title" accept-charset="UTF-8" style="'+grid+'">'
    +'<input type="hidden" name="lang" value="'+project.language+'"><div hidden aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>'
    +'<label style="'+label+'">'+e(name)+'<input style="'+input+'" type="text" name="name" autocomplete="name" maxlength="120" required></label>'
    +'<label style="'+label+'">'+e(email)+'<input style="'+input+'" type="email" name="email" autocomplete="email" maxlength="254" required></label>'
    +'<label style="'+label+';grid-column:1/-1">'+e(message)+'<textarea style="'+input+';resize:vertical" name="message" rows="5" maxlength="3000" required></textarea></label>'
    +'<div style="grid-column:1/-1"><p style="font-size:.875rem;max-width:65ch;margin:0 0 1rem">'+e(notice)+' <a style="text-decoration:underline" href="#inrcy-privacy">'+e(privacy)+'</a></p><button class="inrcy-site-cta" style="padding:.8em 1.4em;background:var(--site-accent);color:var(--site-button-text);border:0;border-radius:4px;font:600 1rem/1.5 var(--site-font-body)" type="submit"'+(action?'':' disabled')+'>'+e(send)+'</button>'
    +(action?'':'<p>'+e(preview)+'</p>')+'</div></form></section>';
}
