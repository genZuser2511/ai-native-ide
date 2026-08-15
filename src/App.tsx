import { useState, useEffect, useRef } from 'react';
import { supabase } from './lib/supabase';
import Auth from './components/Auth';
import Editor, { DiffEditor } from '@monaco-editor/react';
import { Terminal as XTerm } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import 'xterm/css/xterm.css';
import { 
  Folder, FileCode, Users, Play, Menu, Plus, AlertTriangle, Terminal as TerminalIcon, MessageSquare, BrainCircuit, X, ShieldAlert, CheckCircle2, Trash2, ChevronRight, ChevronDown, FolderOpen, UserPlus, Link2, Copy, Check
} from 'lucide-react';

export default function App() {
  const [session, setSession] = useState<any>(null);
  const [project, setProject] = useState<any>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [_fileContent, setFileContent] = useState('');
  const [conflictWarning, setConflictWarning] = useState(false);
  const [presence, setPresence] = useState<any>({});
  
  // Phase 3 state
  const [agents, setAgents] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [targetAgentId, setTargetAgentId] = useState<string>('');
  
  const [_logs, setLogs] = useState<any[]>([]);
  const [showTerminal, setShowTerminal] = useState(true);
  const [terminalSessionId] = useState(`term_${crypto.randomUUID()}`);
  const xtermRef = useRef<any>(null);
  
  // Phase 4 state
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'editor' | 'preview' | 'history'>('editor');
  const [drafts, setDrafts] = useState<any[]>([]);
  const [fileHistory, setFileHistory] = useState<any[]>([]);
  
  const [memories, setMemories] = useState<any[]>([]);
  const [showSpawnModal, setShowSpawnModal] = useState(false);
  const [spawnForm, setSpawnForm] = useState<{name: string; role: string; prompt: string; path: string; perm: string; template_id?: string; model_id?: string}>({ name: '', role: 'Frontend', prompt: '', path: '/*', perm: 'WRITE' });
  const [showSecurityModal, setShowSecurityModal] = useState(false);
  const [securityForm, setSecurityForm] = useState({ path_pattern: '', access_level: 'REVIEW_REQUIRED' });
  const [protectedPaths, setProtectedPaths] = useState<any[]>([]);
  const [viewingDraft, setViewingDraft] = useState<any>(null);
  const [checkpoints, setCheckpoints] = useState<any[]>([]);
  const [agentTemplates, setAgentTemplates] = useState<any[]>([]);
  const [modelCatalog, setModelCatalog] = useState<any[]>([]);
  const [agentRuns, setAgentRuns] = useState<any[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['']));

  // Collaboration invite state
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteForm, setInviteForm] = useState({ email: '', role: 'collaborator' });
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteResult, setInviteResult] = useState<{ url: string; email: string } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const activeFile = files.find(f => f.id === activeFileId);
  const activeFileRef = useRef<any>(null);
  const activeFileIdRef = useRef<string | null>(null);
  
  useEffect(() => { activeFileRef.current = activeFile; }, [activeFile]);
  useEffect(() => { activeFileIdRef.current = activeFileId; }, [activeFileId]);
  
  const editorRef = useRef<any>(null);
  const saveTimeout = useRef<any>(null);
  const isRemoteUpdate = useRef(false);
  const terminalContainerRef = useRef<any>(null);
  const chatEndRef = useRef<any>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setSession(session));

    // Detect invite token in URL and redeem it after auth
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    if (token) {
      // Store token so we can redeem it once session is available
      sessionStorage.setItem('pending_invite_token', token);
      // Clean the URL
      window.history.replaceState({}, '', window.location.pathname);
    }

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;

    // Redeem any pending invite token now that we are authenticated
    const pendingToken = sessionStorage.getItem('pending_invite_token');
    if (pendingToken) {
      sessionStorage.removeItem('pending_invite_token');
      supabase.rpc('redeem_invite', { p_token: pendingToken }).then(({ data, error }) => {
        if (error || data?.error) {
          alert(`Invite error: ${error?.message || data?.error}`);
        } else {
          alert(`✅ You joined the project as ${data.role}! Reloading...`);
          window.location.reload();
        }
      });
    } else {
      fetchProject();
    }
  }, [session]);

  const fetchProject = async () => {
    // Fetch the most recently joined project instead of a random one
    const { data: members } = await supabase.from('project_members')
      .select('project_id')
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(1);
      
    if (members && members.length > 0) {
      const { data: proj } = await supabase.from('projects').select('*').eq('id', members[0].project_id).single();
      setProject(proj);
    }
  };

  const createProject = async () => {
    const projectId = crypto.randomUUID();
    const { error } = await supabase.from('projects').insert([{ id: projectId, name: 'My AI-Native App' }]);
    if (error) return alert("Error: " + error.message);
    
    await supabase.from('project_members').insert([{ project_id: projectId, user_id: session.user.id, role: 'admin' }]);
    const { data: proj } = await supabase.from('projects').select('*').eq('id', projectId).single();
    setProject(proj);
  };

  useEffect(() => {
    if (!project) return;
    
    const fetchInitial = async () => {
      const [{ data: f }, { data: a }, { data: m }, { data: mem }, { data: d }, { data: fh }, { data: pp }, { data: cp }, { data: templates }, { data: catalog }, { data: runs }] = await Promise.all([
        supabase.from('files').select('*').eq('project_id', project.id).order('path'),
        supabase.from('agent_sessions').select('*').eq('project_id', project.id),
        supabase.from('agent_messages').select('*').eq('project_id', project.id).order('created_at', { ascending: true }),
        supabase.from('project_memory').select('*').eq('project_id', project.id).eq('status', 'active'),
        supabase.from('draft_files').select('*').eq('project_id', project.id).eq('status', 'pending'),
        supabase.from('file_history').select('*').eq('project_id', project.id).order('timestamp', { ascending: false }).limit(50),
        supabase.from('protected_paths').select('*').eq('project_id', project.id),
        supabase.from('checkpoints').select('*').eq('project_id', project.id).order('timestamp', { ascending: false }),
        supabase.from('agent_templates').select('*').order('name'),
        supabase.from('model_catalog').select('*').eq('is_available', true).order('name'),
        supabase.from('agent_runs').select('*').order('started_at', { ascending: false }).limit(200)
      ]);
        let currentAgents = a || [];
        if (templates && templates.length > 0) {
          const missingTemplates = templates.filter(t => !currentAgents.some(ag => ag.agent_name === t.name));
          if (missingTemplates.length > 0) {
            const newAgents = missingTemplates.map(t => ({
              project_id: project.id,
              user_id: session.user.id,
              agent_name: t.name,
              role: t.role,
              system_prompt: t.system_prompt,
              status: 'idle',
              model: t.default_model,
              model_id: t.default_model
            }));
            const { data: insertedAgents, error: insertError } = await supabase.from('agent_sessions').insert(newAgents).select();
            if (insertError) console.error("Failed to insert agents:", insertError);
            if (insertedAgents) {
              currentAgents = [...currentAgents, ...insertedAgents];
            }
            // Insert default permissions for the new agents
            for (const newAgent of newAgents) {
               const template = templates.find(t => t.name === newAgent.agent_name);
               if (template && template.default_permissions) {
                  const insertedAgent = currentAgents.find(ag => ag.agent_name === newAgent.agent_name);
                  if (insertedAgent) {
                     const perms = template.default_permissions.map((p: {path: string; level: string}) => ({
                        agent_id: insertedAgent.id,
                        path_pattern: p.path,
                        access_level: p.level
                     }));
                     await supabase.from('agent_permissions').insert(perms);
                  }
               }
            }
          }
        }

        if (f) setFiles(f);
        setAgents(currentAgents);
        if (currentAgents.length > 0) setTargetAgentId(currentAgents[0].id);
        if (m) setMessages(m);
        if (mem) setMemories(mem);
        if (d) setDrafts(d);
        if (fh) setFileHistory(fh);
        if (pp) setProtectedPaths(pp);
        if (cp) setCheckpoints(cp);
        if (templates) setAgentTemplates(templates);
        if (catalog) setModelCatalog(catalog);
        if (runs) setAgentRuns(runs);
      };
    fetchInitial();

    const subFiles = supabase.channel('files_ch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'files', filter: `project_id=eq.${project.id}` }, (payload) => {
        if (payload.eventType === 'INSERT') setFiles(prev => [...prev, payload.new]);
        else if (payload.eventType === 'UPDATE') {
          setFiles(prev => prev.map(f => f.id === payload.new.id ? payload.new : f));
          if (activeFileIdRef.current === payload.new.id && payload.new.updated_by !== session.user.id) {
            isRemoteUpdate.current = true;
            setFileContent(payload.new.content);
            if (editorRef.current) {
              editorRef.current.setValue(payload.new.content);
            }
            setConflictWarning(true);
          }
        } else if (payload.eventType === 'DELETE') setFiles(prev => prev.filter(f => f.id !== payload.old.id));
      }).subscribe();

    const subAgents = supabase.channel('agents_ch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_sessions', filter: `project_id=eq.${project.id}` }, (p) => {
        if (p.eventType === 'INSERT') setAgents(prev => { const n = [...prev, p.new]; setTargetAgentId(p.new.id); return n; });
        else if (p.eventType === 'UPDATE') setAgents(prev => prev.map(a => a.id === p.new.id ? p.new : a));
      }).subscribe();
      
    const subRuns = supabase.channel('runs_ch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_runs' }, (p) => {
        if (p.eventType === 'INSERT') setAgentRuns(prev => [p.new, ...prev]);
        else if (p.eventType === 'UPDATE') setAgentRuns(prev => prev.map(r => r.id === p.new.id ? p.new : r));
      }).subscribe();
      
    const subMessages = supabase.channel('msgs_ch')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'agent_messages', filter: `project_id=eq.${project.id}` }, (p) => {
        setMessages(prev => [...prev, p.new]);
      }).subscribe();

    const subMemory = supabase.channel('mem_ch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_memory', filter: `project_id=eq.${project.id}` }, (p) => {
        if (p.eventType === 'INSERT') setMemories(prev => [...prev, p.new]);
        else if (p.eventType === 'UPDATE') setMemories(prev => prev.map(m => m.id === p.new.id ? p.new : m).filter(m => m.status === 'active'));
      }).subscribe();

    const subLogs = supabase.channel('logs_ch')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'execution_logs' }, (p) => {
        setLogs(prev => [...prev, p.new].slice(-200));
      }).subscribe();

    const subDrafts = supabase.channel('drafts_ch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_files', filter: `project_id=eq.${project.id}` }, (p) => {
        if (p.eventType === 'INSERT' && p.new.status === 'pending') setDrafts(prev => [...prev, p.new]);
        else if (p.eventType === 'UPDATE') {
          if (p.new.status === 'pending') setDrafts(prev => prev.map(d => d.id === p.new.id ? p.new : d));
          else setDrafts(prev => prev.filter(d => d.id !== p.new.id));
        }
      }).subscribe();

    const subPreview = supabase.channel('preview_ch')
      .on('broadcast', { event: 'preview_url' }, (payload) => {
        if (payload.payload && payload.payload.project_id === project.id) {
           setPreviewUrl(payload.payload.url);
        }
      }).subscribe();

    const subCheckpoints = supabase.channel('cp_ch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'checkpoints', filter: `project_id=eq.${project.id}` }, (p) => {
        if (p.eventType === 'INSERT') setCheckpoints(prev => [p.new, ...prev]);
      }).subscribe();

    const room = supabase.channel(`presence-${project.id}`, { config: { presence: { key: session.user.id } }});
    room.on('presence', { event: 'sync' }, () => setPresence(room.presenceState()))
        .subscribe(async (s) => { if (s === 'SUBSCRIBED') await room.track({ user: session.user.email, online_at: new Date().toISOString() }); });

    return () => {
      supabase.removeChannel(subFiles);
      supabase.removeChannel(subAgents);
      supabase.removeChannel(subRuns);
      supabase.removeChannel(subMessages);
      supabase.removeChannel(subPreview);
      supabase.removeChannel(subMemory);
      supabase.removeChannel(subLogs);
      supabase.removeChannel(subDrafts);
      supabase.removeChannel(subCheckpoints);
      supabase.removeChannel(room);
    };
  }, [project, session]);

  useEffect(() => {
    if (!showTerminal || !project || !terminalContainerRef.current) return;
    
    if (!xtermRef.current) {
        const term = new XTerm({
            theme: { background: '#09090b', foreground: '#d4d4d8' },
            fontFamily: 'monospace',
            fontSize: 12,
            cursorBlink: true
        });
        const fitAddon = new FitAddon();
        term.loadAddon(fitAddon);
        
        term.open(terminalContainerRef.current);
        fitAddon.fit();
        xtermRef.current = term;
        
        const channel = supabase.channel(`terminal_${terminalSessionId}`);
        
        channel.on('broadcast', { event: 'stdout' }, (payload) => {
            if (payload.payload && payload.payload.data) {
                term.write(payload.payload.data);
            }
        });
        
        channel.subscribe(async (status) => {
            if (status === 'SUBSCRIBED') {
                const initChannel = supabase.channel('global_terminal_init');
                initChannel.subscribe((initStatus) => {
                    if (initStatus === 'SUBSCRIBED') {
                        initChannel.send({
                            type: 'broadcast',
                            event: 'init_terminal',
                            payload: { projectId: project.id, terminalSessionId }
                        });
                    }
                });
            }
        });

        term.onData((data) => {
            channel.send({ type: 'broadcast', event: 'stdin', payload: { data } });
        });
        
        const resizeObserver = new ResizeObserver(() => {
            fitAddon.fit();
            channel.send({ type: 'broadcast', event: 'resize', payload: { cols: term.cols, rows: term.rows } });
        });
        resizeObserver.observe(terminalContainerRef.current);
        
        return () => {
            resizeObserver.disconnect();
            supabase.removeChannel(channel);
            term.dispose();
            xtermRef.current = null;
        };
    }
  }, [showTerminal, project, terminalSessionId]);
  
  useEffect(() => {
    if (chatEndRef.current) chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleManualRun = async () => {
    if (!activeFile) return alert("Please select a file to run first.");
    let command = '';
    if (activeFile.path.endsWith('.py')) { command = `python ${activeFile.path}`; }
    else if (activeFile.path.endsWith('.js') || activeFile.path.endsWith('.ts')) { command = `node ${activeFile.path}`; }
    else if (activeFile.path.endsWith('.cpp')) { command = `g++ ${activeFile.path} -o out && ./out`; }
    else { command = prompt("Enter terminal command to run:") || ''; if (!command) return; }

    const { error } = await supabase.from('executions').insert([{ project_id: project.id, command, requested_by: session.user.id, status: 'pending' }]);
    if (error) alert("Failed to start run: " + error.message);
    else setShowTerminal(true);
  };

  const handleDeleteFiles = async (fileIds: string[]) => {
    const filesToDelete = files.filter(f => fileIds.includes(f.id));
    const names = filesToDelete.map(f => `• ${f.path}`).join('\n');
    const confirmed = confirm(`Delete ${filesToDelete.length} file(s)?\n\n${names}\n\nThis cannot be undone.`);
    if (!confirmed) return;
    const { error } = await supabase.rpc('delete_files_atomic', {
      file_ids: fileIds,
      p_project_id: project.id,
      p_user_id: session.user.id
    });
    if (error) {
      alert(`Delete failed: ${error.message}`);
    } else {
      if (fileIds.includes(activeFileId || '')) {
        setActiveFileId(null);
        setFileContent('');
      }
    }
  };

  const handleCreateFile = async () => {
    const filename = prompt('Enter filename (e.g. main.py):');
    if (!filename) return;
    await supabase.from('files').insert([{ project_id: project.id, path: filename, content: '', updated_by: session.user.id }]);
  };

  const handleEditorChange = (value: string | undefined) => {
    if (isRemoteUpdate.current) { isRemoteUpdate.current = false; return; }
    setFileContent(value || '');
    
    // Optimistically update the local files array so switching files doesn't revert changes instantly
    setFiles(prev => prev.map(f => f.id === activeFileRef.current?.id ? { ...f, content: value || '' } : f));

    if (saveTimeout.current) clearTimeout(saveTimeout.current);
    saveTimeout.current = setTimeout(async () => {
      const currentActive = activeFileRef.current;
      if (!currentActive) return;
      const { error } = await supabase.from('files')
        .update({ content: value, version: currentActive.version + 1, updated_by: session.user.id, updated_at: new Date().toISOString() })
        .eq('id', currentActive.id).eq('version', currentActive.version);
      if (error) setConflictWarning(true);
    }, 1000);
  };

  useEffect(() => {
    // Only synchronize editor when the active tab physically changes
    if (editorRef.current && activeFile) {
      if (editorRef.current.getValue() !== activeFile.content) {
        editorRef.current.setValue(activeFile.content);
      }
    }
  }, [activeFileId]);

  const handleChatSubmit = async (e: any) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const input = chatInput;
    setChatInput('');
    
    // Parse @ Mentions (e.g., @Frontend Builder, @QA Tester)
    let routedAgentId = targetAgentId;
    const mentionRegex = /@([\w\s#-]+)/i;
    const match = input.match(mentionRegex);
    if (match) {
       const mention = match[1].trim().toLowerCase();
       const mentionedAgent = agents.find(a => a.agent_name.toLowerCase().includes(mention) || a.role.toLowerCase().includes(mention));
       if (mentionedAgent) {
           routedAgentId = mentionedAgent.id;
       }
    }
    
    // If no agent explicitly targeted, ALWAYS route to the Planner
    if (!routedAgentId) {
      const planner = agents.find(a => a.agent_name.toLowerCase() === 'planner');
      if (planner) {
        routedAgentId = planner.id;
      } else {
        return alert('Planner agent is not yet initialized. Please wait a moment and try again.');
      }
    }

    await supabase.from('agent_messages').insert([{ project_id: project.id, session_id: routedAgentId, role: 'user', content: input }]);
  };

  const handleSpawnAgent = async (e: any) => {
    e.preventDefault();
    const template = agentTemplates.find(t => t.id === spawnForm.template_id);
    if (!template) return alert("Please select a valid template");
    const modelId = spawnForm.model_id || template.default_model || 'anthropic/claude-3.5-sonnet';

    const { data: a, error } = await supabase.from('agent_sessions').insert([{
      project_id: project.id, 
      user_id: session.user.id, 
      agent_name: spawnForm.name || `${template.name} #1`, 
      role: template.role, 
      system_prompt: template.system_prompt, 
      model_id: modelId,
      template_id: template.id,
      max_iterations: template.max_iterations,
      max_tool_calls: template.max_tool_calls,
      status: 'idle'
    }]).select().single();
    
    if (!error && a) {
      // Create default permissions from template
      if (template.default_permissions && template.default_permissions.length > 0) {
         const perms = template.default_permissions.map((p: any) => ({
             session_id: a.id,
             project_id: project.id,
             path_pattern: p.path,
             permission: p.level
         }));
         await supabase.from('agent_permissions').insert(perms);
      }
      setShowSpawnModal(false);
    } else {
      console.error(error);
    }
  };

  // Generate an invite link and store the invite record
  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteForm.email.trim()) return;
    setInviteLoading(true);
    setInviteResult(null);

    // Insert invite record — runner will pick this up and send the Supabase Auth email
    const { data: invite, error } = await supabase
      .from('project_invites')
      .insert([{
        project_id: project.id,
        invited_by: session.user.id,
        email: inviteForm.email.trim(),
        role: inviteForm.role,
      }])
      .select('token')
      .single();

    setInviteLoading(false);

    if (error || !invite) {
      alert(`Failed to create invite: ${error?.message || 'Unknown error'}`);
      return;
    }

    const appBase = window.location.origin;
    const url = `${appBase}?token=${invite.token}`;
    setInviteResult({ url, email: inviteForm.email });
    setInviteForm({ email: '', role: 'collaborator' });
  };

  const copyInviteUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  if (!session) return <Auth />;
  if (!project) return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-300 flex-col gap-4">
      <h2 className="text-xl text-white">Welcome, {session.user.email}</h2>
      <button onClick={createProject} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md font-medium">Create New Project</button>
    </div>
  );

  return (
    <div className="flex flex-col h-screen bg-zinc-950 text-zinc-300 overflow-hidden font-sans">
      <header className="h-12 border-b border-zinc-800 bg-zinc-900 flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-4">
          <button className="p-1.5 hover:bg-zinc-800 rounded-md transition-colors"><Menu className="w-5 h-5 text-zinc-400" /></button>
          <div className="font-semibold text-white tracking-wide flex items-center gap-2">
            <div className="w-4 h-4 rounded-full bg-blue-500"></div>PROJECT: {project.name}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => setShowSecurityModal(true)} className="flex items-center gap-2 px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-md transition-colors text-sm font-medium">
            <ShieldAlert className="w-4 h-4 text-zinc-400" /> Security
          </button>
          <button onClick={() => setShowInviteModal(true)} className="flex items-center gap-2 px-3 py-1.5 bg-blue-900/40 hover:bg-blue-900/60 text-blue-400 rounded-md transition-colors text-sm font-medium border border-blue-900/50">
            <UserPlus className="w-4 h-4" /> Invite
          </button>
          <button onClick={handleManualRun} className="flex items-center gap-2 px-3 py-1.5 bg-green-900/40 hover:bg-green-900/60 text-green-400 rounded-md transition-colors text-sm font-medium border border-green-900/50">
            <Play className="w-4 h-4" /> Run
          </button>
          <button onClick={() => setShowTerminal(!showTerminal)} className="flex items-center gap-2 px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-md transition-colors text-sm font-medium">
            <TerminalIcon className="w-4 h-4 text-zinc-400" /> Terminal
          </button>
          <button onClick={() => supabase.auth.signOut()} className="text-sm text-zinc-400 hover:text-white px-2">Logout</button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* LEFT SIDEBAR: FILES & MEMORY */}
        <aside className="w-64 border-r border-zinc-800 bg-zinc-900/50 flex flex-col shrink-0">
          <div className="h-10 border-b border-zinc-800 flex items-center px-4 justify-between shrink-0">
            <span className="text-xs font-bold text-zinc-400 tracking-wider">FILES</span>
            <button onClick={handleCreateFile} className="p-1 hover:text-white transition-colors"><Plus className="w-3.5 h-3.5" /></button>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            <div className="space-y-0.5 text-sm">
              {(() => {
                // Group files into a folder tree
                const tree: Record<string, any[]> = { '': [] };
                files.forEach(f => {
                  const parts = f.path.split('/');
                  if (parts.length === 1) {
                    tree[''].push(f);
                  } else {
                    const folder = parts.slice(0, -1).join('/');
                    if (!tree[folder]) tree[folder] = [];
                    tree[folder].push(f);
                  }
                });

                const folders = Object.keys(tree).filter(k => k !== '').sort();
                const rootFiles = tree[''] || [];

                return (
                  <>
                    {/* Folders */}
                    {folders.map(folder => {
                      const isExpanded = expandedFolders.has(folder);
                      const folderFiles = tree[folder];
                      return (
                        <div key={folder}>
                          <div
                            className="group flex items-center gap-1.5 px-2 py-1.5 rounded-md cursor-pointer hover:bg-zinc-800 text-zinc-300"
                            onClick={() => setExpandedFolders(prev => {
                              const next = new Set(prev);
                              if (next.has(folder)) next.delete(folder); else next.add(folder);
                              return next;
                            })}
                          >
                            {isExpanded ? <ChevronDown className="w-3 h-3 text-zinc-500 shrink-0" /> : <ChevronRight className="w-3 h-3 text-zinc-500 shrink-0" />}
                            {isExpanded ? <FolderOpen className="w-4 h-4 text-yellow-400 shrink-0" /> : <Folder className="w-4 h-4 text-yellow-400 shrink-0" />}
                            <span className="flex-1 truncate text-xs font-medium">{folder}</span>
                            <button
                              onClick={e => { e.stopPropagation(); handleDeleteFiles(folderFiles.map(f => f.id)); }}
                              className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 hover:text-red-400 text-zinc-500"
                              title={`Delete folder (${folderFiles.length} files)`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                          {isExpanded && folderFiles.map(f => (
                            <div
                              key={f.id}
                              onClick={() => { setActiveFileId(f.id); isRemoteUpdate.current = true; setFileContent(f.content); setConflictWarning(false); }}
                              className={`group flex items-center gap-2 pl-7 pr-2 py-1.5 rounded-md cursor-pointer ${
                                activeFileId === f.id ? 'bg-zinc-800 text-white' : 'hover:bg-zinc-800 text-zinc-400'
                              }`}
                            >
                              <FileCode className={`w-3.5 h-3.5 shrink-0 ${
                                f.path.endsWith('.py') ? 'text-yellow-400' : f.path.endsWith('.ts') || f.path.endsWith('.tsx') ? 'text-blue-400' : f.path.endsWith('.css') ? 'text-pink-400' : 'text-zinc-400'
                              }`} />
                              <span className="flex-1 truncate text-xs">{f.path.split('/').pop()}</span>
                              <button
                                onClick={e => { e.stopPropagation(); handleDeleteFiles([f.id]); }}
                                className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 hover:text-red-400 text-zinc-500"
                                title="Delete file"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      );
                    })}

                    {/* Root-level files */}
                    {rootFiles.map(f => (
                      <div
                        key={f.id}
                        onClick={() => { setActiveFileId(f.id); isRemoteUpdate.current = true; setFileContent(f.content); setConflictWarning(false); }}
                        className={`group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer ${
                          activeFileId === f.id ? 'bg-zinc-800 text-white' : 'hover:bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        <FileCode className={`w-4 h-4 shrink-0 ${
                          f.path.endsWith('.py') ? 'text-yellow-400' : f.path.endsWith('.ts') || f.path.endsWith('.tsx') ? 'text-blue-400' : f.path.endsWith('.css') ? 'text-pink-400' : 'text-zinc-400'
                        }`} />
                        <span className="flex-1 truncate">{f.path}</span>
                        <button
                          onClick={e => { e.stopPropagation(); handleDeleteFiles([f.id]); }}
                          className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 hover:text-red-400 text-zinc-500"
                          title="Delete file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </>
                );
              })()}
            </div>
          </div>
          
          <div className="h-10 border-t border-b border-zinc-800 flex items-center px-4 justify-between bg-zinc-900 shrink-0">
            <span className="text-xs font-bold text-zinc-400 tracking-wider flex items-center gap-2"><ShieldAlert className="w-3.5 h-3.5"/> PENDING DRAFTS</span>
            {drafts.length > 0 && <span className="bg-amber-500 text-black text-[10px] font-bold px-1.5 py-0.5 rounded-full">{drafts.length}</span>}
          </div>
          <div className="flex-1 overflow-y-auto p-2 bg-zinc-900/30">
            {drafts.map(d => (
              <div key={d.id} className="mb-2 p-2 bg-zinc-800 border border-amber-700/50 rounded flex flex-col gap-2">
                <div className="text-sm font-medium flex items-center justify-between">
                  <span className="truncate text-amber-400">{d.path}</span>
                  <button onClick={() => setViewingDraft(d)} className="text-xs bg-blue-600 hover:bg-blue-500 px-2 py-0.5 rounded text-white shrink-0">View Diff</button>
                </div>
              </div>
            ))}
            {drafts.length === 0 && <div className="text-xs text-zinc-500 p-2 italic">No pending drafts.</div>}
          </div>

          <div className="h-10 border-t border-b border-zinc-800 flex items-center px-4 justify-between bg-zinc-900 shrink-0">
            <span className="text-xs font-bold text-zinc-400 tracking-wider flex items-center gap-2"><BrainCircuit className="w-3.5 h-3.5"/> MEMORY</span>
            <button onClick={async () => {
               const title = prompt("Enter Memory Title:");
               if(title) {
                 const content = prompt("Enter Memory Content:");
                 if(content) await supabase.from('project_memory').insert([{ project_id: project.id, type: 'decision', title, content, created_by: session.user.id }]);
               }
            }} className="p-1 hover:text-white transition-colors"><Plus className="w-3.5 h-3.5" /></button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 bg-zinc-900/30">
            {memories.map(m => (
              <div key={m.id} className="mb-2 p-2 bg-zinc-800/50 border border-zinc-700/50 rounded text-xs">
                <div className="font-semibold text-blue-400 mb-1">[{m.type.toUpperCase()}] {m.title}</div>
                <div className="text-zinc-300 whitespace-pre-wrap">{m.content}</div>
              </div>
            ))}
            {memories.length === 0 && <div className="text-xs text-zinc-500 p-2 italic">No active project decisions.</div>}
          </div>

          <div className="h-10 border-t border-b border-zinc-800 flex items-center px-4 justify-between bg-zinc-900 shrink-0">
            <span className="text-xs font-bold text-zinc-400 tracking-wider flex items-center gap-2"><Users className="w-3.5 h-3.5"/> OPENROUTER AGENTS</span>
          </div>
          <div className="h-1/4 overflow-y-auto p-2 bg-zinc-900/30">
            <div className="space-y-2">
              {agents.filter(ag => agentTemplates.some(t => t.name === ag.agent_name)).map(ag => (
                <div key={ag.id} className="p-2 bg-zinc-800/80 border border-zinc-700/50 rounded text-xs">
                  <div className="font-semibold text-purple-400 mb-1">{ag.agent_name}</div>
                  <div className="text-zinc-400 mb-2">{ag.role}</div>
                  <select 
                    value={ag.model_id || ''} 
                    onChange={async (e) => {
                       const newModelId = e.target.value;
                       await supabase.from('agent_sessions').update({ model_id: newModelId }).eq('id', ag.id);
                       setAgents(prev => prev.map(a => a.id === ag.id ? { ...a, model_id: newModelId } : a));
                    }}
                    className="w-full bg-zinc-900 border border-zinc-700 rounded p-1 text-[10px] text-zinc-300 outline-none focus:border-blue-500">
                    {modelCatalog.map(m => (
                      <option key={m.id} value={m.id}>{m.name} ({m.provider})</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* CENTER PANE */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#1e1e1e] relative">
          <div className="flex-1 flex flex-col min-h-0">
            {activeFile ? (
              <>
                <div className="h-10 border-b border-zinc-800 bg-zinc-900 flex items-center px-1 shrink-0 justify-between">
                  <div className="flex items-center">
                    <div 
                      onClick={() => setActiveTab('editor')}
                      className={`px-4 py-2 border-r border-zinc-800 text-sm text-zinc-300 flex items-center gap-2 cursor-pointer ${activeTab === 'editor' ? 'bg-[#1e1e1e] border-t-2 border-t-blue-500' : 'bg-zinc-900/50 hover:bg-zinc-800'}`}>
                      <FileCode className="w-4 h-4 text-zinc-400" /> {activeFile.path}
                    </div>
                    {previewUrl && (
                      <div 
                        onClick={() => setActiveTab('preview')}
                        className={`px-4 py-2 border-r border-zinc-800 text-sm text-zinc-300 flex items-center gap-2 cursor-pointer ${activeTab === 'preview' ? 'bg-[#1e1e1e] border-t-2 border-t-green-500' : 'bg-zinc-900/50 hover:bg-zinc-800'}`}>
                        <Play className="w-4 h-4 text-green-400" /> Browser Preview
                      </div>
                    )}
                  </div>
                  <button 
                    onClick={() => setActiveTab(activeTab === 'history' ? 'editor' : 'history')} 
                    className={`text-xs px-3 py-1 rounded border mr-2 transition-colors ${activeTab === 'history' ? 'bg-zinc-100 text-black border-white' : 'bg-zinc-800 text-zinc-400 border-zinc-700 hover:text-white'}`}>
                    History & Rollback
                  </button>
                </div>
                <div className="flex-1 relative">
                  {activeTab === 'editor' ? (
                    <>
                      <Editor 
                        path={activeFile.path} 
                        height="100%" 
                        language={activeFile.path.split('.').pop() === 'py' ? 'python' : 'javascript'} 
                        theme="vs-dark" 
                        onChange={handleEditorChange} 
                        onMount={(editor) => {
                            editorRef.current = editor;
                            if (activeFile) editor.setValue(activeFile.content);
                        }} 
                        options={{ minimap: { enabled: false }, fontSize: 14 }} 
                      />
                      {conflictWarning && (
                        <div className="absolute top-4 right-4 bg-amber-900 border border-amber-700 text-amber-50 px-4 py-3 rounded-lg shadow-xl flex items-center gap-4 z-50">
                          <span className="flex items-center gap-2 font-medium"><AlertTriangle className="w-5 h-5" /> File changed remotely</span>
                          <button onClick={() => { isRemoteUpdate.current = true; setFileContent(files.find(f => f.id === activeFileId)?.content || ''); setConflictWarning(false); }} className="px-3 py-1.5 bg-amber-800 hover:bg-amber-700 rounded-md text-sm font-medium">Reload</button>
                        </div>
                      )}
                    </>
                  ) : activeTab === 'history' ? (
                    <div className="w-full h-full bg-[#1e1e1e] overflow-y-auto p-4 text-sm text-zinc-300">
                       <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2"><ShieldAlert className="w-5 h-5"/> File Audit History for {activeFile.path}</h3>
                       <div className="space-y-4">
                         {fileHistory.filter(h => h.file_id === activeFile.id).map(h => (
                           <div key={h.change_id} className="bg-zinc-900 border border-zinc-800 rounded p-4">
                              <div className="flex justify-between items-center mb-2">
                                <span className="font-mono text-zinc-400">{new Date(h.timestamp).toLocaleString()}</span>
                                <span className="px-2 py-1 bg-zinc-800 rounded text-xs">Version {h.before_version} → {h.after_version}</span>
                              </div>
                              <div className="text-zinc-500 mb-2">
                                Changed by: {h.session_id ? `Agent (${agents.find(a=>a.id===h.session_id)?.agent_name || 'Unknown'})` : `Human (${h.user_id})`}
                                {h.reason && <div className="mt-1 text-blue-400">Reason: {h.reason}</div>}
                              </div>
                              <button 
                                onClick={async () => {
                                  if(!confirm('Rollback to this version? A new history event will be created.')) return;
                                  await supabase.from('file_history').insert([{ project_id: project.id, file_id: activeFile.id, before_version: activeFile.version, after_version: activeFile.version + 1, previous_content: activeFile.content || '', new_content: h.previous_content, change_type: 'ROLLBACK', user_id: session.user.id }]);
                                  await supabase.from('files').update({ content: h.previous_content, version: activeFile.version + 1, updated_by: session.user.id }).eq('id', activeFile.id);
                                  setActiveTab('editor');
                                }}
                                className="mt-2 bg-red-900/50 hover:bg-red-800 text-red-200 px-3 py-1.5 rounded text-xs"
                              >
                                Rollback to Before This Change
                              </button>
                           </div>
                         ))}
                         {fileHistory.filter(h => h.file_id === activeFile.id).length === 0 && <div className="text-zinc-500 italic">No history recorded for this file yet.</div>}
                       </div>
                    </div>
                  ) : (
                    <div className="w-full h-full bg-white relative">
                       <iframe src={previewUrl ?? undefined} className="w-full h-full border-0" />
                       <div className="absolute top-2 right-2 flex gap-2">
                          <button onClick={() => setPreviewUrl(null)} className="px-2 py-1 bg-zinc-800 text-white rounded text-xs">Close</button>
                       </div>
                    </div>
                  )}
                </div>
              </>
            ) : <div className="flex-1 flex items-center justify-center text-zinc-600">Select a file.</div>}
          </div>

          {showTerminal && (
            <div className="h-48 bg-[#09090b] border-t border-zinc-800 flex flex-col shrink-0">
              <div className="h-8 bg-zinc-900 flex items-center px-4 shrink-0 text-xs text-zinc-400 font-bold tracking-wider justify-between">
                 <span>TERMINAL</span>
                 <button onClick={() => setShowTerminal(false)} className="hover:text-white"><X className="w-3.5 h-3.5"/></button>
              </div>
              <div className="flex-1 overflow-hidden p-2 relative">
                <div ref={terminalContainerRef} className="w-full h-full"></div>
              </div>
            </div>
          )}
        </main>

        {/* RIGHT SIDEBAR: TEAM ORCHESTRATION */}
        <aside className="w-96 border-l border-zinc-800 bg-[#121212] flex flex-col shrink-0">
          <div className="h-1/3 flex flex-col border-b border-zinc-800 bg-zinc-900/50">
            <div className="h-10 border-b border-zinc-800 flex items-center px-4 justify-between shrink-0">
              <span className="text-xs font-bold text-zinc-400 tracking-wider flex items-center gap-2"><Users className="w-3.5 h-3.5" /> TEAM PRESENCE</span>
              <div className="flex gap-2">
                <button 
                  onClick={async () => {
                    const activeCount = agents.filter(a => a.status !== 'paused').length;
                    const newStatus = activeCount > 0 ? 'paused' : 'idle';
                    await supabase.from('agent_sessions').update({ status: newStatus }).eq('project_id', project.id);
                  }} 
                  className={`text-xs px-2 py-1 rounded flex items-center gap-1 ${agents.some(a => a.status !== 'paused') ? 'bg-red-900/50 hover:bg-red-800 text-red-200' : 'bg-green-900/50 hover:bg-green-800 text-green-200'}`}
                >
                  {agents.some(a => a.status !== 'paused') ? '🛑 Pause All' : '▶ Resume All'}
                </button>
                <button onClick={() => setShowSpawnModal(true)} className="text-xs bg-blue-600 hover:bg-blue-500 text-white px-2 py-1 rounded flex items-center gap-1"><Plus className="w-3 h-3"/> Spawn Agent</button>
              </div>
            </div>
            <div className="flex-1 p-3 space-y-3 overflow-y-auto">
              {Object.keys(presence).map(key => {
                const u = presence[key][0];
                return (
                  <div key={key} className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-full bg-blue-600 flex items-center justify-center text-white text-xs font-bold relative">
                      {u.user.substring(0,2).toUpperCase()}
                      <div className="absolute -bottom-1 -right-1 w-3 h-3 bg-green-500 border-2 border-zinc-900 rounded-full"></div>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-zinc-200 truncate">{u.user}</div>
                      <div className="text-xs text-zinc-500">Human Lead</div>
                    </div>
                  </div>
                );
              })}
              
              {agents.map(a => (
                <div key={a.id} className="flex items-start gap-3 p-2 rounded bg-zinc-800/30 border border-zinc-800/50 relative group">
                  <div className="w-7 h-7 mt-1 rounded-full bg-purple-600 flex items-center justify-center text-white text-xs font-bold relative border-2 border-purple-500 shrink-0">
                    🤖
                    <div className={`absolute -bottom-1 -right-1 w-3 h-3 border-2 border-zinc-900 rounded-full ${a.status === 'working' ? 'bg-amber-400' : a.status === 'paused' ? 'bg-zinc-500' : a.status === 'error' ? 'bg-red-500' : 'bg-green-500'}`}></div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-zinc-200 truncate">{a.agent_name} <span className="text-xs text-purple-400 bg-purple-900/30 px-1.5 py-0.5 rounded ml-1">{a.role}</span> <span className="text-[10px] text-zinc-500">{a.model_id?.split('/').pop()}</span></div>
                    <div className="text-xs text-zinc-400 mt-1 line-clamp-2">{a.status === 'working' ? a.current_task : a.status === 'paused' ? 'Paused by Kill Switch' : 'Idle'}</div>
                    {agentRuns.filter(r => r.session_id === a.id).slice(0, 1).map(r => (
                       <div key={r.id} className="mt-2 text-[10px] text-zinc-500 bg-zinc-900/50 p-1.5 rounded border border-zinc-800">
                          <div>Run: {r.status} {r.status === 'error' && <span className="text-red-400">- {r.stop_reason}</span>}</div>
                          <div className="flex gap-3 mt-0.5">
                             <span>Iters: {r.iterations}/{a.max_iterations}</span>
                             <span>Tools: {r.tool_calls}/{a.max_tool_calls}</span>
                             <span>Tokens: {r.input_tokens + r.output_tokens}</span>
                          </div>
                       </div>
                    ))}
                  </div>
                  <button 
                    onClick={() => supabase.from('agent_sessions').update({ status: a.status === 'paused' ? 'idle' : 'paused' }).eq('id', a.id)}
                    className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity bg-zinc-900 border border-zinc-700 text-xs px-2 py-1 rounded text-zinc-300 hover:text-white"
                  >
                    {a.status === 'paused' ? 'Resume' : 'Pause'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0">
            <div className="h-10 border-b border-zinc-800 flex items-center px-4 shrink-0 bg-zinc-900">
              <span className="text-xs font-bold text-zinc-400 tracking-wider flex items-center gap-2"><MessageSquare className="w-3.5 h-3.5" /> GLOBAL TEAM CHAT</span>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
               {messages.map(m => {
                 const isModel = m.role === 'model';
                 const isSystem = m.role === 'system';
                 const agent = agents.find(a => a.id === m.session_id);
                 
                 if (isSystem) {
                   return (
                     <div key={m.id} className="bg-red-950/30 border border-red-900/50 rounded-lg p-3 flex gap-3">
                        <ShieldAlert className="w-5 h-5 text-red-500 shrink-0 mt-0.5"/>
                        <div className="text-sm text-red-200">{m.content}</div>
                     </div>
                   )
                 }

                 return (
                   <div key={m.id} className={`flex flex-col ${!isModel ? 'items-end' : 'items-start'}`}>
                     <div className="text-xs text-zinc-500 mb-1 px-1">{isModel ? (agent?.agent_name || 'Agent') : 'Human'}</div>
                     <div className={`max-w-[90%] rounded-xl p-3 text-sm ${!isModel ? 'bg-blue-600 text-white' : 'bg-zinc-800 border border-zinc-700 text-zinc-200'}`}>
                       <div className="whitespace-pre-wrap">{m.content}</div>
                       {m.tool_calls && m.tool_calls.map((tc: any, i: number) => (
                         <div key={i} className="mt-2 text-xs bg-zinc-900 p-2 rounded border border-zinc-700 flex items-center gap-2 text-zinc-400">
                           <CheckCircle2 className="w-3.5 h-3.5 text-green-500" /> Executed {tc.tool}
                         </div>
                       ))}
                     </div>
                   </div>
                 );
               })}
               <div ref={chatEndRef} />
            </div>

            <form onSubmit={handleChatSubmit} className="p-3 bg-zinc-900 border-t border-zinc-800 shrink-0">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-[10px] text-zinc-500 shrink-0">Route to:</span>
                <select value={targetAgentId} onChange={e => setTargetAgentId(e.target.value)} className="flex-1 bg-zinc-950 border border-zinc-800 rounded text-xs text-zinc-300 p-1.5 outline-none focus:border-blue-500">
                  <option value="">🧠 Planner (auto-route)</option>
                  {agents.map(a => <option key={a.id} value={a.id}>@ {a.agent_name}</option>)}
                </select>
              </div>
              <div className="relative flex items-center">
                <input 
                  type="text" 
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Type anything — Planner routes it to the right agent..." 
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg pl-3 pr-10 py-2.5 text-sm outline-none focus:border-blue-500 text-zinc-200"
                />
                <button type="submit" disabled={!chatInput} className="absolute right-2 p-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md text-white transition-colors">
                  <Play className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </div>
        </aside>
      </div>

      {viewingDraft && (
        <div className="fixed inset-0 bg-black/80 flex flex-col z-50 p-6">
          <div className="bg-zinc-900 border border-zinc-800 rounded-lg flex-1 flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-zinc-800 flex justify-between items-center bg-zinc-950">
              <h3 className="text-white font-medium flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-500"/> Review Draft: {viewingDraft.path}</h3>
              <div className="flex items-center gap-3">
                <button 
                  onClick={async () => {
                    const activeFile = files.find(f => f.path === viewingDraft.path);
                    if (activeFile && activeFile.version !== viewingDraft.base_version) {
                        alert(`Conflict: File has changed since draft was created (Base: ${viewingDraft.base_version}, Current: ${activeFile.version}). Cannot auto-approve.`);
                    } else {
                        if (activeFile) {
                            await supabase.from('files').update({ content: viewingDraft.proposed_content, version: activeFile.version + 1, updated_by: session.user.id }).eq('id', activeFile.id);
                            await supabase.from('file_history').insert([{ project_id: project.id, file_id: activeFile.id, before_version: activeFile.version, after_version: activeFile.version + 1, previous_content: activeFile.content, new_content: viewingDraft.proposed_content, change_type: 'UPDATE', user_id: session.user.id }]);
                        } else {
                          const { data: newF } = await supabase.from('files').insert([{ project_id: project.id, path: viewingDraft.path, content: viewingDraft.proposed_content, version: 1, updated_by: session.user.id }]).select().single();
                          if (newF) await supabase.from('file_history').insert([{ project_id: project.id, file_id: newF.id, before_version: 0, after_version: 1, previous_content: '', new_content: viewingDraft.proposed_content, change_type: 'CREATE', user_id: session.user.id }]);
                        }
                        await supabase.from('draft_files').update({ status: 'approved', reviewed_by: session.user.id, reviewed_at: new Date().toISOString() }).eq('id', viewingDraft.id);
                        setViewingDraft(null);
                    }
                  }}
                  className="bg-green-700 hover:bg-green-600 text-white px-4 py-1.5 rounded text-sm font-semibold"
                >Approve Changes</button>
                <button 
                  onClick={async () => {
                    await supabase.from('draft_files').update({ status: 'rejected', reviewed_by: session.user.id, reviewed_at: new Date().toISOString() }).eq('id', viewingDraft.id);
                    setViewingDraft(null);
                  }}
                  className="bg-red-700 hover:bg-red-600 text-white px-4 py-1.5 rounded text-sm font-semibold"
                >Reject Changes</button>
                <button onClick={() => setViewingDraft(null)} className="text-zinc-400 hover:text-white ml-2"><X className="w-6 h-6"/></button>
              </div>
            </div>
            <div className="flex-1 bg-[#1e1e1e]">
              <DiffEditor
                theme="vs-dark"
                original={files.find(f => f.path === viewingDraft.path)?.content || ''}
                modified={viewingDraft.proposed_content}
                options={{ readOnly: true, renderSideBySide: true }}
              />
            </div>
          </div>
        </div>
      )}

      {showSpawnModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
          <div className="bg-zinc-900 border border-zinc-800 rounded-lg w-[400px] overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-zinc-800 flex justify-between items-center bg-zinc-950">
              <h3 className="text-white font-medium">Agent Factory</h3>
              <button onClick={() => setShowSpawnModal(false)} className="text-zinc-400 hover:text-white"><X className="w-5 h-5"/></button>
            </div>
            <form onSubmit={handleSpawnAgent} className="p-4 space-y-4 text-sm">
              <div>
                <label className="block text-zinc-400 mb-1 text-xs">Template</label>
                <select required value={spawnForm.template_id || ''} onChange={e => setSpawnForm({...spawnForm, template_id: e.target.value})} className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-zinc-200 outline-none focus:border-blue-500">
                  <option value="">Select a template...</option>
                  {agentTemplates.map(t => (
                    <option key={t.id} value={t.id}>{t.name} ({t.role})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-zinc-400 mb-1 text-xs">Custom Name (Optional)</label>
                <input type="text" value={spawnForm.name} onChange={e => setSpawnForm({...spawnForm, name: e.target.value})} placeholder="e.g. Auth Backend #1" className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-zinc-200 outline-none focus:border-blue-500" />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1 text-xs">Model Selection</label>
                <select value={spawnForm.model_id || ''} onChange={e => setSpawnForm({...spawnForm, model_id: e.target.value})} className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-zinc-200 outline-none focus:border-blue-500">
                  <option value="">(Default from Template)</option>
                  {modelCatalog.map(m => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
              <button type="submit" className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded font-medium transition-colors mt-2">Initialize Agent</button>
            </form>
          </div>
        </div>
      )}

      {showSecurityModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
          <div className="bg-zinc-900 border border-zinc-800 rounded-lg w-[500px] overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-zinc-800 flex justify-between items-center bg-zinc-950">
              <h3 className="text-white font-medium flex items-center gap-2"><ShieldAlert className="w-4 h-4"/> Project Security Settings</h3>
              <button onClick={() => setShowSecurityModal(false)} className="text-zinc-400 hover:text-white"><X className="w-5 h-5"/></button>
            </div>
            
            <div className="p-4">
               <h4 className="text-sm font-semibold text-zinc-300 mb-2">Protected Paths</h4>
               <div className="space-y-2 mb-4 max-h-32 overflow-y-auto">
                 {protectedPaths.map(pp => (
                   <div key={pp.id} className="flex items-center justify-between bg-zinc-800/50 p-2 rounded border border-zinc-700">
                      <div className="text-sm text-zinc-200 font-mono">{pp.path_pattern}</div>
                      <div className={`text-xs px-2 py-0.5 rounded ${pp.access_level === 'HUMAN_ONLY' ? 'bg-red-900/50 text-red-200' : 'bg-amber-900/50 text-amber-200'}`}>
                        {pp.access_level}
                      </div>
                   </div>
                 ))}
                 {protectedPaths.length === 0 && <div className="text-xs text-zinc-500 italic">No protected paths configured.</div>}
               </div>

               <form onSubmit={async (e) => {
                 e.preventDefault();
                 if(!securityForm.path_pattern) return;
                 await supabase.from('protected_paths').insert([{ project_id: project.id, path_pattern: securityForm.path_pattern, access_level: securityForm.access_level }]);
                 setSecurityForm({ path_pattern: '', access_level: 'REVIEW_REQUIRED' });
                 const { data } = await supabase.from('protected_paths').select('*').eq('project_id', project.id);
                 if(data) setProtectedPaths(data);
               }} className="flex gap-2">
                 <input required type="text" value={securityForm.path_pattern} onChange={e=>setSecurityForm({...securityForm, path_pattern: e.target.value})} placeholder="e.g. *.env or src/App.tsx" className="flex-1 bg-zinc-950 border border-zinc-800 rounded p-2 text-zinc-200 text-sm outline-none focus:border-blue-500" />
                 <select value={securityForm.access_level} onChange={e=>setSecurityForm({...securityForm, access_level: e.target.value})} className="w-40 bg-zinc-950 border border-zinc-800 rounded p-2 text-zinc-200 text-sm outline-none focus:border-blue-500">
                    <option value="REVIEW_REQUIRED">REVIEW_REQUIRED</option>
                    <option value="HUMAN_ONLY">HUMAN_ONLY</option>
                 </select>
                 <button type="submit" className="bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 rounded text-sm"><Plus className="w-4 h-4"/></button>
               </form>
            </div>
            
            <div className="p-4 border-t border-zinc-800 bg-zinc-950">
               <div className="flex justify-between items-center mb-2">
                 <h4 className="text-sm font-semibold text-zinc-300">Project Checkpoints</h4>
                 <button onClick={async () => {
                    const reason = prompt("Enter checkpoint reason (e.g. 'Before major refactor'):");
                    if (reason) {
                      await supabase.from('checkpoints').insert([{ project_id: project.id, reason, created_by: session.user.id }]);
                      alert("Checkpoint created!");
                    }
                 }} className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-3 py-1 rounded text-xs font-medium border border-zinc-700">
                   + Create Checkpoint
                 </button>
               </div>
               
               <div className="space-y-2 max-h-40 overflow-y-auto">
                 {checkpoints.map(cp => (
                   <div key={cp.id} className="flex justify-between items-center bg-zinc-800/30 p-2 rounded border border-zinc-800/50">
                     <div>
                       <div className="text-xs text-zinc-200 font-medium">{cp.reason}</div>
                       <div className="text-[10px] text-zinc-500">{new Date(cp.timestamp).toLocaleString()}</div>
                     </div>
                     <button 
                       onClick={() => {
                          if (confirm(`Are you sure you want to restore the project to: "${cp.reason}"?\nFiles modified since this checkpoint will be saved as pending drafts.`)) {
                              supabase.channel('global_terminal_init').send({
                                  type: 'broadcast',
                                  event: 'restore_checkpoint',
                                  payload: { project_id: project.id, checkpoint_id: cp.id, timestamp: cp.timestamp, user_id: session.user.id }
                              });
                              alert("Restoration requested. Please wait a moment while the runner reconstructs the project.");
                              setShowSecurityModal(false);
                          }
                       }}
                       className="bg-amber-900/50 hover:bg-amber-800/70 text-amber-200 px-2 py-1 rounded text-xs">
                       Restore
                     </button>
                   </div>
                 ))}
                 {checkpoints.length === 0 && <div className="text-xs text-zinc-600 italic">No checkpoints exist.</div>}
               </div>
            </div>
          </div>
        </div>
      )}

      {showInviteModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className="bg-zinc-900 border border-zinc-700 rounded-xl w-[440px] overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-zinc-800 flex justify-between items-center bg-zinc-950">
              <h3 className="text-white font-semibold flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-blue-400" /> Invite Collaborator
              </h3>
              <button onClick={() => { setShowInviteModal(false); setInviteResult(null); }} className="text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {!inviteResult ? (
                <form onSubmit={handleInvite} className="space-y-4">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Friend's Email</label>
                    <input
                      type="email"
                      required
                      value={inviteForm.email}
                      onChange={e => setInviteForm({ ...inviteForm, email: e.target.value })}
                      placeholder="friend@example.com"
                      className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2.5 text-sm text-zinc-200 outline-none focus:border-blue-500 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Role</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['viewer', 'collaborator', 'admin'] as const).map(role => (
                        <button
                          key={role}
                          type="button"
                          onClick={() => setInviteForm({ ...inviteForm, role })}
                          className={`py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                            inviteForm.role === role
                              ? 'bg-blue-600 border-blue-500 text-white'
                              : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-600'
                          }`}
                        >
                          {role.charAt(0).toUpperCase() + role.slice(1)}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-2">
                      {inviteForm.role === 'viewer' && '👁 Can view files and chat — cannot edit or interact with agents.'}
                      {inviteForm.role === 'collaborator' && '✏️ Can chat with agents, edit files, and approve drafts.'}
                      {inviteForm.role === 'admin' && '👑 Full access — can invite others and manage permissions.'}
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={inviteLoading}
                    className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg font-medium transition-colors flex items-center justify-center gap-2"
                  >
                    {inviteLoading ? (
                      <span className="animate-pulse">Generating invite...</span>
                    ) : (
                      <><Link2 className="w-4 h-4" /> Generate Invite Link</>
                    )}
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="bg-green-950/40 border border-green-800/50 rounded-lg p-3">
                    <p className="text-sm text-green-300 font-medium">✅ Invite created for {inviteResult.email}</p>
                    <p className="text-xs text-green-400/70 mt-1">Expires in 7 days · One-time use</p>
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Invite Link — Share this with your friend</label>
                    <div className="flex gap-2">
                      <input
                        readOnly
                        value={inviteResult.url}
                        className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-300 font-mono outline-none"
                      />
                      <button
                        onClick={() => copyInviteUrl(inviteResult!.url)}
                        className={`px-3 py-2 rounded-lg border transition-all flex items-center gap-1.5 text-sm ${
                          copiedInvite
                            ? 'bg-green-900/40 border-green-700 text-green-400'
                            : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700'
                        }`}
                      >
                        {copiedInvite ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        {copiedInvite ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                  </div>
                  <div className="text-xs text-zinc-500 space-y-1">
                    <p>📋 When your friend opens the link:</p>
                    <p className="pl-3">1. They sign up or log in to the app</p>
                    <p className="pl-3">2. The app automatically adds them to this project</p>
                    <p className="pl-3">3. They see all shared files, chat, and agents in real-time</p>
                  </div>
                  <button
                    onClick={() => setInviteResult(null)}
                    className="w-full py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg text-sm transition-colors"
                  >
                    Invite Another Person
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
