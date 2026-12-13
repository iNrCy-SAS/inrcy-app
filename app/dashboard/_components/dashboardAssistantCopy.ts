type AssistantCopy = {
  open: string;
  close: string;
  intro: string;
  prompt: string;
  placeholder: string;
  send: string;
  pending: string;
  retry: string;
  unavailable: string;
  timeout: string;
  newChat: string;
  you: string;
  suggestions: [string, string, string];
};
type CollaborationCopy = {
  collaboration: string;
  collaborating: string;
  activityUnconfirmed: string;
  activityStatuses: Record<"running" | "completed" | "blocked" | "failed", string>;
};
type OnboardingCopy = { onboardingGreeting: string; onboardingMessage: string; onboardingConnect: string; onboardingRequest: string };
type AssistantLanguage = "fr" | "en" | "es" | "it" | "de" | "nl" | "pt" | "th" | "zh" | "tr";
type UtilityCopy = Record<"minimize" | "restore" | "human" | "reviewTitle" | "reviewNote" | "copySummary" | "emailDraft" | "requestLabel" | "exchangeLabel", string>;
type StudioDraftCopy = Record<"insertStudioImage" | "insertStudioVideo" | "studioDraftInsertedImage" | "studioDraftInsertedVideo" | "studioDraftUnavailable" | "studioDraftBusy", string>;
type RecoveryCopy = Record<"reference" | "interrupted", string>;
type HistoryCopy = Record<"history" | "historyLoading" | "historyEmpty" | "historyUnavailable" | "historyOlder" | "replaceDraft" | "openConversation" | "keepDraft", string>;
type PositionCopy = Record<"moveLeft" | "moveRight", string>;
type MediaCopy = Record<"mediaProcessing" | "mediaFailed" | "mediaReady" | "mediaLibrary" | "keepWorking", string>;
type DashboardAssistantCopy = AssistantCopy & CollaborationCopy & OnboardingCopy & UtilityCopy & StudioDraftCopy & RecoveryCopy & HistoryCopy & PositionCopy & MediaCopy & Record<"inProgress" | "nextSteps" | "newReply", string>;
const ONBOARDING_COPY: Record<string, OnboardingCopy> = {
  fr: { onboardingGreeting: "Bonjour et bienvenue chez iNrCy ! 👋", onboardingMessage: "Je suis iNr’Assistant. La première chose à faire est de connecter vos canaux. Je vous accompagne pas à pas : commençons par Google Business si vous avez une fiche, puis vos autres canaux. Nous compléterons l’ADN ensuite, et terminerons par iNr’Badge.", onboardingConnect: "Connecter mes canaux", onboardingRequest: "Aidez-moi à connecter mes canaux, en commençant par Google Business si j’ai une fiche." },
  en: { onboardingGreeting: "Hello and welcome to iNrCy! 👋", onboardingMessage: "I’m iNr’Assistant. The first step is to connect your channels. I’ll guide you, starting with Google Business if you have a profile, then your other channels. We’ll complete your business DNA afterwards and finish with iNr’Badge.", onboardingConnect: "Connect my channels", onboardingRequest: "Help me connect my channels, starting with Google Business if I have a profile." },
  es: { onboardingGreeting: "¡Hola y bienvenido a iNrCy! 👋", onboardingMessage: "Soy iNr’Assistant. Lo primero es conectar tus canales. Empecemos por Google Business si tienes una ficha y después los demás canales. Completaremos el ADN después y terminaremos con iNr’Badge.", onboardingConnect: "Conectar mis canales", onboardingRequest: "Ayúdame a conectar mis canales, empezando por Google Business si tengo una ficha." },
  it: { onboardingGreeting: "Ciao e benvenuto su iNrCy! 👋", onboardingMessage: "Sono iNr’Assistant. Per prima cosa colleghiamo i tuoi canali, iniziando da Google Business se hai una scheda, poi gli altri canali. Completeremo il DNA in seguito e termineremo con iNr’Badge.", onboardingConnect: "Collega i miei canali", onboardingRequest: "Aiutami a collegare i miei canali, iniziando da Google Business se ho una scheda." },
  de: { onboardingGreeting: "Hallo und willkommen bei iNrCy! 👋", onboardingMessage: "Ich bin iNr’Assistant. Zuerst verbinden wir deine Kanäle: Google Business, falls du ein Profil hast, danach die anderen. Anschließend vervollständigen wir die Unternehmens-DNA und zuletzt iNr’Badge.", onboardingConnect: "Meine Kanäle verbinden", onboardingRequest: "Hilf mir, meine Kanäle zu verbinden, beginnend mit Google Business, falls ich ein Profil habe." },
  nl: { onboardingGreeting: "Hallo en welkom bij iNrCy! 👋", onboardingMessage: "Ik ben iNr’Assistant. Eerst verbinden we je kanalen: Google Business als je een profiel hebt, daarna de andere kanalen. Vervolgens vullen we je bedrijfs-DNA aan en eindigen we met iNr’Badge.", onboardingConnect: "Mijn kanalen verbinden", onboardingRequest: "Help me mijn kanalen te verbinden, te beginnen met Google Business als ik een profiel heb." },
  pt: { onboardingGreeting: "Olá e boas-vindas ao iNrCy! 👋", onboardingMessage: "Sou o iNr’Assistant. O primeiro passo é ligar os seus canais, começando pelo Google Business se tiver uma ficha, depois os restantes. Completaremos o ADN em seguida e terminaremos com o iNr’Badge.", onboardingConnect: "Ligar os meus canais", onboardingRequest: "Ajude-me a ligar os meus canais, começando pelo Google Business se tiver uma ficha." },
  th: { onboardingGreeting: "สวัสดีและยินดีต้อนรับสู่ iNrCy! 👋", onboardingMessage: "ฉันคือ iNr’Assistant ขั้นแรกคือเชื่อมต่อช่องทางของคุณ เริ่มจาก Google Business หากคุณมีโปรไฟล์ แล้วจึงเชื่อมต่อช่องทางอื่น จากนั้นค่อยกรอก DNA ธุรกิจและทำ iNr’Badge เป็นขั้นตอนสุดท้าย", onboardingConnect: "เชื่อมต่อช่องทางของฉัน", onboardingRequest: "ช่วยฉันเชื่อมต่อช่องทาง โดยเริ่มจาก Google Business หากฉันมีโปรไฟล์" },
  tr: {onboardingGreeting: "Merhaba, iNrCy’ye hoş geldiniz! 👋", onboardingMessage: "Ben iNr’Assistant. İlk adımda kanallarınızı bağlayacağız. Google Business profiliniz varsa onunla başlayıp diğer kanallarınıza geçelim. Ardından işletmenizin DNA’sını tamamlayacağız. Son adımda iNr’Badge’i ayarlayacağız.", onboardingConnect: "Kanallarımı bağla", onboardingRequest: "Kanallarımı bağlamama yardımcı ol. Google Business profilim varsa onunla başla."},
  zh: { onboardingGreeting: "你好，欢迎使用 iNrCy！👋", onboardingMessage: "我是 iNr’Assistant。第一步是连接你的渠道：如果有 Google Business 商家资料，就从它开始，然后连接其他渠道。之后再完善企业 DNA，最后完成 iNr’Badge。", onboardingConnect: "连接我的渠道", onboardingRequest: "请帮我连接渠道，如果我有 Google Business 商家资料，就从它开始。" },
};

