import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('distributed plugin works with isolated Codex data and no installed dependencies', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-viewer-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const plugin = path.join(tmp, 'plugin with spaces');
  const codex = path.join(tmp, 'codex');
  const data = path.join(tmp, 'viewer');
  const project = path.join(tmp, 'workspace');
  for (const dir of [plugin, codex, project]) fs.mkdirSync(dir);
  for (const file of ['dist', 'bin', 'plugin.json', 'mcp_config.json']) {
    fs.cpSync(new URL('../' + file, import.meta.url), path.join(plugin, file), { recursive: true });
  }

  const rollout = path.join(codex, 'sample.jsonl');
  const events = [];
  for (let i = 0; i < 12000; i++) {
    const payload = { type: 'message', role: 'user', content: [{ text: 'Synthetic turn ' + i }] };
    events.push(JSON.stringify({ type: 'response_item', payload }));
  }
  fs.writeFileSync(rollout, events.join('\n'));
  const dbPath = path.join(codex, 'state_5.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE threads (id, title, name, preview, cwd, source, model, tokens_used, archived, created_at, updated_at, git_branch, rollout_path)');
  const insert = db.prepare("INSERT INTO threads VALUES (?, ?, '', '', ?, 'cli', 'test', 0, 0, 1, 2, '', ?)");
  insert.run('sample', 'Private synthetic title', project, rollout);
  insert.run('other', 'Other workspace', tmp, '');
  db.close();
  const original = fs.readFileSync(dbPath);

  const { command, args } = JSON.parse(fs.readFileSync(path.join(plugin, 'mcp_config.json'))).mcpServers['codex-viewer'];
  const transport = new StdioClientTransport({
    command, args: args.map(arg => arg.replace('${PLUGIN_ROOT}', plugin).replace('${PLUGIN_DATA}', data)),
    cwd: plugin,
    env: { HOME: tmp, PATH: process.env.PATH, CODEX_HOME: codex, CODEX_VIEWER_NODE: process.execPath },
  });
  const client = new Client({ name: 'release-check', version: '1' });
  await client.connect(transport);
  t.after(() => client.close());
  const call = (name, args = {}) => client.callTool({ name, arguments: args });

  assert.equal(client.getServerVersion().version, JSON.parse(fs.readFileSync(path.join(plugin, 'plugin.json'))).version);
  const { resources } = await client.listResources();
  assert.deepEqual(resources.map(r => r.uri), ['ui://codex-viewer/app.html']);
  const { contents } = await client.readResource({ uri: resources[0].uri });
  // Budget the actual remote resource, including markup, styles and scripts.
  assert.ok(Buffer.byteLength(contents[0].text) <= 128 * 1024, 'Panel exceeds the 128 KiB remote loading budget');
  assert.equal(contents[0].text, fs.readFileSync(path.join(plugin, 'dist/app.html'), 'utf8'));
  const { tools } = await client.listTools();
  for (const tool of tools.filter(tool => tool.name !== 'open_codex_viewer')) {
    assert.deepEqual(tool._meta.ui.visibility, ['app']);
  }
  const open = await call('open_codex_viewer', { cwd: project, session_id: 'other' });
  assert.equal(open._meta.viewer.initialSessionId, '');
  assert.deepEqual(open._meta.viewer.sessions.map(s => s.id), ['sample']);
  assert.deepEqual(open._meta.viewer.projects.map(p => p.cwd), [project]);
  assert.equal(open.structuredContent, undefined);
  assert.doesNotMatch(JSON.stringify(open.content), /Private synthetic title|workspace|sample/);
  const list = await call('list_codex_sessions', { cwd: project });
  assert.deepEqual(list.structuredContent.sessions.map(s => s.id), ['sample']);

  const started = performance.now();
  const detail = (await call('get_codex_session', { session_id: 'sample' })).structuredContent;
  assert.equal(detail.totalTurns, events.length);
  assert.equal(detail.turns.length, 12);
  t.diagnostic('12,000 synthetic turns, initial detail ' + Math.round(performance.now() - started) + ' ms');
  const poll = await call('get_codex_session', {
    session_id: 'sample', known_mtime_ms: detail.fileMtimeMs, known_size: detail.fileSize,
  });
  assert.equal(poll.structuredContent.unchanged, true);
  const previous = await call('get_codex_session', { session_id: 'sample', before_turn: detail.startTurnIndex });
  assert.equal(previous.structuredContent.endTurnIndex, detail.startTurnIndex);
  const missing = await call('get_codex_session', { session_id: 'other' });
  assert.equal(missing.structuredContent.missingRollout, true);

  const note = path.join(project, 'note.md');
  fs.writeFileSync(note, 'synthetic note');
  const preview = await call('read_local_file', { session_id: 'sample', file_path: note });
  assert.equal(preview.structuredContent.content, 'synthetic note');
  const attachment = randomBytes(2 * 1024 * 1024 + 17);
  const image = path.join(project, 'large.png');
  fs.writeFileSync(image, attachment);
  for (const gzip of [true, false]) {
    const first = await client.callTool({
      name: 'get_codex_image', arguments: { session_id: 'sample', image_path: image },
      _meta: { 'codex-viewer/gzip': gzip },
    });
    const transfer = first.structuredContent.panelTransfer;
    assert.equal(transfer.gzip, gzip);
    assert.ok(transfer.count > 1);
    const parts = [Buffer.from(transfer.first, 'base64')];
    for (let index = 1; index < transfer.count; index++) {
      const chunk = await call('read_panel_chunk', { id: transfer.id, index });
      assert.ok(Buffer.byteLength(JSON.stringify(chunk)) < 150 * 1024);
      parts.push(Buffer.from(chunk.structuredContent.data, 'base64'));
    }
    const bytes = Buffer.concat(parts);
    const decoded = JSON.parse((gzip ? gunzipSync(bytes) : bytes).toString('utf8'));
    assert.equal(decoded.dataUrl, 'data:image/png;base64,' + attachment.toString('base64'));
  }

  const link = path.join(project, 'outside.png');
  fs.symlinkSync(dbPath, link);
  for (const name of ['read_local_file', 'open_in_os', 'get_codex_image']) {
    const denied = await call(name, { session_id: 'sample', file_path: link, image_path: link });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /outside the session workspace/);
  }
  const item = { type: 'UserMessage', content: [{ text: 'Native item' }] };
  fs.appendFileSync(rollout, '\n' + JSON.stringify({
    type: 'event_msg', payload: { type: 'item_completed', item },
  }));
  const changed = await call('get_codex_session', {
    session_id: 'sample', known_mtime_ms: detail.fileMtimeMs, known_size: detail.fileSize,
  });
  assert.equal(changed.structuredContent.turns.at(-1).user.text, 'Native item');

  const history = new DatabaseSync(path.join(codex, 'thread_history_1.sqlite'));
  history.exec(`
    CREATE TABLE thread_turns (thread_id, turn_id, status, duration_ms, rollout_ordinal);
    CREATE TABLE thread_items (thread_id, turn_id, item_id, item_type, item_json, created_at_ms, rollout_ordinal);
    INSERT INTO thread_turns VALUES ('other', 't', 'completed', 12, 0);
  `);
  history.prepare("INSERT INTO thread_items VALUES ('other', 't', 'i', 'UserMessage', ?, 1, 0)")
    .run(JSON.stringify(item));
  history.close();
  const migrated = await call('get_codex_session', { session_id: 'other' });
  assert.equal(migrated.structuredContent.fromHistoryDb, true);
  assert.equal(migrated.structuredContent.turns[0].user.text, 'Native item');

  await call('save_viewer_state', { lastSelectedId: 'sample' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'ui-state.json'))).lastSelectedId, 'sample');
  assert.deepEqual(fs.readFileSync(dbPath), original);
  assert.deepEqual(fs.readdirSync(codex).sort(), ['sample.jsonl', 'state_5.sqlite', 'thread_history_1.sqlite']);
});
