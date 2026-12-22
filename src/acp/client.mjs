import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';

const EDIT_TOOL_RE = /(edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content)/i;

function normalizePlanEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, 24).map(e => {
    const rawStatus = String(e?.status || 'pending').toLowerCase();
    const status = rawStatus === 'completed' || rawStatus === 'done'
      ? 'done'
      : rawStatus === 'in_progress' || rawStatus === 'running'
        ? 'in_progress'
        : rawStatus === 'failed' || rawStatus === 'error'
          ? 'failed'
          : rawStatus === 'skipped' || rawStatus === 'cancelled'
            ? 'skipped'
            : 'pending';
    return {
      title: String(e?.content || e?.title || e?.text || '').slice(0, 120),
      status,
    };
  }).filter(e => e.title);
}

function extractFilePathFromTool(u) {
  const loc = Array.isArray(u.locations) ? u.locations[0] : null;
  if (loc?.path) return String(loc.path);
  const rawIn = u.rawInput || u.raw_input || u.args || {};
  const p = rawIn.Path || rawIn.TargetFile || rawIn.path || rawIn.filePath;
  if (typeof p === 'string' && p) return p;
  return null;
}

/**
 * Pure parser for ACP `session/update` notifications (camelCase & snake_case safe).
 */
export function parseSessionUpdate(params) {
  const u = params?.update;
  if (!u || typeof u !== 'object') return null;
  const kind = u.sessionUpdate || u.session_update || u.type;

  if (kind === 'agent_message_chunk') {
    const text = u.content?.text ?? u.text ?? '';
    return text ? { type: 'message_chunk', text: String(text) } : null;
  }

  if (kind === 'agent_thought_chunk') {
    const text = u.content?.text ?? u.text ?? '';
    return text ? { type: 'thought_chunk', text: String(text) } : null;
  }

  if (kind === 'plan') {
    return { type: 'plan', steps: normalizePlanEntries(u.entries || u.steps || []) };
  }

  if (kind === 'tool_call' || kind === 'tool_call_update') {
    const name = String(u.title || u.name || u.toolName || u.tool_name || 'tool').slice(0, 80);
    const statusRaw = String(u.status || (kind === 'tool_call' ? 'running' : 'completed')).toLowerCase();
    const status = statusRaw === 'failed' || statusRaw === 'error'
      ? 'error'
      : statusRaw === 'pending' || statusRaw === 'in_progress' || statusRaw === 'running'
        ? 'running'
        : 'ok';
    const filePath = extractFilePathFromTool(u);
    const isEdit = EDIT_TOOL_RE.test(name) || u.kind === 'edit';
    const summary = filePath
      ? filePath.split(/[\\/]/).pop() || filePath
      : String(u.rawInput?.toolSummary || u.rawInput?.CommandLine || u.subtitle || '').slice(0, 60);

    return {
      type: 'tool_event',
      tool: {
        id: u.toolCallId || u.tool_call_id || u.id || null,
        name,
        summary,
        status,
        kind: u.kind || (isEdit ? 'edit' : 'other'),
        filePath: isEdit ? filePath : null,
      },
    };
  }

  if (kind === 'usage_update') {
    const used = typeof u.used === 'number' && Number.isFinite(u.used) ? u.used : null;
    const size = typeof u.size === 'number' && Number.isFinite(u.size) && u.size > 0 ? u.size : null;
    const costUsd = typeof u.cost?.amount === 'number' ? u.cost.amount : null;
    const inputTokens = u.inputTokens ?? u.input_tokens ?? null;
    const outputTokens = u.outputTokens ?? u.output_tokens ?? null;
    const cacheReadTokens = u.cacheReadTokens ?? u.cache_read_input_tokens ?? u.cache_read_tokens ?? null;
    const cacheCreationTokens = u.cacheCreationTokens ?? u.cache_creation_input_tokens ?? null;
    return {
      type: 'usage',
      usage: {
        used,
        size,
        usedPercentage: used !== null && size !== null ? Math.min(100, (used / size) * 100) : null,
        inputTokens: typeof inputTokens === 'number' ? inputTokens : null,
        outputTokens: typeof outputTokens === 'number' ? outputTokens : null,
        cacheReadTokens: typeof cacheReadTokens === 'number' ? cacheReadTokens : null,
        cacheCreationTokens: typeof cacheCreationTokens === 'number' ? cacheCreationTokens : null,
        costUsd,
      },
    };
  }

  if (kind === 'current_mode_update') {
    return { type: 'mode_change', modeId: u.currentModeId || u.current_mode_id || null };
  }

  if (kind === 'available_commands_update') {
    return { type: 'commands', commands: Array.isArray(u.availableCommands) ? u.availableCommands : [] };
  }

  return null;
}

