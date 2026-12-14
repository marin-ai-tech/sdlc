import { Worker } from 'node:worker_threads';

/**
 * E30 (B355/B356): a fake A2A agent for tests. It runs in a worker thread, so it keeps answering while the test's
 * own thread waits in spawnSync for the CLI. `{{origin}}` in a card body is replaced with the server's origin.
 */
export type Mode = 'card' | 'redirect' | 'big-card' | 'silent' | 'echo-401' | 'big-answer' | 'endless-answer';

export interface CardServer {
  origin: string;
  cardUrl: string;
  setCard(body: unknown): Promise<void>;
  setMode(mode: Mode): Promise<void>;
  stop(): Promise<void>;
}

const SOURCE = `
const http = require('node:http');
const { parentPort, workerData } = require('node:worker_threads');
let mode = workerData.mode;
let card = workerData.card;
let origin = '';
const body = () => JSON.stringify(card).split('{{origin}}').join(origin);
function a2a(req, res) {
  if (mode === 'echo-401') {
    res.writeHead(401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'bad token ' + (req.headers.authorization || '') }));
  }
  if (mode === 'big-answer') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"jsonrpc":"2.0","id":1,"result":"' + 'x'.repeat(5 * 1024 * 1024) + '"}');
  }
  if (mode === 'endless-answer') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"jsonrpc":"2.0","id":1,"result":');
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tasks: [] } }));
}
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/a2a/v1')) return a2a(req, res);
  if (mode === 'redirect') { res.writeHead(302, { location: origin + '/elsewhere.json' }); return res.end(); }
  if (mode === 'silent') return;
  if (mode === 'big-card') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(' '.repeat(65 * 1024) + body()); }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(body());
});
server.listen(0, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port;
  parentPort.postMessage({ origin });
});
parentPort.on('message', (m) => {
  if (m.card !== undefined) card = m.card;
  if (m.mode !== undefined) mode = m.mode;
  if (m.stop) { server.closeAllConnections(); server.close(() => process.exit(0)); return; }
  parentPort.postMessage({ ok: true });
});
`;

/** A card like Reckon serve's, with its JSONRPC interface on the server's own origin. */
export function reckonLikeCard(version = '3.232.2'): Record<string, unknown> {
  return {
    name: 'Reckon',
    description: 'A local coding agent',
    version,
    supportedInterfaces: [{ url: '{{origin}}/a2a/v1', protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
    capabilities: { streaming: true, pushNotifications: false },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain', 'application/json'],
    securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    skills: [
      { id: 'rescue', name: 'Rescue', description: 'implement or fix', tags: ['coding'] },
      { id: 'review', name: 'Review', description: 'read-only review', tags: ['review'] },
    ],
  };
}

export async function startCardServer(card: unknown, mode: Mode = 'card'): Promise<CardServer> {
  const worker = new Worker(SOURCE, { eval: true, workerData: { card, mode } });
  const origin = await new Promise<string>((resolve, reject) => {
    worker.once('message', (m: { origin: string }) => resolve(m.origin));
    worker.once('error', reject);
  });
  const send = (message: unknown) => new Promise<void>((resolve) => {
    worker.once('message', () => resolve());
    worker.postMessage(message);
  });
  return {
    origin,
    cardUrl: `${origin}/.well-known/agent-card.json`,
    setCard: (body) => send({ card: body }),
    setMode: (next) => send({ mode: next }),
    stop: async () => {
      worker.postMessage({ stop: true });
      await worker.terminate();
    },
  };
}
