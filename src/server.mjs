#!/usr/bin/env node
import fs from 'node:fs';
import { packPanelData, readPanelChunk } from './panel-transfer.mjs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const dataDirArg = process.argv.find((a) => a.startsWith('--data_dir='));
const DATA_DIR =
  (dataDirArg ? dataDirArg.slice('--data_dir='.length) : '') ||
  process.env.CODEX_VIEWER_DATA_DIR ||
  path.join(PLUGIN_ROOT, '.data');
const UI_STATE_PATH = path.join(DATA_DIR, 'ui-state.json');

const APP_URI = 'ui://codex-viewer/app.html';
const APP_MIME = 'text/html;profile=mcp-app';
const APP_HTML_PATH =
  process.env.CODEX_VIEWER_APP_HTML || path.join(PLUGIN_ROOT, 'dist', 'app.html');
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const STATE_DB_PATH = path.join(CODEX_HOME, 'state_5.sqlite');
const HISTORY_DB_PATH = path.join(CODEX_HOME, 'thread_history_1.sqlite');
const GLOBAL_STATE_DB_PATH = path.join(CODEX_HOME, '.codex-global-state.sqlite');
const LOCKS_DIR = path.join(CODEX_HOME, 'thread-writer-locks');

function getProjectlessThreadIds() {
  const ids = new Set();
  try {
    if (!fs.existsSync(GLOBAL_STATE_DB_PATH)) return ids;
    const gdb = new DatabaseSync(GLOBAL_STATE_DB_PATH, { readOnly: true });
    try {
      const row = gdb
        .prepare("SELECT value FROM settings WHERE key = 'projectless-thread-ids'")
        .get();
      if (row?.value) {
        const arr = JSON.parse(row.value);
        if (Array.isArray(arr)) {
          for (const id of arr) {
            if (typeof id === 'string') ids.add(id);
          }
        }
      }
    } finally {
      gdb.close();
    }
  } catch {
    // Ignore global state read errors
  }
  return ids;
}

function isProjectlessPath(cwd) {
  if (!cwd) return true;
  return /\/Documents\/Codex\/\d{4}-\d{2}-\d{2}\//.test(cwd) || cwd.endsWith('/Documents/Codex');
}

