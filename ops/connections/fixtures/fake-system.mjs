// A made-up company system with a real login, for the team connection tests: discovery, registration, authorization with PKCE, code exchange,
// rotating renewal, revocation, and an MCP server that answers with the data of the account that called.
// `fetch` answers inside the test's process. `listen()` serves the same system over http, for a child process that loads
// fixtures/system-fetch.mjs.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

export const SYSTEM = 'https://system.test', SYSTEM_MCP = `${SYSTEM}/mcp`;
export const SYSTEM_TOOLS = [
  { name: 'list_hours', description: 'Lists the hours of the account', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'add_hours', description: 'Adds hours to the account', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false, destructiveHint: true } },
];
export const SYSTEM_RELEASED = ['acao_add_hours', 'list_hours'];

/** Images of the size asked, only as complete as what reads the size needs. `bytes`: the weight of the file. */
export const fakePng = (width, bytes = 64) => { const b = Buffer.alloc(bytes); b.write('89504e470d0a1a0a0000000d49484452', 'hex'); b.writeUInt32BE(width, 16); b.writeUInt32BE(width, 20); return b; };
export const fakeSvg = (fill = '#000') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${fill}" d="M4 4h16v16H4z"/></svg>`;
/** A page of the system's site, as `pages` takes it. */
export const fakePage = (head) => [200, `<!doctype html><html><head>${head}</head><body></body></html>`, { 'content-type': 'text/html; charset=utf-8' }];
export const fakeImage = (data) => [200, data, { 'content-type': typeof data === 'string' ? 'image/svg+xml' : 'image/png' }];

/**
 * `origin`: where the MCP is. `issuer`: who publishes the login's addresses, `login`: the page where the person signs in.
 * `serverInfo`: what the system says about itself. `pages`: the sites around it, { address: [status, body, headers] or a function that gives it }.
 */
