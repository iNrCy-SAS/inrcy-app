import { evaluateCommonPoolHealth, type PoolHealthFinding, type PoolHealthIncident, type PoolHealthOptions, type PoolHealthSnapshot, type PoolHealthSeverity } from "./commonPoolHealthPolicy.ts";

export type PoolIncidentObservation = { id: string; episode: number; state: "open" | "resolved"; severity: PoolHealthSeverity; transition: "opened" | "escalated" | "resolved" | "unchanged" };
export type PoolHealthNotification = {
  user_id: string; category: "action"; kind: "admin_hosting_health"; title: string; body: string;
  cta_label: string; cta_url: "/dashboard/admin/hosting"; dedupe_key: string; meta: Record<string, unknown>;
};
export type PoolHealthMonitorDependencies = {
  readSnapshot(): Promise<PoolHealthSnapshot>;
  readIncidents(): Promise<PoolHealthIncident[]>;
  observe(finding: PoolHealthFinding): Promise<PoolIncidentObservation | null>;
  adminRecipientIds(): Promise<string[]>;
  insertNotification(notification: PoolHealthNotification): Promise<{ inserted: boolean }>;
  heartbeat(): Promise<void>;
};
export type PoolHealthMonitorResult = { status: "completed" | "degraded" | "unavailable"; activeIncidents: number; notifications: number };
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

/** Roles come from the server profiles table and the server admin allowlist only. */
export function poolHealthAdminRecipientIds(profileRows: readonly { user_id?: unknown; role?: unknown }[], serverAllowlist: readonly string[]): string[] {
  return [...new Set([...serverAllowlist, ...profileRows.filter(r => r.role === "admin").map(r => r.user_id)].filter((id): id is string => typeof id === "string" && UUID.test(id)))];
}

const TEXT: Record<PoolHealthFinding["code"], [string, string]> = {
  ssl_inventory_stalled: ["Contrôles TLS en attente prolongée", "Des réserves physiques attendent uniquement une observation TLS récente. Les demandes sont conservées ; vérifier la cadence du collecteur sans reconstruire ce stock ni le déclarer prêt."],
  ssl_budget_unmeasured: ["Solde SSL fournisseur non mesuré", "Le compteur local borne nos tentatives. Il ne prouve pas le solde de l'autorité de certification et son absence ne bloque pas, seule, les créations."],
  ssl_monitoring_unknown: ["Certificats techniques à vérifier", "Des observations TLS sont absentes, périmées ou non éligibles. Ces réserves ne doivent pas compter comme prêtes avant un contrôle valide."],
  ssl_issuance_blocked: ["Émission SSL reportée", "Le domaine technique commun doit respecter un délai fournisseur ou sa limite locale de tentatives. Conserver les demandes et reprendre après l'échéance, sans contourner le délai par un autre WCD."],
  ssl_attention: ["Résultat d'émission SSL à rapprocher", "Une émission au résultat incertain nécessite la lecture de sa tâche ou du certificat sous la même intention. Ne pas relancer ce POST aveuglément."],
  ssl_expiring: ["Expiration SSL à anticiper", "Un certificat technique approche de son échéance. Vérifier le renouvellement et conserver une observation TLS récente."],
  ssl_unavailable: ["TLS technique non disponible", "Une observation récente indique un certificat expiré ou une connexion TLS non vérifiée. Le site doit être exclu du stock prêt jusqu'au rétablissement confirmé."],
  resource_degraded: ["Ressource dégradée", "La ressource répond avec un état dégradé. Vérifier les observations et les marges avant de poursuivre les opérations."],
  runtime_unconfigured: ["Mesures ou budgets à compléter", "Les limites et observations mémoire/connexions ou les réservations de politique ne sont pas complètes. Ne pas considérer la ressource comme saine."],
  runtime_stale: ["Mesures mémoire et connexions à renouveler", "L’observation runtime n’est plus confirmée récemment. Conserver les demandes en attente jusqu’à une mesure valide."],
  memory_pressure: ["Marge mémoire à vérifier", "L’usage mémoire observé atteint un seuil ou ne laisse plus la marge prévue pour les opérations. Les budgets sont des réservations de politique, pas une RAM mesurée par worker."],
  connections_pressure: ["Marge de connexions à vérifier", "Le nombre de connexions observé atteint un seuil ou ne laisse plus les réservations prévues. Vérifier le trafic et les opérations engagées."],
  worker_limit_exceeded: ["Plafond partagé d’opérations dépassé", "Le compte combiné des workers natifs et des réservations de publication dépasse le plafond effectif. Vérifier le coordinateur avant toute nouvelle écriture."],
  stock_low: ["Stock de sécurité insuffisant", "Le stock global prêt et libre est passé sous le seuil de sécurité configuré. Vérifier immédiatement le réapprovisionnement et les deux paires sans perdre les demandes enregistrées."],
  stock_target_low: ["Cible de stock à compléter", "Le seuil de sécurité est préservé mais la cible globale de réserves prêtes libres n’est pas encore atteinte. Vérifier la progression sans augmenter la concurrence au-delà des budgets."],
  capacity_low: ["Capacité à anticiper", "La marge disponible permet moins de nouveaux sites que la cible de réserve. Préparer l’extension de capacité avant saturation."],
  capacity_high: ["Capacité proche du seuil", "Le seuil de capacité est atteint sur cette ressource. Anticiper une extension ou utiliser la paire disponible."],
  observation_stale: ["Mesure de capacité à renouveler", "La capacité directe n’est plus confirmée par une mesure récente. Les quotas différés d’OVH ne suffisent pas à autoriser une création."],
  resource_unavailable: ["Ressource indisponible ou non vérifiée", "Cette ressource n’est pas utilisable en sécurité. Vérifier l’état de la paire et le secours disponible."],
  configuration_required: ["Chaîne de création à configurer", "Les ressources et leurs associations doivent être vérifiées avant d’activer la création automatique."],
  redundancy_unavailable: ["Secours de création réduit", "Moins de deux paires hébergement/WCD sont utilisables. Les projets doivent rester enregistrés et les demandes reprendre dès le retour d’une capacité vérifiée."],
  waiting_stalled: ["Création de site en attente", "Une demande enregistrée attend depuis trop longtemps. Vérifier le stock et la reprise automatique sans recréer de demande."],
  reconciliation_stalled: ["Préparation de site à vérifier", "Une préparation au résultat incertain doit être réconciliée avant toute nouvelle attribution."],
  refill_blocked: ["Réapprovisionnement à vérifier", "Une préparation est bloquée. Vérifier la cause et conserver les preuves avant de la relancer."],
  monitor_stale: ["Surveillance à vérifier", "La surveillance ne dispose pas d’une exécution récente confirmée."],
  publication_attention: ["Publication à vérifier", "Une publication ou une réservation d’écriture au résultat incertain nécessite une intervention ou une réconciliation. Conserver la demande et sa clé, sans recréer une publication ailleurs."],
  publication_stalled: ["Publication en attente prolongée", "La file de publication ne progresse pas dans le délai attendu. Vérifier la reprise automatique de la même demande."],
};

