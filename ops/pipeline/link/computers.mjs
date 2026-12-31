// The computers connected to this server for the Developer (table developer_computers). A computer proves itself with a key of its own, of which only the hash
// stays here. It gets the key once, in exchange for a ticket the owner's screen asked for: that works once, for five minutes.
import { createHash, randomBytes } from "node:crypto";
import { erro } from "../../common/util.mjs";
import { LINK_VERSION } from "./operations.mjs";

export const hashOf = (key) => createHash("sha256").update(String(key)).digest("hex");
const TICKET_MS = 5 * 60_000, MAX_NAME = 60;
const clean = (name) => String(name ?? "").replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
const shown = (r) => ({ id: r.id, name: r.name, platform: r.platform, version: r.link_version, created: r.created, lastSeen: r.last_seen, paused: r.paused === true, claude: r.claude ?? null });

export function createComputers({ banco, now = () => Date.now() }) {
  const tickets = new Map();
  return {
    /** For whoever owns the installation: the caller checks that. */
    newTicket() {
      for (const [k, until] of tickets) if (until <= now()) tickets.delete(k);
      const ticket = randomBytes(32).toString("base64url");
      tickets.set(hashOf(ticket), now() + TICKET_MS);
      return ticket;
    },
    // One computer at a time: connecting another removes the one before, whose cards wait until someone cancels them.
    // `previous`: the key this same computer had. It comes back as itself, with its cards.
    async connect({ ticket, name, platform, version, previous = null }) {
      const k = hashOf(ticket), until = tickets.get(k);
      tickets.delete(k);
      if (!until || until <= now()) throw erro(401, "Esse pedido de conexão venceu. Peça de novo nas configurações do Desenvolvedor.");
      if (!["win32", "darwin"].includes(platform)) throw erro(400, "O Desenvolvedor só trabalha em Windows ou Mac.");
      if (version !== LINK_VERSION) throw Object.assign(erro(426, "O aplicativo e o servidor estão em versões diferentes."), { update: version < LINK_VERSION ? "computer" : "server" });
      const key = randomBytes(32).toString("base64url");
      const id = await banco.transacao(async (q) => {
        await q("update developer_computers set removed = now(), claude = null where removed is null");
        const label = clean(name) || (platform === "darwin" ? "Mac" : "Windows");
        const { rows: [again] } = typeof previous === "string" && previous ? await q("update developer_computers set removed = null, paused = false, name = $2, platform = $3, key_hash = $4, link_version = $5 where key_hash = $1 returning id", [hashOf(previous), label, platform, hashOf(key), version]) : { rows: [] };
        if (again) return again.id;
        return (await q("insert into developer_computers (name, platform, key_hash, link_version) values ($1, $2, $3, $4) returning id",
          [label, platform, hashOf(key), version])).rows[0].id;
      });
      return { id, key };
    },
    async byKey(key) {
      if (!key) return null;
      const { rows: [r] } = await banco.consultar("select * from developer_computers where key_hash = $1 and removed is null", [hashOf(key)]);
      return r ? shown(r) : null;
    },
    async current() {
      const { rows: [r] } = await banco.consultar("select * from developer_computers where removed is null order by created desc limit 1");
      return r ? shown(r) : null;
    },
    remove: async (id) => (await banco.consultar("update developer_computers set removed = now(), claude = null where id = $1 and removed is null returning id", [id])).rows.length === 1,
    signedIn: (id, claude) => banco.consultar("update developer_computers set claude = $2 where id = $1", [id, JSON.stringify(claude)]),
    pause: (id, on) => banco.consultar("update developer_computers set paused = $2 where id = $1", [id, on]),
    touch: (id, version) => banco.consultar("update developer_computers set last_seen = now(), link_version = $2 where id = $1", [id, version]),
  };
}
