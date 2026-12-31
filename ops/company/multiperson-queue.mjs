// Approver queue (Propostas menu, readable card, pop-up): on by itself with more than one person, unless config/cliente.json turns `fila` off; read on every call because the dashboard does not restart on deploy.
import { filaLigada } from "../common/client.mjs";
import { lerPessoas } from "../people/person.mjs";

export function filaMultipessoa(raiz) {
  try {
    return filaLigada(raiz) && Object.keys(lerPessoas(raiz)).length >= 2;
  } catch {
    return false;
  }
}