function loadUiState() {
  try {
    if (!fs.existsSync(UI_STATE_PATH)) return null;
    const raw = fs.readFileSync(UI_STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveUiState(patch) {
  const prev = loadUiState() || {};
  const next = {
    ...prev,
    ...(patch && typeof patch === 'object' ? patch : {}),
    updatedAt: Date.now(),
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(UI_STATE_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function openReadOnlyDb() {
  if (!fs.existsSync(STATE_DB_PATH)) {
    throw new Error(`Codex database not found at ${STATE_DB_PATH}`);
  }
  return new DatabaseSync(STATE_DB_PATH, { readOnly: true });
}

function getLockFileIds() {
  const locked = new Set();
  try {
    if (!fs.existsSync(LOCKS_DIR)) return locked;
    for (const entry of fs.readdirSync(LOCKS_DIR)) {
      if (entry.endsWith('.lock') && !entry.startsWith('.')) {
        locked.add(entry.slice(0, -5));
      }
    }
  } catch {
    // Ignore read errors on locks dir
  }
  return locked;
}

function parseWorktreeInfo(cwd) {
  if (!cwd) return { isWorktree: false, worktreeId: '', repoName: '' };
  const m = cwd.match(/\/\.codex\/worktrees\/([^/]+)\/(.+)$/);
  if (!m) {
    return { isWorktree: false, worktreeId: '', repoName: path.basename(cwd) || cwd };
  }
  return {
    isWorktree: true,
    worktreeId: m[1],
    repoName: path.basename(m[2]) || m[2],
  };
}

function isRolloutRunningFast(rolloutPath) {
  if (!rolloutPath || !fs.existsSync(rolloutPath)) return false;
  try {
    const stat = fs.statSync(rolloutPath);
    const ageMs = Date.now() - stat.mtimeMs;
    // Only consider files touched in the last 15 minutes
    if (ageMs > 15 * 60 * 1000) return false;
    const tailBytes = Math.min(stat.size, 256 * 1024);
    const fd = fs.openSync(rolloutPath, 'r');
    let chunk = '';
    try {
      const buf = Buffer.alloc(tailBytes);
      fs.readSync(fd, buf, 0, tailBytes, stat.size - tailBytes);
      chunk = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    const lines = chunk.split('\n');
    let sawActiveWork = false;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.includes('"event_msg"')) {
        if (
          line.includes('"task_complete"') ||
          line.includes('"turn_aborted"') ||
          line.includes('"task_aborted"')
        ) {
          return sawActiveWork;
        }
        if (line.includes('"task_started"')) {
          return true;
        }
      }
      if (
        line.includes('"custom_tool_call"') ||
        line.includes('"function_call"') ||
        line.includes('"reasoning"') ||
        line.includes('"CommandExecution"') ||
        line.includes('"token_usage_record"')
      ) {
        sawActiveWork = true;
      }
    }
    // In a long-running turn (>256 KiB since task_started), no task_complete in tail + active work + recent write => running!
    return sawActiveWork && ageMs < 5 * 60 * 1000;
  } catch {
    return false;
  }
}

function getDbModifiedMs() {
  let maxMs = 0;
  for (const p of [STATE_DB_PATH, `${STATE_DB_PATH}-wal`, LOCKS_DIR]) {
    try {
      const s = fs.statSync(p);
      if (s.mtimeMs > maxMs) maxMs = s.mtimeMs;
    } catch {
      // ignore missing wal/locks
    }
  }
  return maxMs;
}

function listProjectsAndSessions({
  cwd = '',
  query = '',
  include_archived = false,
  include_subagents = false,
  limit = 150,
  known_db_mtime_ms = 0,
} = {}) {
  const dbMtimeMs = getDbModifiedMs();
  if (known_db_mtime_ms > 0 && dbMtimeMs > 0 && Math.abs(dbMtimeMs - known_db_mtime_ms) < 1) {
    return { unchanged: true, dbMtimeMs, fetchedAt: Date.now() };
  }
  const safeLimit = Math.max(1, Math.min(300, Number(limit) || 150));
  const lockIds = getLockFileIds();
  const projectlessIds = getProjectlessThreadIds();
  const db = openReadOnlyDb();
  try {
    // Resolve human-readable project names from Codex's projects + project_roots tables
    const projectNameByRoot = new Map();
    try {
      const namedRoots = db
        .prepare(
          `SELECT pr.path, p.name
           FROM project_roots pr
           JOIN projects p ON p.id = pr.project_id
           WHERE pr.position = 0 AND p.name IS NOT NULL AND p.name <> ''`
        )
        .all();
      for (const nr of namedRoots) {
        if (nr.path && nr.name) {
          projectNameByRoot.set(nr.path, nr.name);
        }
      }
    } catch {
      // Older DB without projects/project_roots
    }

    const projectRows = db
      .prepare(
        `SELECT cwd, COUNT(*) AS count, MAX(updated_at) AS last_updated
         FROM threads
         WHERE cwd IS NOT NULL AND cwd <> '' AND (? = '' OR cwd = ?)
           AND (? = 1 OR archived = 0)
           AND (? = 1 OR source NOT LIKE '{"subagent"%')
         GROUP BY cwd
         ORDER BY last_updated DESC
         LIMIT 100`
      )
      .all(cwd.trim(), cwd.trim(), include_archived ? 1 : 0, include_subagents ? 1 : 0);

    // Map repoName -> primary non-worktree cwd so worktrees merge into their parent project
    const primaryCwdByRepo = new Map();
    for (const p of projectRows) {
      const wt = parseWorktreeInfo(p.cwd);
      if (!wt.isWorktree && wt.repoName && !primaryCwdByRepo.has(wt.repoName)) {
        primaryCwdByRepo.set(wt.repoName, p.cwd);
      }
    }

    const conditions = ['1=1'];
    const params = [];

    if (!include_archived) {
      conditions.push('archived = 0');
    }
    if (!include_subagents) {
      conditions.push(`source NOT LIKE '{"subagent"%'`);
    }
    if (cwd && cwd.trim()) {
      conditions.push('cwd = ?');
      params.push(cwd.trim());
    }
    if (query && query.trim()) {
      const q = `%${query.trim()}%`;
      conditions.push('(title LIKE ? OR name LIKE ? OR preview LIKE ? OR id LIKE ? OR cwd LIKE ?)');
      params.push(q, q, q, q, q);
    }

    const sql = `
      SELECT id, title, name, preview, cwd, source, model, tokens_used,
             archived, created_at, updated_at, git_branch, rollout_path
      FROM threads
      WHERE ${conditions.join(' AND ')}
      ORDER BY updated_at DESC
      LIMIT ?
    `;
    params.push(safeLimit);

    const rows = db.prepare(sql).all(...params);
    const sessions = rows.map((r) => {
      const rawCwd = r.cwd || '';
      const projectless = projectlessIds.has(r.id) || isProjectlessPath(rawCwd);
      const wt = parseWorktreeInfo(rawCwd);
      const projectKey = projectless
        ? '__projectless__'
        : wt.isWorktree
          ? primaryCwdByRepo.get(wt.repoName) || `project:${wt.repoName}`
          : rawCwd || '__projectless__';
      const resolvedName = projectless
        ? '无项目会话'
        : projectNameByRoot.get(projectKey) ||
          projectNameByRoot.get(rawCwd) ||
          wt.repoName ||
          (rawCwd ? path.basename(rawCwd) : '无项目会话');
      const rawTitle = r.name || r.title || r.preview || '(无标题)';
      const isRunning = isRolloutRunningFast(r.rollout_path);
      return {
        id: r.id,
        title: stripAttachedFilesWrapper(rawTitle) || '(无标题)',
        cwd: rawCwd,
        projectKey,
        projectName: resolvedName,
        isProjectless: projectless,
        isRunning,
        worktreeId: !projectless && wt.isWorktree ? wt.worktreeId : '',
        source: r.source || '',
        model: r.model || '',
        tokensUsed: Number(r.tokens_used || 0),
        archived: Boolean(r.archived),
        createdAt: Number(r.created_at || 0),
        updatedAt: Number(r.updated_at || 0),
        gitBranch: r.git_branch || '',
        hasLockFile: lockIds.has(r.id),
        hasRollout: Boolean(r.rollout_path && fs.existsSync(r.rollout_path)),
      };
    });

    const projects = projectRows.map((p) => ({
      cwd: p.cwd,
      name: path.basename(p.cwd) || p.cwd,
      count: Number(p.count || 0),
      lastUpdated: Number(p.last_updated || 0),
    }));

    return {
      unchanged: false,
      dbMtimeMs,
      projects,
      sessions,
      totalReturned: sessions.length,
      codexHome: CODEX_HOME,
      fetchedAt: Date.now(),
    };
  } finally {
    db.close();
  }
}

function isInjectedContextBlock(text) {
  if (!text) return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith('# AGENTS.md instructions') ||
    trimmed.startsWith('<environment_context>') ||
    trimmed.startsWith('<INSTRUCTIONS>') ||
    trimmed.startsWith('<permissions instructions>') ||
    trimmed.startsWith('<collaboration_mode>') ||
    trimmed.startsWith('<turn_aborted>')
  );
}

function stripAttachedFilesWrapper(text) {
  if (!text) return '';
  if (text.includes('# Files mentioned by the user:') && text.includes('## My request:')) {
    const idx = text.lastIndexOf('## My request:');
    if (idx !== -1) {
      return text.slice(idx + '## My request:'.length).trim();
    }
  }
  return text.trim();
}

function extractUserImages(content, fallbackDataUrlCount = 0) {
  const images = [];
  if (!Array.isArray(content)) return images;
  let localIdx = 0;
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'local_image' && typeof item.path === 'string') {
      images.push({
        path: item.path,
        name: path.basename(item.path),
        embedIndex: localIdx,
      });
      localIdx++;
    } else if (item.type === 'input_image' || item.type === 'image') {
      images.push({
        path: '',
        name: `image-${localIdx + 1}.png`,
        embedIndex: localIdx,
      });
      localIdx++;
    }
  }
  if (images.length === 0 && fallbackDataUrlCount > 0) {
    for (let k = 0; k < fallbackDataUrlCount; k++) {
      images.push({ path: '', name: `image-${k + 1}.png`, embedIndex: k });
    }
  }
  return images;
}

function extractTextParts(content) {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const item of content) {
    if (typeof item === 'string') {
      parts.push(item);
    } else if (item && typeof item === 'object') {
      if (typeof item.text === 'string') {
        parts.push(item.text);
      }
    }
  }
  return parts;
}

function truncateText(str, maxChars) {
  if (typeof str !== 'string') return '';
  if (str.length <= maxChars) return str;
  const omitted = str.length - maxChars;
  return `${str.slice(0, maxChars)}\n... (已截断 ${omitted} 字符)`;
}

function extractCommandText(item) {
  if (Array.isArray(item.command) && item.command.length > 0) {
    // Typical shape: ['/bin/zsh', '-lc', 'actual command...']
    if (
      item.command.length >= 3 &&
      (item.command[1] === '-lc' || item.command[1] === '-c') &&
      typeof item.command[2] === 'string'
    ) {
      return item.command[2];
    }
    return item.command.join(' ');
  }
  if (Array.isArray(item.parsed_cmd) && item.parsed_cmd[0]?.cmd) {
    return String(item.parsed_cmd[0].cmd);
  }
  return '';
}

function formatParsedCommandLabel(item, rawCmd) {
  const parsed = Array.isArray(item.parsed_cmd) ? item.parsed_cmd[0] : null;
  if (parsed && typeof parsed === 'object') {
    if (parsed.type === 'search' && parsed.query) {
      const target = parsed.path ? path.basename(String(parsed.path)) : '';
      return {
        icon: 'search',
        label: target
          ? `已在 ${target} 中搜索“${parsed.query}”`
          : `已搜索“${parsed.query}”`,
      };
    }
    if (parsed.type === 'read' && parsed.path) {
      return {
        icon: 'read',
        label: `已读取 ${parsed.path}`,
      };
    }
    if (parsed.type === 'list_files') {
      return {
        icon: 'search',
        label: parsed.path ? `已列出 ${parsed.path}` : '已列出目录文件',
      };
    }
  }
  const singleLine = rawCmd.replace(/\s+/g, ' ').trim();
  return {
    icon: 'cmd',
    label: singleLine,
  };
}

function parseQuestionReplyText(text) {
  const m = text.match(/<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]);
    if (!Array.isArray(arr) || !arr.length) return null;
    return arr
      .filter((x) => x && (x.question || x.answer))
      .map((x) => ({
        question: String(x.question || ''),
        answer: String(x.answer || ''),
      }));
  } catch {
    return null;
  }
}

