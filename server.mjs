import { createServer as httpServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { baseline, createArena, normalize, RATE, step, MAPS } from './arena.mjs';

const TTL = 30 * 60 * 1000;
const assets = {'/':['index.html','text/html'], '/ui.mjs':['ui.mjs','text/javascript'], '/arena.mjs':['arena.mjs','text/javascript'], '/render.mjs':['render.mjs','text/javascript'], '/maps.mjs':['maps.mjs','text/javascript'], '/spectator.css':['spectator.css','text/css']};
const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"};
const issue = (status, message) => Object.assign(new Error(message), { status });
function send(res, code, value, type = 'application/json') {
  res.writeHead(code,{...headers,'Content-Type':type+'; charset=utf-8'});
  res.end(type === 'application/json' ? JSON.stringify(value) : value);
}
async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw issue(415,'Use application/json');
  const len = Number(req.headers['content-length']);
  if (!Number.isInteger(len) || len < 2 || len > 1024 || req.headers['transfer-encoding']) throw issue(413,'JSON must be 2–1024 bytes');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try {
    const value = JSON.parse(Buffer.concat(chunks));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw issue(400,'Invalid JSON object'); }
}
function frameshot(arena) { const { walls, ...frame } = arena; return structuredClone(frame); }
export function createServer() {
  const matches = new Map();
  const server = httpServer({requestTimeout:5000, headersTimeout:5000, maxHeaderSize:8192}, (req,res) => {
    handler(req,res).catch(err => {
      if (res.destroyed || res.headersSent) return;
      if (!err.status) console.error(err.message);
      send(res,err.status ?? 500,{error:err.status ? err.message : 'Internal error'});
    });
  });
  server.setTimeout(8000, socket => socket.destroy());
  async function handler(req,res) {
    const host = req.headers.host;
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host ?? '')) throw issue(421,'Loopback preview only');
    if (req.headers.origin && req.headers.origin !== `http://${host}`) throw issue(403,'Origin not allowed');
    const {method,url} = req;
    const assetPath = url.split('?')[0];
    if (method === 'GET' && Object.hasOwn(assets,assetPath)) {
      const [name,type] = assets[assetPath];
      return send(res,200,await readFile(new URL(name,import.meta.url),'utf8'),type);
    }
    if (method === 'GET' && url === '/health') return send(res,200,{ok:true,version:'preview-1'});
    if (method === 'GET' && url === '/api/maps') return send(res,200,{maps:MAPS});
    if (method === 'POST' && url === '/api/matches') {
      const {mode='solo',seed=randomInt(0,2**32),map='classic',players:requestedPlayers} = await readBody(req);
      if (!['solo','duel'].includes(mode) || !Number.isInteger(seed) || seed < 0 || seed >= 2**32) throw issue(400,'Expected solo or duel and a uint32 seed');
      if (!MAPS.some(candidate => candidate.id === map)) throw issue(400,'Unknown map. Read GET /api/maps for available maps.');
      const players = requestedPlayers ?? (mode === 'solo' ? ['External bot','Orbit'] : ['Cyan','Amber']);
      if (!Array.isArray(players) || players.length !== 2 || players.some(name => typeof name !== 'string' || !name.trim() || name.length > 32 || /[\x00-\x1f\x7f]/.test(name))) {
        throw issue(400,'Expected two player names of 1–32 characters');
      }
      const names = players.map(name => name.trim());
      for (const [id,m] of matches) if (Date.now() - m.touched > TTL) matches.delete(id);
      if (matches.size >= 16) {
        const finished = [...matches].find(([,m]) => m.arena.result !== null);
        if (!finished) throw issue(503,'All match slots are in use');
        matches.delete(finished[0]);
      }
      const id = randomBytes(8).toString('hex');
      const tokens = {cyan:randomBytes(24).toString('hex')};
      if (mode === 'duel') tokens.amber = randomBytes(24).toString('hex');
      const arena = createArena(seed,map);
      matches.set(id,{arena,tokens,mode,players:names,touched:Date.now(),pending:[null,null],frames:[frameshot(arena)]});
      return send(res,201,{id,tokens,players:names,state:arena});
    }
    const match = /^\/api\/matches\/([a-f0-9]{16})(?:\/(action|replay))?$/.exec(url);
    if (!match) throw issue(404,'Not found');
    const [,id,route] = match;
    const m = matches.get(id);
    if (!m) throw issue(404,'Match not found');
    if (Date.now() - m.touched > TTL) { matches.delete(id); throw issue(404,'Match expired'); }
    const {arena,tokens,mode,players,pending,frames} = m;
    if (method === 'GET' && !route) return send(res,200,{id,mode,players,state:arena});
    if (method === 'GET' && route === 'replay') return send(res,200,{id,rate:RATE,players,walls:arena.walls,frames});
    if (method !== 'POST' || route !== 'action') throw issue(405,'Unsupported method');
    const auth = req.headers.authorization;
    const i = auth === `Bearer ${tokens.cyan}` ? 0 : tokens.amber && auth === `Bearer ${tokens.amber}` ? 1 : -1;
    if (i < 0) throw issue(401,'Invalid bot token');
    const {tick,action} = await readBody(req);
    if (matches.get(id) !== m) throw issue(404,'Match no longer available');
    if (arena.result !== null || tick !== arena.tick || pending[i]) throw issue(409,'Finished, stale, or already submitted');
    try { pending[i] = normalize(action); } catch (e) { throw issue(400,e.message); }
    m.touched = Date.now();
    if (mode === 'solo') pending[1] = baseline(arena,1,'orbit');
    if (!pending.every(Boolean)) return send(res,202,{id,state:arena});
    step(arena,pending);
    pending.fill(null);
    frames.push(frameshot(arena));
    return send(res,200,{id,state:arena});
  }
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787);
  createServer().listen(port,'127.0.0.1',() => console.log(`Tank Arena ready on 127.0.0.1:${port}`));
}
