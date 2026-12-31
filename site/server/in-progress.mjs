// What a restart of the desktop app would cut, for it to ask first (desktop/main.mjs, before "Restart"): the replies running
// (chat, resume, routine and Telegram turns), the pipeline cards whose stage is running and the event routines with an item running.
// `turns`: [{ agente }]; `cards`: [{ numero, agente, titulo }] already filtered to the running ones; `routines`: [{ rotina, nome }];
// `names`: agent id -> name.
export function workInProgress({ turns = [], cards = [], routines = [], names = {} }) {
  const who = (id) => names[id]?.nome ?? id ?? 'Revy';
  const running = new Map(routines.map((r) => [r.rotina, r.nome || r.rotina]));
  return [
    ...turns.map((t) => ({ tipo: 'resposta', quem: who(t.agente), o: '' })),
    ...cards.map((c) => ({ tipo: 'tarefa', quem: who(c.agente), o: String(c.titulo ?? `#${c.numero}`) })),
    ...[...running.values()].map((quem) => ({ tipo: 'rotina', quem, o: '' })),
  ];
}