function groupEventsIntoTurns(events) {
  const turns = [];
  let current = null;

  for (const ev of events) {
    if (ev.kind === 'user') {
      current = { user: ev, steps: [], answers: [], durationMs: 0 };
      turns.push(current);
      continue;
    }

    if (!current) {
      current = { user: null, steps: [], answers: [], durationMs: 0 };
      turns.push(current);
    }

    if (ev.kind === 'turn_duration') {
      if (ev.durationMs > 0) current.durationMs = ev.durationMs;
      continue;
    }

    if (ev.kind === 'question_reply') {
      // Remove any pending unanswered question prompt right before the reply
      current.answers = current.answers.filter((a) => !a.isQuestionPrompt);
      current.answers.push(ev);
      continue;
    }

    if (ev.kind === 'assistant' && ev.phase !== 'commentary') {
      current.answers.push(ev);
    } else {
      current.steps.push(ev);
    }
  }

  return turns;
}

function parseRolloutFile(
  rolloutPath,
  { maxToolOutputChars = 6000, beforeTurn = null, turnLimit = 12 } = {}
) {
  const stat = fs.statSync(rolloutPath);
  const raw = fs.readFileSync(rolloutPath, 'utf8');
  const lines = raw.split('\n');

  const nativeEvents = [];
  const legacyEvents = [];
  const legacyToolCallById = new Map();
  let lastModel = '';
  let lastTokenUsage = null;
  let originator = '';
  const activeTaskTurns = new Set();
  let lastTaskStartedAt = 0;
  let hasNativeItems = false;
  let lastRespUserImageLine = -1;
  let lastRespUserImageCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }

    const ts = obj.timestamp || '';
    const type = obj.type;
    const p = obj.payload;

    if (type === 'event_msg' && p && typeof p === 'object') {
      const et = p.type;
      const tid = p.turn_id || p.root_turn_id || 'default';
      if (et === 'task_started') {
        activeTaskTurns.add(tid);
        if (p.started_at) lastTaskStartedAt = Number(p.started_at) * 1000;
      } else if (et === 'task_complete') {
        activeTaskTurns.delete(tid);
        if (p.duration_ms) {
          const durEv = { kind: 'turn_duration', durationMs: Number(p.duration_ms), ts };
          nativeEvents.push(durEv);
          legacyEvents.push(durEv);
        }
      } else if (et === 'turn_aborted' || et === 'task_aborted') {
        activeTaskTurns.delete(tid);
      } else if (et === 'item_completed' && p.item && typeof p.item === 'object') {
        const item = p.item;
        const it = item.type;
        if (it === 'UserMessage') {
          hasNativeItems = true;
          const parts = extractTextParts(item.content).filter((t) => !isInjectedContextBlock(t));
          const rawText = parts.join('\n\n').trim();
          const hasEmbeddedLine =
            lastRespUserImageLine >= 0 && i - lastRespUserImageLine <= 3 ? lastRespUserImageLine : -1;
          const imgs = extractUserImages(
            item.content,
            hasEmbeddedLine >= 0 ? lastRespUserImageCount : 0
          ).map((img) => ({
            ...img,
            sourceLine: hasEmbeddedLine,
          }));
          if (rawText || imgs.length > 0) {
            const qReplies = parseQuestionReplyText(rawText);
            if (qReplies) {
              nativeEvents.push({
                kind: 'question_reply',
                ts,
                items: qReplies,
              });
            } else {
              const cleanText = stripAttachedFilesWrapper(rawText);
              nativeEvents.push({
                kind: 'user',
                ts,
                text: truncateText(cleanText, 20000),
                images: imgs.length > 0 ? imgs : undefined,
              });
            }
          }
        } else if (it === 'AgentMessage') {
          hasNativeItems = true;
          const parts = extractTextParts(item.content);
          const text = parts.join('\n\n').trim();
          const hasQuestions = Array.isArray(item.questions) && item.questions.length > 0;
          if (text) {
            nativeEvents.push({
              kind: 'assistant',
              phase: item.phase || 'final_answer',
              isQuestionPrompt: hasQuestions,
              ts,
              text: truncateText(text, 30000),
            });
          }
        } else if (it === 'CommandExecution') {
          hasNativeItems = true;
          const rawCmd = extractCommandText(item);
          const formatted = formatParsedCommandLabel(item, rawCmd);
          nativeEvents.push({
            kind: 'tool',
            callId: item.id || `cmd_${i}`,
            name: 'cmd',
            icon: formatted.icon,
            label: truncateText(formatted.label, 220),
            status: item.status || 'completed',
            exitCode: item.exit_code,
            ts,
            input: truncateText(rawCmd, 4000),
            output: truncateText(String(item.aggregated_output || ''), maxToolOutputChars),
          });
        } else if (it === 'McpToolCall') {
          hasNativeItems = true;
          if (item.tool === 'update_running_summary' && Array.isArray(item.arguments?.labels)) {
            const labels = item.arguments.labels;
            nativeEvents.push({
              kind: 'summary_marker',
              runningLabel: String(labels[0] || '正在处理'),
              doneLabel: String(labels[1] || '已完成'),
              subject: String(labels[2] || ''),
              ts,
            });
          } else {
            const toolLabel = item.server ? `${item.server} · ${item.tool}` : String(item.tool || 'mcp');
            const outText = extractTextParts(item.result?.content).join('\n');
            nativeEvents.push({
              kind: 'tool',
              callId: item.id || `mcp_${i}`,
              name: toolLabel,
              icon: 'cmd',
              label: toolLabel,
              status: item.status || 'completed',
              ts,
              input: truncateText(
                item.arguments ? JSON.stringify(item.arguments, null, 2) : '',
                3000
              ),
              output: truncateText(outText, maxToolOutputChars),
            });
          }
        } else if (it === 'Extension') {
          hasNativeItems = true;
          const q = item.query || item.action?.query || '';
          nativeEvents.push({
            kind: 'tool',
            callId: item.id || `ext_${i}`,
            name: item.kind || 'extension',
            icon: 'search',
            label: q ? `已搜索网络“${q}”` : String(item.kind || 'extension'),
            status: 'completed',
            ts,
            input: truncateText(q || JSON.stringify(item.action || {}, null, 2), 2000),
            output: truncateText(
              Array.isArray(item.results) && item.results.length
                ? JSON.stringify(item.results, null, 2)
                : '',
              maxToolOutputChars
            ),
          });
        }
        // Intentionally skip Reasoning summary_text to match Codex Desktop clean timeline
      }
      continue;
    }

    if (type === 'session_meta' && p && typeof p === 'object') {
      if (p.originator) originator = p.originator;
      continue;
    }

    if (type === 'turn_context' && p && typeof p === 'object') {
      if (p.model) lastModel = p.model;
      continue;
    }

    if (type === 'token_usage_record' && p && typeof p === 'object') {
      if (p.thread_token_usage) lastTokenUsage = p.thread_token_usage;
      continue;
    }

    // Legacy fallback collector + track embedded input_image lines for UserMessage
    if (type === 'response_item' && p && typeof p === 'object') {
      const ptype = p.type;
      if (ptype === 'message') {
        const role = p.role;
        if (role === 'user') {
          if (Array.isArray(p.content)) {
            const imgCount = p.content.filter(
              (c) => c && typeof c === 'object' && c.type === 'input_image' && typeof c.image_url === 'string'
            ).length;
            if (imgCount > 0) {
              lastRespUserImageLine = i;
              lastRespUserImageCount = imgCount;
            }
          }
          const parts = extractTextParts(p.content).filter((t) => !isInjectedContextBlock(t));
          const text = stripAttachedFilesWrapper(parts.join('\n\n').trim());
          if (text) {
            legacyEvents.push({ kind: 'user', ts, text: truncateText(text, 20000) });
          }
        } else if (role === 'assistant') {
          const parts = extractTextParts(p.content);
          const text = parts.join('\n\n').trim();
          if (text) {
            legacyEvents.push({
              kind: 'assistant',
              phase: p.phase || 'final_answer',
              ts,
              text: truncateText(text, 30000),
            });
          }
        }
      } else if (ptype === 'custom_tool_call' || ptype === 'function_call') {
        const callId = p.call_id || p.id || `call_${i}`;
        const inputRaw =
          typeof p.input === 'string'
            ? p.input
            : typeof p.arguments === 'string'
              ? p.arguments
              : p.input != null
                ? JSON.stringify(p.input, null, 2)
                : '';
        const item = {
          kind: 'tool',
          callId,
          name: p.name || 'tool',
          icon: 'cmd',
          label: truncateText(inputRaw.replace(/\s+/g, ' ').trim(), 160),
          status: p.status || 'completed',
          ts,
          input: truncateText(inputRaw, 3000),
          output: '',
        };
        legacyToolCallById.set(callId, item);
        legacyEvents.push(item);
      } else if (ptype === 'custom_tool_call_output' || ptype === 'function_call_output') {
        const callId = p.call_id;
        const outText = extractTextParts(p.output).join('');
        const target = callId ? legacyToolCallById.get(callId) : null;
        if (target) {
          target.output = truncateText(outText, maxToolOutputChars);
        }
      }
    }
  }

  const events = hasNativeItems ? nativeEvents : legacyEvents;

  // Consider session running if an uncompleted task_started exists AND file was touched recently (< 15 min)
  const recentlyUpdated = Date.now() - stat.mtimeMs < 15 * 60 * 1000;
  const isRunning = activeTaskTurns.size > 0 && recentlyUpdated;

  const allTurns = groupEventsIntoTurns(events).map((turn, idx, arr) => ({
    index: idx,
    isRunning: isRunning && idx === arr.length - 1 && turn.answers.length === 0,
    ...turn,
  }));
  const totalTurns = allTurns.length;
  const safeLimit = Math.max(1, Math.min(40, Number(turnLimit) || 12));
  const endIdx =
    beforeTurn != null && Number.isFinite(Number(beforeTurn))
      ? Math.max(0, Math.min(totalTurns, Number(beforeTurn)))
      : totalTurns;
  const startIdx = Math.max(0, endIdx - safeLimit);
  const turns = allTurns.slice(startIdx, endIdx);

  return {
    turns,
    totalTurns,
    startTurnIndex: startIdx,
    endTurnIndex: endIdx,
    hasMore: startIdx > 0,
    isRunning,
    lastTaskStartedAt,
    totalEvents: events.length,
    fileSize: stat.size,
    fileMtimeMs: stat.mtimeMs,
    lastModel,
    lastTokenUsage,
    originator,
  };
}

