import { normalizeAppLanguage, type AppLanguageCode } from "@/lib/appLanguage";
import {
  CHANNEL_PUBLICATION_ERRORS_FR,
  FACEBOOK_IDENTITY_CONFIRMATION_USER_MESSAGE,
  FACEBOOK_PAGE_RATE_LIMITED_USER_MESSAGE,
  INSTAGRAM_ACCOUNT_RESTRICTED_USER_MESSAGE,
  getProviderPublicationErrorMessage,
  looksLikeEnglishErrorMessage,
} from "@/lib/publicationErrorFrench";
import { classifyMetaPublicationRestriction, isMetaRateLimitError } from "@/lib/metaGraphErrorClassification";

export const FACEBOOK_RECONNECT_USER_MESSAGE = "Facebook à reconnecter. Rendez-vous dans Canaux.";
export const INSTAGRAM_RECONNECT_USER_MESSAGE = "Instagram à reconnecter. Rendez-vous dans Canaux.";
export const LINKEDIN_RECONNECT_USER_MESSAGE = "LinkedIn à reconnecter. Rendez-vous dans Canaux.";
export const GOOGLE_BUSINESS_RECONNECT_USER_MESSAGE = "Connexion Google Business à actualiser. Reconnectez le compte et cochez toutes les cases d’autorisation demandées par Google.";

const INRSEND_ERROR_KEYS = [
  "accounting_access_required",
  "publication_edit_guard_unavailable",
  "dailymotion_provider_status_unknown",
  "snapchat_provider_status_unknown",
  "publication_edit_result_unknown",
  "publication_edit_precondition_required",
  "publication_edit_scope_changed",
  "publication_edit_source_changed",
  "publication_edit_lock_unconfirmed",
] as const;

type UserFacingErrorKey =
  | (typeof INRSEND_ERROR_KEYS)[number]
  | keyof typeof CHANNEL_PUBLICATION_ERRORS_FR
  | "generic"
  | "action_failed"
  | "rate_limit"
  | "not_available"
  | "network"
  | "ssl"
  | "credentials"
  | "timeout"
  | "session"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "scheduled_publication_duplicate"
  | "invalid"
  | "service_unavailable"
  | "cancelled"
  | "expired"
  | "credits"
  | "period_limit"
  | "email_unconfirmed"
  | "video_required"
  | "vertical_video_required"
  | "file_too_large"
  | "file_format"
  | "media_missing"
  | "facebook_reconnect"
  | "instagram_reconnect"
  | "facebook_identity_confirmation_required"
  | "facebook_page_rate_limited"
  | "instagram_facebook_session_invalid"
  | "instagram_account_restricted"
  | "linkedin_reconnect"
  | "google_business_reconnect";

