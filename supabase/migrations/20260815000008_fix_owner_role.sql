-- Fix: Make existing project members 'admin' so they can invite others
-- Drop the constraint temporarily if it exists
ALTER TABLE public.project_members DROP CONSTRAINT IF EXISTS project_members_role_check;

-- Upgrade everyone currently in the database to 'admin' 
-- (since only the initial creators exist right now)
UPDATE public.project_members
SET role = 'admin';

-- Re-apply the check constraint
ALTER TABLE public.project_members
  ADD CONSTRAINT project_members_role_check
  CHECK (role IN ('viewer', 'collaborator', 'admin'));