function parseHistoryDbSession(sessionId, { beforeTurn = null, turnLimit = 12, maxToolOutputChars = 6000 } = {}) {
  if (!fs.existsSync(HISTORY_DB_PATH)) return null;
  const hdb = new DatabaseSync(HISTORY_DB_PATH, { readOnly: true });
  try {
    const turnRows = hdb
      .prepare(
        `SELECT turn_id, status, duration_ms, rollout_ordinal
         FROM thread_turns
         WHERE thread_id = ?
         ORDER BY rollout_ordinal ASC`
      )
      .all(sessionId);

    if (!turnRows.length) return null;

    const totalTurns = turnRows.length;
    const safeLimit = Math.max(1, Math.min(40, Number(turnLimit) || 12));
    const endIdx =
      beforeTurn != null && Number.isFinite(Number(beforeTurn))
        ? Math.max(0, Math.min(totalTurns, Number(beforeTurn)))
        : totalTurns;
    const startIdx = Math.max(0, endIdx - safeLimit);
    const sliceTurns = turnRows.slice(startIdx, endIdx);

    const itemStmt = hdb.prepare(
      `SELECT item_id, item_type, item_json, created_at_ms
       FROM thread_items
       WHERE thread_id = ? AND turn_id = ?
       ORDER BY rollout_ordinal ASC`
    );

    const turns = [];
    let totalEvents = 0;

    for (let i = 0; i < sliceTurns.length; i++) {
      const tr = sliceTurns[i];
      const itemRows = itemStmt.all(sessionId, tr.turn_id);
      const turnObj = {
        index: startIdx + i,
        isRunning: tr.status === 'in_progress' || tr.status === 'running',
        durationMs: Number(tr.duration_ms || 0),
        user: null,
        steps: [],
        answers: [],
      };

      for (const ir of itemRows) {
        let item;
        try {
          item = JSON.parse(ir.item_json);
        } catch {
          continue;
        }
        const ts = ir.created_at_ms ? new Date(Number(ir.created_at_ms)).toISOString() : '';
        const it = String(item.type || ir.item_type || '');

        if (it === 'userMessage' || it === 'UserMessage') {
          const parts = extractTextParts(item.content).filter((t) => !isInjectedContextBlock(t));
          const rawText = parts.join('\n\n').trim();
          const imgs = extractUserImages(item.content, 0).map((img) => ({ ...img, sourceLine: -1 }));
          if (rawText || imgs.length > 0) {
            const qReplies = parseQuestionReplyText(rawText);
            if (qReplies) {
              turnObj.answers = turnObj.answers.filter((a) => !a.isQuestionPrompt);
              turnObj.answers.push({ kind: 'question_reply', ts, items: qReplies });
            } else {
              turnObj.user = {
                kind: 'user',
                ts,
                text: truncateText(stripAttachedFilesWrapper(rawText), 20000),
                images: imgs.length > 0 ? imgs : undefined,
              };
            }
            totalEvents++;
          }
        } else if (it === 'agentMessage' || it === 'AgentMessage') {
          const text =
            typeof item.text === 'string'
              ? item.text.trim()
              : extractTextParts(item.content).join('\n\n').trim();
          if (text) {
            const phase = item.phase || 'final_answer';
            const hasQuestions = Array.isArray(item.questions) && item.questions.length > 0;
            const ev = {
              kind: 'assistant',
              phase,
              isQuestionPrompt: hasQuestions,
              ts,
              text: truncateText(text, 30000),
            };
            if (phase === 'commentary') {
              turnObj.steps.push(ev);
            } else {
              turnObj.answers.push(ev);
            }
            totalEvents++;
          }
        } else if (it === 'commandExecution' || it === 'CommandExecution') {
          const rawCmd =
            typeof item.command === 'string' ? item.command : extractCommandText(item);
          const parsedCmd = item.parsedCmd || item.parsed_cmd;
          const formatted = formatParsedCommandLabel({ parsed_cmd: parsedCmd }, rawCmd);
          turnObj.steps.push({
            kind: 'tool',
            callId: item.id || ir.item_id,
            name: 'cmd',
            icon: formatted.icon,
            label: truncateText(formatted.label, 220),
            status: item.status || 'completed',
            exitCode: item.exitCode ?? item.exit_code,
            ts,
            input: truncateText(rawCmd, 4000),
            output: truncateText(
              String(item.aggregatedOutput || item.aggregated_output || ''),
              maxToolOutputChars
            ),
          });
          totalEvents++;
        } else if (it === 'mcpToolCall' || it === 'McpToolCall') {
          if (item.tool === 'update_running_summary' && Array.isArray(item.arguments?.labels)) {
            const labels = item.arguments.labels;
            turnObj.steps.push({
              kind: 'summary_marker',
              runningLabel: String(labels[0] || '正在处理'),
              doneLabel: String(labels[1] || '已完成'),
              subject: String(labels[2] || ''),
              ts,
            });
          } else {
            const toolLabel = item.server
              ? `${item.server} · ${item.tool}`
              : String(item.tool || 'mcp');
            const outText = extractTextParts(item.result?.content).join('\n');
            turnObj.steps.push({
              kind: 'tool',
              callId: item.id || ir.item_id,
              name: toolLabel,
              icon: 'cmd',
              label: toolLabel,
              status: item.status || 'completed',
              ts,
              input: truncateText(
                item.arguments ? JSON.stringify(item.arguments, null, 2) : '',
                3000
              ),
              output: truncateText(outText, maxToolOutputChars),
            });
          }
          totalEvents++;
        } else if (it === 'webSearch' || it === 'Extension') {
          const q = item.query || item.action?.query || '';
          turnObj.steps.push({
            kind: 'tool',
            callId: item.id || ir.item_id,
            name: 'web.search',
            icon: 'search',
            label: q ? `已搜索网络“${q}”` : '网络搜索',
            status: 'completed',
            ts,
            input: truncateText(q, 2000),
            output: '',
          });
          totalEvents++;
        }
      }

      if (turnObj.user || turnObj.steps.length || turnObj.answers.length) {
        turns.push(turnObj);
      }
    }

    const stat = fs.statSync(HISTORY_DB_PATH);
    return {
      turns,
      totalTurns,
      startTurnIndex: startIdx,
      endTurnIndex: endIdx,
      hasMore: startIdx > 0,
      isRunning: turns.some((t) => t.isRunning),
      totalEvents,
      fileSize: stat.size,
      fileMtimeMs: stat.mtimeMs,
      fromHistoryDb: true,
    };
  } finally {
    hdb.close();
  }
}

