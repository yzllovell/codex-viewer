import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Exercise the browser module after bundling, with the same parent-frame message
// boundary as an embedded panel and without using a live account or device.
test('panel negotiates with its parent and correlates concurrent host calls', async t => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/panel-host.ts', import.meta.url))],
    bundle: true, write: false, format: 'esm', platform: 'browser',
  });
  const { PanelHost } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  const outbox = [];
  const parent = { postMessage: (data, origin) => outbox.push({ data, origin }) };
  const origin = 'https://host.example';
  const events = new EventTarget();
  const receive = (message, source = parent, sender = origin) => {
    events.dispatchEvent(Object.assign(new Event('message'), {
      data: { jsonrpc: '2.0', ...message }, origin: sender, source,
    }));
  };
  globalThis.window = Object.assign(events, { parent, setTimeout, clearTimeout });
  globalThis.document = { body: {}, documentElement: {} };
  globalThis.ResizeObserver = class { observe() {} };
  t.after(() => {
    delete globalThis.ResizeObserver;
    delete globalThis.document;
    delete globalThis.window;
  });

  const app = new PanelHost();
  const ready = app.connect('1.0.0');
  const handshake = outbox.at(-1).data;
  assert.equal(handshake.method, 'ui/initialize');
  const host = { protocolVersion: handshake.params.protocolVersion, hostCapabilities: {}, hostContext: {} };
  receive({ id: handshake.id, result: host });
  assert.deepEqual(await ready, host);
  assert.equal(outbox.at(-1).data.method, 'ui/notifications/initialized');

  const first = app.callServerTool({ name: 'list_codex_sessions', arguments: {} });
  const second = app.openFilePane('file:///example');
  const [list, pane] = outbox.slice(-2);
  assert.equal(list.origin, origin);
  assert.equal(list.data.method, 'tools/call');
  receive({ id: list.data.id, result: { wrong: true } }, {});
  receive({ id: list.data.id, result: { wrong: true } }, parent, 'https://other.example');
  receive({ id: pane.data.id, error: { code: -32601, message: 'Unsupported pane' } });
  await assert.rejects(second, /Unsupported pane/);
  receive({ id: list.data.id, result: { content: [] } });
  assert.deepEqual(await first, { content: [] });

  let received;
  app.ontoolresult = params => { received = params; };
  const params = { content: [], _meta: { viewer: { sessions: [] } } };
  receive({ method: 'ui/notifications/tool-result', params });
  assert.deepEqual(received, params);
  receive({ id: 42, method: 'ping' });
  assert.deepEqual(outbox.at(-1).data, { jsonrpc: '2.0', id: 42, result: {} });
});
