#!/usr/bin/env node
/**
 * AstroCoder Local Hexstar Ground-Station Bridge
 *
 * Polls the signed-in Hexstar cloud API incrementally (`?after=<seq>`),
 * writes a local `.jsonl` flight archive under `./logs/`, and broadcasts
 * live events over `ws://127.0.0.1:8765` to AstroCoder Mission Control.
 *
 * Usage:
 *   HEXSTAR_COOKIE="session=..." node scripts/hexstar-bridge.mjs
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const HEXSTAR_COOKIE = process.env.HEXSTAR_COOKIE?.trim() ?? '';
const HEXSTAR_URL =
  process.env.HEXSTAR_URL?.trim() ||
  'https://cansatbahrain.hexstaruniverse.com/api/ground-station/live';
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const PORT = Number(process.env.PORT || 8765);
const POLL_MS = Math.max(200, Number(process.env.POLL_MS || 500));
const LOG_DIR = path.resolve(process.cwd(), 'logs');
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

if (!HEXSTAR_COOKIE) {
  console.error(
    [
      'ERROR: HEXSTAR_COOKIE environment variable is required.',
      '',
      'How to start on Laptop A:',
      '  1. Open DevTools Network tab on https://cansatbahrain.hexstaruniverse.com',
      '  2. Copy the Cookie header value from /api/ground-station/live',
      '  3. Run:',
      '     HEXSTAR_COOKIE="paste-cookie-here" node scripts/hexstar-bridge.mjs',
    ].join('\n'),
  );
  process.exit(1);
}

fs.mkdirSync(LOG_DIR, { recursive: true });

let currentRun = null;
let lastSeq = Math.max(0, Number(process.env.AFTER_SEQ || 0));
let totalEvents = 0;
let logFilePath = null;
const recentEnvelopes = [];
const clients = new Set();

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendWsText(socket, text) {
  if (socket.destroyed || !socket.writable) return;
  socket.write(encodeWsFrame(0x1, Buffer.from(text, 'utf8')));
}

function broadcast(text) {
  for (const client of clients) {
    sendWsText(client, text);
  }
}

function openLogForRun(runId) {
  const safeRun = String(runId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  logFilePath = path.join(LOG_DIR, `hexstar-run-${safeRun}-${stamp}.jsonl`);
  console.log(`[bridge] Archiving run "${safeRun}" -> ${logFilePath}`);
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(
      JSON.stringify({
        ok: true,
        run: currentRun,
        lastSeq,
        clients: clients.size,
        totalEvents,
        logFilePath,
      }),
    );
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('AstroCoder Hexstar WebSocket Bridge is running. Connect via ws://127.0.0.1:' + PORT);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(`${key}${WS_MAGIC}`)
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n'),
  );

  clients.add(socket);
  console.log(`[bridge] Dashboard client connected (${clients.size} active)`);

  for (const cached of recentEnvelopes) {
    sendWsText(socket, cached);
  }

  socket.on('data', (chunk) => {
    if (chunk.length < 2) return;
    const opcode = chunk[0] & 0x0f;
    if (opcode === 0x8) {
      socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
      clients.delete(socket);
    } else if (opcode === 0x9) {
      socket.write(encodeWsFrame(0xa, Buffer.alloc(0)));
    }
  });

  socket.on('close', () => clients.delete(socket));
  socket.on('error', () => clients.delete(socket));
});

let polling = false;
async function pollOnce() {
  if (polling) return;
  polling = true;
  try {
    const url = `${HEXSTAR_URL}?after=${lastSeq}`;
    const res = await fetch(url, {
      headers: {
        Cookie: HEXSTAR_COOKIE,
        Accept: 'application/json',
      },
    });

    if (res.status === 401 || res.status === 403) {
      console.error(`[bridge] Auth failed (HTTP ${res.status}). Refresh HEXSTAR_COOKIE.`);
      return;
    }
    if (!res.ok) {
      console.warn(`[bridge] Upstream HTTP ${res.status}`);
      return;
    }

    const payload = await res.json();
    if (!payload || typeof payload !== 'object') return;

    if (payload.run && payload.run !== currentRun) {
      currentRun = payload.run;
      lastSeq = 0;
      recentEnvelopes.length = 0;
      openLogForRun(currentRun);
    }

    const events = Array.isArray(payload.events) ? payload.events : [];
    if (events.length === 0) return;

    let maxSeq = lastSeq;
    for (const ev of events) {
      if (typeof ev?.seq === 'number' && ev.seq > maxSeq) {
        maxSeq = ev.seq;
      }
    }
    if (typeof payload.seq === 'number' && payload.seq > maxSeq) {
      maxSeq = payload.seq;
    }
    lastSeq = maxSeq;
    totalEvents += events.length;

    const line = JSON.stringify(payload);
    if (!logFilePath) openLogForRun(currentRun ?? 'live');
    fs.appendFile(logFilePath, `${line}\n`, (err) => {
      if (err) console.error('[bridge] Failed writing log:', err.message);
    });

    recentEnvelopes.push(line);
    if (recentEnvelopes.length > 200) recentEnvelopes.shift();
    broadcast(line);
  } catch (err) {
    console.warn('[bridge] Poll error:', err instanceof Error ? err.message : String(err));
  } finally {
    polling = false;
  }
}

server.listen(PORT, HOST, () => {
  console.log(`[bridge] Listening on ws://${HOST}:${PORT} (health: http://${HOST}:${PORT}/health)`);
  console.log(`[bridge] Polling ${HEXSTAR_URL} every ${POLL_MS} ms (starting after seq=${lastSeq})`);
  void pollOnce();
  setInterval(() => {
    void pollOnce();
  }, POLL_MS);
});
