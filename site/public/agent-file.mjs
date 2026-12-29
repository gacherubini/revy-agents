// The portable format contains configuration text only, never permissions or state.
const characters = new Set(["revy", "carreira", "trabalho", "financas", "prospeccao", "ideias", "atendimento", "agenda", "vendas", "divulgacao", "saude", "professor", "advogado", "medico", "chef", "viagem", "designer", "dados", "economias", "releases", "languages", "games", "home", "books"]);

function portableFields(agent) {
  if (!agent || typeof agent !== "object" || Array.isArray(agent)) throw new Error("Invalid agent file.");
  function field(key, limit, required = false) {
    if (!Object.hasOwn(agent, key) || typeof agent[key] !== "string") throw new Error(`${key} must be text.`);
    const value = agent[key].trim();
    if ((required && !value) || value.length > limit) throw new Error(`Invalid ${key} length (maximum ${limit}).`);
    return value;
  }
  const nome = field("nome", 40, true);
  const faz = field("faz", 160);
  const instrucoes = field("instrucoes", 4000);
  if (!Object.hasOwn(agent, "personagem") || !characters.has(agent.personagem)) throw new Error("Unknown character.");
  return { nome, faz, personagem: agent.personagem, instrucoes };
}

export function writeAgentFile(agent) {
  return JSON.stringify(portableFields(agent), null, 2);
}

// The returned data is for preview, not creation. No account or autonomy setting is imported.
export function readAgentFile(text) {
  if (typeof text !== "string") throw new Error("Agent file must be JSON text.");
  return portableFields(JSON.parse(text));
}