const COPY: Record<string, AssistantCopy> = {
  fr: {
    open: "Ouvrir iNr’Assistant", close: "Fermer iNr’Assistant",
    intro: "Je vous aide à préparer vos contenus et à utiliser iNrCy.",
    prompt: "Comment puis-je vous aider ?", placeholder: "Votre demande…", send: "Envoyer",
    pending: "Je réfléchis…", retry: "Réessayer", unavailable: "La réponse n’a pas pu être obtenue. Réessayez dans un instant.",
    timeout: "La réponse prend trop de temps. Vous pouvez réessayer.", newChat: "Nouvelle conversation", you: "Vous",
    suggestions: ["Préparer une publication", "Connecter un canal", "Structurer l’ADN de mon entreprise"],
  },
  en: {
    open: "Open iNr’Assistant", close: "Close iNr’Assistant", intro: "I help you prepare content and use iNrCy.",
    prompt: "How can I help?", placeholder: "Your request…", send: "Send", pending: "Thinking…", retry: "Try again",
    unavailable: "The reply could not be retrieved. Please try again shortly.", timeout: "The reply is taking too long. You can try again.",
    newChat: "New conversation", you: "You", suggestions: ["Prepare a post", "Connect a channel", "Structure my business profile"],
  },
  es: {
    open: "Abrir iNr’Assistant", close: "Cerrar iNr’Assistant", intro: "Te ayudo a preparar contenido y a utilizar iNrCy.",
    prompt: "¿Cómo puedo ayudarte?", placeholder: "Tu solicitud…", send: "Enviar", pending: "Pensando…", retry: "Reintentar",
    unavailable: "No se ha podido obtener la respuesta. Inténtalo de nuevo en un momento.", timeout: "La respuesta tarda demasiado. Puedes reintentarlo.",
    newChat: "Nueva conversación", you: "Tú", suggestions: ["Preparar una publicación", "Conectar un canal", "Estructurar el perfil de mi empresa"],
  },
  it: {
    open: "Apri iNr’Assistant", close: "Chiudi iNr’Assistant", intro: "Ti aiuto a preparare contenuti e a utilizzare iNrCy.",
    prompt: "Come posso aiutarti?", placeholder: "La tua richiesta…", send: "Invia", pending: "Sto pensando…", retry: "Riprova",
    unavailable: "Impossibile ottenere la risposta. Riprova tra poco.", timeout: "La risposta richiede troppo tempo. Puoi riprovare.",
    newChat: "Nuova conversazione", you: "Tu", suggestions: ["Preparare una pubblicazione", "Collegare un canale", "Strutturare il profilo aziendale"],
  },
  de: {
    open: "iNr’Assistant öffnen", close: "iNr’Assistant schließen", intro: "Ich helfe dir, Inhalte vorzubereiten und iNrCy zu nutzen.",
    prompt: "Wie kann ich helfen?", placeholder: "Deine Anfrage…", send: "Senden", pending: "Ich denke nach…", retry: "Erneut versuchen",
    unavailable: "Die Antwort konnte nicht abgerufen werden. Versuche es gleich erneut.", timeout: "Die Antwort dauert zu lange. Du kannst es erneut versuchen.",
    newChat: "Neues Gespräch", you: "Du", suggestions: ["Einen Beitrag vorbereiten", "Einen Kanal verbinden", "Mein Unternehmensprofil strukturieren"],
  },
  nl: {
    open: "iNr’Assistant openen", close: "iNr’Assistant sluiten", intro: "Ik help je inhoud voor te bereiden en iNrCy te gebruiken.",
    prompt: "Hoe kan ik helpen?", placeholder: "Je vraag…", send: "Versturen", pending: "Even nadenken…", retry: "Opnieuw proberen",
    unavailable: "Het antwoord kon niet worden opgehaald. Probeer het zo opnieuw.", timeout: "Het antwoord duurt te lang. Je kunt het opnieuw proberen.",
    newChat: "Nieuw gesprek", you: "Jij", suggestions: ["Een bericht voorbereiden", "Een kanaal verbinden", "Mijn bedrijfsprofiel structureren"],
  },
  pt: {
    open: "Abrir iNr’Assistant", close: "Fechar iNr’Assistant", intro: "Ajudo a preparar conteúdos e a utilizar o iNrCy.",
    prompt: "Como posso ajudar?", placeholder: "O seu pedido…", send: "Enviar", pending: "A pensar…", retry: "Tentar novamente",
    unavailable: "Não foi possível obter a resposta. Tente novamente dentro de momentos.", timeout: "A resposta está a demorar demasiado. Pode tentar novamente.",
    newChat: "Nova conversa", you: "Você", suggestions: ["Preparar uma publicação", "Ligar um canal", "Estruturar o perfil da minha empresa"],
  },
  th: {
    open: "เปิด iNr’Assistant", close: "ปิด iNr’Assistant", intro: "ฉันช่วยคุณเตรียมเนื้อหาและใช้งาน iNrCy ได้",
    prompt: "มีอะไรให้ช่วยไหม?", placeholder: "คำขอของคุณ…", send: "ส่ง", pending: "กำลังคิด…", retry: "ลองอีกครั้ง",
    unavailable: "ไม่สามารถรับคำตอบได้ โปรดลองอีกครั้งในอีกสักครู่", timeout: "คำตอบใช้เวลานานเกินไป คุณสามารถลองอีกครั้งได้",
    newChat: "บทสนทนาใหม่", you: "คุณ", suggestions: ["เตรียมโพสต์", "เชื่อมต่อช่องทาง", "จัดโครงสร้างข้อมูลธุรกิจของฉัน"],
  },
  tr: {
    open: "iNr’Assistant’ı aç",
    close: "iNr’Assistant’ı kapat",
    intro: "İçerik hazırlamanıza ve iNrCy’yi kullanmanıza yardımcı oluyorum.",
    prompt: "Nasıl yardımcı olabilirim?",
    placeholder: "İsteğinizi yazın…",
    send: "Gönder",
    pending: "Düşünüyorum…",
    retry: "Tekrar dene",
    unavailable: "Yanıt alınamadı. Lütfen biraz sonra tekrar deneyin.",
    timeout: "Yanıt beklenenden uzun sürdü. Tekrar deneyebilirsiniz.",
    newChat: "Yeni sohbet",
    you: "Siz",
    suggestions: [
     "Bir gönderi hazırla",
     "Bir kanal bağla",
     "İşletme profilimi düzenle"
    ]
  },
  zh: {
    open: "打开 iNr’Assistant", close: "关闭 iNr’Assistant", intro: "我可以帮助你准备内容并使用 iNrCy。",
    prompt: "有什么可以帮你？", placeholder: "你的需求…", send: "发送", pending: "思考中…", retry: "重试",
    unavailable: "无法获取回复，请稍后重试。", timeout: "回复时间过长，你可以重试。",
    newChat: "新对话", you: "你", suggestions: ["准备一篇帖子", "连接渠道", "整理我的企业资料"],
  },
};