const LOCALIZED_ERROR_COPY: Record<AppLanguageCode, Record<UserFacingErrorKey, string>> = {
  fr: {
    facebook_page_rate_limited: FACEBOOK_PAGE_RATE_LIMITED_USER_MESSAGE,
    instagram_facebook_session_invalid: "La session Facebook utilisée pour Instagram a expiré. Dans Canaux, reconnectez Instagram avec Facebook pour retrouver vos profils.",
    generic: "Cette action n’a pas pu aboutir. Merci de réessayer.",
    action_failed: "L’action demandée n’a pas pu être finalisée. Merci de réessayer.",
    rate_limit: "Le service est très sollicité. Merci de réessayer dans quelques minutes.",
    not_available: "Cette action n’est pas encore disponible.",
    network: "Connexion au serveur impossible pour le moment. Merci de réessayer.",
    ssl: "La connexion sécurisée au serveur mail n’a pas pu être établie. Vérifiez ses réglages ou réessayez.",
    credentials: "Identifiant ou mot de passe incorrect. Vérifiez vos informations puis réessayez.",
    timeout: "Le serveur met trop de temps à répondre. Merci de réessayer.",
    session: "Votre session a expiré. Merci de vous reconnecter.",
    forbidden: "Vous n’avez pas l’autorisation d’effectuer cette action.",
    not_found: "L’information demandée est introuvable.",
    conflict: "Cette action est déjà en cours ou a déjà été effectuée.",
    scheduled_publication_duplicate: "Une publication identique est déjà programmée. Consultez vos programmations avant de réessayer.",
    accounting_access_required: "Accès aux devis et factures requis.",
    publication_edit_guard_unavailable: "La publication n’a pas pu être vérifiée avant modification. Vérifiez son état avant toute nouvelle tentative.",
    dailymotion_provider_status_unknown: "Vérifiez la vidéo sur Dailymotion avant de réessayer.",
    snapchat_provider_status_unknown: "Vérifiez la publication sur Snapchat avant de réessayer.",
    publication_edit_result_unknown: "Une modification de cette version a déjà été engagée. Vérifiez son résultat dans iNr’Send et sur le canal ; aucune relance automatique n’est autorisée.",
    publication_edit_precondition_required: "Rouvrez le détail de la publication avant de l’enregistrer : sa version doit être vérifiée.",
    publication_edit_scope_changed: "La session ou l’établissement actif a changé.",
    publication_edit_source_changed: "La publication ou la session a changé. Rouvrez son détail avant de modifier ce canal.",
    publication_edit_lock_unconfirmed: "La protection contre les doublons n’a pas pu être confirmée. Aucune modification du canal n’a été lancée.",
    invalid: "Certaines informations sont manquantes ou incorrectes.",
    service_unavailable: "Le service est momentanément indisponible. Merci de réessayer dans quelques minutes.",
    cancelled: "La connexion a été annulée.",
    expired: "Le lien ou l’accès a expiré. Merci de recommencer.",
    credits: "Vous n’avez pas assez de crédits pour cette action. Consultez votre solde et les options de recharge dans votre compte.",
    period_limit: "La limite de votre offre est atteinte pour cette période. Consultez votre offre et sa date de renouvellement dans votre compte.",
    email_unconfirmed: "Confirmez votre adresse e-mail avec le lien reçu avant de vous connecter.",
    video_required: "Ajoutez une vidéo avant de publier sur ce canal.",
    vertical_video_required: "Ajoutez une vidéo verticale au format 9:16 avant de publier sur ce canal.",
    file_too_large: "Ce fichier est trop volumineux. Choisissez un fichier plus léger ou réduisez sa taille avant de réessayer.",
    file_format: "Ce format de fichier n’est pas accepté. Choisissez l’un des formats indiqués dans l’application.",
    media_missing: "Le média enregistré n’est plus disponible. Choisissez un autre média ou lancez une nouvelle création.",
    facebook_reconnect: FACEBOOK_RECONNECT_USER_MESSAGE,
    instagram_reconnect: INSTAGRAM_RECONNECT_USER_MESSAGE,
    facebook_identity_confirmation_required: FACEBOOK_IDENTITY_CONFIRMATION_USER_MESSAGE,
    instagram_account_restricted: INSTAGRAM_ACCOUNT_RESTRICTED_USER_MESSAGE,
    linkedin_reconnect: LINKEDIN_RECONNECT_USER_MESSAGE,
    google_business_reconnect: GOOGLE_BUSINESS_RECONNECT_USER_MESSAGE,
    ...CHANNEL_PUBLICATION_ERRORS_FR,
  },
  en: {
    facebook_page_rate_limited: "Facebook is temporarily limiting requests for this Page. Wait at least 15 minutes and check the post on Facebook before trying again.",
    instagram_facebook_session_invalid: "Your Facebook session for Instagram has expired. In Channels, reconnect Instagram through Facebook to see your profiles again.",
    generic: "This action could not be completed. Please try again.",
    action_failed: "The requested action could not be completed. Please try again.",
    rate_limit: "The service is busy right now. Please try again in a few minutes.",
    not_available: "This action is not available yet.",
    network: "We couldn’t connect to the server. Please try again.",
    ssl: "We couldn’t establish a secure connection to the mail server. Check its settings or try again.",
    credentials: "The username or password is incorrect. Check your details and try again.",
    timeout: "The server is taking too long to respond. Please try again.",
    session: "Your session has expired. Please sign in again.",
    forbidden: "You are not allowed to perform this action.",
    not_found: "The requested information could not be found.",
    conflict: "This action is already in progress or has already been completed.",
    scheduled_publication_duplicate: "An identical post is already scheduled. Check your scheduled posts before trying again.",
    accounting_access_required: "You need access to quotes and invoices.",
    publication_edit_guard_unavailable: "We couldn’t check the post before editing it. Check its status before trying again.",
    dailymotion_provider_status_unknown: "Check the video on Dailymotion before trying again.",
    snapchat_provider_status_unknown: "Check the post on Snapchat before trying again.",
    publication_edit_result_unknown: "An edit has already been started for this version. Check the result in iNr’Send and on the channel. Automatic retries are not allowed.",
    publication_edit_precondition_required: "Reopen the post details before saving so we can verify its version.",
    publication_edit_scope_changed: "Your session or active business location has changed.",
    publication_edit_source_changed: "The post or your session has changed. Reopen the post details before editing this channel.",
    publication_edit_lock_unconfirmed: "We couldn’t verify that duplicate protection was active. No edit was started on the channel.",
    invalid: "Some information is missing or incorrect.",
    service_unavailable: "The service is temporarily unavailable. Please try again in a few minutes.",
    cancelled: "The connection was cancelled.",
    expired: "The link or access has expired. Please start again.",
    credits: "You don’t have enough credits for this action. Check your balance and top-up options in your account.",
    period_limit: "You’ve reached your plan’s limit for this period. Check your plan and renewal date in your account.",
    email_unconfirmed: "Confirm your email address using the link you received before signing in.",
    video_required: "Add a video before publishing to this channel.",
    vertical_video_required: "Add a vertical video in 9:16 format before publishing to this channel.",
    file_too_large: "This file is too large. Choose a smaller file or reduce its size before trying again.",
    file_format: "This file format is not supported. Choose one of the formats listed in the application.",
    media_missing: "The saved media is no longer available. Choose another media item or start a new creation.",
    facebook_reconnect: "Facebook needs to be reconnected. Go to Channels.",
    instagram_reconnect: "Instagram needs to be reconnected. Go to Channels.",
    facebook_identity_confirmation_required: "Facebook requires identity confirmation. Open the Facebook mobile app with the profile that manages the Page and complete the requested check. Once it is complete, retry the post in iNrCy.",
    instagram_account_restricted: "Instagram is not allowing this account to publish yet. The account may be inactive, awaiting a security check or restricted. Open the Instagram app, sign in and complete the required actions. If needed, also review Account Status. Once the account is activated or unblocked, retry the post in iNrCy.",
    linkedin_reconnect: "LinkedIn needs to be reconnected. Go to Channels.",
    google_business_reconnect: "The Google Business connection needs updating. Reconnect it and select every permission requested by Google.",
    snapchat_spotlight_rejected: "Snapchat rejected this Spotlight. Check its status in Snapchat.",
    snapchat_media_expired: "The media has expired on Snapchat. Upload the video again.",
    snapchat_invalid_link: "Snapchat rejected this link. Correct or remove it before trying again.",
    snapchat_vertical_video_required: "Use a vertical 9:16 video or remove the link and overlaid caption.",
    snapchat_story_caption_invalid: "Use a single line of up to 250 characters in the Latin, Greek or Cyrillic alphabet, without emoji.",
    snapchat_permission_required: "Check access to the Snapchat public profile and the features you’re using.",
    bubble_access_disabled: "This channel is unavailable.",
  },
  es: {
    facebook_page_rate_limited: "Facebook limita temporalmente las solicitudes para esta página. Espera al menos 15 minutos y comprueba la publicación en Facebook antes de volver a intentarlo.",
    instagram_facebook_session_invalid: "La sesión de Facebook que usas para Instagram ha caducado. En Canales, vuelve a conectar Instagram a través de Facebook para ver tus perfiles.",
    generic: "No se ha podido completar esta acción. Inténtalo de nuevo.",
    action_failed: "No se ha podido completar la acción solicitada. Inténtalo de nuevo.",
    rate_limit: "El servicio está muy solicitado. Inténtalo de nuevo en unos minutos.",
    not_available: "Esta acción todavía no está disponible.",
    network: "No se ha podido conectar con el servidor. Inténtalo de nuevo.",
    ssl: "No se ha podido establecer una conexión segura con el servidor de correo. Comprueba su configuración o inténtalo de nuevo.",
    credentials: "El usuario o la contraseña no son correctos. Comprueba los datos e inténtalo de nuevo.",
    timeout: "El servidor tarda demasiado en responder. Inténtalo de nuevo.",
    session: "Tu sesión ha caducado. Vuelve a iniciar sesión.",
    forbidden: "No tienes permiso para realizar esta acción.",
    not_found: "No se ha encontrado la información solicitada.",
    conflict: "Esta acción ya está en curso o ya se ha realizado.",
    scheduled_publication_duplicate: "Ya hay una publicación idéntica programada. Revisa tus publicaciones programadas antes de volver a intentarlo.",
    accounting_access_required: "Necesitas acceso a los presupuestos y las facturas.",
    publication_edit_guard_unavailable: "No se pudo verificar la publicación antes de editarla. Comprueba su estado antes de volver a intentarlo.",
    dailymotion_provider_status_unknown: "Comprueba el vídeo en Dailymotion antes de volver a intentarlo.",
    snapchat_provider_status_unknown: "Comprueba la publicación en Snapchat antes de volver a intentarlo.",
    publication_edit_result_unknown: "Ya se ha iniciado una modificación de esta versión. Comprueba el resultado en iNr’Send y en el canal. No se permiten reintentos automáticos.",
    publication_edit_precondition_required: "Vuelve a abrir los detalles de la publicación antes de guardarla para que podamos verificar su versión.",
    publication_edit_scope_changed: "Ha cambiado la sesión o el establecimiento activo.",
    publication_edit_source_changed: "Ha cambiado la publicación o la sesión. Vuelve a abrir los detalles de la publicación antes de editar este canal.",
    publication_edit_lock_unconfirmed: "No se pudo confirmar la protección contra duplicados. No se ha iniciado ningún cambio en el canal.",
    invalid: "Faltan algunos datos o no son correctos.",
    service_unavailable: "El servicio no está disponible temporalmente. Inténtalo de nuevo en unos minutos.",
    cancelled: "La conexión se ha cancelado.",
    expired: "El enlace o el acceso ha caducado. Vuelve a empezar.",
    credits: "No tienes suficientes créditos para esta acción. Consulta tu saldo y las opciones de recarga en tu cuenta.",
    period_limit: "Has alcanzado el límite de tu plan para este período. Consulta tu plan y su fecha de renovación en tu cuenta.",
    email_unconfirmed: "Confirma tu dirección de correo con el enlace recibido antes de iniciar sesión.",
    video_required: "Añade un vídeo antes de publicar en este canal.",
    vertical_video_required: "Añade un vídeo vertical en formato 9:16 antes de publicar en este canal.",
    file_too_large: "Este archivo es demasiado grande. Elige uno más pequeño o reduce su tamaño antes de volver a intentarlo.",
    file_format: "Este formato de archivo no es compatible. Elige uno de los formatos indicados en la aplicación.",
    media_missing: "El archivo guardado ya no está disponible. Elige otro archivo multimedia o inicia una nueva creación.",
    facebook_reconnect: "Hay que volver a conectar Facebook. Ve a Canales.",
    instagram_reconnect: "Hay que volver a conectar Instagram. Ve a Canales.",
    facebook_identity_confirmation_required: "Facebook requiere confirmar tu identidad. Abre la aplicación móvil de Facebook con el perfil que administra la página y completa la verificación solicitada. Cuando termines, vuelve a intentar la publicación en iNrCy.",
    instagram_account_restricted: "Instagram aún no permite publicar desde esta cuenta. Puede estar inactiva, pendiente de una verificación de seguridad o restringida. Abre la aplicación de Instagram, inicia sesión y completa las acciones solicitadas. Si es necesario, consulta también Estado de la cuenta. Una vez activada o desbloqueada, vuelve a intentar la publicación en iNrCy.",
    linkedin_reconnect: "Hay que volver a conectar LinkedIn. Ve a Canales.",
    google_business_reconnect: "Hay que actualizar la conexión de Google Business. Vuelve a conectarla y marca todos los permisos solicitados por Google.",
    snapchat_spotlight_rejected: "Snapchat ha rechazado este Spotlight. Consulta su estado en Snapchat.",
    snapchat_media_expired: "El archivo multimedia ha caducado en Snapchat. Vuelve a subir el vídeo.",
    snapchat_invalid_link: "Snapchat ha rechazado este enlace. Corrígelo o elimínalo antes de volver a intentarlo.",
    snapchat_vertical_video_required: "Usa un vídeo vertical en formato 9:16 o elimina el enlace y el texto superpuesto.",
    snapchat_story_caption_invalid: "Una sola línea de hasta 250 caracteres en alfabeto latino, griego o cirílico, sin emojis.",
    snapchat_permission_required: "Comprueba el acceso al perfil público de Snapchat y a las funciones que utilizas.",
    bubble_access_disabled: "Este canal no está disponible.",
  },
  it: {
    facebook_page_rate_limited: "Facebook sta limitando temporaneamente le richieste per questa Pagina. Attendi almeno 15 minuti e controlla il post su Facebook prima di riprovare.",
    instagram_facebook_session_invalid: "La sessione Facebook per Instagram è scaduta. In Canali, ricollega Instagram tramite Facebook per ritrovare i tuoi profili.",
    generic: "Non è stato possibile completare questa azione. Riprova.",
    action_failed: "Non è stato possibile completare l’azione richiesta. Riprova.",
    rate_limit: "Il servizio è molto richiesto. Riprova tra qualche minuto.",
    not_available: "Questa azione non è ancora disponibile.",
    network: "Non è stato possibile connettersi al server. Riprova.",
    ssl: "Non è stato possibile stabilire una connessione sicura al server di posta. Controlla le impostazioni o riprova.",
    credentials: "Nome utente o password non corretti. Controlla i dati e riprova.",
    timeout: "Il server impiega troppo tempo a rispondere. Riprova.",
    session: "La sessione è scaduta. Accedi di nuovo.",
    forbidden: "Non hai l’autorizzazione per eseguire questa azione.",
    not_found: "Non è stato possibile trovare le informazioni richieste.",
    conflict: "Questa azione è già in corso o è già stata eseguita.",
    scheduled_publication_duplicate: "Un post identico è già programmato. Controlla i post programmati prima di riprovare.",
    accounting_access_required: "È necessario avere accesso ai preventivi e alle fatture.",
    publication_edit_guard_unavailable: "Non è stato possibile verificare il post prima della modifica. Controlla il suo stato prima di riprovare.",
    dailymotion_provider_status_unknown: "Controlla il video su Dailymotion prima di riprovare.",
    snapchat_provider_status_unknown: "Controlla il post su Snapchat prima di riprovare.",
    publication_edit_result_unknown: "È già stata avviata una modifica di questa versione. Verifica il risultato in iNr’Send e sul canale. I tentativi automatici non sono consentiti.",
    publication_edit_precondition_required: "Riapri i dettagli del post prima di salvarlo per consentire la verifica della versione.",
    publication_edit_scope_changed: "La sessione o la sede attiva è cambiata.",
    publication_edit_source_changed: "È cambiato il post o la tua sessione. Riapri i dettagli del post prima di modificare questo canale.",
    publication_edit_lock_unconfirmed: "Non è stato possibile confermare la protezione dai duplicati. Non è stata avviata alcuna modifica sul canale.",
    invalid: "Alcune informazioni mancano o non sono corrette.",
    service_unavailable: "Il servizio è temporaneamente indisponibile. Riprova tra qualche minuto.",
    cancelled: "La connessione è stata annullata.",
    expired: "Il link o l’accesso è scaduto. Ricomincia.",
    credits: "Non hai abbastanza crediti per questa azione. Controlla il saldo e le opzioni di ricarica nel tuo account.",
    period_limit: "Hai raggiunto il limite del tuo piano per questo periodo. Controlla il piano e la data di rinnovo nel tuo account.",
    email_unconfirmed: "Conferma il tuo indirizzo email con il link ricevuto prima di accedere.",
    video_required: "Aggiungi un video prima di pubblicare su questo canale.",
    vertical_video_required: "Aggiungi un video verticale in formato 9:16 prima di pubblicare su questo canale.",
    file_too_large: "Il file è troppo grande. Scegli un file più piccolo o riducine le dimensioni prima di riprovare.",
    file_format: "Questo formato di file non è supportato. Scegli uno dei formati indicati nell’applicazione.",
    media_missing: "Il contenuto multimediale salvato non è più disponibile. Scegline un altro o avvia una nuova creazione.",
    facebook_reconnect: "Facebook deve essere ricollegato. Vai su Canali.",
    instagram_reconnect: "Instagram deve essere ricollegato. Vai su Canali.",
    facebook_identity_confirmation_required: "Facebook richiede la conferma dell’identità. Apri l’app mobile di Facebook con il profilo che gestisce la Pagina e completa la verifica richiesta. Al termine, riprova a pubblicare in iNrCy.",
    instagram_account_restricted: "Instagram non consente ancora a questo account di pubblicare. Potrebbe essere inattivo, in attesa di una verifica di sicurezza o soggetto a restrizioni. Apri l’app Instagram, accedi e completa le azioni richieste. Se necessario, consulta anche Stato dell’account. Dopo l’attivazione o lo sblocco, riprova a pubblicare in iNrCy.",
    linkedin_reconnect: "LinkedIn deve essere ricollegato. Vai su Canali.",
    google_business_reconnect: "La connessione Google Business deve essere aggiornata. Ricollegala e seleziona tutte le autorizzazioni richieste da Google.",
    snapchat_spotlight_rejected: "Snapchat ha rifiutato questo Spotlight. Controllane lo stato su Snapchat.",
    snapchat_media_expired: "Il contenuto multimediale è scaduto su Snapchat. Carica di nuovo il video.",
    snapchat_invalid_link: "Snapchat ha rifiutato questo link. Correggilo o rimuovilo prima di riprovare.",
    snapchat_vertical_video_required: "Usa un video verticale in formato 9:16 o rimuovi il link e la didascalia in sovrimpressione.",
    snapchat_story_caption_invalid: "Una sola riga di massimo 250 caratteri in alfabeto latino, greco o cirillico, senza emoji.",
    snapchat_permission_required: "Verifica l’accesso al profilo pubblico Snapchat e alle funzionalità che utilizzi.",
    bubble_access_disabled: "Questo canale non è disponibile.",
  },
  de: {
    facebook_page_rate_limited: "Facebook beschränkt vorübergehend die Anfragen für diese Seite. Warten Sie mindestens 15 Minuten und prüfen Sie den Beitrag auf Facebook, bevor Sie es erneut versuchen.",
    instagram_facebook_session_invalid: "Ihre Facebook-Sitzung für Instagram ist abgelaufen. Verbinden Sie Instagram unter Kanäle erneut über Facebook, um Ihre Profile wieder anzuzeigen.",
    generic: "Diese Aktion konnte nicht abgeschlossen werden. Bitte versuchen Sie es erneut.",
    action_failed: "Die angeforderte Aktion konnte nicht abgeschlossen werden. Bitte versuchen Sie es erneut.",
    rate_limit: "Der Dienst ist gerade stark ausgelastet. Bitte versuchen Sie es in einigen Minuten erneut.",
    not_available: "Diese Aktion ist noch nicht verfügbar.",
    network: "Die Verbindung zum Server war nicht möglich. Bitte versuchen Sie es erneut.",
    ssl: "Eine sichere Verbindung zum Mailserver konnte nicht hergestellt werden. Prüfen Sie die Einstellungen oder versuchen Sie es erneut.",
    credentials: "Benutzername oder Passwort ist falsch. Prüfen Sie Ihre Angaben und versuchen Sie es erneut.",
    timeout: "Der Server antwortet zu langsam. Bitte versuchen Sie es erneut.",
    session: "Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.",
    forbidden: "Sie sind nicht berechtigt, diese Aktion auszuführen.",
    not_found: "Die angeforderten Informationen wurden nicht gefunden.",
    conflict: "Diese Aktion läuft bereits oder wurde schon ausgeführt.",
    scheduled_publication_duplicate: "Ein identischer Beitrag ist bereits geplant. Prüfen Sie Ihre geplanten Beiträge, bevor Sie es erneut versuchen.",
    accounting_access_required: "Sie benötigen Zugriff auf Angebote und Rechnungen.",
    publication_edit_guard_unavailable: "Der Beitrag konnte vor der Bearbeitung nicht geprüft werden. Prüfen Sie seinen Status, bevor Sie es erneut versuchen.",
    dailymotion_provider_status_unknown: "Prüfen Sie das Video auf Dailymotion, bevor Sie es erneut versuchen.",
    snapchat_provider_status_unknown: "Prüfen Sie den Beitrag auf Snapchat, bevor Sie es erneut versuchen.",
    publication_edit_result_unknown: "Die Bearbeitung dieser Version wurde bereits begonnen. Prüfen Sie das Ergebnis in iNr’Send und auf dem Kanal. Automatische Wiederholungen sind nicht zulässig.",
    publication_edit_precondition_required: "Öffnen Sie vor dem Speichern die Beitragsdetails erneut, damit die Version geprüft werden kann.",
    publication_edit_scope_changed: "Ihre Sitzung oder der aktive Standort hat sich geändert.",
    publication_edit_source_changed: "Der Beitrag oder Ihre Sitzung hat sich geändert. Öffnen Sie die Beitragsdetails erneut, bevor Sie diesen Kanal bearbeiten.",
    publication_edit_lock_unconfirmed: "Der Schutz vor Duplikaten konnte nicht bestätigt werden. Auf dem Kanal wurde keine Änderung eingeleitet.",
    invalid: "Einige Angaben fehlen oder sind nicht korrekt.",
    service_unavailable: "Der Dienst ist vorübergehend nicht verfügbar. Bitte versuchen Sie es in einigen Minuten erneut.",
    cancelled: "Die Verbindung wurde abgebrochen.",
    expired: "Der Link oder Zugriff ist abgelaufen. Bitte beginnen Sie erneut.",
    credits: "Sie haben nicht genügend Guthaben für diese Aktion. Prüfen Sie Ihr Guthaben und die Aufladeoptionen in Ihrem Konto.",
    period_limit: "Das Limit Ihres Tarifs für diesen Zeitraum ist erreicht. Prüfen Sie Ihren Tarif und das Verlängerungsdatum in Ihrem Konto.",
    email_unconfirmed: "Bestätigen Sie Ihre E-Mail-Adresse über den erhaltenen Link, bevor Sie sich anmelden.",
    video_required: "Fügen Sie ein Video hinzu, bevor Sie auf diesem Kanal veröffentlichen.",
    vertical_video_required: "Fügen Sie ein vertikales Video im Format 9:16 hinzu, bevor Sie auf diesem Kanal veröffentlichen.",
    file_too_large: "Diese Datei ist zu groß. Wählen Sie eine kleinere Datei oder verkleinern Sie sie, bevor Sie es erneut versuchen.",
    file_format: "Dieses Dateiformat wird nicht unterstützt. Wählen Sie eines der in der Anwendung angegebenen Formate.",
    media_missing: "Das gespeicherte Medium ist nicht mehr verfügbar. Wählen Sie ein anderes Medium oder starten Sie eine neue Erstellung.",
    facebook_reconnect: "Facebook muss erneut verbunden werden. Öffnen Sie Kanäle.",
    instagram_reconnect: "Instagram muss erneut verbunden werden. Öffnen Sie Kanäle.",
    facebook_identity_confirmation_required: "Facebook verlangt eine Identitätsbestätigung. Öffnen Sie die Facebook-App auf Ihrem Smartphone mit dem Profil, das die Seite verwaltet, und schließen Sie die angeforderte Prüfung ab. Versuchen Sie danach die Veröffentlichung in iNrCy erneut.",
    instagram_account_restricted: "Instagram erlaubt diesem Konto noch keine Veröffentlichungen. Es kann inaktiv sein, eine Sicherheitsprüfung erfordern oder eingeschränkt sein. Öffnen Sie die Instagram-App, melden Sie sich an und führen Sie die geforderten Schritte aus. Prüfen Sie bei Bedarf auch den Kontostatus. Versuchen Sie die Veröffentlichung nach Aktivierung oder Freigabe erneut in iNrCy.",
    linkedin_reconnect: "LinkedIn muss erneut verbunden werden. Öffnen Sie Kanäle.",
    google_business_reconnect: "Die Google-Business-Verbindung muss aktualisiert werden. Verbinden Sie sie erneut und wählen Sie alle von Google angeforderten Berechtigungen aus.",
    snapchat_spotlight_rejected: "Snapchat hat diesen Spotlight-Beitrag abgelehnt. Prüfen Sie seinen Status in Snapchat.",
    snapchat_media_expired: "Die Mediendatei ist auf Snapchat abgelaufen. Laden Sie das Video erneut hoch.",
    snapchat_invalid_link: "Snapchat hat diesen Link abgelehnt. Korrigieren oder entfernen Sie ihn vor dem nächsten Versuch.",
    snapchat_vertical_video_required: "Verwenden Sie ein Hochformatvideo im Format 9:16 oder entfernen Sie den Link und den eingeblendeten Text.",
    snapchat_story_caption_invalid: "Eine Zeile mit höchstens 250 Zeichen in lateinischer, griechischer oder kyrillischer Schrift, ohne Emojis.",
    snapchat_permission_required: "Prüfen Sie den Zugriff auf das öffentliche Snapchat-Profil und die verwendeten Funktionen.",
    bubble_access_disabled: "Dieser Kanal ist nicht verfügbar.",
  },
  nl: {
    facebook_page_rate_limited: "Facebook beperkt tijdelijk het aantal verzoeken voor deze pagina. Wacht minstens 15 minuten en controleer het bericht op Facebook voordat je het opnieuw probeert.",
    instagram_facebook_session_invalid: "Je Facebook-sessie voor Instagram is verlopen. Koppel Instagram onder Kanalen opnieuw via Facebook om je profielen weer te zien.",
    generic: "Deze actie kon niet worden voltooid. Probeer het opnieuw.",
    action_failed: "De gevraagde actie kon niet worden voltooid. Probeer het opnieuw.",
    rate_limit: "De dienst is momenteel druk. Probeer het over enkele minuten opnieuw.",
    not_available: "Deze actie is nog niet beschikbaar.",
    network: "Er kon geen verbinding met de server worden gemaakt. Probeer het opnieuw.",
    ssl: "Er kon geen veilige verbinding met de mailserver worden gemaakt. Controleer de instellingen of probeer het opnieuw.",
    credentials: "De gebruikersnaam of het wachtwoord is onjuist. Controleer uw gegevens en probeer het opnieuw.",
    timeout: "De server reageert te langzaam. Probeer het opnieuw.",
    session: "Uw sessie is verlopen. Meld u opnieuw aan.",
    forbidden: "U bent niet gemachtigd om deze actie uit te voeren.",
    not_found: "De gevraagde informatie kon niet worden gevonden.",
    conflict: "Deze actie wordt al uitgevoerd of is al uitgevoerd.",
    scheduled_publication_duplicate: "Er staat al een identiek bericht gepland. Controleer je geplande berichten voordat je het opnieuw probeert.",
    accounting_access_required: "Je hebt toegang tot offertes en facturen nodig.",
    publication_edit_guard_unavailable: "Het bericht kon vóór de bewerking niet worden gecontroleerd. Controleer de status voordat je het opnieuw probeert.",
    dailymotion_provider_status_unknown: "Controleer de video op Dailymotion voordat je het opnieuw probeert.",
    snapchat_provider_status_unknown: "Controleer het bericht op Snapchat voordat je het opnieuw probeert.",
    publication_edit_result_unknown: "Er is al een bewerking van deze versie gestart. Controleer het resultaat in iNr’Send en op het kanaal. Automatisch opnieuw proberen is niet toegestaan.",
    publication_edit_precondition_required: "Open de berichtdetails opnieuw voordat je het bericht opslaat, zodat de versie kan worden gecontroleerd.",
    publication_edit_scope_changed: "Je sessie of de actieve vestiging is gewijzigd.",
    publication_edit_source_changed: "Het bericht of je sessie is gewijzigd. Open de berichtdetails opnieuw voordat je dit kanaal bewerkt.",
    publication_edit_lock_unconfirmed: "De beveiliging tegen duplicaten kon niet worden bevestigd. Er is geen wijziging op het kanaal gestart.",
    invalid: "Sommige gegevens ontbreken of zijn onjuist.",
    service_unavailable: "De dienst is tijdelijk niet beschikbaar. Probeer het over enkele minuten opnieuw.",
    cancelled: "De verbinding is geannuleerd.",
    expired: "De link of toegang is verlopen. Begin opnieuw.",
    credits: "U heeft niet genoeg credits voor deze actie. Bekijk uw saldo en opwaardeeropties in uw account.",
    period_limit: "U heeft de limiet van uw abonnement voor deze periode bereikt. Bekijk uw abonnement en de verlengdatum in uw account.",
    email_unconfirmed: "Bevestig uw e-mailadres via de ontvangen link voordat u zich aanmeldt.",
    video_required: "Voeg een video toe voordat u op dit kanaal publiceert.",
    vertical_video_required: "Voeg een verticale video in 9:16-formaat toe voordat u op dit kanaal publiceert.",
    file_too_large: "Dit bestand is te groot. Kies een kleiner bestand of verklein het voordat u het opnieuw probeert.",
    file_format: "Dit bestandsformaat wordt niet ondersteund. Kies een van de formaten die in de app staan.",
    media_missing: "Het opgeslagen mediabestand is niet meer beschikbaar. Kies een ander mediabestand of start een nieuwe creatie.",
    facebook_reconnect: "Facebook moet opnieuw worden verbonden. Ga naar Kanalen.",
    instagram_reconnect: "Instagram moet opnieuw worden verbonden. Ga naar Kanalen.",
    facebook_identity_confirmation_required: "Facebook vraagt om identiteitsbevestiging. Open de mobiele Facebook-app met het profiel dat de pagina beheert en voltooi de gevraagde controle. Probeer daarna de publicatie opnieuw in iNrCy.",
    instagram_account_restricted: "Instagram staat dit account nog niet toe om te publiceren. Het account kan inactief zijn, op een veiligheidscontrole wachten of beperkt zijn. Open de Instagram-app, log in en voltooi de gevraagde stappen. Bekijk zo nodig ook Accountstatus. Probeer na activering of deblokkering opnieuw te publiceren in iNrCy.",
    linkedin_reconnect: "LinkedIn moet opnieuw worden verbonden. Ga naar Kanalen.",
    google_business_reconnect: "De Google Business-verbinding moet worden bijgewerkt. Verbind opnieuw en selecteer alle door Google gevraagde toestemmingen.",
    snapchat_spotlight_rejected: "Snapchat heeft deze Spotlight afgewezen. Controleer de status in Snapchat.",
    snapchat_media_expired: "Het mediabestand is verlopen op Snapchat. Upload de video opnieuw.",
    snapchat_invalid_link: "Snapchat heeft deze link afgewezen. Corrigeer of verwijder de link voordat je het opnieuw probeert.",
    snapchat_vertical_video_required: "Gebruik een verticale video met beeldverhouding 9:16 of verwijder de link en het bijschrift in beeld.",
    snapchat_story_caption_invalid: "Eén regel van maximaal 250 tekens in het Latijnse, Griekse of Cyrillische alfabet, zonder emoji’s.",
    snapchat_permission_required: "Controleer de toegang tot het openbare Snapchat-profiel en de functies die je gebruikt.",
    bubble_access_disabled: "Dit kanaal is niet beschikbaar.",
  },
  pt: {
    facebook_page_rate_limited: "O Facebook está a limitar temporariamente os pedidos para esta Página. Aguarde pelo menos 15 minutos e verifique a publicação no Facebook antes de tentar novamente.",
    instagram_facebook_session_invalid: "A sessão do Facebook para o Instagram expirou. Em Canais, volte a ligar o Instagram através do Facebook para ver os seus perfis.",
    generic: "Não foi possível concluir esta ação. Tente novamente.",
    action_failed: "Não foi possível concluir a ação solicitada. Tente novamente.",
    rate_limit: "O serviço está muito solicitado. Tente novamente dentro de alguns minutos.",
    not_available: "Esta ação ainda não está disponível.",
    network: "Não foi possível ligar ao servidor. Tente novamente.",
    ssl: "Não foi possível estabelecer uma ligação segura ao servidor de correio. Verifique as definições ou tente novamente.",
    credentials: "O utilizador ou a palavra-passe estão incorretos. Verifique os dados e tente novamente.",
    timeout: "O servidor está a demorar demasiado a responder. Tente novamente.",
    session: "A sua sessão expirou. Inicie sessão novamente.",
    forbidden: "Não tem autorização para executar esta ação.",
    not_found: "Não foi possível encontrar a informação pedida.",
    conflict: "Esta ação já está em curso ou já foi concluída.",
    scheduled_publication_duplicate: "Já existe uma publicação idêntica agendada. Consulte as publicações agendadas antes de tentar novamente.",
    accounting_access_required: "Precisa de acesso aos orçamentos e às faturas.",
    publication_edit_guard_unavailable: "Não foi possível verificar a publicação antes de a editar. Verifique o estado da publicação antes de tentar novamente.",
    dailymotion_provider_status_unknown: "Verifique o vídeo no Dailymotion antes de tentar novamente.",
    snapchat_provider_status_unknown: "Verifique a publicação no Snapchat antes de tentar novamente.",
    publication_edit_result_unknown: "Já foi iniciada uma alteração desta versão. Verifique o resultado no iNr’Send e no canal. Não são permitidas novas tentativas automáticas.",
    publication_edit_precondition_required: "Volte a abrir os detalhes da publicação antes de a guardar para podermos verificar a versão.",
    publication_edit_scope_changed: "A sessão ou o estabelecimento ativo mudou.",
    publication_edit_source_changed: "A publicação ou a sessão mudou. Volte a abrir os detalhes da publicação antes de editar este canal.",
    publication_edit_lock_unconfirmed: "Não foi possível confirmar a proteção contra duplicados. Não foi iniciada qualquer alteração no canal.",
    invalid: "Faltam algumas informações ou estão incorretas.",
    service_unavailable: "O serviço está temporariamente indisponível. Tente novamente dentro de alguns minutos.",
    cancelled: "A ligação foi cancelada.",
    expired: "A ligação ou o acesso expirou. Comece novamente.",
    credits: "Não tem créditos suficientes para esta ação. Consulte o saldo e as opções de recarga na sua conta.",
    period_limit: "Atingiu o limite do seu plano para este período. Consulte o plano e a data de renovação na sua conta.",
    email_unconfirmed: "Confirme o seu endereço de email através da ligação recebida antes de iniciar sessão.",
    video_required: "Adicione um vídeo antes de publicar neste canal.",
    vertical_video_required: "Adicione um vídeo vertical no formato 9:16 antes de publicar neste canal.",
    file_too_large: "Este ficheiro é demasiado grande. Escolha um mais pequeno ou reduza o tamanho antes de tentar novamente.",
    file_format: "Este formato de ficheiro não é suportado. Escolha um dos formatos indicados na aplicação.",
    media_missing: "O ficheiro multimédia guardado já não está disponível. Escolha outro ficheiro ou inicie uma nova criação.",
    facebook_reconnect: "É necessário ligar novamente o Facebook. Aceda a Canais.",
    instagram_reconnect: "É necessário ligar novamente o Instagram. Aceda a Canais.",
    facebook_identity_confirmation_required: "O Facebook exige a confirmação da identidade. Abra a aplicação móvel do Facebook com o perfil que gere a Página e conclua a verificação solicitada. Depois, tente publicar novamente no iNrCy.",
    instagram_account_restricted: "O Instagram ainda não permite publicar nesta conta. A conta pode estar inativa, aguardar uma verificação de segurança ou estar restrita. Abra a aplicação Instagram, inicie sessão e conclua as ações solicitadas. Se necessário, consulte também Estado da conta. Após a ativação ou o desbloqueio, tente publicar novamente no iNrCy.",
    linkedin_reconnect: "É necessário ligar novamente o LinkedIn. Aceda a Canais.",
    google_business_reconnect: "É necessário atualizar a ligação ao Google Business. Ligue novamente e selecione todas as autorizações pedidas pela Google.",
    snapchat_spotlight_rejected: "O Snapchat rejeitou este Spotlight. Verifique o estado no Snapchat.",
    snapchat_media_expired: "O ficheiro multimédia expirou no Snapchat. Volte a enviar o vídeo.",
    snapchat_invalid_link: "O Snapchat rejeitou esta ligação. Corrija-a ou remova-a antes de tentar novamente.",
    snapchat_vertical_video_required: "Utilize um vídeo vertical no formato 9:16 ou remova a ligação e a legenda sobreposta.",
    snapchat_story_caption_invalid: "Uma única linha com até 250 caracteres em alfabeto latino, grego ou cirílico, sem emojis.",
    snapchat_permission_required: "Verifique o acesso ao perfil público do Snapchat e às funcionalidades que utiliza.",
    bubble_access_disabled: "Este canal está indisponível.",
  },
  th: {
    facebook_page_rate_limited: "Facebook จำกัดคำขอสำหรับเพจนี้ชั่วคราว โปรดรออย่างน้อย 15 นาทีและตรวจสอบโพสต์บน Facebook ก่อนลองอีกครั้ง",
    instagram_facebook_session_invalid: "เซสชัน Facebook สำหรับ Instagram หมดอายุแล้ว ไปที่ช่องทางแล้วเชื่อมต่อ Instagram ผ่าน Facebook อีกครั้งเพื่อดูโปรไฟล์ของคุณ",
    generic: "ไม่สามารถดำเนินการนี้ให้เสร็จสิ้นได้ โปรดลองอีกครั้ง",
    action_failed: "ไม่สามารถดำเนินการตามที่ขอให้เสร็จสิ้นได้ โปรดลองอีกครั้ง",
    rate_limit: "ขณะนี้มีผู้ใช้บริการจำนวนมาก โปรดลองอีกครั้งในอีกไม่กี่นาที",
    not_available: "การดำเนินการนี้ยังไม่พร้อมใช้งาน",
    network: "ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์ได้ในขณะนี้ โปรดลองอีกครั้ง",
    ssl: "ไม่สามารถสร้างการเชื่อมต่อที่ปลอดภัยกับเซิร์ฟเวอร์อีเมลได้ โปรดตรวจสอบการตั้งค่าหรือลองอีกครั้ง",
    credentials: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง โปรดตรวจสอบข้อมูลแล้วลองอีกครั้ง",
    timeout: "เซิร์ฟเวอร์ใช้เวลาตอบสนองนานเกินไป โปรดลองอีกครั้ง",
    session: "เซสชันของคุณหมดอายุแล้ว โปรดเข้าสู่ระบบอีกครั้ง",
    forbidden: "คุณไม่มีสิทธิ์ดำเนินการนี้",
    not_found: "ไม่พบข้อมูลที่ต้องการ",
    conflict: "การดำเนินการนี้กำลังดำเนินอยู่หรือเสร็จสิ้นแล้ว",
    scheduled_publication_duplicate: "มีโพสต์ที่เหมือนกันกำหนดเวลาไว้แล้ว โปรดตรวจสอบโพสต์ที่กำหนดเวลาก่อนลองอีกครั้ง",
    accounting_access_required: "คุณต้องมีสิทธิ์เข้าถึงใบเสนอราคาและใบแจ้งหนี้",
    publication_edit_guard_unavailable: "ไม่สามารถตรวจสอบโพสต์ก่อนแก้ไขได้ โปรดตรวจสอบสถานะโพสต์ก่อนลองอีกครั้ง",
    dailymotion_provider_status_unknown: "โปรดตรวจสอบวิดีโอบน Dailymotion ก่อนลองอีกครั้ง",
    snapchat_provider_status_unknown: "โปรดตรวจสอบโพสต์บน Snapchat ก่อนลองอีกครั้ง",
    publication_edit_result_unknown: "มีการเริ่มแก้ไขเวอร์ชันนี้แล้ว โปรดตรวจสอบผลลัพธ์ใน iNr’Send และในช่องทางนั้น ไม่อนุญาตให้ลองใหม่โดยอัตโนมัติ",
    publication_edit_precondition_required: "โปรดเปิดรายละเอียดโพสต์อีกครั้งก่อนบันทึกเพื่อตรวจสอบเวอร์ชัน",
    publication_edit_scope_changed: "เซสชันหรือสาขาที่ใช้งานอยู่เปลี่ยนไป",
    publication_edit_source_changed: "โพสต์หรือเซสชันเปลี่ยนไป โปรดเปิดรายละเอียดโพสต์อีกครั้งก่อนแก้ไขช่องทางนี้",
    publication_edit_lock_unconfirmed: "ไม่สามารถยืนยันการป้องกันรายการซ้ำได้ ยังไม่ได้เริ่มแก้ไขในช่องทางนี้",
    invalid: "ข้อมูลบางส่วนขาดหายไปหรือไม่ถูกต้อง",
    service_unavailable: "บริการไม่พร้อมใช้งานชั่วคราว โปรดลองอีกครั้งในอีกไม่กี่นาที",
    cancelled: "การเชื่อมต่อถูกยกเลิกแล้ว",
    expired: "ลิงก์หรือสิทธิ์เข้าถึงหมดอายุแล้ว โปรดเริ่มใหม่อีกครั้ง",
    credits: "คุณมีเครดิตไม่เพียงพอสำหรับการดำเนินการนี้ โปรดตรวจสอบยอดคงเหลือและตัวเลือกเติมเครดิตในบัญชีของคุณ",
    period_limit: "คุณใช้ครบขีดจำกัดของแพ็กเกจสำหรับรอบนี้แล้ว โปรดตรวจสอบแพ็กเกจและวันต่ออายุในบัญชีของคุณ",
    email_unconfirmed: "โปรดยืนยันอีเมลผ่านลิงก์ที่ได้รับก่อนเข้าสู่ระบบ",
    video_required: "โปรดเพิ่มวิดีโอก่อนเผยแพร่ในช่องทางนี้",
    vertical_video_required: "โปรดเพิ่มวิดีโอแนวตั้งในรูปแบบ 9:16 ก่อนเผยแพร่ในช่องทางนี้",
    file_too_large: "ไฟล์นี้มีขนาดใหญ่เกินไป โปรดเลือกไฟล์ที่เล็กกว่าหรือลดขนาดไฟล์ก่อนลองอีกครั้ง",
    file_format: "ไม่รองรับไฟล์รูปแบบนี้ โปรดเลือกรูปแบบที่ระบุไว้ในแอปพลิเคชัน",
    media_missing: "สื่อที่บันทึกไว้ไม่พร้อมใช้งานแล้ว โปรดเลือกสื่ออื่นหรือเริ่มสร้างใหม่",
    facebook_reconnect: "ต้องเชื่อมต่อ Facebook ใหม่ ไปที่เมนูช่องทาง",
    instagram_reconnect: "ต้องเชื่อมต่อ Instagram ใหม่ ไปที่เมนูช่องทาง",
    facebook_identity_confirmation_required: "Facebook ต้องการให้ยืนยันตัวตน เปิดแอป Facebook บนมือถือด้วยโปรไฟล์ที่จัดการเพจและทำการตรวจสอบตามที่ร้องขอให้เสร็จ จากนั้นลองเผยแพร่อีกครั้งใน iNrCy",
    instagram_account_restricted: "Instagram ยังไม่อนุญาตให้บัญชีนี้เผยแพร่ บัญชีอาจยังไม่เปิดใช้งาน รอการตรวจสอบความปลอดภัย หรือถูกจำกัด เปิดแอป Instagram เข้าสู่ระบบ และทำตามขั้นตอนที่ร้องขอให้เสร็จ หากจำเป็น ให้ตรวจสอบสถานะบัญชีด้วย เมื่อเปิดใช้งานหรือปลดบล็อกแล้ว ให้ลองเผยแพร่อีกครั้งใน iNrCy",
    linkedin_reconnect: "ต้องเชื่อมต่อ LinkedIn ใหม่ ไปที่เมนูช่องทาง",
    google_business_reconnect: "ต้องอัปเดตการเชื่อมต่อ Google Business โปรดเชื่อมต่อใหม่และเลือกสิทธิ์ทั้งหมดที่ Google ร้องขอ",
    snapchat_spotlight_rejected: "Snapchat ปฏิเสธ Spotlight นี้ โปรดตรวจสอบสถานะใน Snapchat",
    snapchat_media_expired: "ไฟล์สื่อบน Snapchat หมดอายุแล้ว โปรดอัปโหลดวิดีโออีกครั้ง",
    snapchat_invalid_link: "Snapchat ปฏิเสธลิงก์นี้ โปรดแก้ไขหรือลบลิงก์ก่อนลองอีกครั้ง",
    snapchat_vertical_video_required: "ใช้วิดีโอแนวตั้งอัตราส่วน 9:16 หรือลบลิงก์และคำบรรยายที่ซ้อนบนวิดีโอ",
    snapchat_story_caption_invalid: "ใช้เพียงบรรทัดเดียว ไม่เกิน 250 ตัวอักษร ใช้อักษรละติน กรีก หรือซีริลลิก และห้ามใช้อีโมจิ",
    snapchat_permission_required: "ตรวจสอบสิทธิ์เข้าถึงโปรไฟล์สาธารณะของ Snapchat และฟีเจอร์ที่ใช้งาน",
    bubble_access_disabled: "ช่องทางนี้ไม่พร้อมใช้งาน",
  },
  tr: {
    facebook_page_rate_limited: "Facebook bu sayfa için istekleri geçici olarak sınırlıyor. Yeniden denemeden önce en az 15 dakika bekleyin ve gönderiyi Facebook’ta kontrol edin.",
    instagram_facebook_session_invalid: "Instagram için kullandığınız Facebook oturumunun süresi doldu. Profillerinizi görmek için Kanallar bölümünde Instagram’ı Facebook üzerinden yeniden bağlayın.",
    generic: "Bu işlem tamamlanamadı. Lütfen tekrar deneyin.",
    action_failed: "İstediğiniz işlem tamamlanamadı. Lütfen tekrar deneyin.",
    rate_limit: "Hizmet şu anda yoğun. Birkaç dakika sonra tekrar deneyin.",
    not_available: "Bu işlem henüz kullanılamıyor.",
    network: "Sunucuya bağlanılamadı. Lütfen tekrar deneyin.",
    ssl: "E-posta sunucusuyla güvenli bağlantı kurulamadı. Ayarları kontrol edin veya tekrar deneyin.",
    credentials: "Kullanıcı adı veya parola hatalı. Bilgilerinizi kontrol edip tekrar deneyin.",
    timeout: "Sunucu zamanında yanıt vermedi. Lütfen tekrar deneyin.",
    session: "Oturumunuzun süresi doldu. Lütfen yeniden giriş yapın.",
    forbidden: "Bu işlemi yapma yetkiniz yok.",
    not_found: "İstenen bilgi bulunamadı.",
    conflict: "Bu işlem zaten devam ediyor veya tamamlandı.",
    scheduled_publication_duplicate: "Aynı gönderi zaten planlanmış. Tekrar denemeden önce planlanmış gönderilerinizi kontrol edin.",
    accounting_access_required: "Tekliflere ve faturalara erişim izniniz olmalıdır.",
    publication_edit_guard_unavailable: "Gönderi düzenlenmeden önce doğrulanamadı. Yeniden denemeden önce gönderinin durumunu kontrol edin.",
    dailymotion_provider_status_unknown: "Yeniden denemeden önce Dailymotion’daki videoyu kontrol edin.",
    snapchat_provider_status_unknown: "Yeniden denemeden önce Snapchat’teki gönderiyi kontrol edin.",
    publication_edit_result_unknown: "Bu sürüm için bir düzenleme zaten başlatıldı. Sonucu iNr’Send’de ve ilgili kanalda kontrol edin. Otomatik olarak yeniden denemeye izin verilmez.",
    publication_edit_precondition_required: "Sürümün doğrulanabilmesi için kaydetmeden önce gönderi ayrıntılarını yeniden açın.",
    publication_edit_scope_changed: "Oturum veya etkin şube değişti.",
    publication_edit_source_changed: "Gönderi veya oturum değişti. Bu kanalı düzenlemeden önce gönderi ayrıntılarını yeniden açın.",
    publication_edit_lock_unconfirmed: "Yinelenen işlemlere karşı koruma doğrulanamadı. Kanalda herhangi bir değişiklik başlatılmadı.",
    invalid: "Bazı bilgiler eksik veya hatalı.",
    service_unavailable: "Hizmet geçici olarak kullanılamıyor. Birkaç dakika sonra tekrar deneyin.",
    cancelled: "Bağlantı iptal edildi.",
    expired: "Bağlantının veya erişim izninin süresi doldu. Lütfen yeniden başlayın.",
    credits: "Bu işlem için yeterli krediniz yok. Hesabınızdan bakiyenizi ve kredi yükleme seçeneklerini kontrol edin.",
    period_limit: "Bu dönem için planınızın sınırına ulaştınız. Hesabınızdan planınızı ve yenileme tarihini kontrol edin.",
    email_unconfirmed: "Giriş yapmadan önce size gönderilen bağlantıyı kullanarak e-posta adresinizi doğrulayın.",
    video_required: "Bu kanalda paylaşım yapmak için bir video ekleyin.",
    vertical_video_required: "Bu kanalda paylaşım yapmak için 9:16 biçiminde dikey bir video ekleyin.",
    file_too_large: "Dosya çok büyük. Daha küçük bir dosya seçin veya dosya boyutunu küçültüp tekrar deneyin.",
    file_format: "Bu dosya biçimi desteklenmiyor. Uygulamada belirtilen biçimlerden birini seçin.",
    media_missing: "Kaydedilen medya artık kullanılamıyor. Başka bir medya öğesi seçin veya yeni bir tane oluşturun.",
    facebook_reconnect: "Kanallar bölümünden Facebook hesabınızı yeniden bağlayın.",
    instagram_reconnect: "Kanallar bölümünden Instagram hesabınızı yeniden bağlayın.",
    facebook_identity_confirmation_required: "Facebook kimliğinizi doğrulamanızı istiyor. Facebook mobil uygulamasını sayfayı yöneten profille açıp doğrulamayı tamamlayın. Ardından iNrCy üzerinden paylaşmayı tekrar deneyin.",
    instagram_account_restricted: "Instagram henüz bu hesabın paylaşım yapmasına izin vermiyor. Hesap etkin olmayabilir, güvenlik kontrolü bekliyor veya kısıtlanmış olabilir. Instagram uygulamasında giriş yapın ve istenen adımları tamamlayın. Gerekirse Hesap Durumu bölümünü kontrol edin. Hesap etkinleştiğinde veya kısıtlama kaldırıldığında iNrCy üzerinden paylaşmayı tekrar deneyin.",
    linkedin_reconnect: "Kanallar bölümünden LinkedIn hesabınızı yeniden bağlayın.",
    google_business_reconnect: "Google Business bağlantısını yenilemeniz gerekiyor. Hesabı yeniden bağlayın ve Google tarafından istenen tüm izinleri seçin.",
    snapchat_spotlight_rejected: "Snapchat bu Spotlight gönderisini reddetti. Durumunu Snapchat’te kontrol edin.",
    snapchat_media_expired: "Medyanın Snapchat’teki süresi doldu. Videoyu tekrar yükleyin.",
    snapchat_invalid_link: "Snapchat bu bağlantıyı reddetti. Tekrar denemeden önce bağlantıyı düzeltin veya kaldırın.",
    snapchat_vertical_video_required: "9:16 oranında dikey bir video kullanın ya da bağlantıyı ve videonun üzerindeki açıklamayı kaldırın.",
    snapchat_story_caption_invalid: "Tek satırda en fazla 250 karakter kullanın. Latin, Yunan veya Kiril alfabesiyle yazın ve emoji kullanmayın.",
    snapchat_permission_required: "Herkese açık Snapchat profiline ve kullandığınız özelliklere erişim izinlerini kontrol edin.",
    bubble_access_disabled: "Bu kanal kullanılamıyor.",
  },
  zh: {
    facebook_page_rate_limited: "Facebook 暂时限制了此主页的请求次数。请至少等待 15 分钟，并在 Facebook 上检查帖子后再试。",
    instagram_facebook_session_invalid: "用于 Instagram 的 Facebook 登录会话已过期。请在“渠道”中通过 Facebook 重新连接 Instagram，以便再次查看你的个人资料。",
    generic: "无法完成此操作，请重试。",
    action_failed: "无法完成所请求的操作，请重试。",
    rate_limit: "服务当前繁忙，请几分钟后重试。",
    not_available: "此操作尚不可用。",
    network: "目前无法连接服务器，请重试。",
    ssl: "无法与邮件服务器建立安全连接。请检查设置或重试。",
    credentials: "用户名或密码不正确。请检查信息后重试。",
    timeout: "服务器响应时间过长，请重试。",
    session: "您的会话已过期，请重新登录。",
    forbidden: "您无权执行此操作。",
    not_found: "找不到所请求的信息。",
    conflict: "此操作正在进行中或已经完成。",
    scheduled_publication_duplicate: "已有相同的帖子排期。请先检查已排期的帖子，再重试。",
    accounting_access_required: "您需要有权访问报价单和发票。",
    publication_edit_guard_unavailable: "编辑前无法核实帖子。请先检查帖子状态，再重试。",
    dailymotion_provider_status_unknown: "请先在 Dailymotion 上检查视频，再重试。",
    snapchat_provider_status_unknown: "请先在 Snapchat 上检查帖子，再重试。",
    publication_edit_result_unknown: "已开始对此版本进行修改。请在 iNr’Send 和对应渠道查看结果。系统不允许自动重试。",
    publication_edit_precondition_required: "保存前请重新打开帖子详情，以便核实版本。",
    publication_edit_scope_changed: "会话或当前门店已更改。",
    publication_edit_source_changed: "帖子或会话已更改。编辑此渠道前，请重新打开帖子详情。",
    publication_edit_lock_unconfirmed: "无法确认防重复操作保护是否生效。尚未开始修改该渠道。",
    invalid: "部分信息缺失或不正确。",
    service_unavailable: "服务暂时不可用，请几分钟后重试。",
    cancelled: "连接已取消。",
    expired: "链接或访问权限已过期，请重新开始。",
    credits: "您的积分不足以执行此操作。请在账户中查看余额和充值选项。",
    period_limit: "您已达到本期套餐限额。请在账户中查看套餐和续期日期。",
    email_unconfirmed: "请先通过收到的链接验证电子邮件地址，然后再登录。",
    video_required: "请先添加视频，再发布到此渠道。",
    vertical_video_required: "请先添加9:16格式的竖屏视频，再发布到此渠道。",
    file_too_large: "此文件过大。请更换较小的文件，或缩小文件后重试。",
    file_format: "不支持此文件格式。请选择应用中列出的格式。",
    media_missing: "已保存的媒体不再可用。请选择其他媒体或重新创建。",
    facebook_reconnect: "需要重新连接 Facebook。请前往“渠道”。",
    instagram_reconnect: "需要重新连接 Instagram。请前往“渠道”。",
    facebook_identity_confirmation_required: "Facebook 要求确认身份。请在手机上打开 Facebook 应用，使用管理该主页的个人账号完成要求的验证。完成后，请在 iNrCy 中重试发布。",
    instagram_account_restricted: "Instagram 暂不允许此账号发布内容。账号可能尚未激活、正在等待安全验证或受到限制。请打开 Instagram 应用，登录并完成要求的操作。如有需要，也请查看“账号状态”。账号激活或解除限制后，请在 iNrCy 中重试发布。",
    linkedin_reconnect: "需要重新连接 LinkedIn。请前往“渠道”。",
    google_business_reconnect: "需要更新 Google Business 连接。请重新连接，并勾选 Google 要求的全部权限。",
    snapchat_spotlight_rejected: "Snapchat 已拒绝此 Spotlight。请在 Snapchat 中查看其状态。",
    snapchat_media_expired: "此媒体文件已在 Snapchat 上过期。请重新上传视频。",
    snapchat_invalid_link: "Snapchat 已拒绝此链接。请修改或移除链接后重试。",
    snapchat_vertical_video_required: "请使用 9:16 的竖屏视频，或移除链接和叠加在视频上的说明文字。",
    snapchat_story_caption_invalid: "仅限一行，最多 250 个字符。请使用拉丁字母、希腊字母或西里尔字母，不可使用表情符号。",
    snapchat_permission_required: "请检查是否有权访问 Snapchat 公开资料及使用相关功能。",
    bubble_access_disabled: "此渠道不可用。",
  },
};

