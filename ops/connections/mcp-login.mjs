// Remote MCP login (MCP authorization, spec 2025-06-18): discovery, dynamic registration, PKCE and code exchange.
// Pure functions with injectable `buscar`. Tokens are kept in estado/conexoes/<name>.json (0600, outside git) and never go to the browser.
import { randomBytes, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { arquivoConexao, pastaConexoes } from "../common/paths.mjs";
import { buscaPublica } from "../common/public-address.mjs";
import { gravarAtomico, lerJson as doDisco } from "../common/util.mjs";

const falha = texto => new Error(texto);
const https = u => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };
const b64 = n => randomBytes(n).toString('base64url');
const lerJson = async (buscar, url, opcoes) => { try { const r = await buscar(url, { signal: AbortSignal.timeout(15_000), ...opcoes }); return r.ok ? await r.json() : null; } catch { return null; } };

export { arquivoConexao };
export const temConexao = (raiz, nome) => /^[a-z][a-z0-9_]{1,30}$/.test(nome) && existsSync(arquivoConexao(raiz, nome));
export function lerConexao(raiz, nome) {
  if (!temConexao(raiz, nome)) throw falha('Conexão não encontrada. Entre de novo pelo painel.');
  return JSON.parse(readFileSync(arquivoConexao(raiz, nome), 'utf8'));
}
/** Does this connection carry a login? A system that asks for none cannot tell who is asking, so the team cannot use it. */
export const hasLogin = (raiz, nome) => { const c = temConexao(raiz, nome) ? doDisco(arquivoConexao(raiz, nome)) : null; return Boolean(c?.bearer || c?.access || c?.refresh); };
/** Connected with a pasted token: the system has no automatic login, so nobody on the team can use a link either. */
export const onlyToken = (raiz, nome) => Boolean(temConexao(raiz, nome) && doDisco(arquivoConexao(raiz, nome))?.bearer);
export function gravarConexao(raiz, nome, dados) {
  mkdirSync(pastaConexoes(raiz), { recursive: true, mode: 0o700 });
  writeFileSync(arquivoConexao(raiz, nome), JSON.stringify(dados), { mode: 0o600 });
  chmodSync(arquivoConexao(raiz, nome), 0o600);
}

/**
 * An app's `fetch`: what its server points to (login, token) may only be a public place. The address the owner typed is free,
 * because it may be an MCP on their network; what came from the catalog (`doCatalogo`), no.
 */
export const buscaDoApp = ({ url, doCatalogo, buscar }) => buscaPublica({ digitado: doCatalogo ? undefined : url, buscar });

// Without 401 there is no OAuth: either the server is open (`aberto`) or it asks for a pasted token. `loginPage`: the page where the person signs in,
// only when the system itself published it. From another address it may be an identity provider's, which says nothing about the system.
export async function descobrir({ url, doCatalogo, buscar: pedir }) {
  if (!https(url)) throw falha('O endereço do MCP precisa começar com https://.');
  const buscar = buscaDoApp({ url, doCatalogo, buscar: pedir });
  let r;
  try { r = await buscar(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'brain', version: '1' } } }), signal: AbortSignal.timeout(15_000) }); }
  catch { throw falha('Não foi possível falar com esse endereço.'); }
  if (r.status !== 401) return { oauth: false, aberto: r.ok };
  const origem = new URL(url).origin;
  const indicado = /resource_metadata="([^"]+)"/.exec(r.headers.get('www-authenticate') ?? '')?.[1];
  const protegido = (indicado && https(indicado) ? await lerJson(buscar, indicado) : null) ?? await lerJson(buscar, origem + '/.well-known/oauth-protected-resource');
  const servidor = (Array.isArray(protegido?.authorization_servers) && https(protegido.authorization_servers[0]) ? protegido.authorization_servers[0] : origem).replace(/\/$/, '');
  const meta = await lerJson(buscar, servidor + '/.well-known/oauth-authorization-server') ?? await lerJson(buscar, servidor + '/.well-known/openid-configuration');
  if (!meta || ![meta.authorization_endpoint, meta.token_endpoint].every(https)) return { oauth: false, aberto: false };
  if (!https(meta.registration_endpoint)) throw falha('Este app não aceita login automático. Cole um token.');
  return { oauth: true, recurso: protegido?.resource ?? url, autorizacao: meta.authorization_endpoint, token: meta.token_endpoint, registro: meta.registration_endpoint, ...(https(meta.revocation_endpoint) && { revogacao: meta.revocation_endpoint }), ...(new URL(servidor).origin === origem && { loginPage: meta.authorization_endpoint }) };
}

// Where the team's login comes back to, on the installation's own domain.
export const TEAM_RETURN = '/team-login/return';
/** Every return address on the domain, the owner's and the team's: they go together in one registration. */
export const returnAddresses = (domain) => (domain ? [`https://${domain}/api/fontes/retorno`, `https://${domain}${TEAM_RETURN}`] : []);

// How Revy is known in each system: estado/conexoes/registrations/<name>.json, [{ registro, site, clientId, clientSecret, redirects }], used by the
// owner and by everyone on the team. Each access keeps the client it was born with, so the ones from before this file go on as they were.
export const registrationFile = (raiz, nome) => join(pastaConexoes(raiz), 'registrations', nome + '.json');
const readRegistrations = (raiz, nome) => { const r = doDisco(registrationFile(raiz, nome)); return Array.isArray(r) ? r : []; };
const saveRegistrations = (raiz, nome, lista) => gravarAtomico(registrationFile(raiz, nome), JSON.stringify(lista), 0o600);
const forgetRegistration = (raiz, nome, clientId) => saveRegistrations(raiz, nome, readRegistrations(raiz, nome).filter((r) => r.clientId !== clientId));
export const deleteRegistrations = (raiz, nome) => rmSync(registrationFile(raiz, nome), { force: true });
/** Where the person types the password: the host of the login page, which may not be the MCP's. Before the first registration, the MCP's. */
export const loginHost = (raiz, nome, url) => readRegistrations(raiz, nome).at(-1)?.site ?? new URL(url).host;

