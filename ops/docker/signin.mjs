// `revy entrar`: the person proves they own the installation through the computer terminal, not by being on the same machine.
//
//   docker compose exec -u root revy revy entrar             an address that opens the dashboard, once, for 60 s
//   docker compose exec -u root revy revy entrar --codigo    another code to create the account on a server, for 24 h
//
// The container's root is the proof: only whoever commands Docker gets in with it. Agents run as `revy`, with no way to become root
// (cap_drop ALL and no-new-privileges), and a fake terminal they can make with `script`. The hash is in a root folder, which
// the dashboard only reads. That is why the image copies this file outside /app, which belongs to `revy`, and it imports nothing from there.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ROOT_FOLDER = "/var/lib/revy";
export const SIGNIN_COMMAND = "docker compose exec -u root revy revy entrar";
export const TICKET_MS = 60_000, CODE_MS = 24 * 3_600_000;
export const proofHash = (text) => createHash("sha256").update(text).digest("hex");
export const newTicket = () => randomBytes(32).toString("base64url");

// 12 letters and numbers (60 bits), without the confusable ones: whoever types O, I or L gets it right anyway.
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const newCode = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("")).join("-");
export const normalizeCode = (text) => String(text ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replaceAll("O", "0").replace(/[IL]/g, "1");

// The internet address as the dashboard knows it: some paste it with https:// and a trailing slash.
export const cleanDomain = (text) => String(text ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
export const ticketAddress = (origin, ticket) => `${origin}/entrar/bilhete#${ticket}`;
export const codeAddress = (origin, code) => `${origin}/entrar/criar#${code}`;

const EN = {
  root: `This opens the dashboard as the owner, so it only works from outside the container:\n  ${SIGNIN_COMMAND}`,
  terminal: "Run this in your own terminal: the address opens the dashboard.",
  parado: "The dashboard isn't answering yet. Wait a moment and try again.",
  bilhete: "Open this address within 60 seconds. It works once:",
  temConta: "This installation already has an account: sign in with it, or run this without --codigo.",
  semDominio: "There is no address on the internet here (REVY_DOMINIO), so no account is needed. Run this without --codigo.",
  codigo: "To create the account, open this address (good for 24 hours):",
  digitar: "Or type the code on that page:",
};
const PT = {
  root: `Isto abre o painel como dono, então só funciona de fora do container:\n  ${SIGNIN_COMMAND}`,
  terminal: "Rode no seu próprio terminal: o endereço abre o painel.",
  parado: "O painel ainda não está respondendo. Espere um pouco e tente de novo.",
  bilhete: "Abra este endereço em até 60 segundos. Ele vale uma vez:",
  temConta: "Esta instalação já tem conta: entre com ela, ou rode sem o --codigo.",
  semDominio: "Aqui não há endereço na internet (REVY_DOMINIO), então não precisa de conta. Rode sem o --codigo.",
  codigo: "Para criar a conta, abra este endereço (vale 24 horas):",
  digitar: "Ou digite o código nessa página:",
};

function write(folder, name, text) {
  const file = join(folder, name);
  writeFileSync(`${file}.novo`, `${proofHash(text)}\n`, { mode: 0o644 });
  renameSync(`${file}.novo`, file);
}

// `podeCriar()`: the dashboard still accepts creating an account (true), already has one (false) or did not answer (null).
export async function signIn(args, { env = process.env, uid = process.getuid?.(), tty = process.stdout.isTTY, pasta = ROOT_FOLDER, idioma = "en", podeCriar, log = console.log }) {
  const t = idioma === "pt" ? PT : EN, domain = cleanDomain(env.REVY_DOMINIO), fail = (text) => { throw new Error(text); };
  if (uid !== 0) fail(t.root);
  const withCode = args.includes("--codigo");
  // The address cannot end up in a cron or CI log. The code the server installer keeps to show.
  if (!withCode && !tty) fail(t.terminal);
  const noAccount = await podeCriar();
  if (noAccount === null) fail(t.parado);
  if (withCode) {
    if (!noAccount) fail(t.temConta);
    if (!domain) fail(t.semDominio);
    const code = newCode();
    write(pasta, "codigo", normalizeCode(code));
    return log(`${t.codigo}\n  ${codeAddress(`https://${domain}`, code)}\n${t.digitar} ${code}`);
  }
  const ticket = newTicket();
  write(pasta, "bilhete", ticket);
  // Without an account, the internet address does not open with a ticket: only the create account screen shows there.
  const origins = [`http://localhost:${env.REVY_PORTA || 8787}`, ...(domain && !noAccount ? [`https://${domain}`] : [])];
  log(`${t.bilhete}\n${origins.map((o) => `  ${ticketAddress(o, ticket)}`).join("\n")}`);
}

async function dashboardAcceptsAccount() {
  try {
    const { status } = await fetch("http://127.0.0.1:8787/entrar/criar", { redirect: "manual", signal: AbortSignal.timeout(5_000) });
    return status === 200 ? true : status === 404 ? false : null;
  } catch { return null; }
}
// The workspace one, if root reaches it; otherwise the installation request.
function localLanguage(env) {
  try { return JSON.parse(readFileSync("/home/revy/brain/config/cliente.json", "utf8")).idioma; } catch { return env.REVY_IDIOMA; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  signIn(process.argv.slice(2), { idioma: localLanguage(process.env), podeCriar: dashboardAcceptsAccount }).catch((e) => { console.error(e.message); process.exit(2); });
}
