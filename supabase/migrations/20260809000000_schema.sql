-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- 1. Projects Table
create table public.projects (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 2. Project Members Table
create table public.project_members (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  user_id uuid references auth.users(id) on delete cascade not null,
  role text not null default 'member',
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(project_id, user_id)
);

-- 3. Files Table
create table public.files (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  path text not null,
  content text default '',
  version integer default 1 not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(project_id, path)
);

-- 4. Activities Table (UI Log)
create table public.activities (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  user_id uuid references auth.users(id) on delete cascade,
  action_description text not null,
  timestamp timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Enable Row Level Security (RLS)
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.files enable row level security;
alter table public.activities enable row level security;

-- RLS Policies

-- Projects: Only members can read/update their projects
create policy "Users can view their projects"
on public.projects for select
using (
  exists (
    select 1 from public.project_members
    where project_id = projects.id and user_id = auth.uid()
  )
);

-- Project Members: Users can see members of projects they belong to
create policy "Users can view members of their projects"
on public.project_members for select
using (
  exists (
    select 1 from public.project_members pm
    where pm.project_id = project_members.project_id and pm.user_id = auth.uid()
  )
);

-- Files: Only members can do CRUD on files
create policy "Users can select files of their projects"
on public.files for select
using (
  exists (
    select 1 from public.project_members
    where project_id = files.project_id and user_id = auth.uid()
  )
);

create policy "Users can insert files to their projects"
on public.files for insert
with check (
  exists (
    select 1 from public.project_members
    where project_id = files.project_id and user_id = auth.uid()
  )
);

create policy "Users can update files of their projects"
on public.files for update
using (
  exists (
    select 1 from public.project_members
    where project_id = files.project_id and user_id = auth.uid()
  )
);

create policy "Users can delete files of their projects"
on public.files for delete
using (
  exists (
    select 1 from public.project_members
    where project_id = files.project_id and user_id = auth.uid()
  )
);

-- Activities: Only members can read/insert activities
create policy "Users can select activities of their projects"
on public.activities for select
using (
  exists (
    select 1 from public.project_members
    where project_id = activities.project_id and user_id = auth.uid()
  )
);

create policy "Users can insert activities to their projects"
on public.activities for insert
with check (
  exists (
    select 1 from public.project_members
    where project_id = activities.project_id and user_id = auth.uid()
  )
);

-- Realtime Configuration
-- Publish changes for files and activities
alter publication supabase_realtime add table files;
alter publication supabase_realtime add table activities;

-- Note: Ensure that in the Supabase Dashboard, you manually add users to auth.users,
-- then manually insert a project and a project_member row for those users so they can access it,
-- or implement a signup flow with triggers.
