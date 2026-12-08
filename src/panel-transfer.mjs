import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

// Leave headroom for the host's JSON-RPC envelope and remote proxy framing.
const chunkBytes = 96 * 1024;
const idleMs = 120_000;
const snapshots = new Map();
const maxCachedBytes = 64 * 1024 * 1024;
let cachedBytes = 0;

function discard(id) {
  const snapshot = snapshots.get(id);
  if (!snapshot) return;
  clearTimeout(snapshot.timer);
  cachedBytes -= snapshot.bytes.length;
  snapshots.delete(id);
}

function part(bytes, index) {
  return bytes.subarray(index * chunkBytes, (index + 1) * chunkBytes).toString('base64');
}

export function packPanelData(value, compress = false) {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) <= chunkBytes) return value;
  const bytes = compress ? gzipSync(json, { level: 1 }) : Buffer.from(json);
  const count = Math.ceil(bytes.length / chunkBytes);
  const id = randomUUID();
  if (count > 1) {
    if (bytes.length > maxCachedBytes) throw new Error('Result too large. Request fewer turns.');
    while (cachedBytes + bytes.length > maxCachedBytes) discard(snapshots.keys().next().value);
    const timer = setTimeout(() => discard(id), idleMs);
    timer.unref();
    snapshots.set(id, { bytes, timer });
    cachedBytes += bytes.length;
  }
  return { panelTransfer: { id, count, gzip: compress, first: part(bytes, 0) } };
}

export function readPanelChunk(id, index) {
  const snapshot = snapshots.get(id);
  if (!snapshot) throw new Error('Transfer expired. Refresh to try again.');
  if (!Number.isSafeInteger(index) || index < 1 || index >= Math.ceil(snapshot.bytes.length / chunkBytes)) {
    throw new Error('Unknown transfer chunk');
  }
  snapshot.timer.refresh();
  return { data: part(snapshot.bytes, index) };
}