export function poolHealthNotification(finding: PoolHealthFinding, incident: PoolIncidentObservation, userId: string): PoolHealthNotification {
  const resolved = incident.state === "resolved";
  const [title, body] = TEXT[finding.code];
  return { user_id: userId, category: "action", kind: "admin_hosting_health", title: resolved ? `Rétabli : ${title}` : title,
    body: `${resolved ? "Le contrôle est revenu dans sa plage attendue." : body} Ressource : ${finding.resourceKey}.`,
    cta_label: "Vérifier les hébergements", cta_url: "/dashboard/admin/hosting",
    dedupe_key: `site-health:${incident.id}:${incident.episode}:${resolved ? "resolved" : incident.severity}`,
    meta: { source: "cron.wordpress-pool.health", incident_id: incident.id, incident_episode: incident.episode, incident_state: incident.state, severity: incident.severity, code: finding.code, resource_key: finding.resourceKey } };
}

/** Retry every persisted episode; notification uniqueness makes a crash after the RPC harmless. */
export async function runPoolHealthMonitorWith(dependencies: PoolHealthMonitorDependencies, options: PoolHealthOptions = {}): Promise<PoolHealthMonitorResult> {
  let snapshot: PoolHealthSnapshot, previous: PoolHealthIncident[], recipients: string[];
  try {
    [snapshot, previous, recipients] = await Promise.all([dependencies.readSnapshot(), dependencies.readIncidents(), dependencies.adminRecipientIds()]);
    recipients = [...new Set(recipients.filter(id => UUID.test(id)))];
  } catch { return { status: "unavailable", activeIncidents: 0, notifications: 0 }; }
  const report = evaluateCommonPoolHealth(snapshot, { ...options, previous, monitorRunning: true });
  const known = new Set(previous.map(i => i.key));
  const findings = report.findings.filter(f => f.active || known.has(f.key));
  let failed = recipients.length === 0, notifications = 0;
  for (const finding of findings) {
    let incident: PoolIncidentObservation | null;
    try { incident = await dependencies.observe(finding); } catch { failed = true; continue; }
    if (!incident) continue;
    for (const recipient of recipients) {
      try { if ((await dependencies.insertNotification(poolHealthNotification(finding, incident, recipient))).inserted) notifications++; }
      catch { failed = true; }
    }
  }
  if (!failed) { try { await dependencies.heartbeat(); } catch { failed = true; } }
  return { status: failed ? "degraded" : "completed", activeIncidents: report.findings.filter(f => f.active).length, notifications };
}
