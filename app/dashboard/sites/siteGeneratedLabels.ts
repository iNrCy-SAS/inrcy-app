import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";

/** Website navigation follows the website language, independently of dashboard language. */
const labels = {
  fr: ["Accueil", "Services", "À propos", "Notre approche", "Questions fréquentes", "Contact"],
  en: ["Home", "Services", "About", "Our approach", "FAQ", "Contact"],
  de: ["Start", "Leistungen", "Über uns", "Unser Vorgehen", "Fragen & Antworten", "Kontakt"],
  es: ["Inicio", "Servicios", "Nosotros", "Nuestro enfoque", "Preguntas frecuentes", "Contacto"],
  it: ["Home", "Servizi", "Chi siamo", "Il nostro metodo", "Domande frequenti", "Contatti"],
  nl: ["Home", "Diensten", "Over ons", "Onze aanpak", "Veelgestelde vragen", "Contact"],
  pt: ["Início", "Serviços", "Sobre", "A nossa abordagem", "Perguntas frequentes", "Contacto"],
  th: ["หน้าหลัก", "บริการ", "เกี่ยวกับเรา", "แนวทางของเรา", "คำถามที่พบบ่อย", "ติดต่อ"],
  tr: ["Ana sayfa", "Hizmetler", "Hakkımızda", "Yaklaşımımız", "Sık sorulan sorular", "İletişim"],
  zh: ["首页", "服务", "关于我们", "我们的方法", "常见问题", "联系"],
} as const;
export function siteGeneratedPageLabels(language: SiteGeneratedProject["language"]) {
  const [home, services, about, approach, faq, contact] = labels[language] ?? labels.en;
  return { home, services, about, approach, faq, contact };
}
