-- Include the private, speech-bearing HeyGen preparation in the existing
-- temporary object inventory. Age, scope, batch limit and permissions remain unchanged.
begin;
create or replace function public.list_expired_ai_media_composition_objects_v2(p_batch_size integer default 100)
returns table(storage_bucket text,storage_path text) language sql stable security definer set search_path='' as $$
  select o.bucket_id::text,o.name::text from storage.objects o
    where o.bucket_id in ('inrcy-pro-media','inrcy-ai-composition') and o.created_at<now()-interval '25 hours'
      and o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/_composition-recovery/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(manifest[.]json|heygen-preparation[.]json|clip-[01][.]mp4|overlay-[01][.]png|narration[.](wav|mp3|ogg|aac)|soundtrack[.]wav)$'
    order by o.created_at,o.id limit least(100,greatest(1,coalesce(p_batch_size,100)));
$$;
commit;
