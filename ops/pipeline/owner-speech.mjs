// The text shortcut of the tasks chat: is the owner's WHOLE message a short order with the task number ("aprova a #12")? Only that skips the
// on-screen confirmation (confirmations.mjs). "Aprova" without the number may be the answer to another subject. Here no order is searched inside a bigger text: with one word more, a second line
// or a "yes", the answer is null and the owner confirms on the card. What still checks the target and the moment is site/server/chat-tasks-api.mjs.

export const normalizar = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const VERBOS = {
  aprovar: /^(aprova|aprove|aprovar|aprovo|aprovado|approve|approved)$/,
  cancelar: /^(cancela|cancele|cancelar|cancel)$/,
  retomar: /^(retoma|retome|retomar|resume)$/,
};
const LIGACAO = /^(o|a|da|do|the|of)$/, TAREFA = /^(tarefa|card|task)$/, PLANO = /^(plano|plan)$/, NUMERO = /^#?(\d{1,9})$/;
// Send to main takes a list ("a #48, a #45 e a #49"), in the order said, and has to say where: "na main", "pra main", "to main".
const MANDAR = /^(manda|mande|mandar|envia|envie|enviar|send|merge)$/, DESTINO = "(?:na|pra|para a|para|to|into|to the|into the) main";
const PARA_MAIN = new RegExp(`^${DESTINO} (.+)$|^(.+) ${DESTINO}$`), ARTIGO = /^(o|a|os|as|the)$/;
const LISTA = /^(?:(?:tarefas?|tasks?|cards?) )?#?\d{1,9}(?:(?: ,(?: e| and)?| e| and) #?\d{1,9})*$/;

function paraMain(resto) {
  const m = PARA_MAIN.exec(resto), lista = (m?.[1] ?? m?.[2] ?? "").replace(/,/g, " , ").split(" ").filter((p) => p && !ARTIGO.test(p)).join(" ");
  if (!LISTA.test(lista)) return null;
  const numeros = lista.match(/\d+/g).map(Number);
  return new Set(numeros).size === numeros.length ? { acao: "mandar", numeros } : null;
}

/** { acao, numero } or null. Send to main: { acao: "mandar", numeros }, in the order said. */
export function ordemCurta(texto) {
  const cru = String(texto ?? "").trim();
  if (!cru || cru.length > 80 || /[\r\n]/.test(cru)) return null;
  const m = /^(?:pode |please )?(\p{L}+) ([^.!?]+?)(?:,? (?:por favor|please))?[.!]?$/u.exec(normalizar(cru));
  if (!m) return null;
  if (MANDAR.test(m[1])) return paraMain(m[2]);
  const acao = Object.keys(VERBOS).find((a) => VERBOS[a].test(m[1]));
  const ditos = m[2].split(" ").filter((p) => !LIGACAO.test(p)), numero = NUMERO.exec(ditos.pop() ?? "")?.[1];
  if (!acao || !numero) return null;
  if (new Set(ditos).size !== ditos.length || !ditos.every((p) => TAREFA.test(p) || (acao === "aprovar" && PLANO.test(p)))) return null;
  return { acao, numero: Number(numero) };
}
