-- Phase 4.5: Agent Factory, Models & Workflows

-- 1. Model Catalog
create table public.model_catalog (
  id text primary key,
  name text not null,
  provider text not null,
  context_length integer,
  is_available boolean default true,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 2. Agent Templates
create table public.agent_templates (
  id text primary key, -- e.g. "planner", "coder"
  name text not null,
  role text not null,
  system_prompt text not null,
  default_model text references public.model_catalog(id) on delete set null,
  default_permissions jsonb default '[]'::jsonb, -- e.g. [{"path": "/*", "level": "READ"}]
  max_iterations integer default 10,
  max_tool_calls integer default 40,
  is_builtin boolean default true,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 3. Updates to Agent Sessions
alter table public.agent_sessions add column model_id text references public.model_catalog(id) on delete set null;
alter table public.agent_sessions add column template_id text references public.agent_templates(id) on delete set null;
alter table public.agent_sessions add column fallback_models text[] default '{}'::text[];
alter table public.agent_sessions add column max_iterations integer default 10;
alter table public.agent_sessions add column max_tool_calls integer default 40;
alter table public.agent_sessions add column max_runtime_seconds integer default 600;

-- 4. Agent Runs (Iterative Tracking)
create table public.agent_runs (
  id uuid primary key default uuid_generate_v4(),
  session_id uuid references public.agent_sessions(id) on delete cascade not null,
  task text not null,
  model_id text references public.model_catalog(id) on delete set null,
  status text not null check (status in ('running', 'completed', 'error', 'stopped')) default 'running',
  iterations integer default 0,
  tool_calls integer default 0,
  input_tokens integer default 0,
  output_tokens integer default 0,
  estimated_cost numeric default 0,
  stop_reason text,
  started_at timestamp with time zone default timezone('utc'::text, now()) not null,
  completed_at timestamp with time zone
);

-- 5. Agent Workflows
create table public.agent_workflows (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references public.projects(id) on delete cascade not null,
  name text not null,
  status text not null check (status in ('pending', 'running', 'paused', 'completed', 'error')) default 'pending',
  created_by uuid references auth.users(id) on delete set null,
  current_step integer default 0,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 6. Workflow Steps
create table public.workflow_steps (
  id uuid primary key default uuid_generate_v4(),
  workflow_id uuid references public.agent_workflows(id) on delete cascade not null,
  agent_session_id uuid references public.agent_sessions(id) on delete cascade not null,
  task text not null,
  status text not null check (status in ('pending', 'running', 'completed', 'error', 'waiting_for_approval')) default 'pending',
  depends_on uuid references public.workflow_steps(id) on delete set null,
  result text,
  started_at timestamp with time zone,
  completed_at timestamp with time zone,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Enable RLS
alter table public.model_catalog enable row level security;
alter table public.agent_templates enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_workflows enable row level security;
alter table public.workflow_steps enable row level security;

-- Policies (Models & Templates are globally readable for authenticated users)
create policy "Anyone authenticated can read models" on public.model_catalog for select using (auth.role() = 'authenticated');
create policy "Anyone authenticated can read templates" on public.agent_templates for select using (auth.role() = 'authenticated');

-- Policies for Agent Runs
create policy "Users can select agent_runs" on public.agent_runs for select using (
  exists (select 1 from public.agent_sessions where agent_sessions.id = agent_runs.session_id and exists (select 1 from public.project_members where project_id = agent_sessions.project_id and user_id = auth.uid()))
);
create policy "Users can insert agent_runs" on public.agent_runs for insert with check (
  exists (select 1 from public.agent_sessions where agent_sessions.id = agent_runs.session_id and exists (select 1 from public.project_members where project_id = agent_sessions.project_id and user_id = auth.uid()))
);
create policy "Users can update agent_runs" on public.agent_runs for update using (
  exists (select 1 from public.agent_sessions where agent_sessions.id = agent_runs.session_id and exists (select 1 from public.project_members where project_id = agent_sessions.project_id and user_id = auth.uid()))
);

-- Policies for Workflows
create policy "Users can select workflows" on public.agent_workflows for select using (
  exists (select 1 from public.project_members where project_id = agent_workflows.project_id and user_id = auth.uid())
);
create policy "Users can insert workflows" on public.agent_workflows for insert with check (
  exists (select 1 from public.project_members where project_id = agent_workflows.project_id and user_id = auth.uid())
);
create policy "Users can update workflows" on public.agent_workflows for update using (
  exists (select 1 from public.project_members where project_id = agent_workflows.project_id and user_id = auth.uid())
);

-- Policies for Workflow Steps
create policy "Users can select workflow_steps" on public.workflow_steps for select using (
  exists (select 1 from public.agent_workflows where agent_workflows.id = workflow_steps.workflow_id and exists (select 1 from public.project_members where project_id = agent_workflows.project_id and user_id = auth.uid()))
);
create policy "Users can insert workflow_steps" on public.workflow_steps for insert with check (
  exists (select 1 from public.agent_workflows where agent_workflows.id = workflow_steps.workflow_id and exists (select 1 from public.project_members where project_id = agent_workflows.project_id and user_id = auth.uid()))
);
create policy "Users can update workflow_steps" on public.workflow_steps for update using (
  exists (select 1 from public.agent_workflows where agent_workflows.id = workflow_steps.workflow_id and exists (select 1 from public.project_members where project_id = agent_workflows.project_id and user_id = auth.uid()))
);

-- Add to Realtime
alter publication supabase_realtime add table agent_workflows;
alter publication supabase_realtime add table workflow_steps;
alter publication supabase_realtime add table agent_runs;
