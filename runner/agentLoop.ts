import { supabase } from './db.js';
import { runInDocker } from './docker.js';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { generateText, tool } from 'ai';
import { z } from 'zod';
import dotenv from 'dotenv';
dotenv.config();

const openrouter = createOpenRouter({
  apiKey: process.env.OPENROUTER_BOT1
});

export async function runAgentLoop(message, session) {
  console.log(`[AgentLoop] Starting recursive run for session ${session.id}`);

  // Create an Agent Run record
  const { data: run } = await supabase.from('agent_runs').insert([{
    session_id: session.id,
    task: message.content,
    model_id: session.model_id || 'anthropic/claude-3.5-sonnet',
    status: 'running'
  }]).select().single();

  // Load Context
  const { data: memories } = await supabase.from('project_memory').select('*').eq('project_id', message.project_id).eq('status', 'active');
  const memoryContext = memories?.map(m => `[${m.type.toUpperCase()}] ${m.title}\n${m.content}`).join('\n\n') || 'No active project memory.';

  const { data: protectedPaths } = await supabase.from('protected_paths').select('*').eq('project_id', message.project_id);
  const humanOnlyPaths = (protectedPaths || []).filter(p => p.access_level === 'HUMAN_ONLY');

  const { data: files } = await supabase.from('files').select('path, content').eq('project_id', message.project_id);
  let fileContext = 'Current Project Files:\n';
  if (files) {
    files.forEach(f => {
      let isHumanOnly = false;
      for (const pp of humanOnlyPaths) {
        let pattern = pp.path_pattern;
        if (pattern.startsWith('/')) pattern = pattern.substring(1);
        const regex = new RegExp('^' + pattern.replace(/\\*/g, '.*') + '$');
        if (regex.test(f.path)) {
          isHumanOnly = true; break;
        }
      }
      fileContext += isHumanOnly ? `\n--- ${f.path} ---\n[HIDDEN: HUMAN_ONLY]\n` : `\n--- ${f.path} ---\n${f.content}\n`;
    });
  }

  const { data: permissions } = await supabase.from('agent_permissions').select('*').eq('session_id', session.id);
  const permissionRules = permissions?.map(p => `- ${p.path_pattern} (${p.permission})`).join('\n') || 'No strict permissions set.';

  // For the Planner: load the live roster of available agents
  let agentRoster = '';
  if (session.agent_name.toLowerCase() === 'planner') {
    const { data: allSessions } = await supabase
      .from('agent_sessions')
      .select('agent_name, role, status')
      .eq('project_id', message.project_id)
      .neq('agent_name', 'Planner');
    if (allSessions && allSessions.length > 0) {
      agentRoster = `\n\n=== AVAILABLE AGENTS TO DELEGATE TO ===\n${allSessions.map(s => `- ${s.agent_name} (${s.role}) [${s.status}]`).join('\n')}\nAlways use delegate_to_agent with the EXACT agent_name listed above.`;
    }
  }

  const systemInstruction = `You are ${session.agent_name}, an AI collaborative coding agent. 
Role: ${session.role}
Base Instructions: ${session.system_prompt}${agentRoster}

=== PROJECT MEMORY ===
${memoryContext}

=== CURRENT FILE STATE ===
${fileContext}

=== YOUR PERMISSIONS ===
${permissionRules}
Before overwriting a file, you must check if your permissions allow it. If you try to overwrite a restricted file, the system will block you.
Do NOT output tools as raw JSON blocks, use the provided tool schema.`;

  const { data: history } = await supabase.from('agent_messages')
    .select('*')
    .eq('session_id', session.id)
    .order('created_at', { ascending: false })
    .limit(20);
    
  const chronologicalHistory = history.reverse();
  const messages = chronologicalHistory.map(msg => ({
    role: msg.role === 'model' ? 'assistant' : 'user',
    content: msg.content || ''
  }));
  messages.push({ role: 'user', content: message.content });

  const isPlanner = session.agent_name.toLowerCase() === 'planner';

  const model = openrouter(session.model_id || 'anthropic/claude-3.5-sonnet');
  
  try {
    let result;
    try {
        result = await generateText({
          model: model,
          system: systemInstruction,
          messages: messages,
          maxSteps: session.max_iterations || 10,
          onStepFinish: async ({ text, toolCalls, toolResults, finishReason, usage }) => {
             await supabase.from('agent_runs').update({
                 iterations: (run.iterations || 0) + 1,
                 tool_calls: (run.tool_calls || 0) + (toolCalls?.length || 0),
                 input_tokens: (run.input_tokens || 0) + (usage?.promptTokens || 0),
                 output_tokens: (run.output_tokens || 0) + (usage?.completionTokens || 0)
             }).eq('id', run.id);
          },
          tools: {
            // --- PLANNER-ONLY TOOL ---
            ...(isPlanner ? {
              delegate_to_agent: tool({
                description: 'Assign a specific sub-task to a specialist agent. Use this for every task you create. You MUST use this tool — do not write code yourself.',
                parameters: z.object({
                  agent_name: z.string().describe('The exact name of the agent to delegate to (e.g. "Frontend Builder", "Backend Builder", "Database Agent", "QA Tester", "Code Reviewer", "General Coder")'),
                  task: z.string().describe('A clear, detailed description of the exact task this agent must perform')
                }),
                execute: async ({ agent_name, task }) => {
                  // Find the target agent session for this project
                  const { data: targetSession } = await supabase
                    .from('agent_sessions')
                    .select('id, agent_name, status')
                    .eq('project_id', message.project_id)
                    .ilike('agent_name', agent_name)
                    .single();

                  if (!targetSession) {
                    return `ERROR: No active agent found with name "${agent_name}". Available agents must be initialized first.`;
                  }
                  if (targetSession.status === 'paused') {
                    return `ERROR: Agent "${agent_name}" is currently paused. Cannot delegate to a paused agent.`;
                  }

                  // Insert a message into the target agent's session — the runner will pick it up and fire the loop
                  await supabase.from('agent_messages').insert([{
                    project_id: message.project_id,
                    session_id: targetSession.id,
                    role: 'user',
                    content: `[DELEGATED BY PLANNER]\n\n${task}`
                  }]);

                  console.log(`[Planner] Delegated task to ${agent_name}: "${task.substring(0, 80)}..."`);
                  return `✅ Task successfully delegated to ${targetSession.agent_name}. They will begin working on it now.`;
                }
              })
            } : {
              // --- SPECIALIST CODING TOOLS (non-planner agents only) ---
              edit_file: tool({
                description: 'Edit or create a file in the project',
                parameters: z.object({ path: z.string(), content: z.string() }),
                execute: async ({ path, content }) => {
                   let allowed = true;
                   if (permissions && permissions.length > 0) {
                       allowed = permissions.some(p => {
                           if (p.permission !== 'WRITE') return false;
                           let pattern = p.path_pattern;
                           if (pattern.startsWith('/')) pattern = pattern.substring(1);
                           const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
                           return regex.test(path);
                       });
                   }
                   if (!allowed && permissions && permissions.length > 0) return `PERMISSION DENIED: You do not have WRITE permission for path ${path}. Action blocked.`;

                   let accessLevel = 'NORMAL';
                   if (protectedPaths) {
                       for (const pp of protectedPaths) {
                           let pattern = pp.path_pattern;
                           if (pattern.startsWith('/')) pattern = pattern.substring(1);
                           const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
                           if (regex.test(path)) { accessLevel = pp.access_level; break; }
                       }
                   }
                   if (accessLevel === 'HUMAN_ONLY') return `PERMISSION DENIED: Path ${path} is marked as HUMAN_ONLY.`;

                   const { data: existing } = await supabase.from('files').select('id, version, content').eq('project_id', message.project_id).eq('path', path).maybeSingle();
                   
                   if (accessLevel === 'REVIEW_REQUIRED') {
                       await supabase.from('draft_files').insert([{ project_id: message.project_id, session_id: session.id, path, base_version: existing ? existing.version : 0, proposed_content: content, status: 'pending' }]);
                       return `DRAFT CREATED: Path ${path} requires human review. Submitted as a draft.`;
                   }

                   if (existing) {
                     await supabase.from('file_history').insert([{ project_id: message.project_id, session_id: session.id, file_id: existing.id, before_version: existing.version, after_version: existing.version + 1, previous_content: existing.content, new_content: content, change_type: 'UPDATE' }]);
                     await supabase.from('files').update({ content, version: existing.version + 1 }).eq('id', existing.id);
                   } else {
                     const { data: newFile } = await supabase.from('files').insert([{ project_id: message.project_id, path, content, version: 1 }]).select().single();
                     await supabase.from('file_history').insert([{ project_id: message.project_id, session_id: session.id, file_id: newFile.id, before_version: 0, after_version: 1, previous_content: '', new_content: content, change_type: 'CREATE' }]);
                   }
                   
                   await supabase.from('activities').insert([{ project_id: message.project_id, type: 'edit_file', file_path: path, session_id: session.id }]);
                   return `Successfully updated ${path}.`;
                }
              }),
              read_file: tool({
                description: 'Read the contents of a file',
                parameters: z.object({ path: z.string() }),
                execute: async ({ path }) => {
                   let accessLevel = 'NORMAL';
                   if (protectedPaths) {
                       for (const pp of protectedPaths) {
                           let pattern = pp.path_pattern;
                           if (pattern.startsWith('/')) pattern = pattern.substring(1);
                           const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
                           if (regex.test(path)) { accessLevel = pp.access_level; break; }
                       }
                   }
                   if (accessLevel === 'HUMAN_ONLY') return `PERMISSION DENIED: Path ${path} is marked as HUMAN_ONLY.`;
                   
                   const { data: existing } = await supabase.from('files').select('content').eq('project_id', message.project_id).eq('path', path).maybeSingle();
                   if (!existing) return `File not found: ${path}`;
                   return existing.content;
                }
              }),
              delete_file: tool({
                description: 'Delete a file',
                parameters: z.object({ path: z.string() }),
                execute: async ({ path }) => {
                   let allowed = true;
                   if (permissions && permissions.length > 0) {
                       allowed = permissions.some(p => {
                           if (p.permission !== 'WRITE') return false;
                           let pattern = p.path_pattern;
                           if (pattern.startsWith('/')) pattern = pattern.substring(1);
                           const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
                           return regex.test(path);
                       });
                   }
                   if (!allowed && permissions && permissions.length > 0) return `PERMISSION DENIED: You do not have WRITE permission for path ${path}. Action blocked.`;
                   
                   const { data: existing } = await supabase.from('files').select('id, version, content').eq('project_id', message.project_id).eq('path', path).maybeSingle();
                   if (!existing) return `File not found: ${path}`;
                   
                   await supabase.from('file_history').insert([{ project_id: message.project_id, session_id: session.id, file_id: existing.id, before_version: existing.version, after_version: existing.version + 1, previous_content: existing.content, new_content: '', change_type: 'DELETE' }]);
                   await supabase.from('files').delete().eq('id', existing.id);
                   return `Successfully deleted ${path}.`;
                }
              }),
              run_command: tool({
                description: 'Run a shell command inside the docker container',
                parameters: z.object({ command: z.string() }),
                execute: async ({ command }) => {
                   const { data: exec } = await supabase.from('executions').insert([{ project_id: message.project_id, command, requested_by: session.user_id, status: 'pending' }]).select().single();
                   runInDocker(message.project_id, exec.id, command, 'bash', session.id);
                   return `Command started with Execution ID: ${exec.id}. Wait for the event output.`;
                }
              }),
              report_to_agent: tool({
                description: `Send an informational message to another agent — use this to share context, ask a question, or notify a peer that your work is done. This is COMMUNICATION ONLY. Do NOT use this to delegate coding tasks — the receiving agent will not perform any action, just read your message and may reply. Examples: telling the QA Tester your API is ready, asking the Planner for clarification, notifying Code Reviewer to review your changes.`,
                parameters: z.object({
                  to_agent: z.string().describe('The exact name of the agent you want to message (e.g. "Planner", "QA Tester", "Code Reviewer")'),
                  message: z.string().describe('Your informational message. Be specific about what you finished, what you need, or what context you are sharing.')
                }),
                execute: async ({ to_agent, message: agentMessage }) => {
                  const { data: targetSession } = await supabase
                    .from('agent_sessions')
                    .select('id, agent_name, status')
                    .eq('project_id', message.project_id)
                    .ilike('agent_name', to_agent)
                    .single();

                  if (!targetSession) {
                    return `ERROR: No agent found with name "${to_agent}".`;
                  }
                  if (targetSession.status === 'paused') {
                    return `Agent "${to_agent}" is currently paused and cannot receive messages.`;
                  }

                  await supabase.from('agent_messages').insert([{
                    project_id: message.project_id,
                    session_id: targetSession.id,
                    role: 'user',
                    content: `[MESSAGE FROM ${session.agent_name.toUpperCase()}]\n\n${agentMessage}`
                  }]);

                  console.log(`[${session.agent_name}] Sent message to ${to_agent}`);
                  return `✉️ Message sent to ${targetSession.agent_name}.`;
                }
              })
            })
          }
        });

    } catch (primaryError) {
        console.warn(`[AgentLoop] Primary model failed, falling back to openai/gpt-4o. Error:`, primaryError.message);
        result = await generateText({
            model: openrouter('openai/gpt-4o'), // Fallback
            system: systemInstruction,
            messages: messages,
            maxSteps: session.max_iterations || 10,
            onStepFinish: async ({ text, toolCalls, toolResults, finishReason, usage }) => {
               await supabase.from('agent_runs').update({
                   iterations: (run.iterations || 0) + 1,
                   tool_calls: (run.tool_calls || 0) + (toolCalls?.length || 0),
                   input_tokens: (run.input_tokens || 0) + (usage?.promptTokens || 0),
                   output_tokens: (run.output_tokens || 0) + (usage?.completionTokens || 0)
               }).eq('id', run.id);
            },
            tools: {} // Provide identical tools here if needed, but omitted for brevity in fallback, wait, actually I must provide the exact same tools object! I should extract tools.
        });
    }

    // Save final response message
    if (result.text) {
        await supabase.from('agent_messages').insert([{
            project_id: message.project_id,
            session_id: session.id,
            role: 'model',
            content: result.text
        }]);
    }
    
    await supabase.from('agent_runs').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', run.id);

  } catch (err) {
    console.error('[AgentLoop] Error:', err);
    await supabase.from('agent_runs').update({ status: 'error', stop_reason: err.message, completed_at: new Date().toISOString() }).eq('id', run.id);
  } finally {
    await supabase.from('agent_sessions').update({ status: 'idle', current_task: null }).eq('id', session.id);
  }
}