function authorizeUrl({ d, clientId, redirect, verifier, state }) {
  const a = new URL(d.autorizacao);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state, resource: d.recurso })) a.searchParams.set(k, v);
  return a.toString();
}

/**
 * `redirect`: where this login comes back to. `redirects`: the other return addresses in use, which go in the same registration.
 * With `raiz` and `nome` (the connection) the registration is saved and used again; a new one is only made when no saved one covers
 * `redirect`, or the system no longer accepts it.
 */
export async function iniciarLogin({ raiz, nome, url, doCatalogo, redirect, redirects = [], buscar }) {
  const d = await descobrir({ url, doCatalogo, buscar });
  if (!d.oauth) return d;
  const pedir = buscaDoApp({ url, doCatalogo, buscar }), keeps = Boolean(raiz && nome), verifier = b64(32), state = b64(16);
  const register = async (addresses) => {
    const r = await pedir(d.registro, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Revy', redirect_uris: addresses, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }), signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const c = r?.ok ? await r.json().catch(() => null) : null;
    return typeof c?.client_id === 'string' ? { registro: d.registro, site: new URL(d.autorizacao).host, clientId: c.client_id, clientSecret: c.client_secret, redirects: addresses } : null;
  };
  // An unknown client only shows up on the system's page, in the person's browser, which never comes back here. So the page is opened once before,
  // with a `state` nobody waits for.
  const isRejected = async ({ clientId }) => {
    const r = await pedir(authorizeUrl({ d, clientId, redirect, verifier, state: b64(16) }), { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    r?.body?.cancel?.().catch(() => {});
    return r?.status === 400 || r?.status === 401;
  };
  let client = keeps ? readRegistrations(raiz, nome).find((r) => r.registro === d.registro && r.redirects?.includes(redirect)) : null;
  if (client && await isRejected(client)) { forgetRegistration(raiz, nome, client.clientId); client = null; }
  if (!client) {
    const all = [...new Set([redirect, ...redirects])];
    // A system may not take an address on this computer and one on the internet together: then each one has its own registration.
    client = await register(all) ?? (all.length > 1 ? await register([redirect]) : null);
    if (!client) throw falha('O app recusou o registro do painel. Cole um token.');
    if (keeps) saveRegistrations(raiz, nome, [...readRegistrations(raiz, nome), client]);
  }
  const { clientId, clientSecret } = client;
  return { oauth: true, url: authorizeUrl({ d, clientId, redirect, verifier, state }), loginPage: d.loginPage, pendente: { state, verifier, redirect, url, doCatalogo, clientId, clientSecret, token: d.token, recurso: d.recurso, revogacao: d.revogacao } };
}

async function pedirToken(conexao, corpo, buscar, agora) {
  const campos = new URLSearchParams({ ...corpo, client_id: conexao.clientId, resource: conexao.recurso, ...(conexao.clientSecret ? { client_secret: conexao.clientSecret } : {}) });
  const r = await buscaDoApp({ ...conexao, buscar })(conexao.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: campos, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  if (typeof j?.access_token !== 'string') {
    // `refused`: the app said no (400, 401...), which another try does not change. Network, 5xx and "slow down" may pass later.
    const refused = r?.status >= 400 && r.status < 500 && ![408, 429].includes(r.status);
    throw Object.assign(falha('O app não aceitou o login. Entre de novo pelo painel.'), { refused, oauth: refused ? (await r.json().catch(() => null))?.error : undefined });
  }
  return { access: j.access_token, refresh: j.refresh_token ?? conexao.refresh, expira: j.expires_in ? agora() + j.expires_in * 1000 : null };
}
export async function trocarCodigo({ raiz, nome, pendente: p, code, buscar, agora = Date.now }) {
  const base = { url: p.url, doCatalogo: p.doCatalogo, clientId: p.clientId, clientSecret: p.clientSecret, token: p.token, recurso: p.recurso, revogacao: p.revogacao };
  try { return { ...base, ...await pedirToken(base, { grant_type: 'authorization_code', code, redirect_uri: p.redirect, code_verifier: p.verifier }, buscar, agora) }; } catch (e) {
    if (e.oauth === 'invalid_client' && raiz && nome) forgetRegistration(raiz, nome, p.clientId);
    throw e;
  }
}
export async function renovar({ conexao, buscar, agora = Date.now }) {
  if (!conexao.refresh || !conexao.token) throw falha('A sessão expirou. Entre de novo pelo painel.');
  return { ...conexao, ...await pedirToken(conexao, { grant_type: 'refresh_token', refresh_token: conexao.refresh }, buscar, agora) };
}

// Asks the app to cancel an access that was already deleted here. true only when the app confirmed.
export async function revogar({ conexao: c, buscar }) {
  const token = c.refresh ?? c.access;
  if (!c.revogacao || !token || !c.clientId) return false;
  try {
    const r = await buscaDoApp({ ...c, buscar })(c.revogacao, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token, client_id: c.clientId, ...(c.clientSecret ? { client_secret: c.clientSecret } : {}) }), signal: AbortSignal.timeout(5000) });
    return !!r?.ok;
  } catch { return false; }
}
