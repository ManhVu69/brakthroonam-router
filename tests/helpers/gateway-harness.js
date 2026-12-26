/**
 * Shared setup for the Anthropic gateway tests: throwaway data/home directories, the router
 * on a random port and a local stand-in for api.anthropic.com. Require this before any
 * server module so nothing touches the real database or ~/.claude.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-gateway-home-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.USERPROFILE = tmpHome;
process.env.HOME = tmpHome;
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-gateway-db-'));
delete process.env.CLAUDE_CONFIG_DIR;

// Hard stop: a missing override must fail the test, never reach a real provider
https.request = (opts) => {
  throw new Error(`Blocked outbound request in test: ${opts?.hostname || opts}`);
};
const realFetch = global.fetch;
global.fetch = (url, init) => {
  if (new URL(String(url)).hostname === '127.0.0.1') return realFetch(url, init);
  return Promise.reject(new Error(`Blocked outbound request in test: ${url}`));
};

const express = require('express');
const { getDb } = require('../../server/db');
const upstreamAdapter = require('../../server/services/upstreamAdapter');
const apiRoutes = require('../../server/routes/apiRoutes');
const proxyRoutes = require('../../server/routes/proxyRoutes');

// The /anthropic mount always authenticates, so requests to it carry this key unless a test sets its own
const ROUTER_KEY = 'sk-gw-harness';
getDb().prepare("INSERT OR REPLACE INTO api_keys (id, name, key, is_active) VALUES ('k_harness', 'harness', ?, 1)").run(ROUTER_KEY);

const upstream = { calls: [], handler: null };
let fakePort = 0;

/** Send every upstream URL to the local fake, keeping path and query. */
function useFakeUpstream() {
  upstreamAdapter._setTestOverrides({
    urlRewriter: (urlStr) => {
      const u = new URL(urlStr);
      return `http://127.0.0.1:${fakePort}${u.pathname}${u.search}`;
    }
  });
}

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(typeof data === 'string' ? data : JSON.stringify(data));
}

const okMessage = (res) => sendJson(res, 200, {
  type: 'message', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 3, output_tokens: 2 }
});

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function start() {
  const fake = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const call = { method: req.method, url: req.url, headers: req.headers, key: req.headers['x-api-key'], raw, body: raw ? JSON.parse(raw) : null };
      upstream.calls.push(call);
      (upstream.handler || ((c, r) => okMessage(r)))(call, res);
    });
  });
  fakePort = await listen(fake);
  useFakeUpstream();

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);
  app.use('/v1', proxyRoutes);
  app.use('/anthropic', proxyRoutes.anthropicRouter);
  const router = http.createServer(app);
  const port = await listen(router);

  return {
    port,
    close() {
      upstreamAdapter._setTestOverrides(null);
      for (const server of [router, fake]) {
        server.closeAllConnections();
        server.close();
      }
    }
  };
}

/** `complete` is false when the router cut the response instead of ending it. */
function request(port, method, reqPath, body = null, headers = {}) {
  if (reqPath.startsWith('/anthropic') && !('authorization' in headers) && !('x-api-key' in headers)) {
    headers = { ...headers, 'x-api-key': ROUTER_KEY };
  }
  return new Promise((resolve, reject) => {
    const payload = body === null ? null : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, method, path: reqPath, agent: false,
      headers: payload ? { 'content-type': 'application/json', ...headers } : headers
    }, (res) => {
      const chunks = [];
      const done = () => {
        const buffer = Buffer.concat(chunks);
        let data = null;
        try { data = JSON.parse(buffer.toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buffer, raw: buffer.toString('utf8'), data, complete: res.complete });
      };
      res.on('data', (c) => chunks.push(c));
      res.on('end', done);
      res.on('error', done);
    });
    req.on('error', reject);
    req.end(payload || undefined);
  });
}

function addAccount(id, { key = `sk-${id}`, priority = 1, probed = null, provider = 'claude' } = {}) {
  getDb().prepare(`
    INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, probed_models)
    VALUES (?, ?, ?, ?, 'api_key', ?, ?, 1, ?)
  `).run(id, provider, id, `${id}@example.com`, key, priority, probed ? JSON.stringify(probed) : null);
}

function reset() {
  getDb().exec('DELETE FROM provider_accounts; DELETE FROM usage_logs; DELETE FROM discovered_models;');
  upstream.calls.length = 0;
  upstream.handler = null;
}

const account = (id) => getDb().prepare('SELECT * FROM provider_accounts WHERE id = ?').get(id);

/** Polls until `predicate` holds; fails after about one second. */
async function waitFor(predicate) {
  for (let i = 0; i < 100 && !predicate(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!predicate()) throw new Error('condition not reached');
}

module.exports = { ROUTER_KEY, useFakeUpstream, tmpHome, getDb, upstream, start, request, addAccount, reset, account, sendJson, okMessage, waitFor };
