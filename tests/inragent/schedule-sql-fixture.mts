import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

export const ACCOUNT = "11111111-1111-4111-8111-111111111111";
export const ACTION = "22222222-2222-4222-8222-222222222222";
export const JOB = "33333333-3333-4333-8333-333333333333";
export const EARLIER = "2099-12-18T08:00:00.000Z";
export const LATER = "2099-12-20T14:00:00.000Z";
export const VERSION = "2026-01-01T00:00:00.000Z";
// The fixture exposes arbitrary PostgreSQL JSON rows for assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export async function scheduleSqlFixture() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.inr_agent_actions(id uuid primary key,user_id uuid,automation_key text default 'publish',action_type text default 'publication',target_tool text default 'booster',
      status text,scheduled_for timestamptz,updated_at timestamptz,completed_at timestamptz,validated_at timestamptz,refused_at timestamptz,
      payload jsonb default '{}',metadata jsonb default '{}',target_channels text[] default array['facebook'],preview_text text,image_assets jsonb default '[]',
      validation_required boolean default true,execution_policy text default 'manual_validation',last_error text);
    create table public.inr_agent_scheduled_actions(id uuid primary key,user_id uuid,automation_key text default 'publish',action_type text default 'publication',target_tool text default 'booster',source text default 'manual',
      title text,summary text,status text,scheduled_at timestamptz,updated_at timestamptz,executed_at timestamptz,attempt_count integer default 0,
      payload jsonb default '{}',channels text[] default array['facebook'],timezone text default 'Europe/Paris',last_error text);`);
  await db.exec(await readFile(new URL("../../supabase/migrations/20261130232306_atomic_agent_publication_schedule_revision.sql", import.meta.url), "utf8"));
  async function seed(options: { status?: string; date?: string; childDate?: string; payload?: Row; child?: boolean } = {}) {
    await db.exec("truncate public.inr_agent_scheduled_actions,public.inr_agent_actions");
    await db.query(`insert into public.inr_agent_actions(id,user_id,status,scheduled_for,updated_at,payload,validated_at) values($1,$2,$3,$4,$5,$6,$7)`,
      [ACTION,ACCOUNT,options.status || "scheduled",options.date || EARLIER,VERSION,
        JSON.stringify(options.payload || { idea: "Image A", selectedChannels: ["facebook"], editorialPlan: {}, scheduledExecution: { scheduledActionIds: [JOB] } }),
        options.status === "pending_validation" ? null : VERSION]);
    if (options.child !== false) await db.query(`insert into public.inr_agent_scheduled_actions(id,user_id,status,scheduled_at,updated_at,payload) values($1,$2,'scheduled',$3,$4,$5)`,
      [JOB,ACCOUNT,options.childDate || options.date || EARLIER,VERSION,JSON.stringify({ sourceActionId: ACTION, publishPayload: { inrAgentActionId: ACTION, image: "Image A" } })]);
  }
  async function row(table = "inr_agent_actions", id = ACTION) { return (await db.query<Row>(`select * from public.${table} where id=$1`, [id])).rows[0]; }
  async function call(name: string, values: unknown[]) {
    const placeholders = values.map((_value,index) => `$${index+1}`).join(",");
    return (await db.query<{ result: Row }>(`select public.${name}(${placeholders}) as result`, values)).rows[0].result;
  }
  return { db,seed,row,call };
}
