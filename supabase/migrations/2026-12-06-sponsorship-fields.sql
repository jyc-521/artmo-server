-- 협찬 신청 추가 항목(2026-12-06). Supabase SQL Editor에서 한 번 실행한다. 여러 번 실행해도 결과가 같다.
-- 같은 내용이 supabase/schema.sql에도 들어 있다.
begin;
alter table public.sponsorships add column if not exists email text not null default '' check (length(email) <= 254);
alter table public.sponsorships add column if not exists portfolio_url text not null default ''
  check (portfolio_url = '' or (portfolio_url like 'https://%' and length(portfolio_url) <= 1000));
alter table public.sponsorships add column if not exists artist_bio text not null default '' check (length(artist_bio) <= 500);
alter table public.sponsorships add column if not exists year text not null default '' check (length(year) <= 20);
alter table public.sponsorships add column if not exists medium text not null default '' check (length(medium) <= 100);
alter table public.sponsorships add column if not exists size text not null default '' check (length(size) <= 100);
alter table public.sponsorships add column if not exists emotion_tags text[] not null default '{}' check (cardinality(emotion_tags) <= 3);

-- 승인하면 작가가 고른 감정 태그·연도·재료도 작품으로 옮긴다(추천 후보에 바로 잡히도록).
create or replace function public.approve_artmo_sponsorship(p_sponsorship_id bigint, p_reviewer_id uuid)
returns setof public.artworks language plpgsql security invoker set search_path='' as $$
declare target public.sponsorships;
begin
  if not exists (select 1 from public.profiles where id = p_reviewer_id and is_active and user_type = 'admin') then
    raise exception 'REVIEWER_NOT_ADMIN' using errcode = '42501';
  end if;
  select * into target from public.sponsorships where id = p_sponsorship_id for update;
  if not found then raise exception 'SPONSORSHIP_NOT_FOUND'; end if;
  if target.status = 'approved' then
    return query select * from public.artworks where source_sponsorship_id = p_sponsorship_id;
    if not found then raise exception 'SPONSORSHIP_NOT_PENDING'; end if;
    return;
  end if;
  if target.status <> 'pending' then raise exception 'SPONSORSHIP_NOT_PENDING'; end if;
  return query insert into public.artworks(source, source_id, title, artist, year, medium, image_url, emotion_tags, description, is_public_domain, source_sponsorship_id)
    values ('sponsor', target.id::text, target.title, target.artist_name, target.year, target.medium, target.image_url, target.emotion_tags,
      target.description, false, target.id)
    returning *;
  update public.sponsorships set status = 'approved', reviewed_by = p_reviewer_id, reviewed_at = now() where id = p_sponsorship_id;
end $$;
revoke all on function public.approve_artmo_sponsorship(bigint, uuid) from public, anon, authenticated;
grant execute on function public.approve_artmo_sponsorship(bigint, uuid) to service_role;
notify pgrst, 'reload schema';
commit;
