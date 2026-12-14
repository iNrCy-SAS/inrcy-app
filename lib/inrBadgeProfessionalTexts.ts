import { normalizeInrBadgeLanguage } from "./inrBadgeLanguage.ts";

// Public card language belongs to the customer. These notifications go to the
// professional and use the account's app language, even for a foreign visitor.
const COPY = {
  fr: {
    lang: "fr", locale: "fr-FR", company: "Votre entreprise", client: "Client", business: "Société",
    companyName: "Raison sociale", email: "Email", phone: "Téléphone", message: "Message", source: "Source",
    date: "Date", time: "Horaire", contact: "Contact", greeting: "Bonjour,",
    leadSubject: "Nouveau contact reçu via iNr’Badge",
    leadHeading: "Nouveau contact reçu",
    leadIntro: "Un nouveau contact a transmis ses coordonnées depuis votre iNr’Badge.",
    leadHtmlIntro: "Un visiteur a transmis ses coordonnées depuis votre fiche publique.",
    leadFooter: "Email automatique envoyé par iNrCy.",
    leadTitle: "Nouveau contact iNr'Badge",
    leadBody: (name: string) => `${name} a transmis ses coordonnées depuis votre iNr'Badge.`,
    leadChannel: "Canal : QR Code / fiche publique",
    scanned: "Fiche scannée",
    appointmentSubject: "Nouvelle demande de RDV iNr'Badge",
    appointmentHeading: "Nouvelle demande de RDV",
    appointmentIntro: (company: string) => `Nouvelle demande de rendez-vous pour ${company}`,
    appointmentHtmlIntro: "Un prospect a choisi un créneau depuis votre iNr'Badge. Le rendez-vous n'est pas encore enregistré : vous pouvez le valider dans iNr'Calendar.",
    appointmentFooter: "Le rendez-vous ne sera enregistré qu'après validation dans iNrCalendar.",
    appointmentHtmlFooter: "Le créneau apparaîtra dans iNr’Calendar comme demande à valider.",
    appointmentAction: "Valider dans iNrCalendar",
    appointmentCta: "Valider dans l'agenda",
    appointmentBody: (name: string, date: string, time: string) => `${name} souhaite un rendez-vous le ${date} à ${time}.`,
    appointmentChannel: "Canal : prise de RDV iNr'Badge",
    slot: "Créneau demandé",
  },
  tr: {
    lang: "tr", locale: "tr-TR", company: "İşletmeniz", client: "Müşteri", business: "Şirket",
    companyName: "Şirket unvanı", email: "E-posta", phone: "Telefon", message: "Mesaj", source: "Kaynak",
    date: "Tarih", time: "Saat", contact: "Kişi", greeting: "Merhaba,",
    leadSubject: "iNr’Badge üzerinden yeni iletişim bilgileri geldi",
    leadHeading: "Yeni kişi",
    leadIntro: "Yeni bir kişi iNr’Badge kartınız üzerinden iletişim bilgilerini gönderdi.",
    leadHtmlIntro: "Bir ziyaretçi herkese açık kartınız üzerinden iletişim bilgilerini gönderdi.",
    leadFooter: "Bu e-posta iNrCy tarafından otomatik olarak gönderilmiştir.",
    leadTitle: "iNr’Badge üzerinden yeni kişi",
    leadBody: (name: string) => `${name}, iNr’Badge kartınız üzerinden iletişim bilgilerini gönderdi.`,
    leadChannel: "Kanal: QR kod / herkese açık kart",
    scanned: "Taranan kart",
    appointmentSubject: "iNr’Badge üzerinden yeni randevu talebi",
    appointmentHeading: "Yeni randevu talebi",
    appointmentIntro: (company: string) => `${company} için yeni randevu talebi`,
    appointmentHtmlIntro: "Potansiyel bir müşteri iNr’Badge kartınız üzerinden bir saat seçti. Randevu henüz kaydedilmedi. Talebi iNr’Calendar üzerinden onaylayabilirsiniz.",
    appointmentFooter: "Randevu yalnızca iNr’Calendar üzerinden onayladıktan sonra kaydedilir.",
    appointmentHtmlFooter: "Seçilen saat iNr’Calendar’da onay bekleyen bir talep olarak görünecek.",
    appointmentAction: "iNr’Calendar’da onayla",
    appointmentCta: "Takvimde onayla",
    appointmentBody: (name: string, date: string, time: string) => `${name} randevu talep ediyor. Tarih ve saat: ${date}, ${time}.`,
    appointmentChannel: "Kanal: iNr’Badge üzerinden randevu",
    slot: "Talep edilen saat",
  },
} as const;

export function getInrBadgeProfessionalTexts(appLanguage: unknown) {
  return normalizeInrBadgeLanguage(appLanguage) === "tr" ? COPY.tr : COPY.fr;
}
