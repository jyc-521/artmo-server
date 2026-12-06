-- 회원 탈퇴(진짜 삭제) 준비(2026-12-06). Supabase SQL Editor에서 한 번 실행한다. 여러 번 실행해도 결과가 같다.
-- 같은 내용이 supabase/schema.sql에도 들어 있다.
begin;
-- 회원 탈퇴(2026-12-06): 계정을 지워도 승인된 협찬 작품은 갤러리에 남도록 신청자·심사자 연결만 끊는다.
alter table public.sponsorships alter column user_id drop not null;
alter table public.sponsorships drop constraint if exists sponsorships_user_id_fkey;
alter table public.sponsorships add constraint sponsorships_user_id_fkey foreign key (user_id) references public.profiles(id) on delete set null;
alter table public.sponsorships drop constraint if exists sponsorships_reviewed_by_fkey;
alter table public.sponsorships add constraint sponsorships_reviewed_by_fkey foreign key (reviewed_by) references public.profiles(id) on delete set null;
-- 회원 탈퇴 준비: 마지막 관리자는 막고(409), 승인 전 협찬 신청은 지우고, 승인된 신청의 연락처는 비운다.
-- 계정 삭제는 Express가 Auth 관리 API로 한다(프로필·추천 기록·저장·문의는 cascade로 함께 지워진다).
create or replace function public.prepare_artmo_withdrawal(p_user_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare target public.profiles;
begin
  lock table public.profiles in share row exclusive mode;
  select * into target from public.profiles where id = p_user_id;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if target.is_active and target.user_type = 'admin'
     and (select count(*) from public.profiles where user_type = 'admin' and is_active) <= 1 then
    raise exception 'LAST_ADMIN';
  end if;
  delete from public.sponsorships where user_id = p_user_id and status <> 'approved';
  update public.sponsorships set email = '', portfolio_url = '' where user_id = p_user_id;
end $$;

revoke all on function public.prepare_artmo_withdrawal(uuid) from public, anon, authenticated;
grant execute on function public.prepare_artmo_withdrawal(uuid) to service_role;
notify pgrst, 'reload schema';
commit;
