create type execution_status as enum ('pending', 'running', 'completed', 'error');

create table public.executions (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) not null,
  command text not null,
  status execution_status default 'pending',
  requested_by uuid references auth.users(id),
  started_at timestamp with time zone,
  finished_at timestamp with time zone,
  exit_code integer,
  created_at timestamp with time zone default now()
);

create table public.execution_logs (
  id uuid primary key default uuid_generate_v4(),
  execution_id uuid references public.executions(id) on delete cascade not null,
  sequence integer not null,
  stream text not null check (stream in ('stdout', 'stderr')),
  content text not null,
  timestamp timestamp with time zone default now()
);

create type agent_status as enum ('idle', 'working', 'error');

create table public.agent_sessions (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) not null,
  user_id uuid references auth.users(id) not null,
  agent_name text not null,
  status agent_status default 'idle',
  model text not null,
  current_task text,
  created_at timestamp with time zone default now(),
  last_active_at timestamp with time zone default now()
);

create table public.agent_tasks (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) not null,
  requested_by uuid references auth.users(id) not null,
  prompt text not null,
  status execution_status default 'pending',
  created_at timestamp with time zone default now()
);

-- RLS setup
alter table public.executions enable row level security;
alter table public.execution_logs enable row level security;
alter table public.agent_sessions enable row level security;
alter table public.agent_tasks enable row level security;

create policy "Authenticated can view executions" on public.executions for select using (auth.role() = 'authenticated');
create policy "Authenticated can insert executions" on public.executions for insert with check (auth.role() = 'authenticated');
create policy "Authenticated can update executions" on public.executions for update using (auth.role() = 'authenticated');

create policy "Authenticated can view execution_logs" on public.execution_logs for select using (auth.role() = 'authenticated');
create policy "Authenticated can insert execution_logs" on public.execution_logs for insert with check (auth.role() = 'authenticated');

create policy "Authenticated can view agent_sessions" on public.agent_sessions for select using (auth.role() = 'authenticated');
create policy "Authenticated can insert agent_sessions" on public.agent_sessions for insert with check (auth.role() = 'authenticated');
create policy "Authenticated can update agent_sessions" on public.agent_sessions for update using (auth.role() = 'authenticated');

create policy "Authenticated can view agent_tasks" on public.agent_tasks for select using (auth.role() = 'authenticated');
create policy "Authenticated can insert agent_tasks" on public.agent_tasks for insert with check (auth.role() = 'authenticated');
create policy "Authenticated can update agent_tasks" on public.agent_tasks for update using (auth.role() = 'authenticated');

-- Enable realtime for new tables
alter publication supabase_realtime add table public.executions;
alter publication supabase_realtime add table public.execution_logs;
alter publication supabase_realtime add table public.agent_sessions;
alter publication supabase_realtime add table public.agent_tasks;
