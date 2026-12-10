-- Execute no SQL Editor antes de ativar o painel.
create table if not exists public.haikai_admin_attempts (
  bucket text primary key,
  attempts integer not null default 0,
  expires_at timestamptz not null
);
alter table public.haikai_admin_attempts enable row level security;
revoke all on public.haikai_admin_attempts from anon, authenticated;
create or replace function public.haikai_login_attempt(p_bucket text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
 insert into public.haikai_admin_attempts(bucket,attempts,expires_at)
 values(p_bucket,1,now()+interval '15 minutes')
 on conflict(bucket) do update set
 attempts=case when haikai_admin_attempts.expires_at<=now() then 1 else haikai_admin_attempts.attempts+1 end,
 expires_at=case when haikai_admin_attempts.expires_at<=now() then now()+interval '15 minutes' else haikai_admin_attempts.expires_at end
 returning attempts into n;
 return n<=8;
end; $$;
revoke all on function public.haikai_login_attempt(text) from public, anon, authenticated;
grant execute on function public.haikai_login_attempt(text) to service_role;
create or replace function public.haikai_move(p_id uuid,p_direction text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.haikai_curadoria%rowtype; b public.haikai_curadoria%rowtype;
begin
 perform pg_advisory_xact_lock(782314);
 select * into a from public.haikai_curadoria where id=p_id and status='approved' for update;
 if not found then return false; end if;
 if p_direction='up' then
 select * into b from public.haikai_curadoria where status='approved' and queue_position<a.queue_position order by queue_position desc limit 1 for update;
 elsif p_direction='down' then
 select * into b from public.haikai_curadoria where status='approved' and queue_position>a.queue_position order by queue_position asc limit 1 for update;
 else return false; end if;
 if not found then return false; end if;
 update public.haikai_curadoria set queue_position=case when id=a.id then b.queue_position else a.queue_position end where id in(a.id,b.id);
 return true;
end; $$;
revoke all on function public.haikai_move(uuid,text) from public, anon, authenticated;
grant execute on function public.haikai_move(uuid,text) to service_role;