export class AcpClient extends EventEmitter {
  constructor({ command = 'agy', args = [], cwd = process.cwd() } = {}) {
    super();
    this.command = command;
    this.extraArgs = args;
    this.cwd = cwd;
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pending = new Map();
    this.stderrBuf = [];
    this.closed = false;
  }

  start() {
    if (this.proc) return;
    this.proc = spawn(this.command, ['acp', '--stdio', ...this.extraArgs], {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', line => this._handleLine(line));

    this.proc.stderr.on('data', chunk => {
      const txt = chunk.toString('utf8').trim();
      if (txt) {
        this.stderrBuf.push(txt.slice(0, 200));
        if (this.stderrBuf.length > 20) this.stderrBuf.shift();
      }
    });

    this.proc.on('error', err => {
      this.emit('error_log', err.message);
      this._rejectAll(err);
    });

    this.proc.on('exit', (code, signal) => {
      if (!this.closed) {
        this.closed = true;
        this._rejectAll(new Error(`agy acp exited (${code ?? signal})`));
        this.emit('exit', { code, signal });
      }
    });
  }

  _rejectAll(err) {
    for (const [, p] of this.pending) {
      p.reject(err);
    }
    this.pending.clear();
  }

  _sendRaw(obj) {
    if (!this.proc || !this.proc.stdin.writable) return false;
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
    return true;
  }

  request(method, params = {}, timeoutMs = 120_000) {
    if (!this.proc) this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            if (this.pending.has(id)) {
              this.pending.delete(id);
              reject(new Error(`ACP timeout on ${method}`));
            }
          }, timeoutMs)
        : null;
      this.pending.set(id, {
        resolve: val => { if (timer) clearTimeout(timer); resolve(val); },
        reject: err => { if (timer) clearTimeout(timer); reject(err); },
      });
      if (!this._sendRaw({ jsonrpc: '2.0', id, method, params })) {
        if (timer) clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('ACP stdin not writable'));
      }
    });
  }

  notify(method, params = {}) {
    this._sendRaw({ jsonrpc: '2.0', method, params });
  }

  _handleLine(line) {
    if (!line || !line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }

    // Response to our request
    if (msg.id !== undefined && !msg.method) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        pending.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // Incoming server request (e.g., session/request_permission)
    if (msg.id !== undefined && msg.method === 'session/request_permission') {
      this.emit('permission_request', { id: msg.id, params: msg.params || {} });
      return;
    }

    // Incoming notification
    if (msg.method === 'session/update') {
      const parsed = parseSessionUpdate(msg.params);
      if (parsed) this.emit(parsed.type, parsed);
    }
  }

  async initialize() {
    this.start();
    return this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'agy-deck', version: '0.2.0' },
    }, 20_000);
  }

  async newSession({ cwd, additionalDirectories = [], mcpServers = [] }) {
    const params = { cwd, mcpServers };
    if (Array.isArray(additionalDirectories) && additionalDirectories.length > 0) {
      params.additionalDirectories = additionalDirectories;
    }
    return this.request('session/new', params, 25_000);
  }

  async resumeSession({ sessionId, cwd, mcpServers = [] }) {
    try {
      return await this.request('session/resume', { sessionId, cwd, mcpServers }, 20_000);
    } catch {
      return this.request('session/load', { sessionId, cwd, mcpServers }, 20_000);
    }
  }

  async prompt(sessionId, text) {
    return this.request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text }],
    }, 0);
  }

  cancel(sessionId) {
    if (sessionId) this.notify('session/cancel', { sessionId });
  }

  async setModel(sessionId, modelId) {
    return this.request('session/set_model', { sessionId, modelId }, 15_000);
  }

  async setMode(sessionId, modeId) {
    return this.request('session/set_mode', { sessionId, modeId }, 15_000);
  }

  respondPermission(reqId, optionId) {
    const outcome = optionId
      ? { outcome: 'selected', optionId }
      : { outcome: 'cancelled' };
    this._sendRaw({ jsonrpc: '2.0', id: reqId, result: { outcome } });
  }

  close() {
    this.closed = true;
    this._rejectAll(new Error('ACP client closed'));
    try { this.rl?.close(); } catch {}
    if (this.proc && !this.proc.killed) {
      try { this.proc.kill('SIGTERM'); } catch {}
      setTimeout(() => {
        if (this.proc && this.proc.exitCode === null) {
          try { this.proc.kill('SIGKILL'); } catch {}
        }
      }, 800).unref();
    }
  }
}
