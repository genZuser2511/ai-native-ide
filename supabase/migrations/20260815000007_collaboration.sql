-- ============================================================
-- Migration: File Deletion RPC + Multi-User Collaboration
-- ============================================================

-- 1. Atomic file deletion RPC (server-side, respects HUMAN_ONLY protection)
CREATE OR REPLACE FUNCTION delete_files_atomic(
  file_ids uuid[],
  p_project_id uuid,
  p_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  f RECORD;
BEGIN
  FOR f IN
    SELECT * FROM files
    WHERE id = ANY(file_ids) AND project_id = p_project_id
  LOOP
    -- Block deletion if path matches a HUMAN_ONLY protected path
    IF EXISTS (
      SELECT 1 FROM protected_paths pp
      WHERE pp.project_id = p_project_id
        AND pp.access_level = 'HUMAN_ONLY'
        AND f.path LIKE replace(replace(pp.path_pattern, '.', '\.'), '*', '%')
    ) THEN
      RAISE EXCEPTION 'BLOCKED: % is marked HUMAN_ONLY and cannot be deleted', f.path;
    END IF;

    -- Write full audit trail before deletion
    INSERT INTO file_history (
      project_id, file_id,
      before_version, after_version,
      previous_content, new_content,
      change_type, user_id
    )
    VALUES (
      p_project_id, f.id,
      f.version, f.version + 1,
      COALESCE(f.content, ''), '',
      'DELETE', p_user_id
    );

    DELETE FROM files WHERE id = f.id;
  END LOOP;
END;
$$;

-- Grant execute to authenticated users
GRANT EXECUTE ON FUNCTION delete_files_atomic(uuid[], uuid, uuid) TO authenticated;


-- 2. Add role column to project_members (idempotent)
ALTER TABLE public.project_members
  ADD COLUMN IF NOT EXISTS role text
  NOT NULL DEFAULT 'collaborator'
  CHECK (role IN ('viewer', 'collaborator', 'admin'));


-- 3. Project invites table
CREATE TABLE IF NOT EXISTS public.project_invites (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE NOT NULL,
  invited_by uuid REFERENCES auth.users(id) NOT NULL,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('viewer', 'collaborator', 'admin')) DEFAULT 'collaborator',
  token uuid UNIQUE NOT NULL DEFAULT uuid_generate_v4(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  used_at timestamptz,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.project_invites ENABLE ROW LEVEL SECURITY;

-- Only admins of a project can create invites
CREATE POLICY "Admins can insert invites" ON public.project_invites
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM project_members
      WHERE project_id = project_invites.project_id
        AND user_id = auth.uid()
        AND role = 'admin'
    )
  );

-- Admins can view their own project's invites
CREATE POLICY "Admins can view invites" ON public.project_invites
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM project_members
      WHERE project_id = project_invites.project_id
        AND user_id = auth.uid()
        AND role = 'admin'
    )
  );


-- 4. Server-side invite redemption RPC (SECURITY DEFINER = runs with elevated privileges)
CREATE OR REPLACE FUNCTION redeem_invite(p_token uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  inv RECORD;
BEGIN
  -- Validate token entirely server-side — client never reads project_invites directly
  SELECT * INTO inv
  FROM project_invites
  WHERE token = p_token
    AND used_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Invalid or expired invite token');
  END IF;

  -- Add user to project with the role specified in the invite
  INSERT INTO project_members (project_id, user_id, role)
  VALUES (inv.project_id, auth.uid(), inv.role)
  ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role;

  -- Mark token as used (one-time only)
  UPDATE project_invites SET used_at = now() WHERE id = inv.id;

  RETURN json_build_object(
    'project_id', inv.project_id,
    'role', inv.role,
    'success', true
  );
END;
$$;

GRANT EXECUTE ON FUNCTION redeem_invite(uuid) TO authenticated;


-- 5. RLS enforcement by role on key tables

-- agent_messages: viewers read-only, collaborators/admins can insert
DROP POLICY IF EXISTS "Users can insert agent_messages" ON public.agent_messages;
CREATE POLICY "Collaborators can insert messages" ON public.agent_messages
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM project_members
      WHERE project_id = agent_messages.project_id
        AND user_id = auth.uid()
        AND role IN ('collaborator', 'admin')
    )
  );

-- draft_files: only collaborators/admins can approve/reject
DROP POLICY IF EXISTS "Users can update draft_files" ON public.draft_files;
CREATE POLICY "Collaborators can update drafts" ON public.draft_files
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM project_members
      WHERE project_id = draft_files.project_id
        AND user_id = auth.uid()
        AND role IN ('collaborator', 'admin')
    )
  );

-- protected_paths: only admins
DROP POLICY IF EXISTS "Users can insert protected_paths" ON public.protected_paths;
CREATE POLICY "Admins can insert protected_paths" ON public.protected_paths
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM project_members
      WHERE project_id = protected_paths.project_id
        AND user_id = auth.uid()
        AND role = 'admin'
    )
  );
