-- 一起記帳：多人同步資料表
-- 在 Supabase SQL Editor 執行一次即可。
--
-- 權限模型（簡單版）：資料表本身不開放給 anon / authenticated，
-- 只能透過「必須帶專案代碼」的兩個函式存取單一專案。
-- 知道 6 碼專案代碼的人可以查看和更新該專案；
-- 只有 publishable key 的人無法列出或改寫所有專案。
-- 適合朋友小團體使用；不要把專案代碼公開，也不要存放敏感資料。

create table if not exists public.expense_projects (
  code text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.expense_projects enable row level security;

-- 不建立任何公開 policy，並收回資料表的直接存取權限
revoke all on table public.expense_projects from anon, authenticated;

create or replace function public.get_expense_project(p_code text)
returns table (data jsonb, updated_at timestamptz)
language sql
security definer
set search_path = public
as $$
  select ep.data, ep.updated_at
  from public.expense_projects ep
  where ep.code = upper(trim(p_code));
$$;

create or replace function public.upsert_expense_project(
  p_code text,
  p_data jsonb,
  p_updated_at timestamptz
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.expense_projects (code, data, updated_at)
  values (upper(trim(p_code)), p_data, p_updated_at)
  on conflict (code) do update
    set data = excluded.data,
        updated_at = excluded.updated_at
    where public.expense_projects.updated_at < excluded.updated_at;
$$;

revoke all on function public.get_expense_project(text) from public;
revoke all on function public.upsert_expense_project(text, jsonb, timestamptz) from public;
grant execute on function public.get_expense_project(text) to anon, authenticated;
grant execute on function public.upsert_expense_project(text, jsonb, timestamptz) to anon, authenticated;