function hasAuthSignal(raw: string): boolean {
  return matches(raw, [
    "authorization error",
    "autorisation error",
    "authorisation error",
    "not authorized",
    "not authorised",
    "unauthorized",
    "unauthorised",
    "permission",
    "permissions",
    "scope",
    "scopes",
    "insufficient",
    "access token",
    "oauth",
    "token expired",
    "expired token",
    "session has expired",
    "invalid_grant",
    "invalid token",
    "refresh token",
    "consent",
    "code 10",
    "code 190",
    "code 200",
    "(#10)",
    "(#190)",
    "(#200)",
    "401",
  ]);
}

export function isFacebookAuthorizationLikeMessage(input: unknown): boolean {
  const raw = normalizeRawMessage(input).toLowerCase();
  if (!raw) return false;
  if (isMetaRateLimitError({ message: raw })) return false;
  const hasFacebook = matches(raw, ["facebook", "meta", "graph", "page token", "page access", "pages_manage_posts", "pages_read_engagement"]);
  return hasFacebook && hasAuthSignal(raw);
}

export function isInstagramAuthorizationLikeMessage(input: unknown): boolean {
  const raw = normalizeRawMessage(input).toLowerCase();
  if (!raw) return false;
  if (isMetaRateLimitError({ message: raw })) return false;
  const hasInstagram = matches(raw, ["instagram", "ig_user", "ig user", "instagram_content_publish"]);
  return hasInstagram && hasAuthSignal(raw);
}