const UTILITY_COPY: Record<AssistantLanguage, UtilityCopy> = {
  fr: { minimize: "Réduire la conversation", restore: "Reprendre la conversation", human: "Contacter l’équipe iNrCy", reviewTitle: "Votre demande à l’équipe iNrCy", reviewNote: "Relisez et ajustez ce message avant de l’envoyer. Rien n’est envoyé automatiquement.", copySummary: "Copier le message", emailDraft: "Ouvrir mon email", requestLabel: "Ma demande", exchangeLabel: "Dernier échange avec iNr’Assistant" },
  en: { minimize: "Minimize conversation", restore: "Resume conversation", human: "Contact the iNrCy team", reviewTitle: "Your request to the iNrCy team", reviewNote: "Review and edit this message before sending it. Nothing is sent automatically.", copySummary: "Copy message", emailDraft: "Open my email", requestLabel: "My request", exchangeLabel: "Last exchange with iNr’Assistant" },
  es: { minimize: "Minimizar conversación", restore: "Retomar conversación", human: "Contactar al equipo iNrCy", reviewTitle: "Tu solicitud al equipo iNrCy", reviewNote: "Revisa y edita el mensaje antes de enviarlo. No se envía nada automáticamente.", copySummary: "Copiar mensaje", emailDraft: "Abrir mi correo", requestLabel: "Mi solicitud", exchangeLabel: "Último intercambio con iNr’Assistant" },
  it: { minimize: "Riduci conversazione", restore: "Riprendi conversazione", human: "Contatta il team iNrCy", reviewTitle: "La tua richiesta al team iNrCy", reviewNote: "Controlla e modifica il messaggio prima di inviarlo. Nulla viene inviato automaticamente.", copySummary: "Copia messaggio", emailDraft: "Apri la mia email", requestLabel: "La mia richiesta", exchangeLabel: "Ultimo scambio con iNr’Assistant" },
  de: { minimize: "Gespräch minimieren", restore: "Gespräch fortsetzen", human: "iNrCy-Team kontaktieren", reviewTitle: "Deine Anfrage an das iNrCy-Team", reviewNote: "Prüfe und bearbeite die Nachricht vor dem Versand. Nichts wird automatisch gesendet.", copySummary: "Nachricht kopieren", emailDraft: "E-Mail öffnen", requestLabel: "Meine Anfrage", exchangeLabel: "Letzter Austausch mit iNr’Assistant" },
  nl: { minimize: "Gesprek verkleinen", restore: "Gesprek hervatten", human: "Contact met het iNrCy-team", reviewTitle: "Je verzoek aan het iNrCy-team", reviewNote: "Controleer en bewerk het bericht voordat je het verzendt. Er wordt niets automatisch verstuurd.", copySummary: "Bericht kopiëren", emailDraft: "Mijn e-mail openen", requestLabel: "Mijn verzoek", exchangeLabel: "Laatste gesprek met iNr’Assistant" },
  pt: { minimize: "Minimizar conversa", restore: "Retomar conversa", human: "Contactar a equipa iNrCy", reviewTitle: "O seu pedido à equipa iNrCy", reviewNote: "Reveja e ajuste a mensagem antes de a enviar. Nada é enviado automaticamente.", copySummary: "Copiar mensagem", emailDraft: "Abrir o meu email", requestLabel: "O meu pedido", exchangeLabel: "Última troca com iNr’Assistant" },
  th: { minimize: "ย่อบทสนทนา", restore: "กลับสู่บทสนทนา", human: "ติดต่อทีม iNrCy", reviewTitle: "คำขอถึงทีม iNrCy", reviewNote: "ตรวจสอบและแก้ไขข้อความก่อนส่ง ไม่มีการส่งโดยอัตโนมัติ", copySummary: "คัดลอกข้อความ", emailDraft: "เปิดอีเมลของฉัน", requestLabel: "คำขอของฉัน", exchangeLabel: "บทสนทนาล่าสุดกับ iNr’Assistant" },
  tr: {minimize: "Sohbeti küçült", restore: "Sohbete dön", human: "iNrCy ekibiyle iletişime geç", reviewTitle: "iNrCy ekibine iletmek istediğiniz talep", reviewNote: "Göndermeden önce mesajı inceleyip düzenleyin. Mesaj otomatik olarak gönderilmez.", copySummary: "Mesajı kopyala", emailDraft: "E-postamı aç", requestLabel: "Talebim", exchangeLabel: "iNr’Assistant ile son yazışmam"},
  zh: { minimize: "最小化对话", restore: "继续对话", human: "联系 iNrCy 团队", reviewTitle: "你向 iNrCy 团队的请求", reviewNote: "发送前请检查并修改消息。不会自动发送任何内容。", copySummary: "复制消息", emailDraft: "打开我的邮件", requestLabel: "我的请求", exchangeLabel: "与 iNr’Assistant 的最近交流" },
};

