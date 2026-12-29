// What a restart of the desktop app would cut, for it to ask first (desktop/main.mjs, before "Restart"): the replies running
// (chat, resume, routine and Telegram turns) and the pipeline cards whose stage is running. The app writes the sentences.
// `turns`: [{ agente }]; `cards`: [{ numero, agente, titulo }] already filtered to the running ones; `names`: agent id -> name.
export function workInProgress({ turns = [], cards = [], names = {} }) {
  const who = (id) => names[id]?.nome ?? id ?? 'Revy';
  return [
    ...turns.map((t) => ({ tipo: 'resposta', quem: who(t.agente), o: '' })),
    ...cards.map((c) => ({ tipo: 'tarefa', quem: who(c.agente), o: String(c.titulo ?? `#${c.numero}`) })),
  ];
}
