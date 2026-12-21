type Terms = {
  stages: [string, string, string, string, string];
  retry: string;
  draft: string;
  estimate: string;
  noGain: string;
  failed: string;
  use: string;
  current: string;
  preserved: string;
};

const copy: Record<string, Terms> = {
  fr: {
    stages: ["Lecture de la page", "Analyse SEO", "Rédaction par l’IA", "Vérification du gain", "Préparation de l’aperçu"],
    retry: "L’IA essaie une autre formulation", draft: "Description proposée", estimate: "Note estimée avant publication",
    noGain: "Page inchangée", failed: "Optimisation interrompue", use: "Revoir la description", current: "Note actuelle",
    preserved: "WordPress reste inchangé jusqu’à votre validation.",
  },
  en: {
    stages: ["Reading the page", "SEO analysis", "AI writing", "Checking the improvement", "Preparing the preview"],
    retry: "AI is trying a different wording", draft: "Suggested description", estimate: "Estimated score before publishing",
    noGain: "Page unchanged", failed: "Optimization interrupted", use: "Review description", current: "Current score",
    preserved: "WordPress stays unchanged until you approve.",
  },
  es: {
    stages: ["Lectura de la página", "Análisis SEO", "Redacción con IA", "Verificación de la mejora", "Preparación de la vista previa"],
    retry: "La IA prueba otra redacción", draft: "Descripción propuesta", estimate: "Puntuación estimada antes de publicar",
    noGain: "Página sin cambios", failed: "Optimización interrumpida", use: "Revisar descripción", current: "Puntuación actual",
    preserved: "WordPress no cambia hasta que lo apruebes.",
  },
  de: {
    stages: ["Seite lesen", "SEO-Analyse", "KI-Text erstellen", "Verbesserung prüfen", "Vorschau vorbereiten"],
    retry: "Die KI versucht eine andere Formulierung", draft: "Vorgeschlagene Beschreibung", estimate: "Geschätzter Wert vor Veröffentlichung",
    noGain: "Seite unverändert", failed: "Optimierung unterbrochen", use: "Beschreibung prüfen", current: "Aktueller Wert",
    preserved: "WordPress bleibt bis zu Ihrer Bestätigung unverändert.",
  },
  it: {
    stages: ["Lettura della pagina", "Analisi SEO", "Scrittura con IA", "Verifica del miglioramento", "Preparazione dell’anteprima"],
    retry: "L’IA prova un’altra formulazione", draft: "Descrizione proposta", estimate: "Punteggio stimato prima di pubblicare",
    noGain: "Pagina invariata", failed: "Ottimizzazione interrotta", use: "Rivedi descrizione", current: "Punteggio attuale",
    preserved: "WordPress rimane invariato fino alla conferma.",
  },
  nl: {
    stages: ["Pagina lezen", "SEO-analyse", "AI schrijft", "Verbetering controleren", "Voorbeeld maken"],
    retry: "AI probeert een andere formulering", draft: "Voorgestelde beschrijving", estimate: "Geschatte score vóór publicatie",
    noGain: "Pagina ongewijzigd", failed: "Optimalisatie onderbroken", use: "Beschrijving bekijken", current: "Huidige score",
    preserved: "WordPress blijft ongewijzigd tot je bevestigt.",
  },
  pt: {
    stages: ["Leitura da página", "Análise SEO", "Redação com IA", "Verificação da melhoria", "Preparação da pré-visualização"],
    retry: "A IA está a testar outra formulação", draft: "Descrição sugerida", estimate: "Pontuação estimada antes de publicar",
    noGain: "Página sem alterações", failed: "Otimização interrompida", use: "Rever descrição", current: "Pontuação atual",
    preserved: "O WordPress só será alterado após a sua confirmação.",
  },
  tr: {
    stages: ["Sayfa okunuyor", "SEO analizi", "Yapay zekâ yazıyor", "İyileşme kontrol ediliyor", "Önizleme hazırlanıyor"],
    retry: "Yapay zekâ başka bir ifade deniyor", draft: "Önerilen açıklama", estimate: "Yayın öncesi tahmini puan",
    noGain: "Sayfa değişmedi", failed: "Optimizasyon kesintiye uğradı", use: "Açıklamayı incele", current: "Mevcut puan",
    preserved: "Onayınıza kadar WordPress değişmeden kalır.",
  },
  zh: {
    stages: ["读取页面", "SEO 分析", "AI 撰写", "验证提升效果", "准备预览"],
    retry: "AI 正在尝试另一种表述", draft: "建议描述", estimate: "发布前预计得分",
    noGain: "页面未更改", failed: "优化中断", use: "查看描述", current: "当前得分",
    preserved: "确认前不会修改 WordPress。",
  },
  th: {
    stages: ["อ่านหน้าเว็บ", "วิเคราะห์ SEO", "AI กำลังเขียน", "ตรวจสอบผลลัพธ์", "เตรียมตัวอย่าง"],
    retry: "AI กำลังลองใช้ถ้อยคำอื่น", draft: "คำอธิบายที่แนะนำ", estimate: "คะแนนโดยประมาณก่อนเผยแพร่",
    noGain: "หน้าเว็บไม่มีการเปลี่ยนแปลง", failed: "การปรับปรุงหยุดชะงัก", use: "ตรวจสอบคำอธิบาย", current: "คะแนนปัจจุบัน",
    preserved: "WordPress จะไม่เปลี่ยนแปลงจนกว่าคุณจะยืนยัน",
  },
};

export function wordPressSeoOptimizationCopy(locale: string) {
  return copy[locale.split("-")[0]] ?? copy.en;
}