export function createFakeSystem({ redirectLimit = Infinity, origin = SYSTEM, issuer = origin, login = `${issuer}/authorize`, serverInfo, pages = {} } = {}) {
  const clients = new Map(), codes = new Map(), access = new Map(), refresh = new Map(), sessions = new Map();
  // What the tests read (registrations, renewals, revoked, calls, asked) and what they switch (serverInfo, pages, refuseRenewal, down, beforeRenewal, beforeExchange, beforeTools).
  const system = { registrations: [], renewals: 0, revoked: [], calls: [], asked: [], serverInfo, pages, refuseRenewal: false, down: false, beforeRenewal: async () => {}, beforeExchange: async () => {}, beforeTools: async () => {} };
  const issue = (account, clientId) => {
    const grant = { account, clientId, access: `access-${randomUUID()}`, refresh: `refresh-${randomUUID()}` };
    access.set(grant.access, grant); refresh.set(grant.refresh, grant);
    return { access_token: grant.access, refresh_token: grant.refresh, expires_in: 3600 };
  };
  const drop = (grant) => { access.delete(grant.access); refresh.delete(grant.refresh); };
  const bad = (error, status = 400) => [status, { error }];

  async function token(form) {
    if (!clients.has(form.get('client_id'))) return bad('invalid_client', 401);
    if (form.get('grant_type') === 'refresh_token') {
      system.renewals++;
      await system.beforeRenewal();
      const grant = refresh.get(form.get('refresh_token'));
      if (system.refuseRenewal || !grant || grant.clientId !== form.get('client_id')) return bad('invalid_grant');
      drop(grant);
      return [200, issue(grant.account, grant.clientId)];
    }
    await system.beforeExchange();
    const code = codes.get(form.get('code'));
    codes.delete(form.get('code'));
    const proof = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    if (!code || code.clientId !== form.get('client_id') || code.redirect !== form.get('redirect_uri') || code.challenge !== proof) return bad('invalid_grant');
    return [200, issue(code.account, code.clientId)];
  }

  async function mcp(headers, body) {
    const grant = access.get(String(headers.get('authorization') ?? '').replace(/^Bearer /, ''));
    if (!grant) return [401, {}, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` }];
    const m = JSON.parse(body), session = headers.get('mcp-session-id');
    if (m.method === 'initialize') { const id = randomUUID(); sessions.set(id, grant.account); return [200, { jsonrpc: '2.0', id: m.id, result: system.serverInfo ? { serverInfo: system.serverInfo } : {} }, { 'mcp-session-id': id }]; }
    if (sessions.get(session) !== grant.account) return [404, {}]; // a session never serves another account
    if (m.id === undefined) return [202, ''];
    if (m.method === 'tools/list') { await system.beforeTools(); return [200, { jsonrpc: '2.0', id: m.id, result: { tools: SYSTEM_TOOLS } }]; }
    system.calls.push({ account: grant.account, tool: m.params.name });
    return [200, { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `${m.params.name} of ${grant.account}` }] } }];
  }

  async function answer({ method, url, headers, body }) {
    const { pathname, searchParams: q } = new URL(url, SYSTEM), form = new URLSearchParams(body);
    if (system.down) return [503, {}];
    if (pathname === '/mcp') return mcp(headers, body);
    if (pathname === '/.well-known/oauth-protected-resource') return [200, { resource: `${origin}/mcp`, authorization_servers: [issuer] }];
    if (pathname === '/.well-known/oauth-authorization-server') return [200, { authorization_endpoint: login, token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register`, revocation_endpoint: `${issuer}/revoke` }];
    if (pathname === '/register' && method === 'POST') {
      const asked = JSON.parse(body);
      if (asked.redirect_uris.length > redirectLimit) return bad('invalid_redirect_uri');
      const id = `client-${randomUUID()}`;
      clients.set(id, asked.redirect_uris); system.registrations.push(asked);
      return [201, { client_id: id }];
    }
    if (pathname === new URL(login).pathname) return clients.get(q.get('client_id'))?.includes(q.get('redirect_uri')) ? [200, 'sign in here'] : bad('invalid_client');
    if (pathname === '/token') return token(form);
    if (pathname === '/revoke') {
      const grant = refresh.get(form.get('token')) ?? access.get(form.get('token'));
      if (grant) { drop(grant); system.revoked.push(grant.account); }
      return [200, {}];
    }
    return [404, {}];
  }
  const text = (body) => (typeof body === 'string' ? body : JSON.stringify(body));

  return Object.assign(system, {
    fetch: async (url, o = {}) => {
      const address = String(url).split('?')[0];
      system.asked.push(address);
      if (Object.hasOwn(system.pages, address)) {
        const page = system.pages[address], [code, content, type] = typeof page === 'function' ? await page(o) : page;
        return new Response(content, { status: code, headers: type });
      }
      const [status, body, headers] = await answer({ method: o.method ?? 'GET', url, headers: new Headers(o.headers), body: o.body === undefined ? '' : String(o.body) });
      return new Response(status === 202 ? null : text(body), { status, headers });
    },
    /** The person signs in on the system's page and authorizes: the address the browser goes back to. */
    approve(authorizeUrl, account) {
      const q = new URL(authorizeUrl).searchParams;
      if (!clients.get(q.get('client_id'))?.includes(q.get('redirect_uri'))) throw new Error('the system refused the client');
      const code = randomUUID();
      codes.set(code, { account, clientId: q.get('client_id'), redirect: q.get('redirect_uri'), challenge: q.get('code_challenge') });
      const back = new URL(q.get('redirect_uri'));
      back.searchParams.set('code', code); back.searchParams.set('state', q.get('state'));
      return back.href;
    },
    /** A token the person could have copied from the system. */
    tokenFor: (account) => issue(account, null).access_token,
    forgetClients: () => clients.clear(),
    async listen(t) {
      const server = createServer(async (req, res) => {
        let body = '';
        for await (const piece of req) body += piece;
        const [status, out, headers] = await answer({ method: req.method, url: req.url, headers: new Headers(req.headers), body });
        res.writeHead(status, headers); res.end(text(out));
      });
      await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
      t.after(() => { server.closeAllConnections(); return new Promise((ok) => server.close(ok)); });
      return `http://127.0.0.1:${server.address().port}`;
    },
  });
}
