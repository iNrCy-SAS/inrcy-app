import type { SiteGeneratedProject } from "./generationContracts";
import { staticSiteEscape as e } from "./siteStaticRendererV1";

type Copy = {
  legal: string; privacy: string;
  fields: readonly [string, string, string, string, string, string, string, string, string, string, string];
  contact: string; security: string; retention: string; rights: string; complaint: string; authorities: string;
  news: string; maps: string;
};

// Field order: publisher, form, address, registration, capital, VAT, director, contact, host, controller, rights contact.
const copy: Record<SiteGeneratedProject["language"], Copy> = {
  fr: {
    legal: "Mentions légales", privacy: "Politique de confidentialité",
    fields: ["Éditeur", "Forme juridique", "Adresse", "Immatriculation", "Capital social", "Numéro de TVA", "Direction de la publication", "Coordonnées", "Hébergeur", "Responsable du traitement", "Contact pour vos droits"],
    contact: "Si vous nous écrivez ou nous appelez, les personnes chargées de votre demande utilisent vos coordonnées et le contenu de l’échange pour vous répondre. Pour une demande de prestation, la base est la préparation du contrat à votre initiative. Pour les autres questions, il s’agit de notre intérêt légitime à répondre aux messages.",
    security: "Pour afficher et sécuriser le site, l’hébergeur et les prestataires techniques concernés reçoivent les données de connexion nécessaires, notamment l’adresse IP. Notre intérêt légitime est d’assurer la disponibilité du site et de prévenir les incidents.",
    retention: "Les échanges sont conservés le temps de traiter la demande, puis, si nécessaire, pendant la durée imposée par une obligation légale ou utile à la défense d’un droit. La conservation des données techniques dépend du temps nécessaire pour détecter et résoudre les incidents et des obligations applicables.",
    rights: "Selon votre situation, vous pouvez demander l’accès à vos données, leur rectification, leur effacement, la limitation du traitement ou leur portabilité et vous opposer aux traitements fondés sur un intérêt légitime.",
    complaint: "Vous pouvez aussi adresser une réclamation à l’autorité de protection des données compétente.", authorities: "Autorités de protection des données de l’EEE",
    news: "Lorsque le fil d’actualités de l’accueil se charge, votre navigateur se connecte à iNrCy pour recevoir les articles et lui transmet les données techniques nécessaires à leur affichage.",
    maps: "Lorsque la carte de la zone d’intervention se charge, votre navigateur se connecte à Google Maps et lui transmet notamment votre adresse IP.",
  },
  en: {
    legal: "Legal notice", privacy: "Privacy policy",
    fields: ["Publisher", "Legal form", "Address", "Registration", "Share capital", "VAT number", "Publication director", "Contact details", "Hosting provider", "Data controller", "Privacy contact"],
    contact: "When you email or call, the people handling your enquiry use your contact details and the content of your message to reply. For a service enquiry, the legal basis is taking steps towards a contract at your request. For other enquiries, we have a legitimate interest in answering correspondence.",
    security: "To deliver and secure the site, the host and relevant technical providers receive necessary connection data, including your IP address. Our legitimate interest is to keep the service available and prevent incidents.",
    retention: "We keep correspondence until the enquiry is resolved, then only as required by law or to defend a legal claim. Technical data is retained for the time needed to detect and resolve incidents and to meet applicable legal obligations.",
    rights: "Where applicable, you may request access, correction, erasure, restriction or portability of your data and object to processing based on legitimate interests.",
    complaint: "You may also lodge a complaint with the competent data protection authority.", authorities: "EEA data protection authorities",
    news: "When the home page news feed loads, your browser connects to iNrCy and sends the technical data needed to display the articles.",
    maps: "When the service area map loads, your browser connects to Google Maps and sends connection data, including your IP address.",
  },
  de: {
    legal: "Impressum", privacy: "Datenschutzerklärung",
    fields: ["Anbieter", "Rechtsform", "Anschrift", "Registereintrag", "Stammkapital", "Umsatzsteuer-ID", "Verantwortlich für die Veröffentlichung", "Kontaktdaten", "Hosting-Anbieter", "Verantwortlicher", "Datenschutzkontakt"],
    contact: "Bei einer E-Mail oder einem Anruf verwenden die mit der Anfrage betrauten Personen Ihre Kontaktdaten und den Inhalt der Nachricht, um zu antworten. Bei Leistungsanfragen ist die Rechtsgrundlage die Durchführung vorvertraglicher Maßnahmen auf Ihre Anfrage. An der Beantwortung anderer Anfragen haben wir ein berechtigtes Interesse.",
    security: "Für Betrieb und Sicherheit der Website erhalten der Hosting-Anbieter und die beteiligten technischen Dienstleister erforderliche Verbindungsdaten, darunter Ihre IP-Adresse. Unser berechtigtes Interesse liegt in der Verfügbarkeit und der Vermeidung von Störungen.",
    retention: "Wir speichern den Schriftverkehr bis zur Erledigung der Anfrage und danach nur, soweit gesetzliche Pflichten oder die Verteidigung von Rechtsansprüchen dies erfordern. Für technische Daten sind die zur Erkennung und Behebung von Störungen erforderliche Zeit sowie gesetzliche Pflichten maßgeblich.",
    rights: "Je nach Voraussetzungen haben Sie Rechte auf Auskunft, Berichtigung, Löschung, Einschränkung und Datenübertragbarkeit. Einer Verarbeitung auf Grundlage berechtigter Interessen können Sie widersprechen.",
    complaint: "Sie können sich bei der zuständigen Datenschutzaufsichtsbehörde beschweren.", authorities: "Datenschutzaufsichtsbehörden im EWR",
    news: "Beim Laden des Nachrichtenfeeds auf der Startseite verbindet sich Ihr Browser mit iNrCy und übermittelt die zur Anzeige der Beiträge erforderlichen technischen Daten.",
    maps: "Beim Laden der Karte des Tätigkeitsgebiets verbindet sich Ihr Browser mit Google Maps und übermittelt unter anderem Ihre IP-Adresse.",
  },
  es: {
    legal: "Aviso legal", privacy: "Política de privacidad",
    fields: ["Titular", "Forma jurídica", "Dirección", "Registro", "Capital social", "Número de IVA", "Dirección de la publicación", "Datos de contacto", "Proveedor de alojamiento", "Responsable del tratamiento", "Contacto de privacidad"],
    contact: "Si nos escribe o llama, las personas que atienden su consulta usan sus datos de contacto y el contenido del mensaje para responder. Si solicita un servicio, la base jurídica son las medidas precontractuales que pide. Para otras consultas nos basamos en nuestro interés legítimo en responder.",
    security: "Para mostrar y proteger el sitio, el proveedor de alojamiento y los prestadores técnicos pertinentes reciben los datos de conexión necesarios, incluida su dirección IP. Nuestro interés legítimo es mantener el servicio disponible y prevenir incidentes.",
    retention: "Conservamos los intercambios hasta resolver la consulta y, después, solo si lo exige la ley o la defensa de una reclamación. Los datos técnicos se conservan el tiempo necesario para detectar y resolver incidentes y cumplir las obligaciones aplicables.",
    rights: "Cuando proceda, puede solicitar acceso, rectificación, supresión, limitación o portabilidad de sus datos y oponerse al tratamiento basado en intereses legítimos.",
    complaint: "También puede presentar una reclamación ante la autoridad de protección de datos competente.", authorities: "Autoridades de protección de datos del EEE",
    news: "Al cargar las noticias de la página de inicio, el navegador se conecta a iNrCy y le envía los datos técnicos necesarios para mostrar los artículos.",
    maps: "Al cargar el mapa de la zona de servicio, el navegador se conecta a Google Maps y le comunica, entre otros datos, su dirección IP.",
  },
  it: {
    legal: "Note legali", privacy: "Informativa sulla privacy",
    fields: ["Editore", "Forma giuridica", "Indirizzo", "Iscrizione al registro", "Capitale sociale", "Partita IVA", "Direzione della pubblicazione", "Recapiti", "Fornitore di hosting", "Titolare del trattamento", "Contatto privacy"],
    contact: "Se ci scrivi o ci chiami, chi gestisce la richiesta usa i tuoi recapiti e il contenuto del messaggio per rispondere. Per una richiesta di servizi la base giuridica è l’adozione di misure precontrattuali su tua iniziativa. Per le altre richieste ci basiamo sul nostro legittimo interesse a rispondere.",
    security: "Per visualizzare e proteggere il sito, il fornitore di hosting e i fornitori tecnici interessati ricevono i dati di connessione necessari, tra cui l’indirizzo IP. Il nostro legittimo interesse è garantire la disponibilità del servizio e prevenire incidenti.",
    retention: "Conserviamo gli scambi fino alla conclusione della richiesta e oltre solo per obblighi di legge o per la difesa di un diritto. I dati tecnici sono conservati per il tempo necessario a rilevare e risolvere incidenti e rispettare gli obblighi applicabili.",
    rights: "Quando ne ricorrono le condizioni puoi chiedere accesso, rettifica, cancellazione, limitazione o portabilità dei dati e opporti al trattamento basato sul legittimo interesse.",
    complaint: "Puoi inoltre presentare un reclamo all’autorità di controllo competente.", authorities: "Autorità di protezione dei dati del SEE",
    news: "Quando si caricano le notizie della pagina iniziale, il browser si collega a iNrCy e trasmette i dati tecnici necessari a mostrare gli articoli.",
    maps: "Quando si carica la mappa della zona servita, il browser si collega a Google Maps e trasmette, tra gli altri dati, l’indirizzo IP.",
  },
  nl: {
    legal: "Juridische informatie", privacy: "Privacyverklaring",
    fields: ["Uitgever", "Rechtsvorm", "Adres", "Inschrijving", "Maatschappelijk kapitaal", "Btw-nummer", "Verantwoordelijke voor de publicatie", "Contactgegevens", "Hostingprovider", "Verwerkingsverantwoordelijke", "Privacycontact"],
    contact: "Als u mailt of belt, gebruiken de medewerkers die uw vraag behandelen uw contactgegevens en uw bericht om te antwoorden. Bij een aanvraag voor een dienst is de grondslag het treffen van maatregelen vóór een overeenkomst op uw verzoek. Voor andere vragen hebben wij een gerechtvaardigd belang om te antwoorden.",
    security: "Om de site te tonen en te beveiligen ontvangen de host en betrokken technische dienstverleners de nodige verbindingsgegevens, waaronder uw IP-adres. Ons gerechtvaardigd belang is de site beschikbaar houden en incidenten voorkomen.",
    retention: "Wij bewaren de correspondentie tot de vraag is afgehandeld en daarna alleen voor wettelijke verplichtingen of de verdediging van een rechtsvordering. Voor technische gegevens hangt de termijn af van de tijd om incidenten op te sporen en op te lossen en van wettelijke verplichtingen.",
    rights: "U kunt waar van toepassing vragen om inzage, rectificatie, wissing, beperking of overdraagbaarheid van uw gegevens en bezwaar maken tegen verwerking op grond van gerechtvaardigde belangen.",
    complaint: "U kunt ook een klacht indienen bij de bevoegde privacytoezichthouder.", authorities: "Privacytoezichthouders in de EER",
    news: "Bij het laden van het nieuws op de startpagina maakt uw browser verbinding met iNrCy en verzendt hij de technische gegevens die nodig zijn om de artikelen te tonen.",
    maps: "Bij het laden van de kaart van het werkgebied maakt uw browser verbinding met Google Maps en verzendt hij onder meer uw IP-adres.",
  },
  pt: {
    legal: "Informações legais", privacy: "Política de privacidade",
    fields: ["Editor", "Forma jurídica", "Morada", "Registo", "Capital social", "Número de IVA", "Direção da publicação", "Contactos", "Fornecedor de alojamento", "Responsável pelo tratamento", "Contacto de privacidade"],
    contact: "Se nos escrever ou telefonar, quem trata do pedido utiliza os seus contactos e o conteúdo da mensagem para responder. Num pedido de serviços, a base jurídica são as diligências pré-contratuais que solicita. Nos restantes casos, temos interesse legítimo em responder à correspondência.",
    security: "Para apresentar e proteger o site, o fornecedor de alojamento e os prestadores técnicos envolvidos recebem os dados de ligação necessários, incluindo o endereço IP. O nosso interesse legítimo é manter o serviço disponível e prevenir incidentes.",
    retention: "Conservamos as comunicações até resolver o pedido e depois apenas por obrigação legal ou para defender um direito. O prazo dos dados técnicos depende do tempo necessário para detetar e resolver incidentes e das obrigações aplicáveis.",
    rights: "Quando aplicável, pode solicitar acesso, retificação, apagamento, limitação ou portabilidade dos dados e opor-se ao tratamento baseado em interesses legítimos.",
    complaint: "Pode também apresentar uma reclamação à autoridade de proteção de dados competente.", authorities: "Autoridades de proteção de dados do EEE",
    news: "Ao carregar as notícias da página inicial, o navegador liga-se à iNrCy e transmite os dados técnicos necessários para apresentar os artigos.",
    maps: "Ao carregar o mapa da área de serviço, o navegador liga-se ao Google Maps e transmite, entre outros dados, o endereço IP.",
  },
  th: {
    legal: "ข้อมูลทางกฎหมาย", privacy: "นโยบายความเป็นส่วนตัว",
    fields: ["ผู้เผยแพร่", "รูปแบบนิติบุคคล", "ที่อยู่", "ข้อมูลจดทะเบียน", "ทุนจดทะเบียน", "เลขประจำตัวภาษีมูลค่าเพิ่ม", "ผู้รับผิดชอบการเผยแพร่", "ข้อมูลติดต่อ", "ผู้ให้บริการโฮสติ้ง", "ผู้ควบคุมข้อมูลส่วนบุคคล", "ช่องทางติดต่อเพื่อใช้สิทธิ"],
    contact: "เมื่อคุณส่งอีเมลหรือโทรหาเรา ผู้ดูแลคำขอจะใช้ข้อมูลติดต่อและเนื้อหาที่คุณแจ้งเพื่อตอบกลับ หากเป็นการขอรับบริการ ฐานการประมวลผลคือการดำเนินการก่อนทำสัญญาตามคำขอของคุณ สำหรับคำถามอื่น เราอาศัยประโยชน์โดยชอบด้วยกฎหมายในการตอบคำถาม",
    security: "ในการแสดงผลและรักษาความปลอดภัยของเว็บไซต์ ผู้ให้บริการโฮสติ้งและผู้ให้บริการด้านเทคนิคที่เกี่ยวข้องจะได้รับข้อมูลการเชื่อมต่อที่จำเป็น รวมถึงที่อยู่ IP เรามีประโยชน์โดยชอบด้วยกฎหมายในการทำให้เว็บไซต์พร้อมใช้งานและป้องกันเหตุขัดข้อง",
    retention: "เราเก็บข้อความจนกว่าจะดำเนินการตามคำขอเสร็จ หลังจากนั้นจะเก็บไว้เท่าที่จำเป็นตามกฎหมายหรือเพื่อปกป้องสิทธิเรียกร้อง ระยะเวลาเก็บข้อมูลทางเทคนิคขึ้นอยู่กับเวลาที่จำเป็นในการตรวจพบและแก้ไขเหตุขัดข้องและหน้าที่ตามกฎหมาย",
    rights: "เมื่อเข้าเงื่อนไข คุณมีสิทธิขอเข้าถึง แก้ไข ลบ จำกัดการใช้ หรือขอโอนย้ายข้อมูล รวมทั้งคัดค้านการประมวลผลที่อาศัยประโยชน์โดยชอบด้วยกฎหมาย",
    complaint: "คุณสามารถยื่นเรื่องร้องเรียนต่อหน่วยงานคุ้มครองข้อมูลที่มีอำนาจได้", authorities: "หน่วยงานคุ้มครองข้อมูลในเขตเศรษฐกิจยุโรป",
    news: "เมื่อโหลดข่าวในหน้าแรก เบราว์เซอร์จะเชื่อมต่อกับ iNrCy และส่งข้อมูลทางเทคนิคที่จำเป็นสำหรับการแสดงบทความ",
    maps: "เมื่อโหลดแผนที่พื้นที่ให้บริการ เบราว์เซอร์จะเชื่อมต่อกับ Google Maps และส่งข้อมูลการเชื่อมต่อ รวมถึงที่อยู่ IP",
  },
  tr: {
    legal: "Yasal bilgiler", privacy: "Gizlilik politikası",
    fields: ["Yayıncı", "Hukuki yapı", "Adres", "Sicil kaydı", "Şirket sermayesi", "KDV numarası", "Yayın sorumlusu", "İletişim bilgileri", "Barındırma sağlayıcısı", "Veri sorumlusu", "Haklarınızla ilgili iletişim"],
    contact: "Bize e-posta gönderdiğinizde veya telefonla ulaştığınızda, talebinizi ele alan kişiler size yanıt vermek için iletişim bilgilerinizi ve yazışma ya da görüşmenin içeriğini kullanır. Hizmet taleplerinde bu işlemin hukuki dayanağı, talebiniz üzerine sözleşme öncesi adımların atılmasıdır. Diğer sorularda ise hukuki dayanak, mesajlara yanıt verme konusundaki meşru menfaatimizdir.",
    security: "Sitenin görüntülenmesi ve güvenliğinin sağlanması için barındırma sağlayıcısı ve ilgili teknik hizmet sağlayıcıları, IP adresiniz de dâhil olmak üzere gerekli bağlantı verilerini alır. Meşru menfaatimiz, sitenin erişilebilirliğini sağlamak ve sorunları önlemektir.",
    retention: "Yazışmaları talebiniz sonuçlanana kadar saklarız. Ardından yalnızca yasal bir yükümlülüğün yerine getirilmesi veya bir hakkın savunulması için gerekli süre boyunca saklarız. Teknik verilerin saklanma süresi, sorunların tespiti ve çözümü için gereken süreye ve yürürlükteki yasal yükümlülüklere bağlıdır.",
    rights: "Durumunuza göre verilerinize erişim, verilerinizin düzeltilmesi, silinmesi, işlenmesinin kısıtlanması veya taşınması için talepte bulunabilir ve meşru menfaate dayalı işlemlere itiraz edebilirsiniz.",
    complaint: "Ayrıca yetkili veri koruma kurumuna şikâyette bulunabilirsiniz.", authorities: "Avrupa Ekonomik Alanı’ndaki veri koruma kurumları",
    news: "Ana sayfadaki haber akışı yüklenirken tarayıcınız iNrCy’ye bağlanır ve haberlerin görüntülenmesi için gerekli teknik verileri iletir.",
    maps: "Hizmet bölgesi haritası yüklenirken tarayıcınız Google Haritalar’a bağlanır ve IP adresiniz dâhil bağlantı verilerini iletir.",
  },
  zh: {
    legal: "法律声明", privacy: "隐私政策",
    fields: ["网站发布者", "法律形式", "地址", "登记信息", "注册资本", "增值税号", "出版负责人", "联系方式", "托管服务商", "数据控制者", "隐私事务联系方式"],
    contact: "您发送邮件或来电时，负责处理咨询的人员会使用您的联系方式和沟通内容作出回复。对于服务咨询，处理依据是应您的要求采取订立合同前的措施。对于其他咨询，处理依据是我们回复来信来电的正当利益。",
    security: "为展示网站并保障安全，托管服务商及相关技术服务商会接收必要的连接数据，包括您的 IP 地址。我们的正当利益在于保持网站可用并预防故障与安全事件。",
    retention: "沟通记录保留至咨询处理完毕。此后，仅在履行法定义务或维护合法权利所需的范围内继续保存。技术数据的保存期限取决于发现和解决事件所需的时间以及适用的法律义务。",
    rights: "在适用条件下，您可以要求访问、更正、删除、限制处理或转移个人数据，也可以对基于正当利益的处理提出异议。",
    complaint: "您也可以向有管辖权的数据保护机构投诉。", authorities: "欧洲经济区数据保护机构",
    news: "首页新闻加载时，浏览器会连接 iNrCy 并发送显示文章所需的技术数据。",
    maps: "服务区域地图加载时，浏览器会连接 Google 地图，并发送包括 IP 地址在内的连接数据。",
  },
};

