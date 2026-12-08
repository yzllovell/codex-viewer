import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import manifest from '../plugin.json';
import { Marked } from 'marked';
import { z } from 'zod';

interface ProjectSummary {
  cwd: string;
  name: string;
  count: number;
  lastUpdated: number;
}

interface SessionSummary {
  id: string;
  title: string;
  cwd: string;
  projectKey?: string;
  projectName: string;
  isProjectless?: boolean;
  isRunning?: boolean;
  worktreeId?: string;
  source: string;
  model: string;
  tokensUsed: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  gitBranch: string;
  hasLockFile: boolean;
  hasRollout: boolean;
}

interface AttachedImage {
  path: string;
  name: string;
  embedIndex: number;
  sourceLine: number;
}

interface CustomGroup {
  id: string;
  name: string;
}

interface ScrollPosEntry {
  scrollTop: number;
  atBottom: boolean;
}

interface PersistedUiState {
  collapsedGroups?: string[];
  expandedGroups?: string[];
  includeArchived?: boolean;
  includeSubagents?: boolean;
  lastSelectedId?: string;
  customGroups?: CustomGroup[];
  projectCategoryMap?: Record<string, string>;
  categoryOrder?: string[];
  projectOrderMap?: Record<string, string[]>;
  sessionOrderMap?: Record<string, string[]>;
  scrollPositions?: Record<string, ScrollPosEntry>;
}

interface TimelineEvent {
  kind: 'user' | 'assistant' | 'tool' | 'reasoning' | 'summary_marker' | 'question_reply';
  ts?: string;
  text?: string;
  images?: AttachedImage[];
  phase?: string;
  callId?: string;
  name?: string;
  icon?: 'cmd' | 'search' | 'read';
  label?: string;
  status?: string;
  exitCode?: number;
  input?: string;
  output?: string;
  runningLabel?: string;
  doneLabel?: string;
  subject?: string;
  items?: Array<{ question: string; answer: string }>;
}

interface Turn {
  index: number;
  isRunning?: boolean;
  durationMs?: number;
  user?: TimelineEvent | null;
  steps: TimelineEvent[];
  answers: TimelineEvent[];
}

interface SessionDetail {
  session: SessionSummary & {
    rolloutPath?: string;
    codexDeepLink?: string;
  };
  turns: Turn[];
  totalTurns: number;
  startTurnIndex: number;
  endTurnIndex: number;
  hasMore: boolean;
  isRunning?: boolean;
  totalEvents: number;
  fileSize?: number;
  fileMtimeMs?: number;
  missingRollout?: boolean;
  fetchedAt: number;
}

interface ProjectGroup {
  cwd: string;
  name: string;
  isCustom?: boolean;
  lastUpdated: number;
  sessions: SessionSummary[];
}

const ICONS = {
  search: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  refresh: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
  chevronDown: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
  chevronRight: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
  folder: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
  lock: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  terminal: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="16" x="3" y="4" rx="2"/><polyline points="7 10 10 13 7 16"/><line x1="13" x2="17" y1="16" y2="16"/></svg>`,
  file: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>`,
  copy: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  back: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
  live: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4"/></svg>`,
  spark: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  up: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>`,
  plus: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`,
  tag: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2Z"/><path d="M7 7h.01"/></svg>`,
  edit: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`,
  close: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
};

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
});

const codeStore = new Map<string, string>();
let codeSeq = 0;

markedInstance.use({
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }) {
      const trimmed = (href || '').trim();
      let safeHref = '';
      if (/^(https?:|mailto:|file:|codex:)/i.test(trimmed)) {
        safeHref = trimmed;
      } else if (trimmed.startsWith('/')) {
        safeHref = `file://${trimmed}`;
      }
      const label = this.parser.parseInline(tokens);
      if (!safeHref) return label;
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : ` title="${escapeHtml(safeHref)}"`;
      return `<a href="${escapeHtml(safeHref)}" data-href="${escapeHtml(safeHref)}"${titleAttr}>${label}</a>`;
    },
    image({ text, href }) {
      const label = escapeHtml(text || 'Image');
      return /^https?:\/\//i.test(href)
        ? `<a href="${escapeHtml(href)}" data-href="${escapeHtml(href)}">${label}</a>`
        : label;
    },
    code({ text, lang }) {
      const id = `code_${++codeSeq}`;
      codeStore.set(id, text);
      const langLabel = (lang || 'text').split(/\s+/)[0];
      return `
        <div class="code-block">
          <div class="code-header">
            <span class="code-lang">${escapeHtml(langLabel)}</span>
            <button type="button" class="code-copy" data-code-id="${id}">复制</button>
          </div>
          <pre><code>${escapeHtml(text)}</code></pre>
        </div>
      `;
    },
  },
});

function renderMarkdown(raw: string): string {
  if (!raw) return '';
  try {
    return markedInstance.parse(raw) as string;
  } catch {
    return `<p>${escapeHtml(raw)}</p>`;
  }
}

const PAGE_SIZE = 12;

const state = {
  projects: [] as ProjectSummary[],
  sessions: [] as SessionSummary[],
  collapsedGroups: new Set<string>(),
  expandedGroups: new Set<string>(),
  customGroups: [] as CustomGroup[],
  projectCategoryMap: {} as Record<string, string>,
  categoryOrder: [] as string[],
  projectOrderMap: {} as Record<string, string[]>,
  sessionOrderMap: {} as Record<string, string[]>,
  scrollPositions: {} as Record<string, ScrollPosEntry>,
  creatingGroup: false,
  renamingGroupId: '',
  initializedGroups: false,
  selectedId: '',
  detail: null as SessionDetail | null,
  query: '',
  cwd: '',
  includeArchived: false,
  includeSubagents: false,
  loadingList: false,
  loadingDetail: false,
  loadingOlder: false,
  lastDbMtimeMs: 0,
  error: '',
  toast: '',
  lightboxSrc: '',
  canSendMessage: false,
  canOpenLinks: false,
  mobileView: 'list' as 'list' | 'detail',
};

interface FilePreviewState {
  path: string;
  name: string;
  kind: 'markdown' | 'text' | 'image' | 'directory';
  content?: string;
  dataUrl?: string;
  entries?: string[];
  truncated?: boolean;
  lineHint?: number;
  loading?: boolean;
  error?: string;
}

let dragPayload: { type: 'category' | 'project' | 'session'; id: string; parentKey?: string } | null = null;
let filePreview: FilePreviewState | null = null;

// Preserve user's open/close state of <details> across live refreshes
const disclosureState = new Map<string, boolean>();
// Cache lazily fetched image data URLs
const imageCache = new Map<string, string>();
const imagePending = new Set<string>();

let detailPollTimer: number | null = null;
let listPollTimer: number | null = null;
let detailPollInFlight = false;
let listPollInFlight = false;
let lastUserScrollAt = 0;
let userInteractedWithScroll = false;
let restoringScroll = false;
let lastTimelineClientHeight = 0;
let pendingScrollTarget: { sessionId: string; target: 'bottom' | number; until: number } | null = null;
let timelineResizeObserver: ResizeObserver | null = null;
let scrollSaveTimer: number | null = null;
let searchDebounceTimer: number | null = null;
let toastTimer: number | null = null;

const app = new App({ name: 'Codex Viewer', version: manifest.version }, {});

function showToast(msg: string) {
  state.toast = msg;
  renderToast();
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    state.toast = '';
    renderToast();
  }, 1800);
}

function startDefaultAutoSync() {
  if (!detailPollTimer) {
    detailPollTimer = window.setInterval(() => {
      if (!state.selectedId || detailPollInFlight || state.loadingDetail || state.loadingOlder) return;
      if (document.hidden) return;
      if (Date.now() - lastUserScrollAt < 450) return;
      void fetchSessionDetail(state.selectedId, true);
    }, 2500);
  }
  if (!listPollTimer) {
    listPollTimer = window.setInterval(() => {
      if (listPollInFlight || state.loadingList || state.creatingGroup || state.renamingGroupId) return;
      if (document.hidden || dragPayload) return;
      void fetchSessionList(true);
    }, 8000);
  }
}