export function isLinkedInAuthorizationLikeMessage(input: unknown): boolean {
  const raw = normalizeRawMessage(input).toLowerCase();
  if (!raw) return false;
  const hasLinkedIn = matches(raw, ["linkedin", "urn:li", "restli", "member", "organization"]);
  return hasLinkedIn && hasAuthSignal(raw);
}

export function isGoogleBusinessAuthorizationLikeMessage(input: unknown): boolean {
  const raw = normalizeRawMessage(input).toLowerCase();
  if (!raw) return false;
  const hasGoogleBusiness = matches(raw, ["google business", "gmb", "business profile", "mybusiness", "fiche google"]);
  return hasGoogleBusiness && hasAuthSignal(raw);
}

export function getSimpleFrenchErrorMessage(input: unknown, fallback = "Cette action n'a pas pu aboutir. Merci de réessayer."): string {
  fallback = safeFallback(fallback, "fr");
  const explicitCodeKey = resolveExplicitErrorCodeKey(input);
  if (explicitCodeKey) return LOCALIZED_ERROR_COPY.fr[explicitCodeKey];
  const raw = normalizeRawMessage(input);
  const knownKey = resolveStructuredErrorKey(input);
  if (knownKey) return LOCALIZED_ERROR_COPY.fr[knownKey];
  if (!raw) return fallback;
  if (looksLikeFrenchMessage(raw) && !looksTechnical(raw) && !looksLikeEnglishErrorMessage(raw)) return sanitizeSentence(raw);

  const message = raw.toLowerCase();

  const providerMessage =
    getProviderPublicationErrorMessage(
      message.includes("pinterest") ||
        message.includes("same width/height ratios") ||
        message.includes("same aspect ratio")
        ? "pinterest"
        : message.includes("tiktok") ||
            message.includes("url_ownership_unverified") ||
            message.includes("url properties have not been verified")
          ? "tiktok"
          : message.includes("instagram")
            ? "instagram"
            : message.includes("facebook") || message.includes("meta graph")
              ? "facebook"
              : message.includes("linkedin")
                ? "linkedin"
                : message.includes("google business") || message.includes("gmb")
                  ? "gmb"
                  : message.includes("youtube")
                    ? "youtube_shorts"
                    : "site_web",
      raw,
    );
  if (providerMessage) return providerMessage;

  if (isFacebookAuthorizationLikeMessage(raw)) {
    return FACEBOOK_RECONNECT_USER_MESSAGE;
  }

  if (isInstagramAuthorizationLikeMessage(raw)) {
    return INSTAGRAM_RECONNECT_USER_MESSAGE;
  }

  if (isLinkedInAuthorizationLikeMessage(raw)) {
    return LINKEDIN_RECONNECT_USER_MESSAGE;
  }

  if (isGoogleBusinessAuthorizationLikeMessage(raw)) {
    return GOOGLE_BUSINESS_RECONNECT_USER_MESSAGE;
  }

  if (matches(message, ["fetch_failed:429", "summary_failed:429", "rate limit", "rate-limit", "too many requests", "quota exceeded", "quotas atteints", "quota backend unavailable", "rate limiter unavailable", "too_many_requests", "resource_exhausted"])) {
    return "Quotas atteints, merci de réessayer dans quelques minutes.";
  }

  if (matches(message, ["fetch_failed:501", "summary_failed:501", "501", "not implemented"])) {
    return "Cette action n'est pas encore disponible.";
  }

  if (matches(message, ["insufficient authentication scopes", "request had insufficient authentication scopes"])) {
    return "Compte Google à reconnecter : recommencez la connexion et cochez toutes les cases d’autorisation demandées par Google.";
  }

  if (matches(message, ["aucune propriété ga4 ne correspond à ce domaine", "aucune propriete ga4 ne correspond a ce domaine"])) {
    return "Aucune propriété GA4 ne correspond à ce domaine sur ce compte Google.";
  }

  if (matches(message, ["failed to fetch", "networkerror", "network request failed", "load failed", "fetch failed", "impossible de joindre le serveur", "network error", "econnreset", "econnrefused", "enotfound", "socket hang up"])) {
    return "Connexion au serveur impossible pour le moment. Merci de réessayer.";
  }

  if (matches(message, ["self-signed certificate", "self signed certificate", "certificate chain", "unable to verify the first certificate", "unable to get local issuer certificate", "hostname/ip does not match certificate", "certificate has expired", "certificate not yet valid"])) {
    return "Le serveur mail présente un certificat SSL non reconnu. Vérifiez les réglages du serveur ou réessayez avec la tolérance SSL activée.";
  }

  if (matches(message, [
    "client authentication failed",
    "invalid_client",
    "invalid client",
    "invalid_client_secret",
    "invalid_client_id"
  ])) {
    return LOCALIZED_ERROR_COPY.fr.service_unavailable;
  }

  if (matches(message, ["authentication failed", "invalid login", "invalid credentials for smtp", "username and password not accepted", "535 5.7.1", "login failed"])) {
    return "Identifiant ou mot de passe incorrect pour ce serveur mail.";
  }

  if (matches(message, ["timeout", "timed out", "deadline exceeded", "aborterror", "this operation was aborted"])) {
    return "Le serveur met trop de temps à répondre. Merci de réessayer.";
  }

  if (matches(message, ["insufficient permissions to access this data", "(#10)", "access this data"])) {
    return "Désolé, cette publication Instagram ne peut pas être supprimée depuis l'application : vérifiez la connexion Meta Business et réessayez ou supprimez-la depuis Instagram.";
  }

  if (matches(message, ["401", "unauthorized", "not authenticated", "non authentifi", "session", "jwt expired", "refresh token", "auth session missing", "invalid refresh token"])) {
    return "Votre session a expiré. Merci de vous reconnecter.";
  }

  if (matches(message, ["403", "forbidden", "access denied", "origin not allowed", "non autoris"])) {
    return "Vous n'avez pas l'autorisation pour effectuer cette action.";
  }

  if (matches(message, ["404", "not found", "introuvable", "missing id", "identifiant manquant", "aucun abonnement stripe trouvé"])) {
    return "L'information demandée est introuvable.";
  }

  if (matches(message, ["jeton expiré", "token expired", "expired token", "expired link"])) {
    return "Le lien ou l'accès a expiré. Merci de recommencer.";
  }

  if (matches(message, ["409", "already", "already exists", "duplicate", "conflit"])) {
    return "Cette action est déjà en cours ou a déjà été effectuée.";
  }

  if (matches(message, ["400", "422", "unprocessable", "invalid", "body json invalide", "bad request", "type d'action invalide", "produit inconnu", "solde ui insuffisant", "identifiant de compte manquant", "configuration serveur incomplète", "missing channels", "missing idea", "email manquant", "plan invalide", "aucune ligne importable", "renseigne ", "json invalide", "missing accountid", "missing to", "missing email", "missing domain", "missing token", "missing access token", "missing imageurl", "missing iguserid", "smtp config missing", "site url invalid or missing", "invalid token", "invalid source", "filereader error", "impossible de lire ce fichier", "format du jeton invalide", "signature du jeton invalide", "contenu du jeton invalide", "lien d'accès est invalide", "port invalide", "numéro de port", "configuration smtp incomplète", "configuration d'envoi de la messagerie est incomplète", "paramètres invalides", "parametres invalides", "organisation manquante", "source ou produit manquant", "source invalide", "produit invalide", "lien du site manquant ou invalide", "merci de renseigner l'identifiant et le mot de passe", "identifiant et mot de passe requis", "compte instagram non connecté", "compte linkedin non connecté", "compte instagram non connecte", "compte linkedin non connecte", "domaine manquant", "identifiant manquant"])) {
    return "Certaines informations sont manquantes ou incorrectes.";
  }

  if (matches(message, ["500", "502", "503", "504", "server error", "internal server error", "unknown error", "unknown", "unhandled", "db read failed", "db insert failed", "db upsert failed", "userinfo fetch failed", "oauth callback failed", "oauth_config_missing", "oauth_callback_failed", "invalid_state", "missing_state", "token_exchange_failed", "overview_failed", "openai", "ai gateway", "service ia", "stripe error", "webhook error", "stripe customer manquant", "getpublicurl returned empty", "invalid dataurl", "optimized image url unavailable", "missing openai_api_key", "bad payload", "rate limiting unavailable", "ga4 admin request failed", "gsc sites.list failed", "inrstats_opportunities_failed", "actus", "issue-token"])) {
    return "Le service est momentanément indisponible. Merci de réessayer dans quelques minutes.";
  }


  if (matches(message, ["access_denied", "user_denied", "access denied by user", "consent denied"])) {
    return "La connexion a été annulée.";
  }

  if (matches(message, ["invalid login credentials", "email not confirmed", "invalid credentials"])) {
    return "Identifiants incorrects. Vérifiez vos informations puis réessayez.";
  }

  if (matches(message, ["email rate limit exceeded", "over_email_send_rate_limit", "email link is invalid or has expired", "otp expired"])) {
    return "Le lien n'est plus valide ou l'envoi est temporairement limité. Merci de réessayer dans quelques minutes.";
  }

  if (matches(message, [
    "variante vidéo",
    "variante video",
    "version canonique de la vidéo",
    "version canonique de la video",
    "vidéo est encore en préparation",
    "video est encore en preparation",
    "doit être préparée en mp4",
    "doit etre preparee en mp4",
    "durée de la vidéo",
    "duree de la video",
    "résolution de la vidéo",
    "resolution de la video",
  ])) {
    return sanitizeSentence(raw);
  }

  if (matches(message, ["photo upload failed", "facebook feed post failed", "linkedin publish failed", "gmb create post error", "instagram", "publish error", "performance api error", "runreport failed", "gsc query failed", "microsoft send failed", "imap send failed", "token refresh failed", "db update failed", "google business", "facebook", "linkedin", "tiktok", "pinterest", "mail account not found", "missing_access_token", "google_calendar_integration_removed", "instagram optimized image url unavailable", "storage upload", "upload failed", "signature-image", "image upload", "invalid mime type"])) {
    return "L'action demandée n'a pas pu être finalisée pour le moment. Merci de réessayer.";
  }


  if (matches(message, ["google a expiré", "connexion google expirée", "connexion google expiree"])) {
    return "La connexion Google a expiré. Merci de reconnecter votre compte.";
  }

  if (matches(message, ["compte google business invalide", "compte linkedin invalide", "connexion linkedin invalide", "boîte outlook introuvable", "boite outlook introuvable", "compte imap introuvable", "source invalide"])) {
    return "La connexion concernée n'est pas valide ou n'est plus disponible.";
  }

  if (matches(message, ["facebook n’est pas encore correctement relié", "facebook n'est pas encore correctement relie", "instagram n’est pas encore correctement relié", "instagram n'est pas encore correctement relie", "linkedin n’est pas encore correctement relié", "linkedin n'est pas encore correctement relie", "google business n’est pas encore correctement reliée", "google business n'est pas encore correctement reliee"])) {
    return "Le compte concerné n'est pas encore correctement connecté.";
  }

  if (matches(message, ["maximum 5 images", "instagram nécessite au moins 1 image", "instagram necessite au moins 1 image", "le contenu est vide"])) {
    return sanitizeSentence(raw);
  }

  if (looksTechnical(raw) || looksLikeEnglishErrorMessage(raw)) {
    return fallback;
  }

  return looksLikeFrenchMessage(raw) ? sanitizeSentence(raw) : fallback;
}

