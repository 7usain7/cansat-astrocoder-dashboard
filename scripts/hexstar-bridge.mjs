#!/usr/bin/env node
/**
 * AstroCoder Local Hexstar + ESP32-CAM Ground-Station Bridge
 *
 * 1) Polls Hexstar cloud telemetry (`?after=<seq>&run=<id>`) when HEXSTAR_COOKIE is set
 * 2) Receives live ESP32-CAM JPEG pushes via `POST http://<Laptop-A-IP>:8765/upload-frame`
 * 3) Optionally polls an ESP32-CAM `/capture` URL when `ESP32_CAM_URL` is set
 * 4) Archives all telemetry to `./logs/*.jsonl` and all JPEGs to `./logs/frames/`
 * 5) Broadcasts both telemetry and `image_complete` frames over `ws://localhost:8765`
 *
 * Usage (PowerShell):
 *   # Telemetry + ESP32-CAM push receiver:
 *   $env:HEXSTAR_COOKIE = 'hs_token=...'
 *   node scripts/hexstar-bridge.mjs
 *
 *   # Telemetry + ESP32-CAM /capture poller:
 *   $env:HEXSTAR_COOKIE = 'hs_token=...'
 *   $env:ESP32_CAM_URL = 'http://192.168.4.1/capture'
 *   node scripts/hexstar-bridge.mjs
 *
 *   # Camera-only bench test (no Hexstar cookie required):
 *   $env:CAM_ONLY = '1'
 *   node scripts/hexstar-bridge.mjs
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HEXSTAR_URL =
  process.env.HEXSTAR_URL?.trim() ||
  'https://cansatbahrain.hexstaruniverse.com/api/ground-station/live';
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const PORT = Number(process.env.PORT || 8765);
const POLL_MS = Math.max(200, Number(process.env.POLL_MS || 500));
const ESP32_CAM_URL = process.env.ESP32_CAM_URL?.trim() || '';
const ESP32_CAM_POLL_MS = Math.max(1000, Number(process.env.ESP32_CAM_POLL_MS || 3000));
const ESP32_CAM_TIMEOUT_MS = Math.max(1500, Number(process.env.ESP32_CAM_TIMEOUT_MS || 5000));
const CAM_ONLY = process.env.CAM_ONLY === '1' || process.env.CAM_ONLY === 'true';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const LOG_DIR = path.resolve(process.cwd(), process.env.LOG_DIR?.trim() || 'logs');
const FRAMES_DIR = path.join(LOG_DIR, 'frames');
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

function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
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

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`Payload exceeds ${maxBytes} bytes limit`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function startBridge() {
  const HEXSTAR_COOKIE = loadHexstarCookie();
  const cookieKeys = extractCookieKeys(HEXSTAR_COOKIE);
  const hexstarEnabled = Boolean(HEXSTAR_COOKIE) && !CAM_ONLY;

  if (!hexstarEnabled && !ESP32_CAM_URL && !CAM_ONLY) {
    console.error(
      [
        'ERROR: No Hexstar cookie or camera mode configured.',
        '',
        'Provide one of:',
        "  1. Full Telemetry + ESP32-CAM: $env:HEXSTAR_COOKIE = 'hs_token=...' ; node scripts/hexstar-bridge.mjs",
        "  2. Camera-only push receiver:  $env:CAM_ONLY = '1' ; node scripts/hexstar-bridge.mjs",
        "  3. Camera-only /capture poll:  $env:ESP32_CAM_URL = 'http://192.168.4.1/capture' ; node scripts/hexstar-bridge.mjs",
      ].join('\n'),
    );
    process.exit(1);
  }

  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(FRAMES_DIR, { recursive: true });

  let currentRun = process.env.HEXSTAR_RUN?.trim() || null;
  let lastSeq = Math.max(0, Number(process.env.AFTER_SEQ || 0));
  let totalEvents = 0;
  let framesReceived = 0;
  let logFilePath = null;
  const recentEnvelopes = [];
  const recentFrames = [];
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

  function publishCameraFrame({ buffer, mimeType, cansatMs, label, id, matchedSeq }) {
    framesReceived += 1;
    const ext = mimeType.includes('png') ? 'png' : 'jpg';
    const frameId = id || `esp32-${Date.now()}-${framesReceived}`;
    const safeMs = Number.isFinite(cansatMs) ? Math.round(cansatMs) : Date.now();
    const frameLabel = label || `ESP32-CAM Wi-Fi #${framesReceived}`;
    const fileName = `IMG_${safeMs}ms_${framesReceived}.${ext}`;
    const savedPath = path.join(FRAMES_DIR, fileName);

    fs.writeFile(savedPath, buffer, (err) => {
      if (err) console.error('[bridge] Failed saving camera frame:', err.message);
    });

    const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
    const msg = JSON.stringify({
      type: 'image_complete',
      id: frameId,
      label: frameLabel,
      cansatMs: safeMs,
      matchedSeq: typeof matchedSeq === 'number' && Number.isFinite(matchedSeq) ? matchedSeq : null,
      chunksReceived: 1,
      chunksTotal: 1,
      crcValid: true,
      dataUrl,
    });

    recentFrames.push(msg);
    if (recentFrames.length > 20) recentFrames.shift();
    broadcast(msg);
    console.log(
      `[bridge] ESP32-CAM frame #${framesReceived} (${(buffer.length / 1024).toFixed(1)} KB) -> ${fileName} (clients: ${clients.size})`,
    );
    return { id: frameId, bytes: buffer.length, savedPath };
  }

  const server = http.createServer(async (req, res) => {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Cansat-Ms, X-Frame-Label, X-Frame-Id, X-Seq',
    };

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          hexstarEnabled,
          run: currentRun,
          lastSeq,
          clients: clients.size,
          totalEvents,
          framesReceived,
          camPollUrl: ESP32_CAM_URL || null,
          cookieKeys,
          lanAddresses: getLanIpv4Addresses(),
          logFilePath,
          framesDir: FRAMES_DIR,
        }),
      );
      return;
    }

    if (req.method === 'POST' && urlPath === '/upload-frame') {
      try {
        const body = await readRequestBody(req, MAX_UPLOAD_BYTES);
        if (body.length === 0) {
          res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Empty frame payload' }));
          return;
        }

        const contentType = String(req.headers['content-type'] || 'image/jpeg').toLowerCase();
        const headerMs = Number(req.headers['x-cansat-ms']);
        const headerSeq = req.headers['x-seq'] !== undefined ? Number(req.headers['x-seq']) : undefined;
        const headerLabel = typeof req.headers['x-frame-label'] === 'string' ? req.headers['x-frame-label'] : undefined;
        const headerId = typeof req.headers['x-frame-id'] === 'string' ? req.headers['x-frame-id'] : undefined;

        let buffer = body;
        let mimeType = contentType.includes('png') ? 'image/png' : 'image/jpeg';
        let cansatMs = Number.isFinite(headerMs) && headerMs > 0 ? headerMs : Date.now();
        let label = headerLabel;
        let id = headerId;
        let matchedSeq = headerSeq;

        if (contentType.includes('application/json')) {
          const parsed = JSON.parse(body.toString('utf8'));
          const dataUrl = String(parsed.dataUrl || '');
          const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl);
          if (!match) {
            res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'JSON upload requires base64 dataUrl' }));
            return;
          }
          mimeType = match[1];
          buffer = Buffer.from(match[2], 'base64');
          if (typeof parsed.cansatMs === 'number') cansatMs = parsed.cansatMs;
          if (typeof parsed.label === 'string') label = parsed.label;
          if (typeof parsed.id === 'string') id = parsed.id;
          if (typeof parsed.matchedSeq === 'number') matchedSeq = parsed.matchedSeq;
        }

        const info = publishCameraFrame({ buffer, mimeType, cansatMs, label, id, matchedSeq });
        res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...info }));
      } catch (err) {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : 'Frame upload failed',
          }),
        );
      }
      return;
    }

    res.writeHead(200, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(
      `AstroCoder Bridge running. WebSocket: ws://localhost:${PORT} | ESP32-CAM Push: POST /upload-frame | Health: GET /health`,
    );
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
    for (const cachedFrame of recentFrames) {
      sendWsText(socket, cachedFrame);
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

  let pollingHexstar = false;
  async function pollHexstarOnce() {
    if (!hexstarEnabled || pollingHexstar) return;
    pollingHexstar = true;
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
      pollingHexstar = false;
    }
  }

  let pollingCam = false;
  async function pollEsp32CamOnce() {
    if (!ESP32_CAM_URL || pollingCam) return;
    pollingCam = true;
    try {
      const res = await fetch(ESP32_CAM_URL, {
        headers: {
          Connection: 'close',
          'Cache-Control': 'no-store',
        },
        signal: AbortSignal.timeout(ESP32_CAM_TIMEOUT_MS),
      });
      if (!res.ok) {
        console.warn(`[bridge] ESP32-CAM HTTP ${res.status} from ${ESP32_CAM_URL}`);
        return;
      }
      const mimeType = String(res.headers.get('content-type') || 'image/jpeg').split(';')[0];
      if (!mimeType.startsWith('image/')) {
        console.warn(`[bridge] ESP32-CAM unexpected content-type: ${mimeType}`);
        return;
      }
      const arrayBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length === 0) return;

      const headerMs = Number(res.headers.get('x-cansat-ms'));
      const disposition = String(res.headers.get('content-disposition') || '');
      const sdMatch = /filename="([^"]+)"/i.exec(disposition);
      const sdTag = sdMatch?.[1] ? ` (${sdMatch[1]})` : '';
      publishCameraFrame({
        buffer,
        mimeType,
        cansatMs: Number.isFinite(headerMs) && headerMs > 0 ? headerMs : Date.now(),
        label: `ESP32-CAM #${framesReceived + 1}${sdTag}`,
      });
    } catch (err) {
      console.warn('[bridge] ESP32-CAM poll error:', err instanceof Error ? err.message : String(err));
    } finally {
      pollingCam = false;
    }
  }

  server.listen(PORT, HOST, () => {
    const lanIps = getLanIpv4Addresses();
    console.log(`[bridge] Dashboard WebSocket: ws://localhost:${PORT} (health: http://localhost:${PORT}/health)`);
    console.log(
      `[bridge] ESP32-CAM Push URL:  ${lanIps.length > 0 ? lanIps.map((ip) => `http://${ip}:${PORT}/upload-frame`).join(' | ') : `http://127.0.0.1:${PORT}/upload-frame`}`,
    );
    console.log(`[bridge] Frame archive dir:   ${FRAMES_DIR}`);

    if (hexstarEnabled) {
      console.log(`[bridge] Hexstar cookie keys: [${cookieKeys.join(', ')}]`);
      console.log(
        `[bridge] Polling ${HEXSTAR_URL} every ${POLL_MS} ms (after=${lastSeq}${currentRun ? `, run=${currentRun}` : ''})`,
      );
      void pollHexstarOnce();
      setInterval(() => {
        void pollHexstarOnce();
      }, POLL_MS);
    } else {
      console.log('[bridge] Hexstar telemetry polling disabled (camera-only mode).');
    }

    if (ESP32_CAM_URL) {
      console.log(
        `[bridge] Polling ESP32-CAM ${ESP32_CAM_URL} every ${ESP32_CAM_POLL_MS} ms (timeout ${ESP32_CAM_TIMEOUT_MS} ms)`,
      );
      void pollEsp32CamOnce();
      setInterval(() => {
        void pollEsp32CamOnce();
      }, ESP32_CAM_POLL_MS);
    }
  });
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  startBridge();
}
