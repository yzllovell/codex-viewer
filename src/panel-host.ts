// Only the MCP Apps messages used by the panel cross this boundary. Keeping the
// SDK imports type-only avoids shipping server/client validators to a remote view.
import type {
  McpUiHostContext,
  McpUiInitializeResult,
  McpUiToolInputNotification,
  McpUiToolResultNotification,
} from '@modelcontextprotocol/ext-apps';

type ToolResult = McpUiToolResultNotification['params'];
type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
};

export class PanelHost {
  private nextId = 0;
  private pending = new Map<number, Pending>();
  private origin = '*';
  ontoolinput?: (input: McpUiToolInputNotification['params']) => void;
  ontoolresult?: (result: ToolResult) => void;
  onhostcontextchanged?: (context: McpUiHostContext) => void;

  private post(message: object) {
    window.parent.postMessage({ jsonrpc: '2.0', ...message }, this.origin);
  }

  private receive = (event: MessageEvent) => {
    if (event.source !== window.parent || (this.origin !== '*' && event.origin !== this.origin)) return;
    const message = event.data;
    if (!message || message.jsonrpc !== '2.0') return;

    if (typeof message.method === 'string') {
      if (message.id != null) {
        if (message.method === 'ping' || message.method === 'ui/resource-teardown') {
          this.post({ id: message.id, result: {} });
        } else {
          this.post({ id: message.id, error: { code: -32601, message: 'Unknown method' } });
        }
      } else if (message.params && typeof message.params === 'object') {
        switch (message.method) {
          case 'ui/notifications/tool-input': this.ontoolinput?.(message.params); break;
          case 'ui/notifications/tool-result': this.ontoolresult?.(message.params); break;
          case 'ui/notifications/host-context-changed': this.onhostcontextchanged?.(message.params); break;
        }
      }
      return;
    }

    const call = this.pending.get(message.id);
    if (!call) return;
    this.pending.delete(message.id);
    window.clearTimeout(call.timer);
    if (message.error || !message.result || typeof message.result !== 'object') {
      call.reject(new Error(message.error?.message || 'Invalid host response'));
    } else {
      if (this.origin === '*' && event.origin && event.origin !== 'null') this.origin = event.origin;
      call.resolve(message.result);
    }
  };

  private request<T>(method: string, params: object): Promise<T> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Host request timed out: ' + method));
      }, 60000);
      this.pending.set(id, { resolve: value => resolve(value as T), reject, timer });
      this.post({ id, method, params });
    });
  }

  async connect(version: string) {
    window.addEventListener('message', this.receive);
    const host = await this.request<McpUiInitializeResult>('ui/initialize', {
      appInfo: { name: 'Codex Viewer', version },
      appCapabilities: {},
      protocolVersion: '2026-01-26',
    });
    this.post({ method: 'ui/notifications/initialized' });

    let previousWidth = -1;
    let previousHeight = -1;
    const resize = new ResizeObserver(() => {
      const width = window.innerWidth;
      const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
      if (width === previousWidth && height === previousHeight) return;
      previousWidth = width;
      previousHeight = height;
      this.post({ method: 'ui/notifications/size-changed', params: { width, height } });
    });
    resize.observe(document.documentElement);
    resize.observe(document.body);
    return host;
  }

  async unpack(value: unknown) {
    if (!value || typeof value !== 'object' || !('panelTransfer' in value)) return value;
    const { id, count, gzip, first } = value.panelTransfer as {
      id: string; count: number; gzip: boolean; first: string;
    };
    if (typeof id !== 'string' || !Number.isSafeInteger(count) || count < 1 || count > 1024) {
      throw new Error('Invalid panel transfer');
    }
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (let index = 0; index < count; index++) {
      let data = first;
      if (index > 0) {
        const res = await this.request<ToolResult>('tools/call', {
          name: 'read_panel_chunk', arguments: { id, index },
        });
        if (res.isError || typeof res.structuredContent?.data !== 'string') {
          throw new Error('传输中断，请刷新重试');
        }
        data = res.structuredContent.data;
      }
      chunks.push(Uint8Array.from(atob(data), c => c.charCodeAt(0)));
    }
    const blob = new Blob(chunks);
    const text = gzip
      ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text()
      : await blob.text();
    return JSON.parse(text);
  }

  async callServerTool(params: { name: string; arguments: object }) {
    const result = await this.request<ToolResult>('tools/call', {
      ...params, _meta: { 'codex-viewer/gzip': typeof DecompressionStream === 'function' },
    });
    if (result.structuredContent) result.structuredContent = await this.unpack(result.structuredContent);
    return result;
  }

  openLink(params: { url: string }) {
    return this.request('ui/open-link', params);
  }

  sendMessage(params: { role: 'user'; content: { type: 'text'; text: string }[] }) {
    return this.request('ui/message', params);
  }

  openFilePane(uri: string) {
    return this.request<{ isError?: boolean }>('com.google.antigravity/toggle-aux-pane', { tabType: 'fileView', uri });
  }
}

export function applyHostContext(context: McpUiHostContext) {
  const root = document.documentElement;
  if (context.theme === 'light' || context.theme === 'dark') {
    root.dataset.theme = context.theme;
    root.style.colorScheme = context.theme;
  }
  for (const [name, value] of Object.entries(context.styles?.variables || {})) {
    if (name.startsWith('--') && typeof value === 'string') root.style.setProperty(name, value);
  }
}
