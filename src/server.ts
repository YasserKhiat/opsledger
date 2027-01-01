import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Ledger, DomainError, type Severity, type Status } from './store.ts';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const staticFiles: Record<string, [string, string]> = { '/': ['index.html','text/html; charset=utf-8'], '/app.js':['app.js','text/javascript; charset=utf-8'], '/style.css':['style.css','text/css; charset=utf-8'] };
function send(res: ServerResponse, code: number, value: unknown) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
function tokenMatches(header: string | undefined, token: string) {
  const candidate = Buffer.from(header ?? ''), expected = Buffer.from(`Bearer ${token}`);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) throw new DomainError('Content-Type must be application/json', 415);
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new DomainError('Request body too large', 413);
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
    return data;
  } catch { throw new DomainError('Invalid JSON object', 400); }
}
function field(data: Record<string,unknown>, key: string, max: number, optional = false) {
  const value = data[key];
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new DomainError(`${key} must be a non-empty string (max ${max} characters)`, 400);
  return value.trim();
}
function safeHeaders(res: ServerResponse) {
  res.setHeader('x-content-type-options','nosniff');
  res.setHeader('referrer-policy','no-referrer');
  res.setHeader('x-frame-options','DENY');
  res.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
}
export function createApp(ledger: Ledger, token: string) {
  if (token.length < 32) throw new Error('OPSLEDGER_TOKEN must contain at least 32 characters');
  const server = createServer(async (req,res) => {
    safeHeaders(res);
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (req.method === 'GET' && path === '/health') return send(res,200,{status:'ok'});
      if (req.method === 'GET' && Object.hasOwn(staticFiles,path)) {
        const [name,type] = staticFiles[path];
        const content = await readFile(resolve(publicDir,name));
        res.writeHead(200,{'content-type':type,'cache-control':'no-store'}); return res.end(content);
      }
      if (!path.startsWith('/api/')) return send(res,404,{error:'Not found'});
      if (!tokenMatches(req.headers.authorization, token)) return send(res,401,{error:'Valid bearer token required'});
      if (req.method === 'GET' && path === '/api/dashboard') return send(res,200,ledger.snapshot());
      if (req.method === 'POST' && path === '/api/services') {
        const data = await body(req); return send(res,201,ledger.createService(field(data,'name',80),field(data,'description',240,true)));
      }
      if (req.method === 'POST' && path === '/api/incidents') {
        const data = await body(req), severity = field(data,'severity',10);
        if (!['minor','major','critical'].includes(severity)) throw new DomainError('Unsupported severity',400);
        return send(res,201,ledger.createIncident(field(data,'serviceId',80),field(data,'title',160),severity as Severity,field(data,'note',500)));
      }
      const match = path.match(/^\/api\/incidents\/([0-9a-f-]{36})(\/transition)?$/);
      if (match && !match[2] && req.method === 'GET') return send(res,200,ledger.incident(match[1]));
      if (match?.[2] && req.method === 'POST') {
        const data = await body(req), status = field(data,'status',20);
        if (!['investigating','resolved'].includes(status)) throw new DomainError('Unsupported transition',400);
        return send(res,200,ledger.transition(match[1],status as Status,field(data,'note',500)));
      }
      return send(res,404,{error:'Not found'});
    } catch(error) {
      if (res.headersSent) return res.end();
      if (error instanceof DomainError) return send(res,error.code,{error:error.message});
      console.error('Unexpected request error:', error instanceof Error ? error.name : 'unknown');
      return send(res,500,{error:'Internal server error'});
    }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  return server;
}
async function main() {
  const token = process.env.OPSLEDGER_TOKEN ?? '';
  if (token.length < 32 || token.startsWith('replace-with-')) throw new Error('Set a newly generated OPSLEDGER_TOKEN of at least 32 characters');
  const file = process.env.OPSLEDGER_DB ?? 'data/opsledger.db';
  await mkdir(dirname(file),{recursive:true});
  const ledger = new Ledger(file), server = createApp(ledger,token);
  server.listen(Number(process.env.PORT ?? 8080),process.env.HOST ?? '127.0.0.1',()=>console.log('OpsLedger listening; open the configured host and port.'));
  const stop = () => server.close(()=>{ledger.close();process.exit(0);});
  process.on('SIGTERM',stop); process.on('SIGINT',stop);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error=>{console.error(error.message);process.exitCode=1;});
