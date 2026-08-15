drop policy if exists "Users can view members of their projects" on public.project_members;

create policy "Users can view their own membership"
on public.project_members for select
using ( auth.uid() = user_id );
