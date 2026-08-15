-- Phase 4: Safety & Audit Tables

-- 1. Protected Paths
create table public.protected_paths (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  path_pattern text not null,
  access_level text not null check (access_level in ('NORMAL', 'REVIEW_REQUIRED', 'HUMAN_ONLY')),
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(project_id, path_pattern)
);

-- 2. Draft Files (For REVIEW_REQUIRED approvals)
create table public.draft_files (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  session_id uuid references public.agent_sessions(id) on delete cascade not null,
  path text not null,
  base_version integer not null,
  proposed_content text default '',
  status text not null check (status in ('pending', 'approved', 'rejected')) default 'pending',
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamp with time zone,
  review_comment text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 3. File History (Audit Trail & Rollbacks)
create table public.file_history (
  change_id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  file_id uuid references public.files(id) on delete cascade not null,
  session_id uuid references public.agent_sessions(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  before_version integer not null,
  after_version integer not null,
  previous_content text not null,
  new_content text not null,
  change_type text not null,
  reason text,
  timestamp timestamp with time zone default timezone('utc'::text, now()) not null,
  check (session_id is not null or user_id is not null)
);

-- 4. Checkpoints (Project Snapshots)
create table public.checkpoints (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  created_by uuid references auth.users(id) on delete set null,
  reason text not null,
  timestamp timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Enable RLS
alter table public.protected_paths enable row level security;
alter table public.draft_files enable row level security;
alter table public.file_history enable row level security;
alter table public.checkpoints enable row level security;

-- Policies for Protected Paths
create policy "Users can select protected_paths of their projects"
on public.protected_paths for select
using (exists (select 1 from public.project_members where project_id = protected_paths.project_id and user_id = auth.uid()));

create policy "Users can insert protected_paths to their projects"
on public.protected_paths for insert
with check (exists (select 1 from public.project_members where project_id = protected_paths.project_id and user_id = auth.uid()));

create policy "Users can update protected_paths of their projects"
on public.protected_paths for update
using (exists (select 1 from public.project_members where project_id = protected_paths.project_id and user_id = auth.uid()));

create policy "Users can delete protected_paths of their projects"
on public.protected_paths for delete
using (exists (select 1 from public.project_members where project_id = protected_paths.project_id and user_id = auth.uid()));

-- Policies for Draft Files
create policy "Users can select draft_files of their projects"
on public.draft_files for select
using (exists (select 1 from public.project_members where project_id = draft_files.project_id and user_id = auth.uid()));

create policy "Users can insert draft_files to their projects"
on public.draft_files for insert
with check (exists (select 1 from public.project_members where project_id = draft_files.project_id and user_id = auth.uid()));

create policy "Users can update draft_files of their projects"
on public.draft_files for update
using (exists (select 1 from public.project_members where project_id = draft_files.project_id and user_id = auth.uid()));

create policy "Users can delete draft_files of their projects"
on public.draft_files for delete
using (exists (select 1 from public.project_members where project_id = draft_files.project_id and user_id = auth.uid()));

-- Policies for File History
create policy "Users can select file_history of their projects"
on public.file_history for select
using (exists (select 1 from public.project_members where project_id = file_history.project_id and user_id = auth.uid()));

create policy "Users can insert file_history to their projects"
on public.file_history for insert
with check (exists (select 1 from public.project_members where project_id = file_history.project_id and user_id = auth.uid()));

-- Policies for Checkpoints
create policy "Users can select checkpoints of their projects"
on public.checkpoints for select
using (exists (select 1 from public.project_members where project_id = checkpoints.project_id and user_id = auth.uid()));

create policy "Users can insert checkpoints to their projects"
on public.checkpoints for insert
with check (exists (select 1 from public.project_members where project_id = checkpoints.project_id and user_id = auth.uid()));

-- Add Realtime subscriptions
alter publication supabase_realtime add table protected_paths;
alter publication supabase_realtime add table draft_files;
alter publication supabase_realtime add table file_history;
alter publication supabase_realtime add table checkpoints;