export function renderSiteLegalDocuments(project: SiteGeneratedProject, newsAvailable: boolean): string {
  const c = copy[project.language], f = c.fields, profile = project.legalProfile ?? {};
  const publisher = profile.publisher || project.title;
  const contact = [project.contact.email, project.contact.phone].filter(Boolean).join(" · ");
  const entry = (label: string, value: string | undefined) => value ? `<dt>${e(label)}</dt><dd>${e(value)}</dd>` : "";
  const entries = [publisher, profile.form, profile.address, profile.registration, profile.capital, profile.vat, profile.director, contact, "OVH SAS · 2 rue Kellermann, 59100 Roubaix, France · 1007"];
  const legal = "<dl>" + entries.map((value, i) => entry(f[i], value)).join("") + "</dl>";
  const country = profile.address?.split(/[,;\n]/u).at(-1)?.trim() ?? "";
  const french = /^(?:fr|france|fransa|frankreich|francia|frankrijk|frança|法国|ฝรั่งเศส)$/iu.test(country)
    || !profile.address && /^FR[\s.-]*[A-Z\d]{2}[\s.-]*\d(?:[\s.-]*\d){8}$/iu.test(profile.vat ?? "");
  const authority = french ? '<a href="https://www.cnil.fr/fr/plaintes">CNIL</a>'
    : `<a href="https://www.edpb.europa.eu/about-edpb/our-members_en">${e(c.authorities)}</a>`;
  const paragraphs = [c.contact, c.security, newsAvailable && c.news, !project.designSystem && project.serviceAreas?.length && project.pages.some(page => page.id === "area") && c.maps,
    c.retention, c.rights, profile.privacyDetails].filter((value): value is string => typeof value === "string" && !!value);
  const privacy = `<dl>${entry(f[9], publisher)}${entry(f[10], profile.privacyContact || contact || profile.address)}</dl>`
    + paragraphs.map(value => `<p>${e(value)}</p>`).join("") + `<p>${e(c.complaint)} ${authority}</p>`;
  const document = (id: string, title: string, body: string) => `<details id="${id}" name="inrcy-site-legal"><summary>${e(title)}</summary><div>${body}</div></details>`;
  return `<div class="inrcy-legal">${document("inrcy-legal-notice", c.legal, legal)}${document("inrcy-privacy", c.privacy, privacy)}</div>`;
}