export function getLocalizedErrorMessage(
  input: unknown,
  language: AppLanguageCode | string | null | undefined,
  fallback?: string,
  options: { allowUnknownMessage?: boolean } = {},
): string {
  const normalizedLanguage = normalizeAppLanguage(language);
  const raw = normalizeRawMessage(input);
  const localizedFallback = safeFallback(fallback, normalizedLanguage);
  const explicitCodeKey = resolveExplicitErrorCodeKey(input);
  if (explicitCodeKey) return LOCALIZED_ERROR_COPY[normalizedLanguage][explicitCodeKey];
  if (raw === localizedFallback) return localizedFallback;
  if ((Object.values(LOCALIZED_ERROR_COPY[normalizedLanguage]) as string[]).includes(raw)) return raw;
  const existingCopyKey = (Object.keys(LOCALIZED_ERROR_COPY.fr) as UserFacingErrorKey[])
    .find(key => LOCALIZED_ERROR_COPY.fr[key] === raw);
  if (existingCopyKey) return LOCALIZED_ERROR_COPY[normalizedLanguage][existingCopyKey];
  const structuredKey = resolveStructuredErrorKey(input, options.allowUnknownMessage !== false);
  if (structuredKey) return LOCALIZED_ERROR_COPY[normalizedLanguage][structuredKey];
  if (looksTechnical(raw) && resolveUserFacingErrorKey(input, "") === "generic") return localizedFallback;
  const frenchMessage = getSimpleFrenchErrorMessage(input);
  const key = resolveUserFacingErrorKey(input, frenchMessage);
  if (key === "generic") {
    if (options.allowUnknownMessage === false) return localizedFallback;
    if (normalizedLanguage === "fr" && frenchMessage !== LOCALIZED_ERROR_COPY.fr.generic && frenchMessage !== getSimpleFrenchErrorMessage(null)) return frenchMessage;
    if (normalizedLanguage === "en" && raw && !looksTechnical(raw) && looksLikeEnglishErrorMessage(raw)) return sanitizeSentence(raw);
    return localizedFallback;
  }
  if (key) return LOCALIZED_ERROR_COPY[normalizedLanguage][key];
  if (options.allowUnknownMessage === false) return localizedFallback;
  if (!raw || looksTechnical(raw) || looksLikeEnglishErrorMessage(raw)) return localizedFallback;
  // A translated caller fallback keeps the action context when an unknown
  // server sentence is written in another language. Never display diagnostics.
  if (normalizedLanguage !== "fr" && fallback && looksLikeFrenchMessage(raw)) return localizedFallback;
  if (normalizedLanguage !== "fr" && looksLikeFrenchMessage(raw)) return LOCALIZED_ERROR_COPY[normalizedLanguage].generic;
  return normalizedLanguage === "fr" ? frenchMessage : sanitizeSentence(raw);
}