function formatCompactTime(unixSec: number): string {
  if (!unixSec) return '';
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 86400 * 14) return `${Math.floor(diffSec / 86400)}d`;
  const d = new Date(unixSec * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatIsoShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDurationChinese(durationMs?: number, startIso?: string, endIso?: string): string {
  let sec = 0;
  if (durationMs && durationMs > 0) {
    sec = Math.round(durationMs / 1000);
  } else if (startIso && endIso) {
    const a = Date.parse(startIso);
    const b = Date.parse(endIso);
    if (!Number.isNaN(a) && !Number.isNaN(b) && b > a) {
      sec = Math.round((b - a) / 1000);
    }
  }
  if (sec < 1) return '';
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m}分钟 ${s}秒` : `${m}分钟`;
}

function summarizeToolInput(input: string): string {
  const clean = (input || '').trim();
  if (!clean) return '';

  const cmdMatch = clean.match(/cmd\s*:\s*[`'"]([^`'"]{2,120})/);
  if (cmdMatch) return cmdMatch[1].replace(/\s+/g, ' ').trim();

  const arrMatch = clean.match(/Promise\.allSettled\(\s*\[\s*[`'"]([^`'"]{2,100})/);
  if (arrMatch) return arrMatch[1].replace(/\s+/g, ' ').trim();

  if (clean.startsWith('{')) {
    try {
      const obj = JSON.parse(clean) as Record<string, unknown>;
      const pick = obj.cmd || obj.command || obj.path || obj.file_path || obj.query || obj.url;
      if (typeof pick === 'string') return pick.replace(/\s+/g, ' ').slice(0, 90);
    } catch {
      // ignore
    }
  }

  return clean.replace(/\s+/g, ' ').slice(0, 84);
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制 ${label}`);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(`已复制 ${label}`);
  }
}

function applyPersistedUiState(uiState?: PersistedUiState | null) {
  if (!uiState) return;
  if (Array.isArray(uiState.collapsedGroups)) {
    state.collapsedGroups = new Set(uiState.collapsedGroups);
    state.initializedGroups = true;
  }
  if (Array.isArray(uiState.expandedGroups)) {
    state.expandedGroups = new Set(uiState.expandedGroups);
  }
  if (typeof uiState.includeArchived === 'boolean') {
    state.includeArchived = uiState.includeArchived;
  }
  if (typeof uiState.includeSubagents === 'boolean') {
    state.includeSubagents = uiState.includeSubagents;
  }
  if (Array.isArray(uiState.customGroups)) {
    state.customGroups = uiState.customGroups.filter((g) => g && g.id && g.name);
  }
  if (uiState.projectCategoryMap && typeof uiState.projectCategoryMap === 'object') {
    state.projectCategoryMap = { ...uiState.projectCategoryMap };
  }
  if (Array.isArray(uiState.categoryOrder)) {
    state.categoryOrder = [...uiState.categoryOrder];
  }
  if (uiState.projectOrderMap && typeof uiState.projectOrderMap === 'object') {
    state.projectOrderMap = { ...uiState.projectOrderMap };
  }
  if (uiState.sessionOrderMap && typeof uiState.sessionOrderMap === 'object') {
    state.sessionOrderMap = { ...uiState.sessionOrderMap };
  }
  if (uiState.scrollPositions && typeof uiState.scrollPositions === 'object') {
    state.scrollPositions = { ...uiState.scrollPositions };
  }
}

function recordCurrentScroll(persistNow = false) {
  if (restoringScroll || !userInteractedWithScroll) return;
  const sid = state.detail?.session.id;
  const scroller = document.getElementById('timeline-scroll');
  if (!sid || !scroller || scroller.clientHeight === 0) return;
  const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60;
  state.scrollPositions[sid] = {
    scrollTop: Math.round(scroller.scrollTop),
    atBottom,
  };
  // Cap persisted entries to the most recent 60 sessions
  const keys = Object.keys(state.scrollPositions);
  if (keys.length > 60) {
    for (const oldKey of keys.slice(0, keys.length - 60)) {
      delete state.scrollPositions[oldKey];
    }
  }
  if (persistNow) {
    persistUiState();
  } else {
    if (scrollSaveTimer) window.clearTimeout(scrollSaveTimer);
    scrollSaveTimer = window.setTimeout(() => {
      persistUiState();
    }, 500);
  }
}

function flushPendingScroll() {
  if (!pendingScrollTarget) return;
  const sid = state.detail?.session.id;
  if (!sid || sid !== pendingScrollTarget.sessionId) {
    pendingScrollTarget = null;
    restoringScroll = false;
    return;
  }
  const scroller = document.getElementById('timeline-scroll');
  if (!scroller || scroller.clientHeight === 0) {
    // Still hidden or unlaid-out; keep pending until ResizeObserver/visibilitychange fires
    return;
  }
  restoringScroll = true;
  const target = pendingScrollTarget.target;
  scroller.scrollTop =
    target === 'bottom' ? scroller.scrollHeight : Math.min(target, scroller.scrollHeight);

  if (Date.now() >= pendingScrollTarget.until) {
    pendingScrollTarget = null;
    window.setTimeout(() => {
      restoringScroll = false;
    }, 60);
  }
}

function restoreCurrentSessionScroll() {
  const sid = state.detail?.session.id;
  if (!sid) return;
  const saved = state.scrollPositions[sid];
  if (saved && !saved.atBottom && saved.scrollTop > 20) {
    scheduleScrollRestore(sid, saved.scrollTop);
  } else {
    scheduleScrollRestore(sid, 'bottom');
  }
}

function scheduleScrollRestore(sessionId: string, target: 'bottom' | number) {
  userInteractedWithScroll = false;
  restoringScroll = true;
  pendingScrollTarget = {
    sessionId,
    target,
    until: Date.now() + 600,
  };
  flushPendingScroll();
  window.requestAnimationFrame(() => {
    flushPendingScroll();
    window.requestAnimationFrame(() => {
      flushPendingScroll();
    });
  });
  window.setTimeout(() => {
    flushPendingScroll();
    if (pendingScrollTarget && pendingScrollTarget.sessionId === sessionId) {
      pendingScrollTarget = null;
      restoringScroll = false;
    }
  }, 650);
}

function persistUiState() {
  void app
    .callServerTool({
      name: 'save_viewer_state',
      arguments: {
        collapsedGroups: Array.from(state.collapsedGroups),
        expandedGroups: Array.from(state.expandedGroups),
        includeArchived: state.includeArchived,
        includeSubagents: state.includeSubagents,
        lastSelectedId: state.selectedId,
        customGroups: state.customGroups,
        projectCategoryMap: state.projectCategoryMap,
        categoryOrder: state.categoryOrder,
        projectOrderMap: state.projectOrderMap,
        sessionOrderMap: state.sessionOrderMap,
        scrollPositions: state.scrollPositions,
      },
    })
    .catch(() => {
      // ignore persistence errors
    });
}

function makeImageKey(sessionId: string, img: AttachedImage): string {
  return `${sessionId}:${img.sourceLine}:${img.embedIndex}:${img.path}`;
}

async function ensureImageLoaded(sessionId: string, img: AttachedImage) {
  const key = makeImageKey(sessionId, img);
  if (imageCache.has(key) || imagePending.has(key)) return;
  imagePending.add(key);
  try {
    const res = await app.callServerTool({
      name: 'get_codex_image',
      arguments: {
        session_id: sessionId,
        source_line: img.sourceLine,
        embed_index: img.embedIndex,
        image_path: img.path,
      },
    });
    const sc = res.structuredContent as { dataUrl?: string } | undefined;
    imageCache.set(key, sc?.dataUrl || '');
  } catch {
    imageCache.set(key, '');
  } finally {
    imagePending.delete(key);
    // Update matching placeholder/img in-place without full scroll jump
    const dataUrl = imageCache.get(key) || '';
    document.querySelectorAll<HTMLElement>(`[data-img-key="${CSS.escape(key)}"]`).forEach((el) => {
      if (dataUrl) {
        const imgEl = document.createElement('img');
        imgEl.className = 'user-img-thumb';
        imgEl.src = dataUrl;
        imgEl.alt = img.name || 'image';
        imgEl.title = '点击查看大图';
        imgEl.dataset.lightboxSrc = dataUrl;
        imgEl.addEventListener('click', () => {
          state.lightboxSrc = dataUrl;
          renderLightbox();
        });
        el.replaceWith(imgEl);
      } else {
        el.textContent = `图片不可用 (${img.name || 'image'})`;
      }
    });
  }
}

function renderLightbox() {
  let el = document.getElementById('lightbox');
  if (!state.lightboxSrc) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'lightbox';
    el.className = 'lightbox-backdrop';
    el.addEventListener('click', () => {
      state.lightboxSrc = '';
      renderLightbox();
    });
    document.body.appendChild(el);
  }
  el.innerHTML = `<img class="lightbox-img" src="${escapeHtml(state.lightboxSrc)}" alt="preview" />`;
}

function renderFileDrawer() {
  let el = document.getElementById('file-drawer-root');
  if (!filePreview) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'file-drawer-root';
    document.body.appendChild(el);
  }

  const fp = filePreview;
  let bodyHtml = '';
  if (fp.loading) {
    bodyHtml = `<div class="empty-state"><div class="empty-sub">正在读取文件...</div></div>`;
  } else if (fp.error) {
    bodyHtml = `<div class="empty-state"><div class="empty-title">无法预览文件</div><div class="empty-sub">${escapeHtml(fp.error)}</div></div>`;
  } else if (fp.kind === 'image' && fp.dataUrl) {
    bodyHtml = `<div style="display:flex;justify-content:center"><img src="${escapeHtml(fp.dataUrl)}" style="max-width:100%;border-radius:8px" /></div>`;
  } else if (fp.kind === 'markdown') {
    bodyHtml = `<div class="md">${renderMarkdown(fp.content || '')}</div>`;
  } else if (fp.kind === 'directory') {
    bodyHtml = `<div class="md"><ul>${(fp.entries || []).map((e) => `<li class="mono">${escapeHtml(e)}</li>`).join('')}</ul></div>`;
  } else {
    const lines = (fp.content || '').split('\n');
    const hl = fp.lineHint || 0;
    const rows = lines
      .map(
        (line, idx) =>
          `<tr id="fl-${idx + 1}" class="${hl === idx + 1 ? 'hl-line' : ''}"><td class="ln">${idx + 1}</td><td class="lc">${escapeHtml(line)}</td></tr>`
      )
      .join('');
    bodyHtml = `${fp.truncated ? `<div class="notice-bar" style="margin-bottom:10px">文件较大，仅预览前 350 KiB</div>` : ''}<table class="code-lines">${rows}</table>`;
  }

  el.innerHTML = `
    <div class="drawer-backdrop" id="drawer-backdrop">
      <div class="file-drawer" id="file-drawer-box">
        <div class="drawer-header">
          <div class="drawer-title-wrap">
            <div class="drawer-filename">${escapeHtml(fp.name || '文件预览')}</div>
            <div class="drawer-filepath" title="${escapeHtml(fp.path)}">${escapeHtml(fp.path)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:4px;flex-shrink:0">
            <button type="button" class="icon-btn" id="btn-drawer-open-os" title="用系统默认应用打开">系统打开</button>
            <button type="button" class="icon-btn" id="btn-drawer-copy-path" title="复制文件路径">${ICONS.copy}</button>
            <button type="button" class="icon-btn" id="btn-drawer-close" title="关闭 (Esc)">${ICONS.close}</button>
          </div>
        </div>
        <div class="drawer-body" id="drawer-body">${bodyHtml}</div>
      </div>
    </div>
  `;

  document.getElementById('drawer-backdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      filePreview = null;
      renderFileDrawer();
    }
  });
  document.getElementById('btn-drawer-close')?.addEventListener('click', () => {
    filePreview = null;
    renderFileDrawer();
  });
  document.getElementById('btn-drawer-copy-path')?.addEventListener('click', () => {
    void copyText(fp.path, '文件路径');
  });
  document.getElementById('btn-drawer-open-os')?.addEventListener('click', async () => {
    try {
      const r = await app.callServerTool({
        name: 'open_in_os',
        arguments: { session_id: state.selectedId, file_path: fp.path },
      });
      if (r.isError) throw new Error('open failed');
      showToast('已在系统默认应用中打开');
    } catch {
      showToast('系统打开失败');
    }
  });
  el.querySelectorAll<HTMLAnchorElement>('.md a[data-href]').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const href = a.dataset.href || '';
      if (href) void handleLinkClick(href);
    });
  });

  if (fp.lineHint && fp.lineHint > 0) {
    document.getElementById(`fl-${fp.lineHint}`)?.scrollIntoView({ block: 'center' });
  }
}

async function openFilePreviewDrawer(cleanPath: string, lineHint = 0) {
  filePreview = {
    path: cleanPath,
    name: cleanPath.split('/').pop() || cleanPath,
    kind: 'text',
    loading: true,
    lineHint,
  };
  renderFileDrawer();
  try {
    const res = await app.callServerTool({
      name: 'read_local_file',
      arguments: { session_id: state.selectedId, file_path: cleanPath, line: lineHint },
    });
    if (res.isError) {
      throw new Error(
        res.content?.[0] && 'text' in res.content[0] ? res.content[0].text : '读取失败'
      );
    }
    const sc = res.structuredContent as unknown as FilePreviewState;
    if (sc.kind === 'image' && sc.dataUrl) {
      filePreview = null;
      renderFileDrawer();
      state.lightboxSrc = sc.dataUrl;
      renderLightbox();
      return;
    }
    filePreview = { ...sc, loading: false };
    renderFileDrawer();
  } catch (err) {
    filePreview = {
      path: cleanPath,
      name: cleanPath.split('/').pop() || cleanPath,
      kind: 'text',
      loading: false,
      error: err instanceof Error ? err.message : String(err),
    };
    renderFileDrawer();
  }
}

async function handleLinkClick(rawHref: string) {
  const href = rawHref.trim();
  if (!href) return;

  if (/^https?:\/\//i.test(href)) {
    if (state.canOpenLinks) {
      try {
        await app.openLink({ url: href });
        return;
      } catch {
        // fallback to copy
      }
    }
    await copyText(href, '链接');
    return;
  }

  if (/^file:\/\//i.test(href)) {
    const [baseUri, hash] = href.split('#');
    const lineMatch = hash ? hash.match(/^L?(\d+)/i) : null;
    const lineHint = lineMatch ? Number(lineMatch[1]) : 0;

    let localPath: string;
    try {
      localPath = decodeURIComponent(new URL(baseUri).pathname);
      const checked = await app.callServerTool({
        name: 'read_local_file',
        arguments: { session_id: state.selectedId, file_path: localPath, path_only: true },
      });
      if (checked.isError) throw new Error('Access denied');
      localPath = (checked.structuredContent as { path: string }).path;
    } catch {
      showToast('只能打开当前会话工作目录内的现有文件');
      return;
    }
    // Use the canonical path in both the host side pane and the fallback drawer.
    try {
      const result = await app.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri: 'file://' + localPath.split('/').map(encodeURIComponent).join('/') },
        },
        z.object({ isError: z.boolean().optional() }).passthrough()
      );
      if (!result?.isError) return;
    } catch {
      // fall through to built-in drawer
    }

    // In global full-page view (no aux pane), open our built-in read-only file preview drawer!
    await openFilePreviewDrawer(localPath, lineHint);
    return;
  }

  await copyText(href, '链接');
}

const UNCATEGORIZED_KEY = '__uncategorized__';
const PROJECTLESS_KEY = '__projectless__';

function buildProjectGroups(sessions: SessionSummary[]): ProjectGroup[] {
  const map = new Map<string, ProjectGroup>();
  for (const s of sessions) {
    const key = s.projectKey || s.cwd || '(无目录)';
    let g = map.get(key);
    if (!g) {
      g = {
        cwd: key,
        name: s.projectName || key,
        lastUpdated: s.updatedAt || 0,
        sessions: [],
      };
      map.set(key, g);
    }
    g.sessions.push(s);
    if ((s.updatedAt || 0) > g.lastUpdated) {
      g.lastUpdated = s.updatedAt || 0;
    }
  }

  for (const g of map.values()) {
    const order = state.sessionOrderMap[g.cwd];
    if (order && order.length > 0) {
      const rank = new Map(order.map((id, idx) => [id, idx]));
      g.sessions.sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id)! : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b.id) ? rank.get(b.id)! : Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
    }
  }

  const projects = Array.from(map.values()).sort((a, b) => b.lastUpdated - a.lastUpdated);

  if (!state.initializedGroups && projects.length > 0) {
    state.initializedGroups = true;
    projects.forEach((g, idx) => {
      if (idx >= 5 && !state.expandedGroups.has(g.cwd)) {
        state.collapsedGroups.add(g.cwd);
      }
    });
  }

  return projects;
}

function sortProjectsInBucket(bucketKey: string, list: ProjectGroup[]): ProjectGroup[] {
  const order = state.projectOrderMap[bucketKey];
  if (!order || !order.length) {
    return [...list].sort((a, b) => b.lastUpdated - a.lastUpdated);
  }
  const rank = new Map(order.map((k, idx) => [k, idx]));
  return [...list].sort((a, b) => {
    const ra = rank.has(a.cwd) ? rank.get(a.cwd)! : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.cwd) ? rank.get(b.cwd)! : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return b.lastUpdated - a.lastUpdated;
  });
}

function getOrderedCategories(): CustomGroup[] {
  const rank = new Map(state.categoryOrder.map((id, idx) => [id, idx]));
  return [...state.customGroups].sort((a, b) => {
    const ra = rank.has(a.id) ? rank.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.id) ? rank.get(b.id)! : Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
}

function reorderCategory(dragCatId: string, targetCatId: string, placeAfter: boolean) {
  if (!dragCatId || !targetCatId || dragCatId === targetCatId) return;
  const ids = getOrderedCategories().map((c) => c.id).filter((id) => id !== dragCatId);
  const idx = ids.indexOf(targetCatId);
  if (idx === -1) return;
  ids.splice(placeAfter ? idx + 1 : idx, 0, dragCatId);
  state.categoryOrder = ids;
  persistUiState();
  render();
}

function moveProjectToCategory(
  projectKey: string,
  targetCategoryId: string,
  targetProjectKey?: string,
  placeAfter = false
) {
  const validCat = state.customGroups.some((c) => c.id === targetCategoryId);
  const bucketKey = validCat ? targetCategoryId : UNCATEGORIZED_KEY;

  if (validCat) {
    state.projectCategoryMap[projectKey] = targetCategoryId;
    state.collapsedGroups.delete(targetCategoryId);
    state.expandedGroups.add(targetCategoryId);
  } else {
    delete state.projectCategoryMap[projectKey];
  }

  const allProjects = buildProjectGroups(state.sessions);
  const bucketProjects = allProjects.filter((p) => {
    const assigned = state.projectCategoryMap[p.cwd];
    const pBucket = assigned && state.customGroups.some((c) => c.id === assigned) ? assigned : UNCATEGORIZED_KEY;
    return pBucket === bucketKey;
  });

  const sorted = sortProjectsInBucket(bucketKey, bucketProjects)
    .map((p) => p.cwd)
    .filter((k) => k !== projectKey);

  if (targetProjectKey && targetProjectKey !== projectKey && sorted.includes(targetProjectKey)) {
    const idx = sorted.indexOf(targetProjectKey);
    sorted.splice(placeAfter ? idx + 1 : idx, 0, projectKey);
  } else {
    sorted.unshift(projectKey);
  }

  state.projectOrderMap[bucketKey] = sorted;
  persistUiState();
  render();
}

function reorderSessionWithinProject(
  projectKey: string,
  dragSid: string,
  targetSid: string,
  placeAfter: boolean
) {
  if (!projectKey || !dragSid || !targetSid || dragSid === targetSid) return;
  const proj = buildProjectGroups(state.sessions).find((p) => p.cwd === projectKey);
  if (!proj) return;
  const ids = proj.sessions.map((s) => s.id).filter((id) => id !== dragSid);
  const idx = ids.indexOf(targetSid);
  if (idx === -1) return;
  ids.splice(placeAfter ? idx + 1 : idx, 0, dragSid);
  state.sessionOrderMap[projectKey] = ids;
  persistUiState();
  render();
}

function createCustomGroup(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  const id = `cat:${Date.now().toString(36)}`;
  state.customGroups = [{ id, name: trimmed }, ...state.customGroups];
  state.categoryOrder = [id, ...state.categoryOrder.filter((k) => k !== id)];
  state.expandedGroups.add(id);
  state.collapsedGroups.delete(id);
  state.creatingGroup = false;
  persistUiState();
  showToast(`已创建项目分类「${trimmed}」`);
  render();
}

function renameCustomGroup(id: string, newName: string) {
  const trimmed = newName.trim();
  if (!trimmed) {
    state.renamingGroupId = '';
    render();
    return;
  }
  state.customGroups = state.customGroups.map((g) => (g.id === id ? { ...g, name: trimmed } : g));
  state.renamingGroupId = '';
  persistUiState();
  render();
}

function deleteCustomGroup(id: string) {
  const target = state.customGroups.find((g) => g.id === id);
  state.customGroups = state.customGroups.filter((g) => g.id !== id);
  for (const [pk, cid] of Object.entries(state.projectCategoryMap)) {
    if (cid === id) delete state.projectCategoryMap[pk];
  }
  state.categoryOrder = state.categoryOrder.filter((k) => k !== id);
  delete state.projectOrderMap[id];
  state.collapsedGroups.delete(id);
  state.expandedGroups.delete(id);
  persistUiState();
  if (target) showToast(`已删除分类「${target.name}」，项目已归回未分类`);
  render();
}

async function fetchSessionList(silent = false) {
  const requestCwd = state.cwd;
  if (silent) {
    if (listPollInFlight) return;
    listPollInFlight = true;
  } else {
    state.loadingList = true;
    state.error = '';
    render();
  }
  try {
    const hasAnyRunning = state.sessions.some((s) => s.isRunning);
    const res = await app.callServerTool({
      name: 'list_codex_sessions',
      arguments: {
        cwd: state.cwd,
        query: state.query,
        include_archived: state.includeArchived,
        include_subagents: state.includeSubagents,
        limit: 180,
        known_db_mtime_ms: silent && !state.query && !hasAnyRunning ? state.lastDbMtimeMs : 0,
      },
    });
    if (res.isError) {
      if (!silent) {
        throw new Error(
          res.content?.[0] && 'text' in res.content[0] ? res.content[0].text : '查询失败'
        );
      }
      return;
    }
    const sc = res.structuredContent as {
      unchanged?: boolean;
      dbMtimeMs?: number;
      projects?: ProjectSummary[];
      sessions?: SessionSummary[];
    };
    if (requestCwd !== state.cwd || sc?.unchanged) return;
    if (sc) {
      if (sc.dbMtimeMs) state.lastDbMtimeMs = sc.dbMtimeMs;
      const nextSessions = sc.sessions || [];
      const prevSig = silent ? makeSessionListSignature(state.sessions) : '';
      const nextSig = silent ? makeSessionListSignature(nextSessions) : '';
      state.projects = sc.projects || [];
      state.sessions = nextSessions;
      if (!silent || prevSig !== nextSig) {
        render();
      }
    }
  } catch (err) {
    if (!silent) {
      state.error = err instanceof Error ? err.message : String(err);
      render();
    }
  } finally {
    if (silent) {
      listPollInFlight = false;
    } else {
      state.loadingList = false;
      render();
    }
  }
}

let detailRequest = 0;

async function fetchSessionDetail(sessionId: string, silent = false) {
  if (!sessionId) return;
  if (silent && detailPollInFlight) return;
  const request = ++detailRequest;

  const scrollEl = document.getElementById('timeline-scroll');
  const wasNearBottom = scrollEl
    ? scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 90
    : true;
  const prevDetail = state.detail?.session.id === sessionId ? state.detail : null;

  if (state.selectedId !== sessionId) {
    recordCurrentScroll(false);
    disclosureState.clear();
  }

  state.selectedId = sessionId;
  state.mobileView = 'detail';
  if (silent) {
    detailPollInFlight = true;
  } else {
    state.loadingDetail = true;
    state.error = '';
    if (!prevDetail) state.detail = null;
    render();
  }

  try {
    const res = await app.callServerTool({
      name: 'get_codex_session',
      arguments: {
        session_id: sessionId,
        turn_limit: PAGE_SIZE,
        known_mtime_ms: silent && prevDetail?.fileMtimeMs ? prevDetail.fileMtimeMs : 0,
        known_size: silent && prevDetail?.fileSize != null ? prevDetail.fileSize : -1,
      },
    });
    if (request !== detailRequest) return;
    if (res.isError) {
      if (!silent) {
        throw new Error(
          res.content?.[0] && 'text' in res.content[0] ? res.content[0].text : '加载会话失败'
        );
      }
      return;
    }
    const detail = res.structuredContent as unknown as SessionDetail & { unchanged?: boolean };
    if (!detail || detail.unchanged) {
      return;
    }

    if (prevDetail && prevDetail.startTurnIndex < detail.startTurnIndex) {
      const earlier = prevDetail.turns.filter((t) => t.index < detail.startTurnIndex);
      detail.turns = [...earlier, ...detail.turns];
      detail.startTurnIndex = prevDetail.startTurnIndex;
      detail.hasMore = detail.startTurnIndex > 0;
    }

    state.detail = detail;

    // For silent updates on the same session, patch only the timeline inner DOM to avoid full re-render jank
    const timelineInner = document.querySelector<HTMLElement>('#timeline-scroll .timeline-inner');
    if (silent && prevDetail && timelineInner && Date.now() - lastUserScrollAt >= 450) {
      captureDisclosureState();
      timelineInner.innerHTML = renderTimeline(detail);
      bindTimelineEvents(timelineInner);
      const runBadge = document.getElementById('detail-running-pill');
      if (runBadge) runBadge.style.display = detail.isRunning ? 'inline-flex' : 'none';
      const scroller = document.getElementById('timeline-scroll');
      if (scroller && wasNearBottom && detail.totalEvents > prevDetail.totalEvents) {
        scroller.scrollTop = scroller.scrollHeight;
      }
      return;
    }

    render();
    if (!silent || !prevDetail) {
      restoreCurrentSessionScroll();
    } else if (wasNearBottom && (state.detail?.totalEvents ?? 0) > prevDetail.totalEvents) {
      scheduleScrollRestore(sessionId, 'bottom');
    }
  } catch (err) {
    if (!silent && request === detailRequest) {
      state.error = err instanceof Error ? err.message : String(err);
      render();
    }
  } finally {
    if (silent) {
      detailPollInFlight = false;
    } else if (request === detailRequest) {
      state.loadingDetail = false;
      const refresh = document.querySelector<HTMLButtonElement>('#btn-refresh-detail');
      if (refresh) refresh.disabled = false;
    }
  }
}

async function loadOlderTurns() {
  const cur = state.detail;
  if (!cur || !cur.hasMore || state.loadingOlder) return;

  const scrollEl = document.getElementById('timeline-scroll');
  const prevScrollHeight = scrollEl ? scrollEl.scrollHeight : 0;
  const prevScrollTop = scrollEl ? scrollEl.scrollTop : 0;

  state.loadingOlder = true;
  render();

  try {
    const res = await app.callServerTool({
      name: 'get_codex_session',
      arguments: {
        session_id: cur.session.id,
        before_turn: cur.startTurnIndex,
        turn_limit: PAGE_SIZE,
      },
    });
    if (res.isError) {
      throw new Error(
        res.content?.[0] && 'text' in res.content[0] ? res.content[0].text : '加载历史失败'
      );
    }
    const older = res.structuredContent as unknown as SessionDetail;
    if (older && state.detail && state.detail.session.id === cur.session.id) {
      const existingIdx = new Set(state.detail.turns.map((t) => t.index));
      const prepend = older.turns.filter((t) => !existingIdx.has(t.index));
      state.detail = {
        ...state.detail,
        turns: [...prepend, ...state.detail.turns],
        startTurnIndex: older.startTurnIndex,
        hasMore: older.hasMore,
        totalTurns: older.totalTurns,
      };
    }
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  } finally {
    state.loadingOlder = false;
    render();
    const nextScroll = document.getElementById('timeline-scroll');
    if (nextScroll && prevScrollHeight > 0) {
      const delta = nextScroll.scrollHeight - prevScrollHeight;
      nextScroll.scrollTop = prevScrollTop + Math.max(0, delta);
    }
  }
}

function bindTimelineEvents(container: ParentNode) {
  container.querySelectorAll<HTMLDetailsElement>('details[data-key]').forEach((el) => {
    el.addEventListener('toggle', () => {
      const key = el.dataset.key;
      if (key) disclosureState.set(key, el.open);
    });
  });

  container.querySelector('#btn-load-older')?.addEventListener('click', () => {
    void loadOlderTurns();
  });

  container.querySelectorAll<HTMLAnchorElement>('.md a[data-href]').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const href = a.dataset.href || '';
      if (href) void handleLinkClick(href);
    });
  });

  container.querySelectorAll<HTMLImageElement>('img[data-lightbox-src]').forEach((img) => {
    img.addEventListener('click', () => {
      state.lightboxSrc = img.dataset.lightboxSrc || '';
      renderLightbox();
    });
  });

  container.querySelectorAll<HTMLButtonElement>('.code-copy').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.codeId || '';
      const code = codeStore.get(id);
      if (code != null) void copyText(code, '代码');
    });
  });
}

function spinnerHtml(title: string): string {
  const offsetMs = Date.now() % 1450;
  return `<span class="running-dot" style="animation-delay:-${offsetMs}ms" title="${escapeHtml(title)}"></span>`;
}

function breatheDelayStyle(): string {
  const offsetMs = Date.now() % 2100;
  return `animation-delay:-${offsetMs}ms`;
}

function makeSessionListSignature(sessions: SessionSummary[]): string {
  return sessions
    .map(
      (s) =>
        `${s.id}|${s.title}|${s.updatedAt}|${s.isRunning ? 1 : 0}|${s.hasLockFile ? 1 : 0}|${s.archived ? 1 : 0}`
    )
    .join('\n');
}

function renderToast() {
  let el = document.getElementById('toast');
  if (!state.toast) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = state.toast;
}

function renderToolIcon(icon?: string): string {
  if (icon === 'search') return ICONS.search;
  if (icon === 'read') return ICONS.file;
  return ICONS.terminal;
}

function renderSingleToolRow(
  t: TimelineEvent,
  key: string,
  showRanPrefix: boolean
): string {
  const isOpen = disclosureState.get(key) === true;
  const labelText = t.label || summarizeToolInput(t.input || '') || t.name || '命令';
  const isCmd = !t.icon || t.icon === 'cmd';
  return `
    <details class="tool-row" data-key="${escapeHtml(key)}" ${isOpen ? 'open' : ''}>
      <summary>
        <span class="tool-icon">${renderToolIcon(t.icon)}</span>
        ${showRanPrefix && isCmd ? `<span class="tool-prefix">已运行</span>` : ''}
        <span class="tool-preview ${isCmd ? 'tool-preview-mono' : ''}">${escapeHtml(labelText)}</span>
      </summary>
      <div class="tool-content">
        ${
          t.input
            ? `<div><div class="tool-label">Command / Input</div><pre class="tool-pre">${escapeHtml(t.input)}</pre></div>`
            : ''
        }
        ${
          t.output
            ? `<div><div class="tool-label">Output${t.exitCode != null ? ` (exit ${t.exitCode})` : ''}</div><pre class="tool-pre">${escapeHtml(t.output)}</pre></div>`
            : `<div class="tool-label">无输出</div>`
        }
      </div>
    </details>
  `;
}

function renderStepsInner(steps: TimelineEvent[], turnIndex: number, isLiveTurn: boolean): string {
  const blocks: string[] = [];
  let i = 0;

  while (i < steps.length) {
    const step = steps[i];

    // Native Codex running_summary marker groups all following tools until next marker/commentary
    if (step.kind === 'summary_marker') {
      const markerStart = i;
      const marker = step;
      i++;
      const groupedTools: TimelineEvent[] = [];
      while (i < steps.length && steps[i].kind === 'tool') {
        groupedTools.push(steps[i]);
        i++;
      }

      const isActiveGroup = isLiveTurn && i >= steps.length;
      const verb = isActiveGroup ? marker.runningLabel || '正在处理' : marker.doneLabel || '已完成';
      const titleText = marker.subject ? `${verb} ${marker.subject}` : verb;

      if (groupedTools.length === 0) {
        blocks.push(`
          <div style="display:inline-flex;align-items:center;gap:7px;font-size:13px;color:var(--text-2);padding:2px 0">
            <span class="tool-icon">${ICONS.search}</span>
            <span>${escapeHtml(titleText)}</span>
          </div>
        `);
      } else {
        const groupKey = `toolgrp:${turnIndex}:${markerStart}`;
        const groupOpen = disclosureState.get(groupKey) === true;
        const innerToolsHtml = groupedTools
          .map((t, idx) =>
            renderSingleToolRow(t, `tool:${turnIndex}:${t.callId || `${markerStart}_${idx}`}`, false)
          )
          .join('');
        blocks.push(`
          <details class="tool-group" data-key="${escapeHtml(groupKey)}" ${groupOpen ? 'open' : ''}>
            <summary>
              <span class="tool-icon">${ICONS.search}</span>
              <span>${escapeHtml(titleText)}</span>
              <span class="group-chevron">${ICONS.chevronDown}</span>
            </summary>
            <div class="tool-group-body">
              ${innerToolsHtml}
            </div>
          </details>
        `);
      }
      continue;
    }

    // Consecutive tool calls without a summary_marker: stack into one group if >= 2
    if (step.kind === 'tool') {
      const groupStart = i;
      const groupTools: TimelineEvent[] = [];
      while (i < steps.length && steps[i].kind === 'tool') {
        groupTools.push(steps[i]);
        i++;
      }

      if (groupTools.length === 1) {
        const t = groupTools[0];
        blocks.push(
          renderSingleToolRow(t, `tool:${turnIndex}:${t.callId || `${groupStart}_0`}`, true)
        );
      } else {
        const groupKey = `toolgrp:${turnIndex}:${groupStart}`;
        const groupOpen = disclosureState.get(groupKey) === true;
        const innerToolsHtml = groupTools
          .map((t, idx) =>
            renderSingleToolRow(t, `tool:${turnIndex}:${t.callId || `${groupStart}_${idx}`}`, false)
          )
          .join('');
        blocks.push(`
          <details class="tool-group" data-key="${escapeHtml(groupKey)}" ${groupOpen ? 'open' : ''}>
            <summary>
              <span class="tool-icon">${ICONS.terminal}</span>
              <span>已运行 ${groupTools.length} 条命令</span>
              <span class="group-chevron">${ICONS.chevronDown}</span>
            </summary>
            <div class="tool-group-body">
              ${innerToolsHtml}
            </div>
          </details>
        `);
      }
      continue;
    }

    // Commentary shown directly at full width like Codex Desktop
    if (step.kind === 'assistant') {
      blocks.push(`<div class="commentary-item md">${renderMarkdown(step.text || '')}</div>`);
    } else if (step.kind === 'reasoning') {
      blocks.push(`<div class="reasoning-item md">${renderMarkdown(step.text || '')}</div>`);
    }
    i++;
  }

  return blocks.join('\n');
}

function renderTurnWork(turn: Turn, isLiveTurn: boolean): string {
  const innerHtml = renderStepsInner(turn.steps, turn.index, isLiveTurn);

  if (isLiveTurn) {
    return `
      <div class="live-work-flow">
        ${innerHtml}
        <div class="live-status-row" style="${breatheDelayStyle()}">正在思考</div>
      </div>
    `;
  }

  if (!turn.steps.length) return '';

  const startTs = turn.user?.ts || turn.steps[0]?.ts;
  const endTs = turn.answers[0]?.ts || turn.steps[turn.steps.length - 1]?.ts;
  const dur = formatDurationChinese(turn.durationMs, startTs, endTs);
  const toolCount = turn.steps.filter((s) => s.kind === 'tool').length;

  const label = dur
    ? `用时 ${dur}`
    : toolCount > 0
      ? `已执行 ${toolCount} 条命令`
      : '查看过程';

  const bundleKey = `bundle:${turn.index}`;
  const isOpen = disclosureState.get(bundleKey) === true;

  return `
    <details class="work-bundle" data-key="${escapeHtml(bundleKey)}" ${isOpen ? 'open' : ''}>
      <summary>
        <span>${escapeHtml(label)}</span>
        <span class="bundle-chevron">${ICONS.chevronDown}</span>
      </summary>
      <div class="bundle-body">
        ${innerHtml}
      </div>
    </details>
  `;
}

function renderTimeline(detail: SessionDetail): string {
  codeStore.clear();
  codeSeq = 0;

  if (detail.missingRollout) {
    return `
      <div class="empty-state">
        <div class="empty-title">找不到本地会话文件</div>
        <div class="empty-sub mono">${escapeHtml(detail.session.rolloutPath || '')}</div>
      </div>
    `;
  }
  if (!detail.turns.length) {
    return `<div class="empty-state"><div class="empty-sub">该会话暂无可展示的对话内容</div></div>`;
  }

  const parts: string[] = [];

  if (detail.hasMore) {
    parts.push(`
      <div class="load-more-wrap">
        <button type="button" class="load-more-btn" id="btn-load-older" ${state.loadingOlder ? 'disabled' : ''}>
          ${ICONS.up}
          ${state.loadingOlder ? '正在加载更早的对话...' : `加载更早的对话（还有 ${detail.startTurnIndex} 轮）`}
        </button>
      </div>
    `);
  }

  detail.turns.forEach((turn, idx) => {
    const isLastTurn = idx === detail.turns.length - 1;
    const isLiveTurn = Boolean(turn.isRunning || (isLastTurn && detail.isRunning && turn.answers.length === 0));
    const turnParts: string[] = [];

    if (turn.user) {
      const imgs = turn.user.images || [];
      let imgHtml = '';
      if (imgs.length > 0) {
        const sid = detail.session.id;
        const itemsHtml = imgs
          .map((img) => {
            const key = makeImageKey(sid, img);
            const cached = imageCache.get(key);
            if (cached) {
              return `<img class="user-img-thumb" src="${escapeHtml(cached)}" alt="${escapeHtml(img.name)}" title="点击查看大图" data-lightbox-src="${escapeHtml(cached)}" />`;
            }
            if (cached === '') {
              return `<div class="user-img-placeholder">图片不可用</div>`;
            }
            void ensureImageLoaded(sid, img);
            return `<div class="user-img-placeholder" data-img-key="${escapeHtml(key)}">加载图片...</div>`;
          })
          .join('');
        imgHtml = `<div class="user-images">${itemsHtml}</div>`;
      }

      const textHtml = turn.user.text
        ? `<div class="user-bubble md">${renderMarkdown(turn.user.text)}</div>`
        : '';

      turnParts.push(`
        <div class="user-row">
          ${imgHtml}
          ${textHtml}
        </div>
      `);
    }

    const codexInner: string[] = [];
    const workHtml = renderTurnWork(turn, isLiveTurn);
    if (workHtml) codexInner.push(workHtml);

    for (const ans of turn.answers) {
      if (ans.kind === 'question_reply' && Array.isArray(ans.items)) {
        const qrHtml = ans.items
          .map(
            (q) => `
            <div>
              ${q.question ? `<div class="qr-question">${escapeHtml(q.question)}</div>` : ''}
              ${q.answer ? `<div class="qr-answer">${escapeHtml(q.answer)}</div>` : ''}
            </div>
          `
          )
          .join('');
        codexInner.push(`
          <div class="user-row">
            <div class="question-reply-bubble">${qrHtml}</div>
          </div>
        `);
      } else {
        codexInner.push(`<div class="assistant-answer md">${renderMarkdown(ans.text || '')}</div>`);
      }
    }

    if (codexInner.length > 0) {
      turnParts.push(`<div class="codex-flow">${codexInner.join('\n')}</div>`);
    }

    parts.push(`<section class="turn-block">${turnParts.join('\n')}</section>`);
  });

  return parts.join('\n');
}

function renderProjectNode(g: ProjectGroup, categoryId: string, searching: boolean): string {
  const isCollapsed = !searching && state.collapsedGroups.has(g.cwd);
  const projectRunningCount = g.sessions.filter((s) => s.isRunning).length;
  const itemsHtml = isCollapsed
    ? ''
    : `<div class="project-items">
        ${g.sessions
          .map(
            (s) => `
          <button type="button" draggable="true" class="session-item ${s.id === state.selectedId ? 'selected' : ''}" data-sid="${escapeHtml(s.id)}" data-project="${escapeHtml(g.cwd)}" title="${escapeHtml(s.title)}${s.isRunning ? '（正在执行中）' : ''}">
            ${s.isRunning ? spinnerHtml('正在执行中') : ''}
            <span class="session-item-title">${escapeHtml(s.title)}</span>
            <span class="session-item-right">
              ${s.worktreeId ? `<span class="wt-tag" title="Worktree: ${escapeHtml(s.worktreeId)}${s.gitBranch ? ` (${escapeHtml(s.gitBranch)})` : ''}\n${escapeHtml(s.cwd)}">wt:${escapeHtml(s.worktreeId)}</span>` : ''}
              ${s.source === 'exec' ? `<span class="exec-tag" title="无头 CLI 会话 (source = exec)">exec</span>` : ''}
              ${s.hasLockFile ? `<span class="lock-icon" title="Codex 桌面端存在写锁文件（此处只读不受影响）">${ICONS.lock}</span>` : ''}
              ${s.archived ? `<span class="archived-tag">归档</span>` : ''}
              <span>${formatCompactTime(s.updatedAt)}</span>
            </span>
          </button>
        `
          )
          .join('')}
      </div>`;

  return `
    <div class="project-group" data-project-wrap="${escapeHtml(g.cwd)}">
      <div class="project-header" draggable="true" data-project-key="${escapeHtml(g.cwd)}" data-category-id="${escapeHtml(categoryId)}" title="${escapeHtml(g.cwd)}${projectRunningCount > 0 ? `（${projectRunningCount} 个会话运行中）` : ''}（可拖拽到不同分类或调整顺序）">
        <span class="project-header-left">
          <span class="project-chevron ${isCollapsed ? 'collapsed' : ''}">${ICONS.chevronDown}</span>
          <span class="project-folder-icon">${ICONS.folder}</span>
          <span class="project-name">${escapeHtml(g.name)}</span>
          ${isCollapsed && projectRunningCount > 0 ? spinnerHtml(`${projectRunningCount} 个会话正在执行中`) : ''}
        </span>
        <span class="project-count">${g.sessions.length}</span>
      </div>
      ${itemsHtml}
    </div>
  `;
}

function renderSidebarTree(): string {
  if (!state.sessions.length && !state.customGroups.length) {
    return `<div class="empty-state"><div class="empty-sub">${state.loadingList ? '加载中...' : '没有匹配的会话'}</div></div>`;
  }

  const allProjects = buildProjectGroups(state.sessions);
  const categories = getOrderedCategories();
  const validCatIds = new Set(categories.map((c) => c.id));
  const searching = state.query.trim().length > 0;

  const projectsByCat = new Map<string, ProjectGroup[]>();
  for (const c of categories) projectsByCat.set(c.id, []);
  const uncategorized: ProjectGroup[] = [];
  let projectlessGroup: ProjectGroup | null = null;

  for (const p of allProjects) {
    if (p.cwd === PROJECTLESS_KEY) {
      projectlessGroup = p;
      continue;
    }
    const cid = state.projectCategoryMap[p.cwd];
    if (cid && validCatIds.has(cid)) {
      projectsByCat.get(cid)!.push(p);
    } else {
      uncategorized.push(p);
    }
  }

  const sections: string[] = [];

  for (const cat of categories) {
    const isCollapsed = !searching && state.collapsedGroups.has(cat.id);
    const isRenaming = state.renamingGroupId === cat.id;
    const catProjects = sortProjectsInBucket(cat.id, projectsByCat.get(cat.id) || []);
    const catHasRunning = catProjects.some((p) => p.sessions.some((s) => s.isRunning));

    const headerHtml = isRenaming
      ? `
        <div class="inline-group-form">
          <input class="inline-group-input" id="rename-group-input" value="${escapeHtml(cat.name)}" placeholder="分类名称..." />
          <button type="button" class="inline-group-btn primary" id="btn-rename-confirm">保存</button>
          <button type="button" class="inline-group-btn" id="btn-rename-cancel">取消</button>
        </div>
      `
      : `
        <div class="category-header" draggable="true" data-cat-id="${escapeHtml(cat.id)}" title="项目分类：${escapeHtml(cat.name)}（可拖拽调整分类顺序，或将项目拖入此分类）">
          <span class="project-header-left">
            <span class="project-chevron ${isCollapsed ? 'collapsed' : ''}">${ICONS.chevronDown}</span>
            <span class="custom-group-icon">${ICONS.tag}</span>
            <span class="project-name">${escapeHtml(cat.name)}</span>
            ${isCollapsed && catHasRunning ? spinnerHtml('该分类下有会话正在执行中') : ''}
          </span>
          <span class="project-header-right">
            <button type="button" class="group-action-btn btn-rename-group" data-group-id="${escapeHtml(cat.id)}" title="重命名分类">${ICONS.edit}</button>
            <button type="button" class="group-action-btn btn-delete-group" data-group-id="${escapeHtml(cat.id)}" title="删除分类（项目将归回未分类）">${ICONS.close}</button>
            <span class="project-count">${catProjects.length}</span>
          </span>
        </div>
      `;

    const bodyHtml = isCollapsed
      ? ''
      : `<div class="category-projects">
          ${
            catProjects.length
              ? catProjects.map((p) => renderProjectNode(p, cat.id, searching)).join('')
              : `<div class="empty-drop-hint" data-drop-cat="${escapeHtml(cat.id)}">拖拽项目到此分类</div>`
          }
        </div>`;

    sections.push(`<div class="category-section">${headerHtml}${bodyHtml}</div>`);
  }

  const sortedUncat = sortProjectsInBucket(UNCATEGORIZED_KEY, uncategorized);
  if (categories.length > 0) {
    sections.push(
      `<div class="uncategorized-divider" data-drop-cat="${UNCATEGORIZED_KEY}"><span>未分类项目</span><span>${sortedUncat.length}</span></div>`
    );
  }
  sections.push(sortedUncat.map((p) => renderProjectNode(p, UNCATEGORIZED_KEY, searching)).join(''));

  if (projectlessGroup) {
    sections.push(
      `<div class="uncategorized-divider"><span>无项目</span><span>${projectlessGroup.sessions.length}</span></div>`
    );
    sections.push(renderProjectNode(projectlessGroup, PROJECTLESS_KEY, searching));
  }

  return sections.join('\n');
}

function captureDisclosureState() {
  document.querySelectorAll<HTMLDetailsElement>('details[data-key]').forEach((el) => {
    const key = el.dataset.key;
    if (key) disclosureState.set(key, el.open);
  });
}

function render() {
  const root = document.getElementById('root');
  if (!root) return;

  captureDisclosureState();

  const activeFocusId = document.activeElement?.id;
  const activeSelStart =
    document.activeElement instanceof HTMLInputElement
      ? document.activeElement.selectionStart
      : null;

  const treeScrollEl = document.getElementById('session-tree');
  const prevTreeScroll = treeScrollEl ? treeScrollEl.scrollTop : 0;

  const timelineScrollEl = document.getElementById('timeline-scroll');
  const prevTimelineScroll = timelineScrollEl ? timelineScrollEl.scrollTop : 0;

  let detailPaneHtml = `
    <div class="detail-topbar">
      <div class="detail-topbar-left">
        <span class="detail-title" style="color:var(--text-3);font-weight:500">Codex Sessions</span>
      </div>
    </div>
    <div class="empty-state">
      <div class="empty-title">从左侧按项目选择一条 Codex 会话</div>
      <div class="empty-sub">纯只读解析本地 <span class="mono">state_5.sqlite</span> 与 <span class="mono">rollout-*.jsonl</span>，不启动 Codex 进程，绝不触发桌面端写锁。</div>
    </div>
  `;

  if (state.loadingDetail && !state.detail) {
    detailPaneHtml = `
      <div class="detail-topbar">
        <div class="detail-topbar-left">
          <button type="button" class="icon-btn back-btn" id="btn-back">${ICONS.back} 列表</button>
          <span class="detail-title">加载中...</span>
        </div>
      </div>
      <div class="empty-state"><div class="empty-sub">正在解析本地会话记录...</div></div>
    `;
  } else if (state.detail) {
    const s = state.detail.session;
    detailPaneHtml = `
      <div class="detail-topbar">
        <div class="detail-topbar-left">
          <button type="button" class="icon-btn back-btn" id="btn-back">${ICONS.back}</button>
          <span class="detail-title" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</span>
          ${s.worktreeId ? `<span class="detail-meta-pill mono" title="Worktree 路径: ${escapeHtml(s.cwd)}${s.gitBranch ? `\n分支: ${escapeHtml(s.gitBranch)}` : ''}">wt:${escapeHtml(s.worktreeId)}</span>` : ''}
          ${s.source === 'exec' ? `<span class="detail-meta-pill mono" title="无头 CLI 会话 (source = exec)">exec</span>` : ''}
          ${s.model ? `<span class="detail-meta-pill">${escapeHtml(s.model)}</span>` : ''}
          ${state.detail.totalTurns ? `<span class="detail-meta-pill">${state.detail.totalTurns} 轮</span>` : ''}
          ${s.hasLockFile ? `<span class="lock-icon" title="桌面端存在写锁文件，此处只读浏览安全">${ICONS.lock}</span>` : ''}
        </div>
        <div class="detail-topbar-actions">
          <button type="button" class="icon-btn" id="btn-refresh-detail" title="立即刷新（默认已自动同步）" ${state.loadingDetail ? 'disabled' : ''}>
            ${ICONS.refresh}
          </button>
          <button type="button" class="icon-btn" id="btn-copy-id" title="复制 Session ID (${escapeHtml(s.id)})">
            ${ICONS.copy} ID
          </button>
          ${
            state.canSendMessage
              ? `<button type="button" class="icon-btn" id="btn-ask-agy" title="把这条会话带入当前 AGY 对话">${ICONS.spark} 问 AGY</button>`
              : ''
          }
        </div>
      </div>
      <div class="timeline-scroll" id="timeline-scroll">
        <div class="timeline-inner">
          ${renderTimeline(state.detail)}
        </div>
      </div>
    `;
  }

  root.innerHTML = `
    <div class="app-shell">
      ${state.error ? `<div class="error-bar">${escapeHtml(state.error)}</div>` : ''}
      <div class="workspace ${state.mobileView === 'detail' ? 'mobile-detail' : 'mobile-list'}">
        <aside class="sidebar">
          <div class="sidebar-header">
            <div class="sidebar-title-row">
              <span class="sidebar-brand" title="纯只读模式，绝不触发 Codex 写锁">
                <span class="readonly-dot"></span>
                Codex Sessions
                <span class="readonly-label">只读</span>
              </span>
              <div class="sidebar-tools">
                <button type="button" class="icon-btn" id="btn-new-group" title="新建项目分类">
                  ${ICONS.plus}
                </button>
                <button type="button" class="icon-btn" id="btn-refresh-list" title="刷新列表" ${state.loadingList ? 'disabled' : ''}>
                  ${ICONS.refresh}
                </button>
              </div>
            </div>
            ${
              state.creatingGroup
                ? `<div class="inline-group-form">
                     <input class="inline-group-input" id="new-group-input" placeholder="输入项目分类名（如：主线项目）..." />
                     <button type="button" class="inline-group-btn primary" id="btn-create-confirm">添加</button>
                     <button type="button" class="inline-group-btn" id="btn-create-cancel">取消</button>
                   </div>`
                : ''
            }
            <div class="search-wrap">
              <span class="search-icon">${ICONS.search}</span>
              <input class="search-input" id="search-input" type="search" placeholder="搜索会话、项目或 ID..." value="${escapeHtml(state.query)}" />
            </div>
            <div class="filter-pills">
              <button type="button" class="pill-toggle ${state.includeArchived ? 'active' : ''}" id="btn-archived">含已归档</button>
              <button type="button" class="pill-toggle ${state.includeSubagents ? 'active' : ''}" id="btn-subagents">含子代理</button>
            </div>
          </div>
          <div class="session-tree" id="session-tree">
            ${renderSidebarTree()}
          </div>
        </aside>
        <main class="detail-pane">
          ${detailPaneHtml}
        </main>
      </div>
    </div>
  `;

  const newTreeScroll = document.getElementById('session-tree');
  if (newTreeScroll) newTreeScroll.scrollTop = prevTreeScroll;

  if (timelineResizeObserver) {
    timelineResizeObserver.disconnect();
    timelineResizeObserver = null;
  }

  const newTimelineScroll = document.getElementById('timeline-scroll');
  if (newTimelineScroll) {
    newTimelineScroll.scrollTop = prevTimelineScroll;
    const markUserIntent = () => {
      userInteractedWithScroll = true;
      pendingScrollTarget = null;
      restoringScroll = false;
    };
    newTimelineScroll.addEventListener('wheel', markUserIntent, { passive: true });
    newTimelineScroll.addEventListener('touchstart', markUserIntent, { passive: true });
    newTimelineScroll.addEventListener('pointerdown', markUserIntent, { passive: true });
    newTimelineScroll.addEventListener(
      'scroll',
      () => {
        if (restoringScroll || pendingScrollTarget) return;
        lastUserScrollAt = Date.now();
        recordCurrentScroll(false);
        if (newTimelineScroll.scrollTop < 80 && state.detail?.hasMore && !state.loadingOlder) {
          void loadOlderTurns();
        }
      },
      { passive: true }
    );
    if (typeof ResizeObserver !== 'undefined') {
      lastTimelineClientHeight = newTimelineScroll.clientHeight;
      timelineResizeObserver = new ResizeObserver(() => {
        const curH = newTimelineScroll.clientHeight;
        // Chromium resets scrollTop to 0 when a panel hides (display:none -> clientHeight 0) and re-shows!
        if (lastTimelineClientHeight === 0 && curH > 0 && !pendingScrollTarget) {
          restoreCurrentSessionScroll();
        }
        lastTimelineClientHeight = curH;
        if (pendingScrollTarget) flushPendingScroll();
      });
      timelineResizeObserver.observe(newTimelineScroll);
      const inner = newTimelineScroll.querySelector('.timeline-inner');
      if (inner) timelineResizeObserver.observe(inner);
    }
    bindTimelineEvents(newTimelineScroll);
  }

  document.getElementById('btn-refresh-list')?.addEventListener('click', () => {
    void fetchSessionList();
  });

  document.getElementById('search-input')?.addEventListener('input', (e) => {
    state.query = (e.target as HTMLInputElement).value;
    if (searchDebounceTimer) window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = window.setTimeout(() => {
      void fetchSessionList();
    }, 220);
  });

  document.getElementById('btn-archived')?.addEventListener('click', () => {
    state.includeArchived = !state.includeArchived;
    persistUiState();
    void fetchSessionList();
  });

  document.getElementById('btn-subagents')?.addEventListener('click', () => {
    state.includeSubagents = !state.includeSubagents;
    persistUiState();
    void fetchSessionList();
  });

  document.getElementById('btn-new-group')?.addEventListener('click', () => {
    state.creatingGroup = !state.creatingGroup;
    state.renamingGroupId = '';
    render();
    (document.getElementById('new-group-input') as HTMLInputElement | null)?.focus();
  });

  document.getElementById('btn-create-confirm')?.addEventListener('click', () => {
    const val = (document.getElementById('new-group-input') as HTMLInputElement | null)?.value || '';
    createCustomGroup(val);
  });

  document.getElementById('btn-create-cancel')?.addEventListener('click', () => {
    state.creatingGroup = false;
    render();
  });

  document.getElementById('new-group-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      createCustomGroup((e.target as HTMLInputElement).value);
    } else if (e.key === 'Escape') {
      state.creatingGroup = false;
      render();
    }
  });

  document.getElementById('btn-rename-confirm')?.addEventListener('click', () => {
    const val = (document.getElementById('rename-group-input') as HTMLInputElement | null)?.value || '';
    if (state.renamingGroupId) renameCustomGroup(state.renamingGroupId, val);
  });

  document.getElementById('btn-rename-cancel')?.addEventListener('click', () => {
    state.renamingGroupId = '';
    render();
  });

  document.getElementById('rename-group-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && state.renamingGroupId) {
      renameCustomGroup(state.renamingGroupId, (e.target as HTMLInputElement).value);
    } else if (e.key === 'Escape') {
      state.renamingGroupId = '';
      render();
    }
  });

  document.querySelectorAll<HTMLButtonElement>('.btn-rename-group').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.groupId || '';
      if (gid) {
        state.renamingGroupId = gid;
        state.creatingGroup = false;
        render();
        const inp = document.getElementById('rename-group-input') as HTMLInputElement | null;
        if (inp) {
          inp.focus();
          inp.select();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.btn-delete-group').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.groupId || '';
      if (gid) deleteCustomGroup(gid);
    });
  });

  const clearDropClasses = () => {
    document
      .querySelectorAll('.drop-before, .drop-after, .drop-into, .dragging')
      .forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-into', 'dragging'));
  };

  // Category headers: toggle collapse, drag to reorder categories, or drop a project into category
  document.querySelectorAll<HTMLElement>('.category-header').forEach((el) => {
    el.addEventListener('click', () => {
      const cid = el.dataset.catId || '';
      if (!cid) return;
      if (state.collapsedGroups.has(cid)) {
        state.collapsedGroups.delete(cid);
        state.expandedGroups.add(cid);
      } else {
        state.collapsedGroups.add(cid);
        state.expandedGroups.delete(cid);
      }
      persistUiState();
      render();
    });

    el.addEventListener('dragstart', (e) => {
      const cid = el.dataset.catId || '';
      if (!cid) return;
      dragPayload = { type: 'category', id: cid };
      el.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', cid);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });

    el.addEventListener('dragend', () => {
      dragPayload = null;
      clearDropClasses();
    });

    el.addEventListener('dragover', (e) => {
      if (!dragPayload) return;
      const targetCat = el.dataset.catId || '';
      if (!targetCat) return;
      if (dragPayload.type === 'category') {
        if (dragPayload.id === targetCat) return;
        e.preventDefault();
        el.classList.remove('drop-before', 'drop-after', 'drop-into');
        const rect = el.getBoundingClientRect();
        el.classList.add(e.clientY > rect.top + rect.height / 2 ? 'drop-after' : 'drop-before');
      } else if (dragPayload.type === 'project') {
        e.preventDefault();
        el.classList.remove('drop-before', 'drop-after');
        el.classList.add('drop-into');
      }
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drop-before', 'drop-after', 'drop-into');
    });

    el.addEventListener('drop', (e) => {
      if (!dragPayload) return;
      const targetCat = el.dataset.catId || '';
      const payload = dragPayload;
      dragPayload = null;
      clearDropClasses();
      if (!targetCat) return;
      e.preventDefault();
      if (payload.type === 'category') {
        const rect = el.getBoundingClientRect();
        reorderCategory(payload.id, targetCat, e.clientY > rect.top + rect.height / 2);
      } else if (payload.type === 'project') {
        moveProjectToCategory(payload.id, targetCat);
      }
    });
  });

  // Drop zones for empty category or uncategorized divider
  document.querySelectorAll<HTMLElement>('[data-drop-cat]').forEach((el) => {
    el.addEventListener('dragover', (e) => {
      if (!dragPayload || dragPayload.type !== 'project') return;
      e.preventDefault();
      el.classList.add('drop-into');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop-into'));
    el.addEventListener('drop', (e) => {
      if (!dragPayload || dragPayload.type !== 'project') return;
      e.preventDefault();
      const targetCat = el.dataset.dropCat || UNCATEGORIZED_KEY;
      const pid = dragPayload.id;
      dragPayload = null;
      clearDropClasses();
      moveProjectToCategory(pid, targetCat);
    });
  });

  // Project headers: toggle collapse, drag to move between categories or reorder projects
  document.querySelectorAll<HTMLElement>('.project-header').forEach((el) => {
    el.addEventListener('click', () => {
      const pk = el.dataset.projectKey || '';
      if (!pk) return;
      if (state.collapsedGroups.has(pk)) {
        state.collapsedGroups.delete(pk);
        state.expandedGroups.add(pk);
      } else {
        state.collapsedGroups.add(pk);
        state.expandedGroups.delete(pk);
      }
      persistUiState();
      render();
    });

    el.addEventListener('dragstart', (e) => {
      const pk = el.dataset.projectKey || '';
      const cid = el.dataset.categoryId || UNCATEGORIZED_KEY;
      if (!pk) return;
      dragPayload = { type: 'project', id: pk, parentKey: cid };
      el.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', pk);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });

    el.addEventListener('dragend', () => {
      dragPayload = null;
      clearDropClasses();
    });

    el.addEventListener('dragover', (e) => {
      if (!dragPayload || dragPayload.type !== 'project') return;
      const targetPk = el.dataset.projectKey || '';
      if (!targetPk || dragPayload.id === targetPk) return;
      e.preventDefault();
      el.classList.remove('drop-before', 'drop-after');
      const rect = el.getBoundingClientRect();
      el.classList.add(e.clientY > rect.top + rect.height / 2 ? 'drop-after' : 'drop-before');
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drop-before', 'drop-after');
    });

    el.addEventListener('drop', (e) => {
      if (!dragPayload || dragPayload.type !== 'project') return;
      const targetPk = el.dataset.projectKey || '';
      const targetCat = el.dataset.categoryId || UNCATEGORIZED_KEY;
      const payload = dragPayload;
      dragPayload = null;
      clearDropClasses();
      if (!targetPk || payload.id === targetPk) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      moveProjectToCategory(payload.id, targetCat, targetPk, e.clientY > rect.top + rect.height / 2);
    });
  });

  // Session items: click to open, or drag to reorder within the same project
  document.querySelectorAll<HTMLButtonElement>('.session-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.dataset.sid || '';
      if (sid) {
        void fetchSessionDetail(sid);
        persistUiState();
      }
    });

    btn.addEventListener('dragstart', (e) => {
      const sid = btn.dataset.sid || '';
      const pk = btn.dataset.project || '';
      if (!sid) return;
      dragPayload = { type: 'session', id: sid, parentKey: pk };
      btn.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', sid);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });

    btn.addEventListener('dragend', () => {
      dragPayload = null;
      clearDropClasses();
    });

    btn.addEventListener('dragover', (e) => {
      if (!dragPayload || dragPayload.type !== 'session') return;
      const targetSid = btn.dataset.sid || '';
      const targetPk = btn.dataset.project || '';
      if (!targetSid || dragPayload.id === targetSid || dragPayload.parentKey !== targetPk) return;
      e.preventDefault();
      btn.classList.remove('drop-before', 'drop-after');
      const rect = btn.getBoundingClientRect();
      btn.classList.add(e.clientY > rect.top + rect.height / 2 ? 'drop-after' : 'drop-before');
    });

    btn.addEventListener('dragleave', () => {
      btn.classList.remove('drop-before', 'drop-after');
    });

    btn.addEventListener('drop', (e) => {
      if (!dragPayload || dragPayload.type !== 'session') return;
      const targetSid = btn.dataset.sid || '';
      const targetPk = btn.dataset.project || '';
      const payload = dragPayload;
      dragPayload = null;
      clearDropClasses();
      if (!targetSid || payload.id === targetSid || payload.parentKey !== targetPk) return;
      e.preventDefault();
      const rect = btn.getBoundingClientRect();
      reorderSessionWithinProject(targetPk, payload.id, targetSid, e.clientY > rect.top + rect.height / 2);
    });
  });

  document.getElementById('btn-back')?.addEventListener('click', () => {
    state.mobileView = 'list';
    render();
  });

  document.getElementById('btn-refresh-detail')?.addEventListener('click', () => {
    if (state.selectedId) void fetchSessionDetail(state.selectedId);
  });

  document.getElementById('btn-copy-id')?.addEventListener('click', () => {
    if (state.detail) void copyText(state.detail.session.id, 'Session ID');
  });

  document.getElementById('btn-ask-agy')?.addEventListener('click', async () => {
    if (!state.detail) return;
    const s = state.detail.session;
    try {
      await app.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `请结合 Codex 会话 ${s.id}（目录：${s.cwd}，标题：${s.title}）的最新进展，帮我总结当前状态和下一步建议。`,
          },
        ],
      });
      showToast('已发送到 AGY 对话');
    } catch {
      showToast('当前视图不支持发送消息');
    }
  });

  if (activeFocusId === 'search-input') {
    const input = document.getElementById('search-input') as HTMLInputElement | null;
    if (input) {
      input.focus();
      if (activeSelStart !== null) {
        input.setSelectionRange(activeSelStart, activeSelStart);
      }
    }
  }
}

app.ontoolinput = (input) => {
  state.cwd = typeof input.arguments?.cwd === 'string' ? input.arguments.cwd.trim() : '';
  state.loadingList = true;
  render();
};

app.ontoolresult = (result) => {
  state.loadingList = false;
  const sc = result._meta?.viewer as
    | {
        projects?: ProjectSummary[];
        sessions?: SessionSummary[];
        initialSessionId?: string;
        initialCwd?: string;
        uiState?: PersistedUiState | null;
      }
    | undefined;
  if (sc) {
    state.cwd = sc.initialCwd || '';
    applyPersistedUiState(sc.uiState);
    if (typeof (sc as { dbMtimeMs?: number }).dbMtimeMs === 'number') {
      state.lastDbMtimeMs = (sc as { dbMtimeMs?: number }).dbMtimeMs || 0;
    }
    state.projects = sc.projects || [];
    state.sessions = sc.sessions || [];
    if (state.cwd && !state.sessions.some(s => s.id === state.selectedId)) {
      ++detailRequest;
      state.selectedId = '';
      state.detail = null;
      state.loadingDetail = false;
    }
    if (sc.initialSessionId) {
      void fetchSessionDetail(sc.initialSessionId);
      return;
    }
  } else if (result.isError) {
    state.error = result.content?.find(item => item.type === 'text')?.text || '无法打开数据库';
  } else {
    void fetchSessionList();
  }
  render();
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    if (pendingScrollTarget) {
      flushPendingScroll();
    } else if (state.detail?.session.id) {
      const scroller = document.getElementById('timeline-scroll');
      if (scroller && scroller.scrollTop === 0 && scroller.scrollHeight > scroller.clientHeight + 40) {
        restoreCurrentSessionScroll();
      }
    }
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.lightboxSrc) {
      state.lightboxSrc = '';
      renderLightbox();
    } else if (filePreview) {
      filePreview = null;
      renderFileDrawer();
    }
  }
});

async function init() {
  render();
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  const caps = app.getHostCapabilities();
  state.canSendMessage = Boolean(caps?.message);
  state.canOpenLinks = Boolean(caps?.openLinks);
  startDefaultAutoSync();

  if (!state.sessions.length && !state.loadingList) {
    void fetchSessionList();
  }
}

void init();
