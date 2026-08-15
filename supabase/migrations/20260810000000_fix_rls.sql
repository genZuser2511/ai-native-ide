-- Allow authenticated users to create projects
create policy "Users can create projects"
on public.projects for insert
with check ( auth.role() = 'authenticated' );

-- Allow authenticated users to insert themselves into project_members
create policy "Users can join projects"
on public.project_members for insert
with check ( auth.uid() = user_id );