export function getClientErrorLanguage(): AppLanguageCode {
  if (typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem("inrcy_app_language_v1");
      if (stored) return normalizeAppLanguage(stored);
    } catch {
      // The page locale remains available when browser storage is blocked.
    }
  }
  return typeof document !== "undefined" ? normalizeAppLanguage(document.documentElement.lang) : "fr";
}

export function getClientUserFacingErrorMessage(input: unknown, fallback?: string, options: { allowUnknownMessage?: boolean } = {}): string {
  return getLocalizedErrorMessage(input, getClientErrorLanguage(), fallback, options);
}

export async function getLocalizedApiError(
  res: Response,
  language: AppLanguageCode | string | null | undefined,
  fallback?: string,
): Promise<string> {
  try {
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const json: unknown = await res.clone().json().catch(() => null);
      return getLocalizedErrorMessage(
        errorWithResponseStatus(json, res.status),
        language,
        fallback,
      );
    }
    const text = await res.clone().text().catch(() => "");
    return getLocalizedErrorMessage(errorWithResponseStatus(text, res.status), language, fallback);
  } catch {
    return getLocalizedErrorMessage({ status: res.status }, language, fallback);
  }
}

export async function getClientUserFacingApiError(res: Response, fallback?: string): Promise<string> {
  return getLocalizedApiError(res, getClientErrorLanguage(), fallback);
}

