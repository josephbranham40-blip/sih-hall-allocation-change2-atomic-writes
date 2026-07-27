// src/router.js
//
// A small hand-rolled router. No Express — none of the free network
// registries were reachable while building this in a sandboxed
// environment, so the project deliberately uses zero npm dependencies
// and only Node.js 22 built-ins (node:http, node:sqlite). Swapping this
// file for Express later is a drop-in change; every handler already
// returns a plain { status, body } object.

import http from 'node:http';

function compilePattern(pattern) {
  // "/halls/:id/occupancy" -> RegExp with named group "id"
  const paramNames = [];
  const regexStr = pattern
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        paramNames.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${regexStr}$`), paramNames };
}

export function createRouter() {
  const routes = []; // { method, regex, paramNames, handler }

  function add(method, pattern, handler) {
    const { regex, paramNames } = compilePattern(pattern);
    routes.push({ method, regex, paramNames, handler });
  }

  function match(method, pathname) {
    for (const route of routes) {
      if (route.method !== method) continue;
      const m = route.regex.exec(pathname);
      if (!m) continue;
      const params = {};
      route.paramNames.forEach((name, i) => {
        params[name] = m[i + 1];
      });
      return { handler: route.handler, params };
    }
    return null;
  }

  return {
    get: (pattern, handler) => add('GET', pattern, handler),
    post: (pattern, handler) => add('POST', pattern, handler),
    match,
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(Object.assign(new Error('payload too large'), { statusCode: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// Integer route params (:id, :hallId, ...) are parsed once here so every
// handler downstream can assume they already are numbers.
function coerceIntParams(params) {
  const out = {};
  for (const [key, value] of Object.entries(params)) {
    const n = Number(value);
    out[key] = Number.isInteger(n) ? n : NaN;
  }
  return out;
}

export function createServer(router) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    const found = router.match(req.method, pathname);
    if (!found) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `no route for ${req.method} ${pathname}` }));
      return;
    }

    let body = {};
    if (req.method === 'POST') {
      try {
        body = await readJsonBody(req);
      } catch (e) {
        res.writeHead(e.statusCode || 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
        return;
      }
    }

    const params = coerceIntParams(found.params);

    try {
      const result = found.handler({ params, body, query: Object.fromEntries(url.searchParams) });
      res.writeHead(result.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result.body));
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal server error' }));
    }
  });
}
