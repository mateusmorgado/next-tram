/**
 * Production server for running NextTram anywhere that is not Vercel (an Azure VM, a Raspberry Pi, Docker…).
 * Run `npm run build` once, then `npm run serve`. Listens on PORT (default 8080) on HOST (default 127.0.0.1).
 *
 * It does what Vercel does for us:
 *  - serves dist/ with the same headers as vercel.json,
 *  - applies the same rewrites as vercel.json,
 *  - runs api/<name>.ts for /api/<name>, both styles the functions use:
 *      export default { fetch(request) }            (Web Request/Response)
 *      export default function handler(req, res)    (Vercel's Node helpers: req.query, req.body, res.status().json())
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const dist = join(rootDir, 'dist');
const port = Number(process.env.PORT) || 8080;
const host = process.env.HOST || '127.0.0.1';
const API_NAMES = new Set(['alexa', 'alexa-link', 'favorites', 'mcp', 'say', 'stats', 'well-known']);

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

interface VercelConfig {
  headers?: { source: string; headers: { key: string; value: string }[] }[];
  rewrites?: { source: string; destination: string }[];
}
const config: VercelConfig = JSON.parse(await readFile(join(rootDir, 'vercel.json'), 'utf8'));

/** A vercel.json source like "/api/mcp/:code" or "/(index.html|app.js)" as a RegExp with named groups. */
function sourceToRegExp(source: string): RegExp {
  let out = '';
  for (let i = 0; i < source.length; ) {
    const param = /^:([a-zA-Z_]\w*)(\([^)]*\))?/.exec(source.slice(i));
    if (param) {
      out += `(?<${param[1]}>${param[2] ? param[2].slice(1, -1) : '[^/]+'})`;
      i += param[0].length;
    } else if (source[i] === '(') {
      const end = source.indexOf(')', i);
      out += `(?:${source.slice(i + 1, end).replace(/\./g, '\\.')})`;
      i = end + 1;
    } else {
      out += source[i].replace(/[.+?^${}|[\]\\]/g, '\\$&');
      i++;
    }
  }
  return new RegExp(`^${out}$`);
}

const headerRules = (config.headers || []).map((r) => ({ re: sourceToRegExp(r.source), headers: r.headers }));
const rewriteRules = (config.rewrites || []).map((r) => ({ re: sourceToRegExp(r.source), destination: r.destination }));

function applyHeaders(pathname: string, res: ServerResponse) {
  for (const rule of headerRules) if (rule.re.test(pathname)) for (const h of rule.headers) res.setHeader(h.key, h.value);
}

/** Applies the first matching rewrite; returns the new path + query (or the original). */
function rewrite(url: URL): URL {
  for (const rule of rewriteRules) {
    const m = rule.re.exec(url.pathname);
    if (!m) continue;
    const dest = rule.destination.replace(/:([a-zA-Z_]\w*)/g, (_, name) => encodeURIComponent(m.groups?.[name] ?? ''));
    const next = new URL(dest, url);
    for (const [k, v] of url.searchParams) if (!next.searchParams.has(k)) next.searchParams.set(k, v);
    return next;
  }
  return url;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

type FetchModule = { default: { fetch(request: Request): Promise<Response> } };
type NodeModule = { default: (req: unknown, res: unknown) => unknown };
const modules = new Map<string, Promise<FetchModule | NodeModule>>();
const loadApi = (name: string) => {
  if (!modules.has(name)) modules.set(name, import(join(rootDir, 'api', `${name}.ts`)));
  return modules.get(name)!;
};

async function runApi(name: string, url: URL, req: IncomingMessage, res: ServerResponse) {
  const mod = await loadApi(name);
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  const publicUrl = new URL(url.pathname + url.search, `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host || 'localhost'}`);

  if (typeof mod.default === 'object' && 'fetch' in mod.default) {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    const response = await mod.default.fetch(new Request(publicUrl, { method: req.method, headers, body: body?.length ? new Uint8Array(body) : undefined }));
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    return;
  }

  // Vercel's Node helpers, on top of the plain Node objects.
  let parsed: unknown = body?.length ? body.toString('utf8') : undefined;
  if (typeof parsed === 'string' && String(req.headers['content-type'] || '').includes('application/json')) {
    try { parsed = JSON.parse(parsed); } catch { /* keep the text, like Vercel does */ }
  }
  const vreq = Object.assign(req, { query: Object.fromEntries(publicUrl.searchParams), body: parsed });
  const vres = Object.assign(res, {
    status(code: number) { res.statusCode = code; return vres; },
    json(value: unknown) {
      if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(value));
      return vres;
    },
    send(value: unknown) { res.end(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)); return vres; },
  });
  await (mod as NodeModule).default(vreq, vres);
}

async function serveFile(pathname: string, req: IncomingMessage, res: ServerResponse) {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  if (path.startsWith('..')) return res.writeHead(403).end();
  const file = join(dist, path || 'index.html');
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.writeHead(200).end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

createServer(async (req, res) => {
  try {
    const original = new URL(req.url ?? '/', 'http://local');
    if (original.pathname === '/healthz') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
    applyHeaders(original.pathname, res);
    const url = rewrite(original);
    const api = /^\/api\/([\w-]+)\/?$/.exec(url.pathname);
    if (api && API_NAMES.has(api[1])) return await runApi(api[1], url, req, res);
    if (url.pathname.startsWith('/api/')) return res.writeHead(404).end('Not found');
    await serveFile(url.pathname, req, res);
  } catch (e) {
    console.error(`${req.method} ${req.url} failed:`, e);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Internal error');
  }
}).listen(port, host, () => console.log(`NextTram serving on http://${host}:${port}`));
