create type memory_status as enum ('active', 'superseded');
create type permission_level as enum ('READ', 'WRITE');
create type message_role as enum ('user', 'model', 'system');

create table public.project_memory (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) not null,
  type text not null check (type in ('decision', 'requirement', 'architecture', 'constraint', 'known_issue', 'convention')),
  title text not null,
  content text not null,
  status memory_status default 'active',
  created_by uuid references auth.users(id),
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

alter table public.agent_sessions add column role text;
alter table public.agent_sessions add column system_prompt text;

alter table public.activities add column session_id uuid references public.agent_sessions(id);

create table public.agent_permissions (
  id uuid primary key default uuid_generate_v4(),
  session_id uuid references public.agent_sessions(id) on delete cascade not null,
  project_id uuid references public.projects(id) not null,
  path_pattern text not null,
  permission permission_level not null,
  created_at timestamp with time zone default now()
);

create table public.agent_messages (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) not null,
  session_id uuid references public.agent_sessions(id) on delete cascade not null,
  role message_role not null,
  content text,
  tool_calls jsonb,
  execution_id uuid references public.executions(id) on delete set null,
  created_at timestamp with time zone default now()
);

-- RLS setup
alter table public.project_memory enable row level security;
alter table public.agent_permissions enable row level security;
alter table public.agent_messages enable row level security;

create policy "Authenticated can view project_memory" on public.project_memory for select using (auth.role() = 'authenticated');
create policy "Authenticated can insert project_memory" on public.project_memory for insert with check (auth.role() = 'authenticated');
create policy "Authenticated can update project_memory" on public.project_memory for update using (auth.role() = 'authenticated');

create policy "Authenticated can view agent_permissions" on public.agent_permissions for select using (auth.role() = 'authenticated');
create policy "Authenticated can insert agent_permissions" on public.agent_permissions for insert with check (auth.role() = 'authenticated');
create policy "Authenticated can update agent_permissions" on public.agent_permissions for update using (auth.role() = 'authenticated');
create policy "Authenticated can delete agent_permissions" on public.agent_permissions for delete using (auth.role() = 'authenticated');

create policy "Authenticated can view agent_messages" on public.agent_messages for select using (auth.role() = 'authenticated');
create policy "Authenticated can insert agent_messages" on public.agent_messages for insert with check (auth.role() = 'authenticated');

-- Enable realtime
alter publication supabase_realtime add table public.project_memory;
alter publication supabase_realtime add table public.agent_permissions;
alter publication supabase_realtime add table public.agent_messages;