function getSessionDetail(
  sessionId,
  { beforeTurn = null, turnLimit = 12, knownMtimeMs = 0, knownSize = -1 } = {}
) {
  if (!sessionId || typeof sessionId !== 'string') {
    throw new Error('session_id is required');
  }
  const db = openReadOnlyDb();
  let row;
  try {
    row = db
      .prepare(
        `SELECT id, title, name, preview, cwd, source, model, tokens_used,
                archived, created_at, updated_at, git_branch, rollout_path
         FROM threads
         WHERE id = ?`
      )
      .get(sessionId.trim());
  } finally {
    db.close();
  }

  if (!row) {
    throw new Error(`Session not found: ${sessionId}`);
  }

  // Ultra-fast short-circuit: if rollout file mtime & size haven't changed, skip reading/parsing!
  if (
    beforeTurn == null &&
    knownMtimeMs > 0 &&
    knownSize >= 0 &&
    row.rollout_path &&
    fs.existsSync(row.rollout_path)
  ) {
    const stat = fs.statSync(row.rollout_path);
    if (Math.abs(stat.mtimeMs - knownMtimeMs) < 1 && stat.size === knownSize) {
      return {
        unchanged: true,
        sessionId: row.id,
        fileMtimeMs: stat.mtimeMs,
        fileSize: stat.size,
        fetchedAt: Date.now(),
      };
    }
  }

  const lockIds = getLockFileIds();

  const wt = parseWorktreeInfo(row.cwd || '');
  const meta = {
    id: row.id,
    title: row.name || row.title || row.preview || '(无标题)',
    cwd: row.cwd || '',
    projectName: wt.repoName || (row.cwd ? path.basename(row.cwd) : ''),
    worktreeId: wt.isWorktree ? wt.worktreeId : '',
    source: row.source || '',
    model: row.model || '',
    tokensUsed: Number(row.tokens_used || 0),
    archived: Boolean(row.archived),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    gitBranch: row.git_branch || '',
    hasLockFile: lockIds.has(row.id),
    rolloutPath: row.rollout_path || '',
    codexDeepLink: `codex://threads/${row.id}`,
  };

  if (!row.rollout_path || !fs.existsSync(row.rollout_path)) {
    const historyParsed = parseHistoryDbSession(row.id, { beforeTurn, turnLimit });
    if (historyParsed) {
      return {
        session: meta,
        ...historyParsed,
        missingRollout: false,
        fetchedAt: Date.now(),
      };
    }
    return {
      session: meta,
      turns: [],
      totalTurns: 0,
      startTurnIndex: 0,
      endTurnIndex: 0,
      hasMore: false,
      totalEvents: 0,
      missingRollout: true,
      fetchedAt: Date.now(),
    };
  }

  const parsed = parseRolloutFile(row.rollout_path, { beforeTurn, turnLimit });
  if (parsed.lastModel && !meta.model) {
    meta.model = parsed.lastModel;
  }

  return {
    session: meta,
    ...parsed,
    missingRollout: false,
    fetchedAt: Date.now(),
  };
}