function resolveUserFacingErrorKey(input: unknown, frenchMessage: string): UserFacingErrorKey | null {
  const raw = normalizeRawMessage(input).toLowerCase();
  const message = `${raw} ${frenchMessage.toLowerCase()}`;

  if (matches(message, ["quota backend unavailable", "quota unavailable", "rate limiter unavailable", "quota indisponible"])) return "service_unavailable";
  if (matches(message, ["rate limit", "rate-limit", "too many requests", "quotas atteints", "429", "resource_exhausted", "application request limit", "user request limit"])) return "rate_limit";
  if (isFacebookAuthorizationLikeMessage(input)) return "facebook_reconnect";
  if (isInstagramAuthorizationLikeMessage(input)) return "instagram_reconnect";
  if (isLinkedInAuthorizationLikeMessage(input)) return "linkedin_reconnect";
  if (isGoogleBusinessAuthorizationLikeMessage(input)) return "google_business_reconnect";
  if (matches(message, ["not implemented", "501", "not available"])) return "not_available";
  if (matches(message, ["failed to fetch", "networkerror", "network request failed", "load failed", "fetch failed", "econnreset", "econnrefused", "enotfound", "socket hang up"])) return "network";
  if (matches(message, ["certificate", "ssl", "unable to verify", "issuer certificate"])) return "ssl";
  if (matches(message, ["invalid login", "invalid credentials", "authentication failed", "login failed", "535 5.7.1", "username and password"])) return "credentials";
  if (matches(message, ["timeout", "timed out", "deadline exceeded", "aborterror", "this operation was aborted"])) return "timeout";
  if (matches(message, ["jwt expired", "session has expired", "auth session missing", "401", "unauthorized", "not authenticated", "session a expir", "session has expired"])) return "session";
  if (matches(message, ["403", "forbidden", "access denied", "not allowed", "non autoris"])) return "forbidden";
  if (matches(message, ["404", "not found", "introuvable"])) return "not_found";
  if (matches(message, ["409", "already exists", "duplicate", "conflit"])) return "conflict";
  if (matches(message, ["400", "422", "unprocessable", "bad request", "missing ", "invalid", "incorrect", "incomplète", "incomplete"])) return "invalid";
  if (matches(message, ["access_denied", "user_denied", "consent denied", "connexion a été annulée", "connexion a ete annulee"])) return "cancelled";
  if (matches(message, ["expired link", "expired access", "accès a expiré", "acces a expire", "jeton expiré", "jeton expire"])) return "expired";
  if (matches(message, ["500", "502", "503", "504", "server error", "internal server error", "service unavailable", "temporairement indisponible", "temporanément indisponible", "momentanément indisponible"])) return "service_unavailable";
  if (matches(message, ["l'action demandée n'a pas pu être finalisée", "l’action demandée n’a pas pu être finalisée", "action requested could not be completed"])) return "action_failed";
  if (looksTechnical(raw) || looksLikeEnglishErrorMessage(raw)) return "generic";
  return null;
}

