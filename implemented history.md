# Implemented History

This file logs and contains all the implemented features for the AI-Native IDE project. 

## Phase 1: Shared Cloud Workspace
- Fully implemented real-time file synchronization, presence tracking, and RLS policies on Supabase.
- Configured Vite Dev Server with Tailwind v4.

## Phase 2: Local AI Coding Agent
- Implemented a Local Node.js Runner that authenticates as an admin service role.
- Engineered a Docker execution sandbox that dynamically mounts and runs Python, Node, and C++ code.
- Fully wired up the frontend IDE to stream `executions`, `execution_logs`, and `agent_tasks` via WebSockets.
- Created the core Gemini Agent loop that autonomously creates files and runs commands in the background.
- **Agent Memory Limitations**:
  - Implemented a sliding window buffer for conversation context to prevent token exhaustion.
  - Added semantic summarization for long-running agent tasks to ensure state persistence across sessions.
- **Supabase Authentication**: Integrated Email/Password auth to identify active users.
- **Database Architecture**: Established `projects`, `project_members`, `files`, and `activities` tables with Row Level Security (RLS) to enforce access control.
- **Project Management**: Users can create a new workspace project on login, and they are automatically assigned as the owner.
- **Virtual Filesystem**: 
  - Dynamic file tree rendering from the database.
  - Ability to create new files directly in the UI.
- **Real-time Editor Sync (CRDT-lite)**: 
  - Monaco Editor state is linked to the Supabase `files` table.
  - *Optimistic Versioning*: Files track a `version` number. If Window B modifies a file while Window A has unsaved dirty changes, Window A correctly detects the version mismatch and surfaces a `ConflictWarning` (`⚠ File changed remotely`) allowing the user to explicitly "Reload" or "Keep Mine", preventing silent overwrites.
- **Live Presence Engine**:
  - The right sidebar dynamically tracks connected users via Supabase Realtime Presence, displaying their online status.

## Phase 2: Local AI Coding Agent (Execution Engine)
- Fully functional `runInDocker` executor that spins up a Persistent Shared Container (`/bin/bash`) for each project.
- AI Agents can execute `python`, `node`, and `c++` scripts inside this local docker environment without compromising the host machine.
- Implemented real-time interactive terminal emulation via `xterm.js` and Supabase Broadcasts (`terminal_${session_id}`).
  - Both human inputs and AI `run_command` commands are piped into the exact same Docker TTY instance, allowing shared dependencies and environments.
- AI has access to structured JSON tools: `create_file`, `edit_file`, `delete_file`, and `run_command`.

## Phase 3: Multiple Humans + Multiple Agents
- **Multi-Agent Architecture**: Rebuilt `runner/index.js` to handle conversational memory (`agent_messages`) and multiple parallel agents.
- **Team Chat Orchestration**: Users can chat with specific agents by selecting them in the frontend dropdown. Agents understand their specific role, system prompt, and instructions.
- **Context Injection**: Agents automatically receive real-time Project Memory, active file contents, and strict permission rules directly in their prompt.
- **Permission Enforcement**: Agents can be assigned specific Path Permissions (e.g., `READ` `/frontend/*`, `WRITE` `/*`). The runner actively validates and blocks unauthorized agent actions.
- **Agent Presence**: Agents appear in the team presence UI with status indicators (Idle, Working, Error).
- **Uncontrolled Editor Sync (Phase 2.5 fix)**: Rebuilt the Monaco Editor integration using `useRef` to prevent Fast File Switching and Undo Stack corruption while maintaining real-time remote updates.

## Phase 4: Shared Brain + Safety
- **Protected Paths**: Added UI to define paths like `*.env` as `HUMAN_ONLY` or `REVIEW_REQUIRED`. `HUMAN_ONLY` files are blocked from AI execution and tool access.
- **Filesystem-Level Security**: Dynamic Docker mounts enforce `HUMAN_ONLY` paths as read-only (`:ro`), blocking terminal bypass attempts (e.g., `echo > .env`).
- **Conflict-Aware Drafts**: Agents modifying `REVIEW_REQUIRED` files spawn a "Draft". The frontend displays a PENDING DRAFTS queue for human approval. The runner validates `base_version` to prevent stale overwrites on approval.
- **Multi-Environment Execution**: The local docker runner dynamically identifies the project environment (`package.json`, etc.) and spins up specialized containers (Node, Python, Java, GCC).
- **Browser Preview Integration**: The runner monitors execution logs for web server ports (e.g. `5173`) and broadcasts a `preview_url`. The IDE dynamically displays an iframe preview tab.
- **Audit Trails & Checkpoints**: `file_history` table tracks all file changes as an immutable ledger with forward-audited rollbacks. Users can create global project Checkpoints from the Security Settings modal.
