# Future Upgrades

This file contains all the future implementations for the AI-Native IDE project with [Yes] and [No] tags indicating if they have been implemented or not.

## Phase 1: Shared Cloud Workspace
- [Yes] User accounts
- [Yes] Create/join project
- [Yes] File explorer
- [Yes] Monaco code editor
- [Yes] Create/edit/delete files
- [Yes] Cloud storage
- [Yes] Real-time synchronization (Supabase)
- [Yes] Basic project permissions

## Phase 2: Local AI Coding Agent
- [Yes] AI Agent can read/create/modify/delete files locally
- [Yes] AI Agent can execute commands via Local Docker Runner
- [Yes] AI Agent can run tests and read terminal output
- [Yes] AI Agent can fix errors independently
- [Yes] Python execution sandbox
- [Yes] JavaScript execution sandbox
- [Yes] C++ execution sandbox

## Phase 3: Multiple Humans + Multiple Agents
- [Yes] Multiple agent sessions in a shared project
## AI Agent Upgrades
- **Agent Memory/History**: [Yes] Implemented `agent_messages` table and runner loop to pass full history.
- **Complex Tooling**: [No] Advanced tools like `search_web`.
- **Multi-Agent Orchestration**: [No] Agents spawning sub-agents.
- [Yes] Basic conflict detection and File Permissions
- [Yes] Human-to-agent messaging
- [No] Agent-to-agent notifications

## Phase 4: Shared Brain + Safety
- [Yes] Shared Brain: Architecture schema
- [Yes] Shared Brain: Decisions schema
- [Yes] Shared Brain: Tasks schema
- [Yes] File/folder agent permissions
- [Yes] Change previews (Diffs) before applying
- [Yes] Human approval workflow for protected files
- [Yes] Checkpoints and Rollback system

## Phase 5: Complete PoC / Real-World Demo
- [No] Build a small SaaS application using the platform collaboratively
