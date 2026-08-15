import Docker from 'dockerode';
import { supabase } from './db.js';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

const docker = new Docker();
const activeContainers = new Map();

export async function getProjectContainer(projectId) {
  if (activeContainers.has(projectId)) {
    return activeContainers.get(projectId);
  }

  const workspaceDir = path.join(os.tmpdir(), `ai-native-${projectId}`);
  const secretDir = path.join(os.tmpdir(), `ai-native-secrets-${projectId}`);
  await fs.mkdir(workspaceDir, { recursive: true });
  await fs.mkdir(secretDir, { recursive: true });
  
  let binds = [`${workspaceDir}:/workspace`];

  // Filesystem-Level Security: Filter out HUMAN_ONLY paths
  const { data: protectedPaths } = await supabase.from('protected_paths').select('*').eq('project_id', projectId);
  const humanOnlyPaths = (protectedPaths || []).filter(p => p.access_level === 'HUMAN_ONLY');

  const { data: files } = await supabase.from('files').select('*').eq('project_id', projectId);
  if (files) {
    for (const file of files) {
      let isHumanOnly = false;
      for (const pp of humanOnlyPaths) {
        let pattern = pp.path_pattern;
        if (pattern.startsWith('/')) pattern = pattern.substring(1);
        const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
        if (regex.test(file.path)) {
          isHumanOnly = true;
          break;
        }
      }
      
      if (!isHumanOnly) {
        const filePath = path.join(workspaceDir, file.path);
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, file.content);
      } else {
        const secretFilePath = path.join(secretDir, file.path);
        await fs.mkdir(path.dirname(secretFilePath), { recursive: true });
        await fs.writeFile(secretFilePath, file.content);
        binds.push(`${secretFilePath}:/workspace/${file.path}:ro`);
      }
    }
  }

  // Project Environments: Determine the correct image based on project configuration.
  // In V0.1, we'll check if the project has a package.json to assume Node environment, otherwise Python.
  const isNode = files && files.some(f => f.path === 'package.json');
  const isCpp = files && files.some(f => f.path.endsWith('.cpp'));
  const isJava = files && files.some(f => f.path.endsWith('.java'));

  let image = 'python:3.11-slim';
  if (isNode) image = 'node:20-slim';
  if (isCpp) image = 'gcc:latest';
  if (isJava) image = 'openjdk:21-slim';

  const images = await docker.listImages();
  if (!images.some(img => img.RepoTags && img.RepoTags.includes(image))) {
    console.log(`[Runner] Pulling environment image ${image}...`);
    await new Promise((resolve, reject) => {
      docker.pull(image, (err, stream) => {
        if (err) return reject(err);
        docker.modem.followProgress(stream, (e) => e ? reject(e) : resolve(), () => {});
      });
    });
  }

  const container = await docker.createContainer({
    Image: image,
    Cmd: ['/bin/bash'],
    Tty: true,
    OpenStdin: true,
    StdinOnce: false,
    ExposedPorts: {
        '5173/tcp': {} // Expose Vite default port
    },
    HostConfig: {
      Binds: binds,
      NetworkMode: 'bridge',
      Memory: 1024 * 1024 * 1024, // 1GB memory limit
      PortBindings: {
          '5173/tcp': [{ HostPort: '5173' }]
      }
    },
    WorkingDir: '/workspace'
  });

  await container.start();
  activeContainers.set(projectId, container);
  
  // Cleanup on exit
  container.wait().then(() => activeContainers.delete(projectId));
  
  return container;
}

export async function attachHumanTerminal(projectId, terminalSessionId) {
  console.log(`[Runner] Attaching human terminal ${terminalSessionId} to project ${projectId}`);
  const channel = supabase.channel(`terminal_${terminalSessionId}`);
  
  try {
    const container = await getProjectContainer(projectId);
    
    const exec = await container.exec({
      Cmd: ['/bin/bash'],
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      Tty: true
    });
    
    const stream = await exec.start({ stdin: true, hijack: true, Tty: true });
    
    channel.on('broadcast', { event: 'stdin' }, (payload) => {
       if (payload.payload && payload.payload.data) {
           stream.write(payload.payload.data);
       }
    });

    channel.on('broadcast', { event: 'resize' }, (payload) => {
        if (payload.payload && payload.payload.cols) {
            exec.resize({ w: payload.payload.cols, h: payload.payload.rows }).catch(()=>null);
        }
    });
    
    channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
            stream.on('data', (chunk) => {
               channel.send({ type: 'broadcast', event: 'stdout', payload: { data: chunk.toString('utf8') } });
            });
        }
    });
  } catch (err) {
    console.error(`[Runner] Failed to attach human terminal: ${err.message}`);
    channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
           channel.send({ type: 'broadcast', event: 'stdout', payload: { data: `\r\n[Error] Failed to connect to Docker daemon: ${err.message}\r\nIs Docker Desktop running?\r\n` } });
        }
    });
  }
}

const activeExecStreams = new Map(); // agentId -> stream

export async function abortAgentExecution(agentId) {
  if (activeExecStreams.has(agentId)) {
      console.log(`[Runner] Aborting active execution for paused agent ${agentId}`);
      const stream = activeExecStreams.get(agentId);
      if (stream && stream.destroy) {
          stream.destroy(); // Sends SIGHUP by closing TTY
      }
      activeExecStreams.delete(agentId);
  }
}

export async function runInDocker(projectId, executionId, command, language, agentId) {
  await supabase.from('executions').update({ status: 'running', started_at: new Date().toISOString() }).eq('id', executionId);
  
  let sequence = 0;
  const logStream = async (streamType, content) => {
    sequence++;
    if (content.includes('http://localhost:5173') || content.includes('http://127.0.0.1:5173')) {
        console.log(`[Runner] Detected Vite server running on port 5173! Broadcasting preview URL.`);
        supabase.channel('preview_ch').send({
            type: 'broadcast',
            event: 'preview_url',
            payload: { url: 'http://localhost:5173', project_id: projectId }
        });
    }
    await supabase.from('execution_logs').insert([{
      execution_id: executionId,
      stream: streamType,
      content: content,
      sequence: sequence
    }]);
  };

  try {
    const container = await getProjectContainer(projectId);
    
    // We wrap the command in a unique process group or just rely on stream closing for SIGHUP
    const exec = await container.exec({
      Cmd: ['sh', '-c', command],
      AttachStdout: true,
      AttachStderr: true,
      Tty: true // Changed to true so closing the stream sends SIGHUP to hardkill
    });
    
    const stream = await exec.start({ detach: false, Tty: true, hijack: true });
    
    if (agentId) {
       activeExecStreams.set(agentId, stream);
    }
    
    stream.on('data', (chunk) => logStream('stdout', chunk.toString('utf8')));
    
    await new Promise((resolve) => {
        stream.on('end', resolve);
        stream.on('close', resolve);
        stream.on('error', resolve);
    });
    
    if (agentId) activeExecStreams.delete(agentId);
    
    const execInfo = await exec.inspect();
    const exitCode = execInfo.ExitCode || 0;
    
    await logStream('stdout', `\n[Runner] Process exited with code ${exitCode}\n`);
    await supabase.from('executions').update({ 
      status: exitCode === 0 ? 'completed' : 'error', 
      finished_at: new Date().toISOString(),
      exit_code: exitCode
    }).eq('id', executionId);
    
  } catch (error) {
    if (agentId) activeExecStreams.delete(agentId);
    await logStream('stderr', `[Runner Error] ${error.message}\n`);
    await supabase.from('executions').update({ status: 'error', finished_at: new Date().toISOString() }).eq('id', executionId);
  }
}
