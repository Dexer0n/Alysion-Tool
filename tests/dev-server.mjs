// Local test server: serves the site and a minimal PostgREST-compatible API
// (only the request shapes js/api.js uses) on top of a local Postgres.
// Not for production. Usage: npm run dev  (env: PG* for the connection, PGDATABASE defaults to tl_demo; PORT defaults to 8787)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

pg.types.setTypeParser(20, (v) => Number(v));   // bigint -> number, like PostgREST
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pool = new pg.Pool({ database: process.env.PGDATABASE || 'tl_demo' });
pool.on('error', (e) => console.error('pg pool:', e.message));
const PORT = +(process.env.PORT || 8787);
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('bad identifier ' + s); return `"${s}"`; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function claimsFrom(req) {
  const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    const c = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString());
    if (c.role === 'authenticated' && c.sub) return c;
  } catch {}
  return { role: 'anon' };
}

async function withRole(claims, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${claims.role === 'authenticated' ? 'authenticated' : 'anon'}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}

function parseVal(v) { return v; }
function filter(col, expr, params) {
  const m = expr.match(/^(not\.)?(eq|neq|in|is|gt|gte|lt|lte)\.(.*)$/s);
  if (!m) throw new Error('unsupported filter ' + expr);
  const [, not, op, raw] = m;
  let sql;
  if (op === 'in') {
    const items = raw.replace(/^\(|\)$/g, '').split(',').filter((x) => x !== '').map((x) => x.replace(/^"|"$/g, ''));
    params.push(items); sql = `${ident(col)}::text = any($${params.length})`;
  } else if (op === 'is') {
    sql = `${ident(col)} is ${raw === 'null' ? 'null' : raw === 'true' ? 'true' : 'false'}`;
  } else {
    params.push(parseVal(raw));
    const o = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
    sql = `${ident(col)}::text ${o} $${params.length}::text`;
    if (['gt', 'gte', 'lt', 'lte'].includes(op)) sql = `${ident(col)} ${o} $${params.length}`;
  }
  return not ? `not (${sql})` : sql;
}

function buildWhere(sp, params) {
  const conds = [];
  for (const [k, v] of sp) {
    if (['select', 'order', 'limit', 'offset', 'columns'].includes(k)) continue;
    if (k === 'or') {
      const parts = v.replace(/^\(|\)$/g, '').split(',').map((p) => {
        const i = p.indexOf('.');
        return filter(p.slice(0, i), p.slice(i + 1), params);
      });
      conds.push(`(${parts.join(' or ')})`);
    } else conds.push(filter(k, v, params));
  }
  return conds.length ? ' where ' + conds.join(' and ') : '';
}

async function handleRest(req, res, url, body) {
  const claims = claimsFrom(req);
  const parts = url.pathname.replace(/^\/rest\/v1\//, '').split('/');
  const single = (req.headers.accept || '').includes('vnd.pgrst.object');
  if (parts[0] === 'rpc') {
    const fn = parts[1];
    const args = body ? JSON.parse(body) : {};
    const out = await withRole(claims, async (c) => {
      const meta = (await c.query(
        `select proretset, prorettype::regtype::text rt, proargnames, (select array_agg(t::regtype::text order by o) from unnest(proargtypes) with ordinality u(t,o)) types
         from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [fn])).rows[0];
      if (!meta) throw Object.assign(new Error(`function ${fn} not found`), { status: 404 });
      const params = [], named = [];
      for (const [k, v] of Object.entries(args)) {
        const i = meta.proargnames.indexOf(k);
        if (i < 0) throw new Error(`unknown argument ${k}`);
        params.push(v); named.push(`${ident(k)} => $${params.length}::${meta.types[i]}`);
      }
      const call = `public.${ident(fn)}(${named.join(', ')})`;
      if (meta.proretset) return (await c.query(`select * from ${call}`, params)).rows;
      const v = (await c.query(`select ${call} as v`, params)).rows[0].v;
      return v === undefined ? null : v;
    });
    return send(res, 200, out);
  }
  const table = ident(parts[0]);
  const sp = url.searchParams;
  if (req.method === 'GET') {
    const params = [];
    const cols = (sp.get('select') || '*').split(',').map((c) => (c === '*' ? '*' : ident(c))).join(',');
    let sql = `select ${cols} from public.${table}${buildWhere(sp, params)}`;
    if (sp.get('order')) {
      sql += ' order by ' + sp.get('order').split(',').map((o) => {
        const [c, dir, nulls] = o.split('.');
        return `${ident(c)} ${dir === 'desc' ? 'desc' : 'asc'}${nulls === 'nullslast' ? ' nulls last' : nulls === 'nullsfirst' ? ' nulls first' : ''}`;
      }).join(',');
    }
    if (sp.get('limit')) sql += ` limit ${parseInt(sp.get('limit'), 10)}`;
    const rows = await withRole(claims, async (c) => (await c.query(sql, params)).rows);
    if (single) {
      if (rows.length !== 1) return send(res, 406, { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' });
      return send(res, 200, rows[0]);
    }
    return send(res, 200, rows);
  }
  if (req.method === 'PATCH') {
    const params = [];
    const sets = Object.entries(JSON.parse(body)).map(([k, v]) => { params.push(v); return `${ident(k)} = $${params.length}`; });
    const sql = `update public.${table} set ${sets.join(', ')}${buildWhere(sp, params)}`;
    await withRole(claims, (c) => c.query(sql, params));
    return send(res, 204, null);
  }
  throw Object.assign(new Error('method not supported'), { status: 405 });
}

function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(data === null && status === 204 ? '' : JSON.stringify(data));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let body = '';
  for await (const ch of req) body += ch;
  try {
    if (url.pathname.startsWith('/rest/v1/')) return await handleRest(req, res, url, body);
    if (url.pathname === '/auth/v1/user') {
      const c = claimsFrom(req);
      return c.sub ? send(res, 200, { id: c.sub, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} })
        : send(res, 401, { message: 'no session' });
    }
    if (url.pathname.startsWith('/auth/v1/')) return send(res, 200, {});
    if (url.pathname === '/js/config.js') {   // point the site at this server instead of Supabase
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end(`window.TL_CONFIG = { SITE_NAME: 'Tamer League', TAGLINE: 'Community tournaments and ranked ladder for Digimon Alysion',
        SUPABASE_URL: 'http://localhost:${PORT}', SUPABASE_ANON_KEY: 'dev-anon-key' };`);
    }
    let f = path.join(root, decodeURIComponent(url.pathname));
    if (!f.startsWith(root)) return send(res, 403, { message: 'nope' });
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) return send(res, 404, { message: 'not found' });
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    send(res, e.status || 400, { message: e.message, code: e.code });
  }
}).listen(PORT, () => console.log(`dev server on http://localhost:${PORT}`));