function getSessionImage({ session_id, source_line = -1, embed_index = 0, image_path = '' }) {
  if (!session_id || typeof session_id !== 'string') {
    throw new Error('session_id is required');
  }

  // First try reading embedded base64 from the session's rollout file (never expires)
  const db = openReadOnlyDb();
  let rolloutPath = '';
  try {
    const row = db.prepare('SELECT rollout_path FROM threads WHERE id = ?').get(session_id.trim());
    rolloutPath = row?.rollout_path || '';
  } finally {
    db.close();
  }

  if (rolloutPath && fs.existsSync(rolloutPath) && Number(source_line) >= 0) {
    const raw = fs.readFileSync(rolloutPath, 'utf8');
    const lines = raw.split('\n');
    const lineStr = lines[Number(source_line)];
    if (lineStr) {
      try {
        const obj = JSON.parse(lineStr);
        const content = obj?.payload?.content;
        if (Array.isArray(content)) {
          const imgs = content.filter(
            (c) => c && typeof c === 'object' && c.type === 'input_image' && typeof c.image_url === 'string'
          );
          const picked = imgs[Number(embed_index) || 0];
          if (picked?.image_url && picked.image_url.startsWith('data:image/')) {
            return { dataUrl: picked.image_url, source: 'embedded' };
          }
        }
      } catch {
        // fall through to local file
      }
    }
  }

  // Fallback: read local file if it still exists on disk and is an image
  if (image_path && typeof image_path === 'string') {
    image_path = resolveSessionPath(session_id, image_path);
    const ext = path.extname(image_path).toLowerCase();
    const mimeMap = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
    };
    const mime = mimeMap[ext];
    if (mime) {
      const stat = fs.statSync(image_path);
      if (stat.isFile() && stat.size <= 5 * 1024 * 1024) {
        const b64 = fs.readFileSync(image_path).toString('base64');
        return { dataUrl: `data:${mime};base64,${b64}`, source: 'disk' };
      }
    }
  }

  return { dataUrl: '', source: 'missing' };
}

