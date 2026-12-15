-- 一起記帳：多人同步資料表
-- 在 Supabase SQL Editor 執行一次即可。
--
-- 權限模型（簡單版）：知道 6 碼專案代碼的人，可以讀取和更新該專案。
-- 適合朋友小團體使用；不要把專案代碼公開，也不要存放敏感資料。

create table if not exists public.expense_projects (
  code text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.expense_projects enable row level security;

drop policy if exists "anyone can read expense projects" on public.expense_projects;
create policy "anyone can read expense projects"
  on public.expense_projects
  for select
  to anon, authenticated
  using (true);

drop policy if exists "anyone can create expense projects" on public.expense_projects;
create policy "anyone can create expense projects"
  on public.expense_projects
  for insert
  to anon, authenticated
  with check (true);

drop policy if exists "anyone can update expense projects" on public.expense_projects;
create policy "anyone can update expense projects"
  on public.expense_projects
  for update
  to anon, authenticated
  using (true)
  with check (true);
