import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { createSupabaseServer } from "@/lib/supabaseServer";
import { getVisioTeamActor } from "@/lib/visioTeamAccess";

import TeamAgendaClient from "./TeamAgendaClient";
import styles from "./teamAgenda.module.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function TeamAgendaPage() {
  const supabase = await createSupabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login?next=%2Fequipe%2Fagenda");

  const actor = await getVisioTeamActor();
  if (!actor) {
    const [locale, t] = await Promise.all([getLocale(), getTranslations("agenda")]);
    return (
      <main className={styles.deniedPage} lang={locale}>
        <section className={styles.deniedCard}>
          <span>🔒</span>
          <h1>{t("team_denied")}</h1>
          <p>{t("team_access")}</p>
          <a href="/dashboard">{t("team_dashboard")}</a>
        </section>
      </main>
    );
  }

  return <TeamAgendaClient initialViewer={actor} />;
}
