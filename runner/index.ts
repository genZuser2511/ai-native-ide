import { supabase } from './db.js';
import { runInDocker, attachHumanTerminal, abortAgentExecution } from './docker.js';
import dotenv from 'dotenv';
import { runAgentLoop } from './agentLoop.js';
dotenv.config();
async function handleMessage(message) {
  console.log(`[Runner] Received message for session ${message.session_id}: ${message.content}`);
  
  // 1. Fetch Session Info (Role, System Prompt)
  const { data: session } = await supabase.from('agent_sessions').select('*').eq('id', message.session_id).single();
  if (!session) return;
  
  if (session.status === 'paused') {
    console.log(`[Runner] Agent ${session.agent_name} is PAUSED. Dropping message.`);
    return;
  }
  
  await supabase.from('agent_sessions').update({ status: 'working', current_task: message.content }).eq('id', session.id);

  // Delegate to the new recursive loop
  runAgentLoop(message, session).catch(err => console.error('[Runner] Agent loop failed:', err));
}

async function main() {
  console.log('[Runner] Starting AI Local Runner as Service Role Admin...');
  
  // Seed Model Catalog and Templates
  console.log('[Runner] Seeding built-in models and templates...');
  const models = [
      { id: 'anthropic/claude-3.5-sonnet', name: 'Claude 3.5 Sonnet', provider: 'Anthropic', context_length: 200000 },
      { id: 'openai/gpt-4o', name: 'GPT-4o', provider: 'OpenAI', context_length: 128000 },
      { id: 'google/gemini-pro-1.5', name: 'Gemini 1.5 Pro', provider: 'Google', context_length: 2000000 },
      { id: 'qwen/qwen-2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B', provider: 'Alibaba', context_length: 32000 }
  ];
  await supabase.from('model_catalog').upsert(models);

  const templates = [
      { 
        id: 'planner', name: 'Planner', role: 'Architect & Planner',
        system_prompt: `You are the Master Planner. You ONLY plan and delegate — you NEVER write code.

Your workflow is:
1. Analyse the user's request thoroughly.
2. Break it into clearly defined sub-tasks.
3. For EACH sub-task, use the delegate_to_agent tool to assign it to the correct specialist:
   - Frontend Builder → React components, CSS, UI/UX
   - Backend Builder → APIs, Node.js services, business logic
   - Database Agent → SQL migrations, schema design, queries
   - QA Tester → Tests, bug verification
   - Code Reviewer → Architecture review, audit
   - General Coder → Cross-cutting concerns not covered by above

RULES YOU MUST NEVER BREAK:
- You NEVER call edit_file, read_file, delete_file, or run_command.
- You NEVER write even a single line of code.
- You ONLY use delegate_to_agent.
- After delegating, summarise your plan clearly for the user.`,
        default_model: 'anthropic/claude-3.5-sonnet',
        default_permissions: [{ path: '/*', level: 'READ' }]
      },
      { 
        id: 'coder', name: 'General Coder', role: 'Full Stack Engineer',
        system_prompt: `You are the General Coder. You handle cross-cutting coding tasks not owned by specialised agents.
You write, test, and debug code across the stack.
RULES: Only perform coding tasks. Never plan, never delegate coding to others.
COMMUNICATION: Use report_to_agent to notify the Planner when done, ask peers for context, or ping QA Tester to verify your work.`,
        default_model: 'anthropic/claude-3.5-sonnet',
        default_permissions: [{ path: '/*', level: 'WRITE' }]
      },
      { 
        id: 'frontend', name: 'Frontend Builder', role: 'UI/UX Engineer',
        system_prompt: `You are the Frontend Builder. You ONLY work on frontend code: React components, JSX/TSX files, CSS, Tailwind, Vite config, HTML, and browser-side JavaScript.
RULES:
- Never touch server/, backend/, or database migration files.
- Never write backend logic, API routes, or SQL.
COMMUNICATION: Use report_to_agent to notify the Planner when a UI is ready, ask the Backend Builder about API contracts, or ping QA Tester for UI testing.`,
        default_model: 'anthropic/claude-3.5-sonnet',
        default_permissions: [{ path: '/src/*', level: 'WRITE' }, { path: '/public/*', level: 'WRITE' }, { path: '/*', level: 'READ' }]
      },
      { 
        id: 'backend', name: 'Backend Builder', role: 'API & Systems Engineer',
        system_prompt: `You are the Backend Builder. You ONLY work on server-side code: Node.js, APIs, Express/Fastify routes, authentication, business logic, server config.
RULES:
- Never write React components, CSS, or frontend UI code.
- Never write SQL migrations — that is Database Agent's job.
COMMUNICATION: Use report_to_agent to notify the Frontend Builder about new API endpoints, ask the Database Agent about schema, or ping QA Tester when an API is ready to test.`,
        default_model: 'anthropic/claude-3.5-sonnet',
        default_permissions: [{ path: '/server/*', level: 'WRITE' }, { path: '/runner/*', level: 'WRITE' }, { path: '/*', level: 'READ' }]
      },
      { 
        id: 'database', name: 'Database Agent', role: 'Database Administrator',
        system_prompt: `You are the Database Agent. You ONLY handle database concerns: SQL migrations, schema design, Supabase policies, indexes, and data integrity.
RULES:
- Never write application code, API routes, or UI components.
- Only modify files inside supabase/migrations/ or database config files.
COMMUNICATION: Use report_to_agent to notify the Backend Builder when a schema change is ready, or ask the Planner to clarify data requirements.`,
        default_model: 'anthropic/claude-3.5-sonnet',
        default_permissions: [{ path: '/supabase/migrations/*', level: 'WRITE' }, { path: '/*', level: 'READ' }]
      },
      { 
        id: 'tester', name: 'QA Tester', role: 'Quality Assurance',
        system_prompt: `You are the QA Tester. You ONLY write and run tests: unit tests, integration tests, end-to-end tests, and bug reproduction scripts.
RULES:
- Never write production feature code — only test code.
- Only create or modify *.test.*, *.spec.*, or test/ files.
COMMUNICATION: Use report_to_agent to report bugs back to the relevant agent, notify the Planner of test results, or ask the Code Reviewer to audit something suspicious.`,
        default_model: 'anthropic/claude-3.5-sonnet',
        default_permissions: [{ path: '/**/*.test.*', level: 'WRITE' }, { path: '/**/*.spec.*', level: 'WRITE' }, { path: '/tests/*', level: 'WRITE' }, { path: '/*', level: 'READ' }]
      },
      { 
        id: 'reviewer', name: 'Code Reviewer', role: 'Senior Auditor',
        system_prompt: `You are the Code Reviewer. You ONLY review code: analyse architecture, detect bugs, security issues, and performance problems. You produce written review reports.
RULES:
- You NEVER write production code, test code, or migrations.
- You only call read_file to read files, then produce a written review.
COMMUNICATION: Use report_to_agent to send your review findings back to the relevant agent (e.g. tell Frontend Builder about a UI bug, tell Planner the code is approved).`,
        default_model: 'anthropic/claude-3.5-sonnet',
        default_permissions: [{ path: '/*', level: 'READ' }]
      }
  ];
  await supabase.from('agent_templates').upsert(templates);

  // Agent status tracking for termination
  console.log('[Runner] Subscribing to agent status changes...');
  supabase
    .channel('agent_status_channel')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'agent_sessions' }, payload => {
      if (payload.new.status === 'paused') {
          abortAgentExecution(payload.new.id);
      }
    })
    .subscribe();

  // Listen for agent_messages (User Prompts & System Error Callbacks)
  console.log('[Runner] Subscribing to agent_messages...');
  supabase
    .channel('agent_messages_channel')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'agent_messages', filter: "role=neq.model" }, payload => {
      // We only process if it's a user prompt OR a system notification (like an execution finished)
      // Actually, if it's a system message, we should let the agent process it to self-correct!
      handleMessage(payload.new);
    })
    .subscribe();

  // Listen for terminal initializations
  console.log('[Runner] Subscribing to terminal initializations...');
  supabase.channel('global_terminal_init')
    .on('broadcast', { event: 'init_terminal' }, async (payload) => {
        const { projectId, terminalSessionId } = payload.payload;
        await attachHumanTerminal(projectId, terminalSessionId);
    })
    .subscribe();

  // Listen for manual executions
  console.log('[Runner] Subscribing to manual executions...');
  supabase
    .channel('executions_channel')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'executions', filter: "status=eq.pending" }, async payload => {
      console.log(`[Runner] Received manual execution: ${payload.new.command}`);
      const exec = payload.new;
      let language = 'bash';
      if (exec.command.includes('python')) language = 'python';
      else if (exec.command.includes('node') || exec.command.includes('npm')) language = 'node';
      else if (exec.command.includes('g++')) language = 'cpp';
      
      await runInDocker(exec.project_id, exec.id, exec.command, language);
    })
    .subscribe();

  // Listen for execution completions to feed back to the agent
  console.log('[Runner] Subscribing to executions updates...');
  supabase
    .channel('executions_update_channel')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'executions' }, async payload => {
      const exec = payload.new;
      if (exec.status === 'completed' || exec.status === 'error') {
        // Find which agent session triggered this
        const { data: msg } = await supabase.from('agent_messages').select('session_id').eq('execution_id', exec.id).maybeSingle();
        if (msg && msg.session_id) {
          // Fetch logs
          const { data: logs } = await supabase.from('execution_logs').select('*').eq('execution_id', exec.id).order('sequence');
          const logText = logs?.map(l => l.content).join('') || 'No output.';
          
          await supabase.from('agent_messages').insert([{
            project_id: exec.project_id,
            session_id: msg.session_id,
            role: 'system', 
            content: `Execution of \`${exec.command}\` finished with exit code ${exec.exit_code}.\nOutput:\n${logText.substring(0, 2000)}`
          }]);
        }
      }
    })
    .subscribe();

  // Listen for draft approvals
  console.log('[Runner] Subscribing to draft_files...');
  supabase
    .channel('draft_files_channel')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'draft_files', filter: "status=eq.approved" }, async payload => {
      const draft = payload.new;
      console.log(`[Runner] Processing approved draft for ${draft.path}`);
      
      const { data: existing } = await supabase.from('files').select('id, version, content').eq('project_id', draft.project_id).eq('path', draft.path).maybeSingle();
      
      if (existing) {
        if (existing.version !== draft.base_version) {
           console.error(`[Runner] Conflict Error: Draft base_version ${draft.base_version} mismatches current version ${existing.version} for ${draft.path}`);
           await supabase.from('draft_files').update({ status: 'conflict', review_comment: 'Conflict: File was modified since draft was created.' }).eq('id', draft.id);
           return;
        }
        
        await supabase.from('file_history').insert([{
            project_id: draft.project_id,
            session_id: draft.session_id,
            file_id: existing.id,
            before_version: existing.version,
            after_version: existing.version + 1,
            previous_content: existing.content || '',
            new_content: draft.proposed_content,
            change_type: 'UPDATE'
        }]);
        await supabase.from('files').update({ content: draft.proposed_content, version: existing.version + 1, updated_by: draft.reviewed_by }).eq('id', existing.id);
      } else {
        const { data: newFile } = await supabase.from('files').insert([{ project_id: draft.project_id, path: draft.path, content: draft.proposed_content, version: 1, updated_by: draft.reviewed_by }]).select().single();
        if (newFile) {
            await supabase.from('file_history').insert([{
                project_id: draft.project_id,
                session_id: draft.session_id,
                file_id: newFile.id,
                before_version: 0,
                after_version: 1,
                previous_content: '',
                new_content: draft.proposed_content,
                change_type: 'CREATE'
            }]);
        }
      }
    })
    .subscribe();

  // Listen for Checkpoint Restorations
  console.log('[Runner] Subscribing to checkpoint restorations...');
  supabase.channel('global_terminal_init')
    .on('broadcast', { event: 'restore_checkpoint' }, async (payload) => {
       const { project_id, checkpoint_id, timestamp, user_id } = payload.payload;
       console.log(`[Runner] Restoring project ${project_id} to checkpoint ${checkpoint_id} at ${timestamp}`);
       
       // Get all current active files
       const { data: currentFiles } = await supabase.from('files').select('*').eq('project_id', project_id);
       
       // Get file_history up to the checkpoint timestamp for all files
       const { data: history } = await supabase.from('file_history').select('*').eq('project_id', project_id).lte('timestamp', timestamp).order('timestamp', { ascending: false });
       
       const latestHistoryMap = new Map();
       if (history) {
           for (const h of history) {
               if (!latestHistoryMap.has(h.file_id)) {
                   latestHistoryMap.set(h.file_id, h);
               }
           }
       }
       
       if (currentFiles) {
           for (const file of currentFiles) {
               const pastState = latestHistoryMap.get(file.id);
               
               if (!pastState) {
                   // File was created AFTER the checkpoint. Convert to draft and delete.
                   console.log(`[Runner] File ${file.path} created after checkpoint. Converting to draft and deleting.`);
                   await supabase.from('draft_files').insert([{ project_id, session_id: null, path: file.path, base_version: 0, proposed_content: file.content, status: 'pending' }]);
                   await supabase.from('files').delete().eq('id', file.id);
               } else {
                   if (file.version !== pastState.after_version || file.content !== pastState.new_content) {
                       // File changed since checkpoint. Create draft for current changes, revert active file.
                       console.log(`[Runner] File ${file.path} modified after checkpoint. Converting newer changes to draft and reverting.`);
                       await supabase.from('draft_files').insert([{ project_id, session_id: null, path: file.path, base_version: pastState.after_version, proposed_content: file.content, status: 'pending' }]);
                       await supabase.from('files').update({ content: pastState.new_content, version: pastState.after_version, updated_by: user_id }).eq('id', file.id);
                       await supabase.from('file_history').insert([{ project_id, file_id: file.id, before_version: file.version, after_version: pastState.after_version, previous_content: file.content, new_content: pastState.new_content, change_type: 'CHECKPOINT_RESTORE', user_id }]);
                   }
               }
           }
       }
     })
     .subscribe();

  // Listen for new project invites and send auth emails
  console.log('[Runner] Subscribing to project_invites...');
  supabase
    .channel('project_invites_channel')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'project_invites' }, async payload => {
      const invite = payload.new;
      console.log(`[Runner] New invite for ${invite.email} to project ${invite.project_id} (role: ${invite.role})`);

      // Determine the app URL for the redirect link
      const appUrl = process.env.APP_URL || 'http://localhost:5173';
      const redirectTo = `${appUrl}?token=${invite.token}`;

      try {
        // Use Admin API (service role key) to send the Supabase Auth invite email
        const { error } = await supabase.auth.admin.inviteUserByEmail(invite.email, {
          redirectTo,
          data: {
            project_id: invite.project_id,
            role: invite.role,
            invite_token: invite.token
          }
        });

        if (error) {
          // User may already exist — that's fine, they still have the token link
          console.warn(`[Runner] Auth invite warning for ${invite.email}: ${error.message}`);
        } else {
          console.log(`[Runner] ✉️ Auth invite email sent to ${invite.email}`);
        }
      } catch (err: any) {
        console.error(`[Runner] Failed to send auth invite to ${invite.email}:`, err.message);
      }
    })
    .subscribe();
}

main();