export async function getSimpleFrenchApiError(res: Response, fallback?: string): Promise<string> {
  return getLocalizedApiError(res, "fr", fallback);
}

export function fallbackForStatus(status?: number, fallback?: string): string {
  if (fallback) return safeFallback(fallback, "fr");
  if (status === 429) return "Quotas atteints, merci de réessayer dans quelques minutes.";
  if (status === 501) return "Cette action n'est pas encore disponible.";
  if (status === 401) return "Votre session a expiré. Merci de vous reconnecter.";
  if (status === 403) return "Vous n'avez pas l'autorisation pour effectuer cette action.";
  if (status === 404) return "L'information demandée est introuvable.";
  if (status && status >= 500) return "Le service est momentanément indisponible. Merci de réessayer dans quelques minutes.";
  return "Cette action n'a pas pu aboutir. Merci de réessayer.";
}

function normalizeRawMessage(input: unknown): string {
  return extractMessage(input, new Set(), 0);
}

function sanitizeSentence(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return "Cette action n'a pas pu aboutir. Merci de réessayer.";
  if (looksTechnical(trimmed)) return "Cette action n'a pas pu aboutir. Merci de réessayer.";
  const cleaned = trimmed
    .replace(/(^erreur\s*:?\s*)/i, "")
    .replace(/(^error\s*:?\s*)/i, "")
    .trim();
  const sentence = cleaned || "Cette action n'a pas pu aboutir. Merci de réessayer.";
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

function matches(message: string, needles: string[]) {
  return needles.some((needle) => /^\d{3}$/.test(needle)
    ? new RegExp(`^(?:http(?: status)?[ :_-]*)?${needle}(?:\\b|$)`, "i").test(message)
    : message.includes(needle));
}

function looksTechnical(raw: string) {
  if (/^[a-z\d]+(?:[_.:-][a-z\d]+)+$/i.test(raw)) return true;
  return raw.length > 800 || /(^http\s?\d+$)|(^[\s]*[\[{])|(^[a-z\d]+(?:[_.][a-z\d]+){2,}$)|(<!doctype|<html|<script|stack|trace|sql|sqlstate|postgres|postgrest|pgrst|supabase|graphql|prisma|drizzle|oauth|jwt|token|unexpected token|syntaxerror|typeerror|referenceerror|filereader|api[_ -]?key|authorization|bearer\s|client_secret|client_id|secret\s*[:=]|password\s*[:=]|node:|errno|\beconn|violates|constraint|relation .* does not exist|column .* does not exist|permission denied for table|invalid input syntax|unhandled rejection|\{.*\}|\[object object\]|https?:\/\/[^\s]*[?&](?:sig|signature|key|credential|x-amz-|x-goog-)|\bat \S+.*:\d+:\d+|[A-Z]:\\|\/var\/|\/home\/)/i.test(raw);
}

function safeFallback(fallback: string | undefined, language: AppLanguageCode): string {
  if (!fallback?.trim() || looksTechnical(fallback)) return LOCALIZED_ERROR_COPY[language].generic;
  if (language !== "fr" && looksLikeFrenchMessage(fallback)) {
    const key = (Object.keys(LOCALIZED_ERROR_COPY.fr) as UserFacingErrorKey[]).find(key => LOCALIZED_ERROR_COPY.fr[key] === fallback.trim());
    return key ? LOCALIZED_ERROR_COPY[language][key] : LOCALIZED_ERROR_COPY[language].generic;
  }
  return fallback.trim();
}

function extractMessage(input: unknown, visited: Set<unknown>, depth: number): string {
  if (typeof input === "string") return input.trim();
  if (!input || typeof input !== "object" || depth > 3 || visited.has(input)) return "";
  visited.add(input);
  const record = input as Record<string, unknown>;
  for (const field of ["user_message", "userMessage", "message", "error", "statusText"]) {
    const message = extractMessage(record[field], visited, depth + 1);
    if (message) return message;
  }
  return "";
}

function errorWithResponseStatus(input: unknown, status: number): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? { ...(input as Record<string, unknown>), status }
    : { message: typeof input === "string" ? input : "", status };
}

function looksLikeFrenchMessage(raw: string): boolean {
  return /(?:^|[^\p{L}])(?:votre|vous|veuillez|merci|réessayez|reessayez|réessayer|reessayer|renseignez|connexion|chargement|enregistrement|enregistrer|fichier|compte|données|donnees|crédits|erreur|échec|echec|cet|cette|aucun|paiement|facturation|abonnement|charger|déconnecter|deconnecter|pour|doit|doivent|être|avec|au moins|pas pu|ajoutez|saisissez|sélectionnez|taille|valeur|titre|texte|mot de passe|déjà|en cours|autorisation|impossible|vérifiez|incorrect)(?=$|[^\p{L}])/iu.test(raw);
}

/** Codes/statuses are classification inputs only. They are never UI copy. */
function resolveExplicitErrorCodeKey(input: unknown): UserFacingErrorKey | null {
  const restriction = classifyMetaPublicationRestriction(input);
  if (restriction) return restriction.code;
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const nested = record.error && typeof record.error === "object" ? record.error as Record<string, unknown> : {};
  const code = record.error_code || record.code || record.errorCode || nested.error_code || nested.code || nested.errorCode
    || (typeof input === "string" && /^[a-z][a-z\d_.-]+$/i.test(input.trim()) ? input.trim() : "");
  // Isolate machine context from any reused public copy or provider sentence.
  // HTTP-only field validation and channel reconnect heuristics retain their
  // existing paths when no explicit known code is present.
  return typeof code === "string" && code ? resolveStructuredErrorKey({ code, channel: record.channel ?? nested.channel }) : null;
}

function resolveStructuredErrorKey(input: unknown, preserveReadableMessage = true): UserFacingErrorKey | null {
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const nested = record.error && typeof record.error === "object" ? record.error as Record<string, unknown> : {};
  const codeValue = record.error_code || record.code || nested.code || (typeof input === "string" && /^[a-z][a-z\d_.-]+$/i.test(input.trim()) ? input.trim() : "");
  const code = typeof codeValue === "string" ? codeValue.toLowerCase() : "";
  const original = normalizeRawMessage(input);
  const raw = original.toLowerCase();
  const signal = `${code} ${raw}`;
  if (code === "publication_edit_version_already_attempted") return "publication_edit_result_unknown";
  if (code === "facebook_page_rate_limited" || code === "instagram_facebook_session_invalid") return code;
  // Several providers share this code. Without a channel, only match the exact
  // public copy. A saved edit receipt can instead carry the no-retry warning.
  if (code === "provider_status_unknown") {
    const channel = record.channel ?? nested.channel;
    if (channel === "dailymotion") return "dailymotion_provider_status_unknown";
    if (channel === "snapchat") return "snapchat_provider_status_unknown";
  }
  const inrSendKey = INRSEND_ERROR_KEYS.find(key => key === code || key === raw || LOCALIZED_ERROR_COPY.fr[key] === original);
  if (inrSendKey) return inrSendKey;
  for (const key of [code, raw]) {
    if ((key.startsWith("snapchat_") || key === "bubble_access_disabled") && Object.hasOwn(LOCALIZED_ERROR_COPY.fr, key)) {
      return key as UserFacingErrorKey;
    }
  }
  if (code === "scheduled_publication_duplicate") return "scheduled_publication_duplicate";
  if (/^(?:invalid_client|invalid_client_id|invalid_client_secret|oauth_config_missing|ai_gateway_auth)$/.test(code) || /client authentication failed|invalid[_ ]client(?:[_ ]secret|[_ ]id)?|missing .*(?:api[_ -]?key|client_secret|client_id)|configuration serveur incompl/.test(raw)) return "service_unavailable";
  if (code === "ai_media_result_unavailable" || /média enregistré n[’']est plus disponible|saved media is no longer available/.test(raw)) return "media_missing";
  if (/^(?:file_too_large|payload_too_large|entity_too_large)$/.test(code) || /(?:file|image|video|payload|entity) (?:is )?too large/.test(raw) || Number(record.status) === 413) return "file_too_large";
  if (/^(?:unsupported_media_type|unsupported_file_format|file_format_invalid)$/.test(code) || /unsupported (?:media type|file format|image format)|invalid mime type/.test(raw) || Number(record.status) === 415) return "file_format";
  if (/vid[ée]o (?:est )?obligatoire|video (?:is )?required/.test(raw)) return /vertical.*9:16|9:16.*vertical/.test(raw) ? "vertical_video_required" : "video_required";
  if (/\b(?:ai_media_quota_reached|insufficient_credits|credits_insufficient|credit_balance_insufficient)\b/.test(code) || /(?:not enough|insufficient) credits|cr[ée]dits? (?:disponibles? )?insuffisant|solde (?:de cr[ée]dits? )?insuffisant/.test(raw)) return "credits";
  if (/^(?:ai_quota_reached|quota_reached|plan_limit_reached|monthly_limit_reached)$/.test(code) || /quota (?:mensuel|de votre offre|de la p[ée]riode).*(?:atteint|[ée]puis[ée])/.test(raw)) return "period_limit";
  if (code === "email_not_confirmed" || raw.includes("email not confirmed")) return "email_unconfirmed";
  if (/quota.*unavailable|rate_limiter_unavailable|guard_unavailable|quota_invariant/.test(signal)) return "service_unavailable";
  if (/^(?:rate_limit_burst|booster_generation_burst_limit|ai_gateway_rate_limit|over_request_rate_limit|over_email_send_rate_limit|resource_exhausted|too_many_requests)$/.test(code)) return "rate_limit";
  if (/^(?:invalid_credentials|invalid_login_credentials)$/.test(code)) return "credentials";
  if (/^(?:session_not_found|session_expired|refresh_token_not_found|bad_jwt|not_authenticated|unauthorized|unauthenticated)$/.test(code)) return "session";
  if (/^(?:forbidden|permission_denied|access_forbidden)$/.test(code)) return "forbidden";
  if (/^(?:not_found|resource_not_found)$/.test(code)) return "not_found";
  if (/^(?:bad gateway|internal server error|service unavailable)$/i.test(raw)) return "service_unavailable";
  if (/^(?:gateway timeout|request timeout)$/i.test(raw)) return "timeout";
  if (/^(?:access_denied|user_denied|consent_denied)$/.test(code)) return "cancelled";
  if (/^(?:otp_expired|flow_state_expired|link_expired)$/.test(code)) return "expired";
  if (isFacebookAuthorizationLikeMessage(input)) return "facebook_reconnect";
  if (isInstagramAuthorizationLikeMessage(input)) return "instagram_reconnect";
  if (isLinkedInAuthorizationLikeMessage(input)) return "linkedin_reconnect";
  if (isGoogleBusinessAuthorizationLikeMessage(input)) return "google_business_reconnect";
  const status = Number(record.status);
  // Keep a readable application validation sentence rather than replacing its
  // useful field names/limits with an HTTP summary. Unsafe text stays private.
  if (preserveReadableMessage && raw && looksLikeFrenchMessage(raw) && !looksTechnical(raw) && !looksLikeEnglishErrorMessage(raw)) return null;
  if (status === 401) return "session";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limit";
  if (status === 501) return "not_available";
  if (status === 408 || status === 504) return "timeout";
  if (status >= 500 && status <= 599) return "service_unavailable";
  if (status === 400 || status === 422) return "invalid";
  return null;
}
