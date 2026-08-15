drop policy if exists "Users can view their projects" on public.projects;
drop policy if exists "Users can create projects" on public.projects;
drop policy if exists "Project owners can update their projects" on public.projects;

drop policy if exists "Users can view their own membership" on public.project_members;
drop policy if exists "Users can view members of their projects" on public.project_members;
drop policy if exists "Project owners can manage members" on public.project_members;
drop policy if exists "Users can join projects" on public.project_members;

-- Projects Policies
create policy "Users can view projects" on public.projects for select using (
  id in (select project_id from public.project_members where user_id = auth.uid())
);
create policy "Users can insert projects" on public.projects for insert with check (auth.role() = 'authenticated');
create policy "Users can update projects" on public.projects for update using (
  id in (select project_id from public.project_members where user_id = auth.uid())
);

-- Project Members Policies (Simplified to prevent recursion)
create policy "Users can view members" on public.project_members for select using (auth.role() = 'authenticated');
create policy "Users can insert members" on public.project_members for insert with check (auth.role() = 'authenticated');
create policy "Users can update members" on public.project_members for update using (user_id = auth.uid());
create policy "Users can delete members" on public.project_members for delete using (user_id = auth.uid());