export function dashboardAssistantCopy(locale: string): DashboardAssistantCopy {
  const language = locale.toLowerCase().split(/[-_]/u)[0] as keyof typeof UTILITY_COPY;
  const studioDraft: Record<AssistantLanguage, StudioDraftCopy> = {
    fr: { insertStudioImage: "Insérer dans iNrStudio — Image", insertStudioVideo: "Insérer dans iNrStudio — Vidéo", studioDraftInsertedImage: "Le prompt est inséré dans iNrStudio — Image. Vérifiez les critères, puis lancez la génération quand vous le souhaitez.", studioDraftInsertedVideo: "Le prompt est inséré dans iNrStudio — Vidéo. Vérifiez les critères, puis lancez la génération quand vous le souhaitez.", studioDraftUnavailable: "Le prompt n’a pas pu être inséré dans iNrStudio. Réessayez ; aucune génération n’a été lancée.", studioDraftBusy: "iNrStudio est en cours de chargement ou de création. Réessayez une fois l’opération terminée." },
    en: { insertStudioImage: "Insert into iNrStudio — Image", insertStudioVideo: "Insert into iNrStudio — Video", studioDraftInsertedImage: "The prompt is inserted into iNrStudio — Image. Review the settings, then start generation whenever you are ready.", studioDraftInsertedVideo: "The prompt is inserted into iNrStudio — Video. Review the settings, then start generation whenever you are ready.", studioDraftUnavailable: "The prompt could not be inserted into iNrStudio. Try again; no generation was started.", studioDraftBusy: "iNrStudio is loading or creating media. Try again once the operation is complete." },
    es: { insertStudioImage: "Insertar en iNrStudio — Imagen", insertStudioVideo: "Insertar en iNrStudio — Vídeo", studioDraftInsertedImage: "El prompt está insertado en iNrStudio — Imagen. Revisa los ajustes e inicia la generación cuando quieras.", studioDraftInsertedVideo: "El prompt está insertado en iNrStudio — Vídeo. Revisa los ajustes e inicia la generación cuando quieras.", studioDraftUnavailable: "No se ha podido insertar el prompt en iNrStudio. Reintenta; no se ha iniciado ninguna generación.", studioDraftBusy: "iNrStudio está cargando o creando contenido. Reintenta cuando termine la operación." },
    it: { insertStudioImage: "Inserisci in iNrStudio — Immagine", insertStudioVideo: "Inserisci in iNrStudio — Video", studioDraftInsertedImage: "Il prompt è inserito in iNrStudio — Immagine. Controlla le impostazioni, poi avvia la generazione quando vuoi.", studioDraftInsertedVideo: "Il prompt è inserito in iNrStudio — Video. Controlla le impostazioni, poi avvia la generazione quando vuoi.", studioDraftUnavailable: "Non è stato possibile inserire il prompt in iNrStudio. Riprova; nessuna generazione è stata avviata.", studioDraftBusy: "iNrStudio sta caricando o creando contenuti. Riprova al termine dell’operazione." },
    de: { insertStudioImage: "In iNrStudio einfügen — Bild", insertStudioVideo: "In iNrStudio einfügen — Video", studioDraftInsertedImage: "Der Prompt wurde in iNrStudio — Bild eingefügt. Prüfe die Einstellungen und starte die Generierung, wenn du bereit bist.", studioDraftInsertedVideo: "Der Prompt wurde in iNrStudio — Video eingefügt. Prüfe die Einstellungen und starte die Generierung, wenn du bereit bist.", studioDraftUnavailable: "Der Prompt konnte nicht in iNrStudio eingefügt werden. Versuche es erneut; es wurde keine Generierung gestartet.", studioDraftBusy: "iNrStudio lädt oder erstellt gerade Medien. Versuche es nach Abschluss des Vorgangs erneut." },
    nl: { insertStudioImage: "Invoegen in iNrStudio — Afbeelding", insertStudioVideo: "Invoegen in iNrStudio — Video", studioDraftInsertedImage: "De prompt staat in iNrStudio — Afbeelding. Controleer de instellingen en start de generatie wanneer je wilt.", studioDraftInsertedVideo: "De prompt staat in iNrStudio — Video. Controleer de instellingen en start de generatie wanneer je wilt.", studioDraftUnavailable: "De prompt kon niet in iNrStudio worden ingevoegd. Probeer opnieuw; er is geen generatie gestart.", studioDraftBusy: "iNrStudio laadt of maakt media. Probeer het opnieuw zodra de bewerking klaar is." },
    pt: { insertStudioImage: "Inserir no iNrStudio — Imagem", insertStudioVideo: "Inserir no iNrStudio — Vídeo", studioDraftInsertedImage: "O prompt foi inserido no iNrStudio — Imagem. Reveja os critérios e inicie a geração quando quiser.", studioDraftInsertedVideo: "O prompt foi inserido no iNrStudio — Vídeo. Reveja os critérios e inicie a geração quando quiser.", studioDraftUnavailable: "Não foi possível inserir o prompt no iNrStudio. Tente novamente; nenhuma geração foi iniciada.", studioDraftBusy: "O iNrStudio está a carregar ou a criar conteúdos. Tente novamente quando a operação terminar." },
    th: { insertStudioImage: "แทรกใน iNrStudio — รูปภาพ", insertStudioVideo: "แทรกใน iNrStudio — วิดีโอ", studioDraftInsertedImage: "แทรกพรอมต์ใน iNrStudio — รูปภาพแล้ว ตรวจสอบการตั้งค่าแล้วเริ่มสร้างเมื่อคุณพร้อม", studioDraftInsertedVideo: "แทรกพรอมต์ใน iNrStudio — วิดีโอแล้ว ตรวจสอบการตั้งค่าแล้วเริ่มสร้างเมื่อคุณพร้อม", studioDraftUnavailable: "แทรกพรอมต์ใน iNrStudio ไม่สำเร็จ โปรดลองอีกครั้ง ยังไม่ได้เริ่มสร้างสื่อ", studioDraftBusy: "iNrStudio กำลังโหลดหรือสร้างสื่อ โปรดลองอีกครั้งเมื่อเสร็จสิ้น" },
    tr: {insertStudioImage: "iNrStudio’ya ekle — Görsel", insertStudioVideo: "iNrStudio’ya ekle — Video", studioDraftInsertedImage: "İstem iNrStudio’nun Görsel bölümüne eklendi. Ayarları kontrol edin ve hazır olduğunuzda oluşturmayı başlatın.", studioDraftInsertedVideo: "İstem iNrStudio’nun Video bölümüne eklendi. Ayarları kontrol edin ve hazır olduğunuzda oluşturmayı başlatın.", studioDraftUnavailable: "İstem iNrStudio’ya eklenemedi. Tekrar deneyin. Oluşturma başlatılmadı.", studioDraftBusy: "iNrStudio yükleniyor veya medya oluşturuyor. İşlem tamamlanınca tekrar deneyin."},
    zh: { insertStudioImage: "插入 iNrStudio — 图片", insertStudioVideo: "插入 iNrStudio — 视频", studioDraftInsertedImage: "提示词已插入 iNrStudio — 图片。请检查设置，并在准备好后开始生成。", studioDraftInsertedVideo: "提示词已插入 iNrStudio — 视频。请检查设置，并在准备好后开始生成。", studioDraftUnavailable: "无法将提示词插入 iNrStudio。请重试；尚未开始任何生成。", studioDraftBusy: "iNrStudio 正在加载或创建媒体。请在操作完成后重试。" },
  };
  const nextSteps = { fr: "Je dois faire quoi ?", en: "What should I do next?", es: "¿Qué debo hacer ahora?", it: "Cosa devo fare adesso?", de: "Was soll ich als Nächstes tun?", nl: "Wat moet ik nu doen?", pt: "O que devo fazer agora?", th: "ฉันควรทำอะไรต่อ?", tr: "Şimdi ne yapmalıyım?", zh: "接下来我该做什么？" };
  const newReply = { fr: "Nouvelle réponse", en: "New reply", es: "Nueva respuesta", it: "Nuova risposta", de: "Neue Antwort", nl: "Nieuw antwoord", pt: "Nova resposta", th: "คำตอบใหม่", tr: "Yeni yanıt", zh: "新回复" };
  const recovery: Record<AssistantLanguage, RecoveryCopy> = {
    fr: { reference: "Référence :", interrupted: "La conversation a été restaurée. La réponse a été interrompue ; réessayez pour vérifier ou reprendre la même demande." },
    en: { reference: "Reference:", interrupted: "Your conversation was restored. The reply was interrupted; retry to check or resume the same request." },
    es: { reference: "Referencia:", interrupted: "Se ha restaurado la conversación. La respuesta se interrumpió; reintenta para comprobar o retomar la misma solicitud." },
    it: { reference: "Riferimento:", interrupted: "La conversazione è stata ripristinata. La risposta si è interrotta; riprova per verificare o riprendere la stessa richiesta." },
    de: { reference: "Referenz:", interrupted: "Das Gespräch wurde wiederhergestellt. Die Antwort wurde unterbrochen. Versuche es erneut, um dieselbe Anfrage zu prüfen oder fortzusetzen." },
    nl: { reference: "Referentie:", interrupted: "Je gesprek is hersteld. Het antwoord werd onderbroken; probeer opnieuw om dezelfde aanvraag te controleren of te hervatten." },
    pt: { reference: "Referência:", interrupted: "A conversa foi restaurada. A resposta foi interrompida; tente novamente para verificar ou retomar o mesmo pedido." },
    th: { reference: "รหัสอ้างอิง:", interrupted: "กู้คืนบทสนทนาแล้ว คำตอบถูกขัดจังหวะ โปรดลองอีกครั้งเพื่อตรวจสอบหรือดำเนินคำขอเดิมต่อ" },
    tr: {reference: "Referans", interrupted: "Sohbetiniz geri yüklendi. Yanıt yarıda kesildi. Aynı isteği kontrol etmek veya sürdürmek için tekrar deneyin."},
    zh: { reference: "参考编号：", interrupted: "对话已恢复。回复被中断；请重试以检查或继续同一请求。" },
  };
  const inProgress = {
    fr: "Votre demande est encore en cours. Réessayez dans quelques instants pour vérifier sa réponse.",
    en: "Your request is still in progress. Try again in a moment to check for its reply.",
    es: "Tu solicitud sigue en curso. Reintenta en un momento para comprobar la respuesta.",
    it: "La richiesta è ancora in corso. Riprova tra poco per controllare la risposta.",
    de: "Deine Anfrage wird noch bearbeitet. Versuche es gleich erneut, um nach der Antwort zu sehen.",
    nl: "Je aanvraag wordt nog verwerkt. Probeer het zo opnieuw om het antwoord te controleren.",
    pt: "O seu pedido ainda está em curso. Tente novamente dentro de momentos para verificar a resposta.",
    th: "คำขอของคุณยังอยู่ระหว่างดำเนินการ โปรดลองอีกครั้งในอีกสักครู่เพื่อตรวจสอบคำตอบ",
    tr: "İsteğiniz hâlâ işleniyor. Yanıtı kontrol etmek için biraz sonra tekrar deneyin.",
    zh: "你的请求仍在处理中。请稍后重试以检查回复。",
  };
  const history: Record<AssistantLanguage, HistoryCopy> = {
    fr: { history: "Historique des conversations", historyLoading: "Chargement de l’historique…", historyEmpty: "Aucune conversation enregistrée pour le moment.", historyUnavailable: "L’historique du compte est momentanément indisponible. Cette conversation reste ouverte.", historyOlder: "Les 20 conversations récentes sont affichées. L’assistant peut retrouver les échanges plus anciens.", replaceDraft: "Votre brouillon sera remplacé. Voulez-vous ouvrir cette conversation ?", openConversation: "Ouvrir", keepDraft: "Garder mon brouillon" },
    en: { history: "Conversation history", historyLoading: "Loading history…", historyEmpty: "No saved conversations yet.", historyUnavailable: "Account history is temporarily unavailable. This conversation remains open.", historyOlder: "The 20 most recent conversations are shown. The assistant can find older exchanges.", replaceDraft: "Your draft will be replaced. Open this conversation?", openConversation: "Open", keepDraft: "Keep my draft" },
    es: { history: "Historial de conversaciones", historyLoading: "Cargando el historial…", historyEmpty: "Todavía no hay conversaciones guardadas.", historyUnavailable: "El historial de la cuenta no está disponible temporalmente. Esta conversación sigue abierta.", historyOlder: "Se muestran las 20 conversaciones más recientes. El asistente puede encontrar intercambios anteriores.", replaceDraft: "Se reemplazará tu borrador. ¿Abrir esta conversación?", openConversation: "Abrir", keepDraft: "Conservar mi borrador" },
    it: { history: "Cronologia delle conversazioni", historyLoading: "Caricamento della cronologia…", historyEmpty: "Nessuna conversazione salvata per il momento.", historyUnavailable: "La cronologia dell’account non è temporaneamente disponibile. Questa conversazione resta aperta.", historyOlder: "Sono mostrate le 20 conversazioni più recenti. L’assistente può ritrovare gli scambi precedenti.", replaceDraft: "La bozza verrà sostituita. Aprire questa conversazione?", openConversation: "Apri", keepDraft: "Conserva la bozza" },
    de: { history: "Gesprächsverlauf", historyLoading: "Verlauf wird geladen…", historyEmpty: "Noch keine gespeicherten Gespräche.", historyUnavailable: "Der Kontoverlauf ist vorübergehend nicht verfügbar. Dieses Gespräch bleibt geöffnet.", historyOlder: "Die 20 neuesten Gespräche werden angezeigt. Der Assistent kann ältere Gespräche finden.", replaceDraft: "Dein Entwurf wird ersetzt. Dieses Gespräch öffnen?", openConversation: "Öffnen", keepDraft: "Entwurf behalten" },
    nl: { history: "Gespreksgeschiedenis", historyLoading: "Geschiedenis laden…", historyEmpty: "Er zijn nog geen opgeslagen gesprekken.", historyUnavailable: "De accountgeschiedenis is tijdelijk niet beschikbaar. Dit gesprek blijft open.", historyOlder: "De 20 recentste gesprekken worden getoond. De assistent kan oudere gesprekken terugvinden.", replaceDraft: "Je concept wordt vervangen. Dit gesprek openen?", openConversation: "Openen", keepDraft: "Concept bewaren" },
    pt: { history: "Histórico de conversas", historyLoading: "A carregar o histórico…", historyEmpty: "Ainda não há conversas guardadas.", historyUnavailable: "O histórico da conta está temporariamente indisponível. Esta conversa continua aberta.", historyOlder: "São apresentadas as 20 conversas mais recentes. O assistente pode encontrar trocas anteriores.", replaceDraft: "O rascunho será substituído. Abrir esta conversa?", openConversation: "Abrir", keepDraft: "Manter o rascunho" },
    th: { history: "ประวัติบทสนทนา", historyLoading: "กำลังโหลดประวัติ…", historyEmpty: "ยังไม่มีบทสนทนาที่บันทึกไว้", historyUnavailable: "ประวัติบัญชีไม่พร้อมใช้งานชั่วคราว บทสนทนานี้ยังเปิดอยู่", historyOlder: "แสดงบทสนทนาล่าสุด 20 รายการ ผู้ช่วยสามารถค้นหาบทสนทนาที่เก่ากว่าได้", replaceDraft: "ข้อความร่างจะถูกแทนที่ ต้องการเปิดบทสนทนานี้ไหม?", openConversation: "เปิด", keepDraft: "เก็บข้อความร่างไว้" },
    tr: {history: "Sohbet geçmişi", historyLoading: "Geçmiş yükleniyor…", historyEmpty: "Henüz kayıtlı sohbet yok.", historyUnavailable: "Hesap geçmişine şu anda erişilemiyor. Bu sohbet açık kalacak.", historyOlder: "En son 20 sohbet gösteriliyor. Asistan daha eski yazışmaları bulabilir.", replaceDraft: "Bu sohbeti açarsanız taslağınız değiştirilecek. Devam edilsin mi?", openConversation: "Aç", keepDraft: "Taslağımı koru"},
    zh: { history: "对话历史", historyLoading: "正在加载历史记录…", historyEmpty: "尚无已保存的对话。", historyUnavailable: "账户历史记录暂时不可用。当前对话仍保持打开。", historyOlder: "显示最近20段对话。助手可以查找更早的交流。", replaceDraft: "你的草稿将被替换。要打开此对话吗？", openConversation: "打开", keepDraft: "保留草稿" },
  };
  const position: Record<AssistantLanguage, PositionCopy> = {
    fr: { moveLeft: "Placer la fenêtre à gauche", moveRight: "Placer la fenêtre à droite" },
    en: { moveLeft: "Move window to the left", moveRight: "Move window to the right" },
    es: { moveLeft: "Mover la ventana a la izquierda", moveRight: "Mover la ventana a la derecha" },
    it: { moveLeft: "Sposta la finestra a sinistra", moveRight: "Sposta la finestra a destra" },
    de: { moveLeft: "Fenster nach links verschieben", moveRight: "Fenster nach rechts verschieben" },
    nl: { moveLeft: "Venster naar links verplaatsen", moveRight: "Venster naar rechts verplaatsen" },
    pt: { moveLeft: "Mover a janela para a esquerda", moveRight: "Mover a janela para a direita" },
    th: { moveLeft: "ย้ายหน้าต่างไปทางซ้าย", moveRight: "ย้ายหน้าต่างไปทางขวา" },
    tr: {moveLeft: "Pencereyi sola taşı", moveRight: "Pencereyi sağa taşı"},
    zh: { moveLeft: "将窗口移到左侧", moveRight: "将窗口移到右侧" },
  };
  const media: Record<AssistantLanguage, MediaCopy> = {
    fr: { mediaProcessing: "Votre média est en cours de création.", mediaFailed: "La création du média n’a pas abouti.", mediaReady: "Média créé", mediaLibrary: "Voir dans mes médias", keepWorking: "Vous pouvez réduire cette fenêtre et continuer dans l’application." },
    en: { mediaProcessing: "Your media is being created.", mediaFailed: "Media creation failed.", mediaReady: "Created media", mediaLibrary: "View in my media", keepWorking: "You can minimize this window and continue using the app." },
    es: { mediaProcessing: "Tu contenido multimedia se está creando.", mediaFailed: "No se ha podido crear el contenido multimedia.", mediaReady: "Contenido creado", mediaLibrary: "Ver en mis medios", keepWorking: "Puedes minimizar esta ventana y seguir usando la aplicación." },
    it: { mediaProcessing: "Il contenuto multimediale è in creazione.", mediaFailed: "La creazione del contenuto non è riuscita.", mediaReady: "Contenuto creato", mediaLibrary: "Vedi nei miei media", keepWorking: "Puoi ridurre questa finestra e continuare a usare l’app." },
    de: { mediaProcessing: "Dein Medium wird erstellt.", mediaFailed: "Die Medienerstellung ist fehlgeschlagen.", mediaReady: "Erstelltes Medium", mediaLibrary: "In meinen Medien ansehen", keepWorking: "Du kannst dieses Fenster minimieren und die App weiter nutzen." },
    nl: { mediaProcessing: "Je media wordt gemaakt.", mediaFailed: "Het maken van de media is mislukt.", mediaReady: "Gemaakte media", mediaLibrary: "Bekijken in mijn media", keepWorking: "Je kunt dit venster verkleinen en de app blijven gebruiken." },
    pt: { mediaProcessing: "O seu conteúdo está a ser criado.", mediaFailed: "Não foi possível criar o conteúdo.", mediaReady: "Conteúdo criado", mediaLibrary: "Ver nos meus conteúdos", keepWorking: "Pode minimizar esta janela e continuar a utilizar a aplicação." },
    th: { mediaProcessing: "กำลังสร้างสื่อของคุณ", mediaFailed: "สร้างสื่อไม่สำเร็จ", mediaReady: "สื่อที่สร้างแล้ว", mediaLibrary: "ดูในสื่อของฉัน", keepWorking: "คุณสามารถย่อหน้าต่างนี้แล้วใช้งานแอปต่อได้" },
    tr: {mediaProcessing: "Medyanız oluşturuluyor.", mediaFailed: "Medya oluşturulamadı.", mediaReady: "Oluşturulan medya", mediaLibrary: "Medyalarımda görüntüle", keepWorking: "Bu pencereyi küçültüp uygulamayı kullanmaya devam edebilirsiniz."},
    zh: { mediaProcessing: "正在创建你的媒体。", mediaFailed: "媒体创建失败。", mediaReady: "已创建的媒体", mediaLibrary: "在我的媒体中查看", keepWorking: "你可以最小化此窗口并继续使用应用。" },
  };
  const collaboration: Record<string, CollaborationCopy> = {
    fr: { collaboration: "Collaboration", collaborating: "En collaboration avec", activityUnconfirmed: "À vérifier", activityStatuses: { running: "En cours", completed: "Terminé", blocked: "À préciser", failed: "Échec" } },
    en: { collaboration: "Collaboration", collaborating: "Collaborating with", activityUnconfirmed: "Check status", activityStatuses: { running: "Working", completed: "Done", blocked: "Needs input", failed: "Failed" } },
    es: { collaboration: "Colaboración", collaborating: "En colaboración con", activityUnconfirmed: "Por verificar", activityStatuses: { running: "En curso", completed: "Terminado", blocked: "Por aclarar", failed: "Error" } },
    it: { collaboration: "Collaborazione", collaborating: "In collaborazione con", activityUnconfirmed: "Da verificare", activityStatuses: { running: "In corso", completed: "Completato", blocked: "Da chiarire", failed: "Errore" } },
    de: { collaboration: "Zusammenarbeit", collaborating: "In Zusammenarbeit mit", activityUnconfirmed: "Status prüfen", activityStatuses: { running: "In Arbeit", completed: "Fertig", blocked: "Rückfrage", failed: "Fehler" } },
    nl: { collaboration: "Samenwerking", collaborating: "In samenwerking met", activityUnconfirmed: "Controleren", activityStatuses: { running: "Bezig", completed: "Klaar", blocked: "Vraag open", failed: "Mislukt" } },
    pt: { collaboration: "Colaboração", collaborating: "Em colaboração com", activityUnconfirmed: "Por verificar", activityStatuses: { running: "Em curso", completed: "Concluído", blocked: "Por esclarecer", failed: "Erro" } },
    th: { collaboration: "การทำงานร่วมกัน", collaborating: "ทำงานร่วมกับ", activityUnconfirmed: "ตรวจสอบสถานะ", activityStatuses: { running: "กำลังทำงาน", completed: "เสร็จแล้ว", blocked: "ต้องการข้อมูล", failed: "ไม่สำเร็จ" } },
    tr: {collaboration: "İş birliği", collaborating: "Birlikte çalışılan ekip", activityUnconfirmed: "Durumu kontrol et", activityStatuses: {running: "Çalışıyor", completed: "Tamamlandı", blocked: "Bilgi gerekiyor", failed: "Başarısız"}},
    zh: { collaboration: "协作", collaborating: "正在协作：", activityUnconfirmed: "待确认", activityStatuses: { running: "进行中", completed: "已完成", blocked: "需补充", failed: "失败" } },
  };
  return { ...(COPY[language] || COPY.fr), ...(UTILITY_COPY[language] || UTILITY_COPY.fr), ...(media[language] || media.fr), ...(studioDraft[language] || studioDraft.fr), ...(position[language] || position.fr), ...(recovery[language] || recovery.fr), ...(history[language] || history.fr), ...(collaboration[language] || collaboration.fr), ...(ONBOARDING_COPY[language] || ONBOARDING_COPY.fr), inProgress: inProgress[language] || inProgress.fr, nextSteps: nextSteps[language] || nextSteps.fr, newReply: newReply[language] || newReply.fr };
}