function resolveSessionPath(sessionId, filePath) {
  if (typeof sessionId !== 'string' || typeof filePath !== 'string' || !filePath) {
    throw new Error('A session and local path are required');
  }
  const db = openReadOnlyDb();
  let row;
  try {
    row = db.prepare('SELECT cwd FROM threads WHERE id = ?').get(sessionId);
  } finally {
    db.close();
  }
  if (!row?.cwd || !path.isAbsolute(row.cwd)) throw new Error('Session workspace unavailable');
  const root = fs.realpathSync(row.cwd);
  const target = fs.realpathSync(path.resolve(root, filePath));
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('File is outside the session workspace');
  }
  return target;
}

function readLocalFilePreview(cleanPath, lineHint = 0) {
  const stat = fs.statSync(cleanPath);
  if (stat.isDirectory()) {
    const entries = fs.readdirSync(cleanPath).slice(0, 200);
    return {
      path: cleanPath,
      name: path.basename(cleanPath),
      kind: 'directory',
      entries,
      lineHint: 0,
    };
  }

  const ext = path.extname(cleanPath).toLowerCase();
  const imgMime = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  }[ext];

  if (imgMime) {
    if (stat.size > 5 * 1024 * 1024) {
      throw new Error('图片超过 5 MiB，请用系统默认应用打开');
    }
    const b64 = fs.readFileSync(cleanPath).toString('base64');
    return {
      path: cleanPath,
      name: path.basename(cleanPath),
      kind: 'image',
      dataUrl: `data:${imgMime};base64,${b64}`,
      lineHint: 0,
    };
  }

  if (!stat.isFile()) throw new Error('Only regular files can be previewed');
  const maxBytes = 350 * 1024;
  const fd = fs.openSync(cleanPath, 'r');
  let content = '';
  let truncated = false;
  try {
    const readLen = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, 0);
    content = buf.toString('utf8');
    truncated = stat.size > maxBytes;
  } finally {
    fs.closeSync(fd);
  }

  return {
    path: cleanPath,
    name: path.basename(cleanPath),
    ext,
    kind: ext === '.md' || ext === '.markdown' ? 'markdown' : 'text',
    content,
    truncated,
    size: stat.size,
    lineHint: Number(lineHint) || 0,
  };
}

function openPathInOs(cleanPath) {
  const cmd = process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';
  const args = [cleanPath];
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err) => {
      if (err) reject(err);
      else resolve({ ok: true, path: cleanPath });
    });
  });
}

