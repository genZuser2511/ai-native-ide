# Error Logs & Debugging History

This document tracks significant bugs, silent failures, and architectural issues encountered during development, along with their root causes and solutions.

## Phase 1: Shared Cloud Workspace

### 1. Supabase RLS Infinite Recursion
- **Issue**: Attempting to view the `projects` or `project_members` tables resulted in a Postgres error: `infinite recursion detected in policy for relation "project_members"`.
- **Root Cause**: The Row Level Security (RLS) policy on `project_members` checked if the current user was a member by running a `SELECT` query on `project_members`. This created an infinite loop where the policy evaluation itself triggered another policy evaluation.
- **Solution**: Dropped the recursive policies entirely. Simplified the `project_members` SELECT policy to purely check `auth.role() = 'authenticated'` and moved the strict relational checks to the `projects` table (`id IN (SELECT project_id FROM project_members)`).

### 2. The Supabase `.insert().select()` Catch-22
- **Issue**: Clicking "Create New Project" failed with the error: `new row violates row-level security policy for table "projects"`.
- **Root Cause**: The React client was running `.insert({ name: 'My Project' }).select()`. Supabase inserts the project and immediately attempts to read it back. However, because the user had not yet been inserted into the `project_members` table (which happens on the next line of code), the RLS policy blocked the `SELECT` read, causing Postgres to abort the entire transaction.
- **Solution**: Generated the Project UUID locally using `crypto.randomUUID()`. Performed a blind insert of the project (without `.select()`), followed by an insert into `project_members`. Only after the membership was established was a `.select()` performed to fetch the project data.

### 3. Tailwind CSS v4 PostCSS Configuration Error
- **Issue**: Vite build failed with `[postcss] It looks like you're trying to use 'tailwindcss' directly as a PostCSS plugin.`
- **Root Cause**: Tailwind CSS v4 moved its PostCSS integration to a separate `@tailwindcss/postcss` package.
- **Solution**: Installed `@tailwindcss/postcss` and updated `postcss.config.js` to use the new package name, and updated `index.css` to use `@import "tailwindcss";` instead of the old `@tailwind` directives.

### 4. Interactive Terminal Output Duplication (Phase 2.5)
- **Issue**: Agent execution of terminal commands resulted in duplicated outputs and multiple appended `[Runner] Process exited with code 0` messages in the Global Team Chat.
- **Root Cause**: `docker.exec` stream with `Tty: false` uses a multiplexed stream (interleaving stdout and stderr with 8-byte headers). My custom parser was misidentifying chunk boundaries on smaller payloads, falling back to a raw string conversion that duplicated outputs.
- **Solution**: Refactored `docker.js` to use `docker.modem.demuxStream()` to cleanly separate and parse `stdout` and `stderr` streams, resolving all duplication.

### 5. Fast File Switching & Undo Stack Corruption (Phase 2.5)
- **Issue**: Clicking quickly between files broke file synchronization, and returning to a file destroyed the `Ctrl+Z` undo history.
- **Root Cause**: The React `useEffect` for subscribing to Supabase channels included `activeFileId` as a dependency. Fast file switching caused the WebSocket to rapidly disconnect and reconnect, dropping typing events. Additionally, when reconnecting, the stale `isRemoteUpdate` check would forcefully overwrite the Monaco Editor model with `editor.setValue()`, immediately destroying the Undo stack.
- **Solution**: Decoupled `activeFileId` from the WebSocket subscription effect by using a `useRef` to hold the current ID. This keeps the single WebSocket channel persistently connected. Also updated `handleEditorChange` to use `activeFileRef.current` to prevent stale closure bugs when typing quickly.

### 6. AI Edits Ignored by Frontend (Phase 2.5)
- **Issue**: When the AI agent successfully modified a file (via `edit_file` JSON tool), the changes saved to Supabase but did not appear in the human's Monaco editor without a manual tab-switch or page reload.
- **Root Cause**: The `runner/index.js` backend executed the database update but did not specify the `updated_by` field. Supabase left it as the human's User ID (since the human originally created the file). The frontend explicitly ignores live updates where `payload.new.updated_by === session.user.id` to prevent overwriting the user's local typing.
- **Solution**: Updated `runner/index.js` to explicitly pass `updated_by: null` when the AI agent executes a file operation. Because `null` does not equal the user's ID, the frontend instantly triggers `editor.setValue()` to apply the AI's changes in real-time.

## Phase 4: Shared Brain + Safety

### 7. Terminal Initialization Race Condition
- **Issue**: The interactive terminal in the IDE would freeze and fail to stream the initial bash prompt or accept user keystrokes.
- **Root Cause**: Both the frontend (`App.tsx`) and backend (`docker.js`) were attempting to broadcast messages (`init_terminal`, `stdout`, `stdin`) immediately after initializing the channel object, before the Supabase WebSocket connection had actually confirmed the `SUBSCRIBED` status. Supabase silently drops messages sent on channels that are not fully connected.
- **Solution**: Wrapped the `.send()` calls and stream event listeners inside the `channel.subscribe((status) => { if (status === 'SUBSCRIBED') { ... } })` callbacks to ensure the connection was ready before transmitting.

### 8. Pending Drafts Real-Time Sync Failure
- **Issue**: When an agent modified a `REVIEW_REQUIRED` file, the draft correctly saved to the database, but the "Pending Drafts" UI panel remained empty until a manual page refresh.
- **Root Cause**: The React `useEffect` in `App.tsx` responsible for setting up all real-time WebSocket listeners (`files_ch`, `agents_ch`, etc.) accidentally omitted the listener for the `draft_files` table.
- **Solution**: Added the `subDrafts` channel listener to monitor `postgres_changes` on the `draft_files` table, dynamically updating the React state for pending, approved, and rejected drafts.
