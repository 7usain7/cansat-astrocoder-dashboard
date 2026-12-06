#!/usr/bin/env node
/**
 * AstroCoder Local Hexstar Ground-Station Bridge
 *
 * Polls the signed-in Hexstar cloud API incrementally (`?after=<seq>&run=<id>`),
 * writes a local `.jsonl` flight archive under `./logs/`, and broadcasts
 * live events over `ws://127.0.0.1:8765` to AstroCoder Mission Control.
 *
 * Usage (PowerShell):
 *   $env:HEXSTAR_COOKIE = 'hs_token=...'
 *   node scripts/hexstar-bridge.mjs
 *
 * Or pass `--cookie "hs_token=..."` or store it in `.hexstar-cookie` (git-ignored).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HEXSTAR_URL =
  process.env.HEXSTAR_URL?.trim() ||
  'https://cansatbahrain.hexstaruniverse.com/api/ground-station/live';
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const PORT = Number(process.env.PORT || 8765);
const POLL_MS = Math.max(200, Number(process.env.POLL_MS || 500));
const LOG_DIR = path.resolve(process.cwd(), 'logs');
const COOKIE_FILE = path.resolve(process.cwd(), '.hexstar-cookie');
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function normalizeCookieHeader(raw) {
  if (!raw) return '';
  let value = String(raw).replace(/[\r\n]+/g, ' ').trim();
  if (
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"'))
  ) {
    value = value.slice(1, -1).trim();
  }
  value = value.replace(/^cookie\s*:\s*/i, '').replace(/^cookie\s+/i, '').trim();
  if (value && !value.includes('=')) {
    value = `hs_token=${value}`;
  }
  return value;
}

export function extractCookieKeys(cookieHeader) {
  return cookieHeader
    .split(';')
    .map((part) => part.trim().split('=')[0]?.trim())
    .filter(Boolean);
}

function readArgCookie() {
  const idx = process.argv.indexOf('--cookie');
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  const eqArg = process.argv.find((a) => a.startsWith('--cookie='));
  if (eqArg) return eqArg.slice('--cookie='.length);
  return '';
}

function loadHexstarCookie() {
  const fromArg = readArgCookie();
  if (fromArg) return normalizeCookieHeader(fromArg);

  if (process.env.HEXSTAR_COOKIE) {
    return normalizeCookieHeader(process.env.HEXSTAR_COOKIE);
  }

  if (fs.existsSync(COOKIE_FILE)) {
    return normalizeCookieHeader(fs.readFileSync(COOKIE_FILE, 'utf8'));
  }

  return '';
}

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

function startBridge() {
  const HEXSTAR_COOKIE = loadHexstarCookie();
  const cookieKeys = extractCookieKeys(HEXSTAR_COOKIE);

  if (!HEXSTAR_COOKIE) {
    console.error(
      [
        'ERROR: No Hexstar cookie found.',
        '',
        'Provide it via one of:',
        '  1. PowerShell: $env:HEXSTAR_COOKIE = \'hs_token=...\' ; node scripts/hexstar-bridge.mjs',
        '  2. CLI flag:   node scripts/hexstar-bridge.mjs --cookie "hs_token=..."',
        '  3. File:       Save hs_token=... into .hexstar-cookie (git-ignored)',
      ].join('\n'),
    );
    process.exit(1);
  }

  fs.mkdirSync(LOG_DIR, { recursive: true });

  let currentRun = process.env.HEXSTAR_RUN?.trim() || null;
  let lastSeq = Math.max(0, Number(process.env.AFTER_SEQ || 0));
  let totalEvents = 0;
  let logFilePath = null;
  const recentEnvelopes = [];
  const clients = new Set();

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
          cookieKeys,
          logFilePath,
        }),
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('AstroCoder Hexstar WebSocket Bridge is running. Connect via ws://' + HOST + ':' + PORT);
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
      const runParam = currentRun ? `&run=${encodeURIComponent(currentRun)}` : '';
      const url = `${HEXSTAR_URL}?after=${lastSeq}${runParam}`;
      const res = await fetch(url, {
        headers: {
          Cookie: HEXSTAR_COOKIE,
          Accept: '*/*',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
          Referer: 'https://cansatbahrain.hexstaruniverse.com/dashboard',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
        },
      });

      if (res.status === 401 || res.status === 403) {
        let bodyMsg = '';
        try {
          bodyMsg = (await res.text()).slice(0, 160);
        } catch {
          // ignore
        }
        console.error(
          `[bridge] Auth failed (HTTP ${res.status}) with cookie keys [${cookieKeys.join(', ')}]. ${bodyMsg}`,
        );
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
    console.log(`[bridge] Cookie keys loaded: [${cookieKeys.join(', ')}]`);
    console.log(`[bridge] Listening on ws://${HOST}:${PORT} (health: http://${HOST}:${PORT}/health)`);
    console.log(
      `[bridge] Polling ${HEXSTAR_URL} every ${POLL_MS} ms (after=${lastSeq}${currentRun ? `, run=${currentRun}` : ''})`,
    );
    void pollOnce();
    setInterval(() => {
      void pollOnce();
    }, POLL_MS);
  });
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  startBridge();
}