const server = new Server(
  {
    name: 'codex-viewer',
    version: JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8')).version,
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Codex Session Viewer',
      description: 'Read-only Codex session viewer (never acquires writer locks)',
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource: ${request.params.uri}`);
  }
  const html = fs.readFileSync(APP_HTML_PATH, 'utf8');
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_codex_viewer',
      description:
        'Open the read-only Codex Session Viewer panel to browse and inspect local Codex sessions without acquiring any writer lock.',
      inputSchema: {
        type: 'object',
        properties: {
          cwd: {
            type: 'string',
            description: 'Optional workspace directory path to filter sessions by.',
          },
          session_id: {
            type: 'string',
            description: 'Optional Codex session UUID to open directly.',
          },
        },
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Codex Viewer' },
            { type: 'global', title: 'Codex Viewer' },
          ],
        },
      },
    },
    {
      name: 'read_panel_chunk',
      description: 'Read one part of a pending panel response.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, index: { type: 'integer', minimum: 1 } },
        required: ['id', 'index'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'list_codex_sessions',
      description: 'Read-only query of local Codex sessions from state_5.sqlite.',
      inputSchema: {
        type: 'object',
        properties: {
          cwd: { type: 'string' },
          query: { type: 'string' },
          include_archived: { type: 'boolean' },
          include_subagents: { type: 'boolean' },
          limit: { type: 'number' },
          known_db_mtime_ms: { type: 'number' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'get_codex_session',
      description: 'Read-only paginated parse of a Codex session rollout JSONL transcript.',
      inputSchema: {
        type: 'object',
        required: ['session_id'],
        properties: {
          session_id: { type: 'string' },
          before_turn: { type: 'number' },
          turn_limit: { type: 'number' },
          known_mtime_ms: { type: 'number' },
          known_size: { type: 'number' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'get_codex_image',
      description: 'Read-only fetch of an attached image data URL from a Codex session.',
      inputSchema: {
        type: 'object',
        required: ['session_id'],
        properties: {
          session_id: { type: 'string' },
          source_line: { type: 'number' },
          embed_index: { type: 'number' },
          image_path: { type: 'string' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'save_viewer_state',
      description: 'Persist Codex Viewer UI state (expanded/collapsed sidebar groups, custom groups, ordering, filters, last session).',
      inputSchema: {
        type: 'object',
        properties: {
          collapsedGroups: { type: 'array', items: { type: 'string' } },
          expandedGroups: { type: 'array', items: { type: 'string' } },
          includeArchived: { type: 'boolean' },
          includeSubagents: { type: 'boolean' },
          lastSelectedId: { type: 'string' },
          customGroups: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
              },
            },
          },
          projectCategoryMap: { type: 'object' },
          categoryOrder: { type: 'array', items: { type: 'string' } },
          projectOrderMap: { type: 'object' },
          sessionOrderMap: { type: 'object' },
          scrollPositions: { type: 'object' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'read_local_file',
      description: 'Read-only preview of a local file referenced in a Codex session.',
      inputSchema: {
        type: 'object',
        required: ['session_id', 'file_path'],
        properties: {
          session_id: { type: 'string' },
          file_path: { type: 'string' },
          line: { type: 'number' },
          path_only: { type: 'boolean' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'open_in_os',
      description: 'Open a local file or folder with macOS default application.',
      inputSchema: {
        type: 'object',
        required: ['session_id', 'file_path'],
        properties: {
          session_id: { type: 'string' },
          file_path: { type: 'string' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    if (name === 'read_panel_chunk') {
      return { content: [], structuredContent: readPanelChunk(args.id, args.index) };
    }
    const pack = value => packPanelData(value, request.params._meta?.['codex-viewer/gzip'] === true);
    if (name === 'open_codex_viewer') {
      const uiState = loadUiState();
      const listing = listProjectsAndSessions({
        cwd: typeof args.cwd === 'string' ? args.cwd : '',
        include_archived: Boolean(uiState?.includeArchived),
        include_subagents: Boolean(uiState?.includeSubagents),
        limit: 180,
      });
      const initialSessionId =
        typeof args.session_id === 'string' && args.session_id
          ? args.session_id
          : typeof uiState?.lastSelectedId === 'string'
            ? uiState.lastSelectedId
            : '';
      const initialCwd = typeof args.cwd === 'string' ? args.cwd.trim() : '';
      const visibleSelection = !initialCwd || listing.sessions.some(s => s.id === initialSessionId);
      return {
        content: [
          {
            type: 'text',
            text: `Opened Codex Viewer (${listing.sessions.length} sessions across ${listing.projects.length} projects).`,
          },
        ],
        _meta: {
          viewer: packPanelData({
            ...listing,
            initialSessionId: visibleSelection ? initialSessionId : '',
            initialCwd,
            uiState,
          }),
        },
      };
    }

    if (name === 'list_codex_sessions') {
      const listing = listProjectsAndSessions(args);
      if (listing.unchanged) {
        return {
          content: [{ type: 'text', text: 'Unchanged.' }],
          structuredContent: listing,
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: `Found ${listing.sessions.length} Codex sessions.`,
          },
        ],
        structuredContent: pack({
          ...listing,
          uiState: loadUiState(),
        }),
      };
    }

    if (name === 'get_codex_session') {
      const detail = getSessionDetail(args.session_id, {
        beforeTurn: args.before_turn != null ? Number(args.before_turn) : null,
        turnLimit: args.turn_limit != null ? Number(args.turn_limit) : 12,
        knownMtimeMs: args.known_mtime_ms != null ? Number(args.known_mtime_ms) : 0,
        knownSize: args.known_size != null ? Number(args.known_size) : -1,
      });
      if (detail.unchanged) {
        return {
          content: [{ type: 'text', text: 'Unchanged.' }],
          structuredContent: pack(detail),
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: `Loaded session ${detail.session.id} (${detail.turns.length}/${detail.totalTurns} turns).`,
          },
        ],
        structuredContent: pack(detail),
      };
    }

    if (name === 'get_codex_image') {
      const img = getSessionImage(args);
      return {
        content: [{ type: 'text', text: img.dataUrl ? 'Image loaded.' : 'Image unavailable.' }],
        structuredContent: pack(img),
      };
    }

    if (name === 'save_viewer_state') {
      const saved = saveUiState(args);
      return {
        content: [{ type: 'text', text: 'UI state saved.' }],
        structuredContent: pack({ ok: true, uiState: saved }),
      };
    }

    if (name === 'read_local_file') {
      const file = resolveSessionPath(args.session_id, args.file_path);
      if (args.path_only === true) {
        return { content: [], structuredContent: { path: file } };
      }
      const preview = readLocalFilePreview(file, args.line);
      return {
        content: [{ type: 'text', text: `Loaded file ${preview.name}.` }],
        structuredContent: pack(preview),
      };
    }

    if (name === 'open_in_os') {
      const res = await openPathInOs(resolveSessionPath(args.session_id, args.file_path));
      return {
        content: [{ type: 'text', text: `Opened ${res.path}.` }],
        structuredContent: res,
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    const message = name === 'open_codex_viewer'
      ? 'Could not open the local Codex database. Check CODEX_HOME and the supported schema in the README.'
      : err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [{ type: 'text', text: `Error: ${message}` }],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[codex-viewer] fatal:', err);
  process.exit(1);
});
