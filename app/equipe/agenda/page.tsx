import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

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
    const locale = await getLocale();
    const copy = locale === "tr-TR"
      ? {
          lang: "tr",
          title: "Ekip erişimi gerekiyor",
          detail: "Bu arayüzü yalnızca Jimmy, Océane ve Apolline kullanabilir.",
          back: "Kontrol paneline dön",
        }
      : {
          lang: "fr",
          title: "Accès équipe requis",
          detail: "Cette interface est réservée à Jimmy, Océane et Apolline.",
          back: "Retour au tableau de bord",
        };
    return (
      <main className={styles.deniedPage} lang={copy.lang}>
        <section className={styles.deniedCard}>
          <span>🔒</span>
          <h1>{copy.title}</h1>
          <p>{copy.detail}</p>
          <a href="/dashboard">{copy.back}</a>
        </section>
      </main>
    );
  }

  return <TeamAgendaClient initialViewer={actor} />;
}
