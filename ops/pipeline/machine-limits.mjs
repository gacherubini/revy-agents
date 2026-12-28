// How much this computer takes at once: tasks writing code (light), heavy turns (tests and browser) and `claude` processes.
// The single calculation: the card queue, the heavy turn (heavy-turn.mjs) and the `claude` slots read it, and none redoes it. Pure.
import { GB, RESERVA, cabeMais } from "./resources.mjs";

// Measured on a Linux server with 7.6 GiB and 4 cores, from what systemd kept of each scope's memory peak (file cache included): 881 sessions and
// checks of real tasks and chats, 10 to 26 Dec 2026, `claude` up to 2.1.354. The Developer's own tests and browser still ran inside its session.
//   sessions over 10 min (71): half up to 1.0 GB, 3 in 4 up to 1.4, 9 in 10 up to 2.0, and 4 at the 2.5 GB cap
//   the server's checks (94): half up to 0.6 GB, 9 in 10 up to 0.95, the largest 2.3
//   system and services with no task: 3.4 GB in use
// On a Mac, 26 Dec: an open `claude` 0.25 to 0.5 GB; tests without a screen 0.5; tests with a browser up to 2.8 (shared memory counted twice).
// On a Mac with 16 GB and 8 cores, 28 Dec 2026, `claude` 2.1.358: 8 sessions together, each reading six large files of a big project and running a test
// file. 7 of the 8 stayed up to 0.42 GB with all they opened, the largest reached 0.85, and all together 3.5. At the worst moment 46% of the memory was free,
// and swap did not grow. Sessions open for more than a day: 0.23.
// Not measured: Windows with tests, and several tasks together on a bigger computer.
const PARA_O_SISTEMA = 4; // GB: system, gateway, dashboard, database and shared browser
export const POR_TAREFA = 1.5 * GB; // the light-task cost: 3 in 4 long sessions fit, and so does a review with both sides together (0.7 each)
const PER_TASK_ON_MAC = 0.8 * GB; // twice what 7 in 8 used; with 16 GB it gives the 8 tasks that were measured together
export const taskCost = (medida) => (medida?.mac ? PER_TASK_ON_MAC : POR_TAREFA);
const POR_PESADA_GB = 2.5; // GB: the least memory cap a turn has on Linux with systemd (turnMemory may give more)
const POR_GRUPO = 6; // GB beyond the system's for each heavy turn: its own 2.5, and the rest for light tasks
const NUCLEOS_POR_PESADA = 2; // each check already runs 2 test files together
const MAX_TAREFAS = 10;
// Besides the tasks: one slot for the chat and one for the stage with the owner.
const VAGAS_A_MAIS = 2;
// The most `claude` processes the calculation can ask for: what CLAUDE_PROCESSOS_MAX accepts by hand (slots.mjs).
export const MAX_PROCESSOS = MAX_TAREFAS + VAGAS_A_MAIS;

// The switch for 2 tasks with 1 heavy turn on an 8 GB computer. OFF: in the measure above, 4.2 GB are free with no task, and one session at the cap
// beside another of 1.4 GB leaves 0.3, under the 1.5 GB asked for. That server also had processes killed for lack of memory with 1 task.
// Turning it on changes only computers the calculation gives 1 task and that have 8 GB.
export const DUAS_TAREFAS_COM_8_GB = false;

// limitesDaMaquina({ total, nucleos }, { teto }) -> { tarefas, pesadas, processos }
// `teto` is the task cap written by hand (freios.processos); without a valid one, the computer decides. Without a reading, 1 and 1.
export function limitesDaMaquina(medida, { teto, duasCom8 = DUAS_TAREFAS_COM_8_GB } = {}) {
  const lido = medida?.total > 0 && Number.isFinite(medida.total) && medida.nucleos > 0 && Number.isFinite(medida.nucleos);
  let tarefas = 1, pesadas = 1;
  if (lido) {
    // The system keeps a piece for itself: a server sold as 8 GB reports about 7.6, and a 16 GB one about 15.x. Rounding up gives the size sold.
    const gb = Math.ceil(medida.total / GB), sobra = gb - PARA_O_SISTEMA, grupos = Math.max(1, sobra / POR_GRUPO);
    // `grupos` keeps its fraction here: rounded, a 16 GB computer would get fewer tasks than a 15 GB one. Cores stay out of the tasks.
    tarefas = Math.min(MAX_TAREFAS, Math.max(duasCom8 && gb >= 8 ? 2 : 1, Math.floor((sobra - grupos * POR_PESADA_GB) / (taskCost(medida) / GB))));
    pesadas = Math.max(1, Math.min(Math.floor(grupos), Math.floor(medida.nucleos / NUCLEOS_POR_PESADA)));
  }
  if (Number.isInteger(teto) && teto >= 1) tarefas = Math.min(tarefas, teto);
  return { tarefas, pesadas, processos: tarefas + VAGAS_A_MAIS };
}

// The memory cap of each turn, as systemd reads it ("2500M"): what is left after the system and the light tasks, split between the heavy turns that
// run together, so all of them at the cap still fit. Any `claude` may hold a heavy turn, so all get the same cap. Never below 2.5 GB, which is what
// an 8 GB computer gives. Fewer cores means fewer heavy turns, and more memory for each. Without a reading, 2.5 GB.
export function turnMemory(medida) {
  const { tarefas, pesadas } = limitesDaMaquina(medida);
  const each = (medida?.total / GB - PARA_O_SISTEMA - (tarefas * taskCost(medida)) / GB) / pesadas;
  return `${Math.floor(Math.max(POR_PESADA_GB, medida?.nucleos > 0 && Number.isFinite(each) ? each : 0) * 1000)}M`;
}

const POR_PESADA = POR_PESADA_GB * GB;
// Above this the computer is already busy with something else (0 to 1).
const CPU_OCUPADA = 0.7;
// Is there room now for one more heavy turn, besides those already out? `recentes`: turns that left so little ago that the measure does not show
// their memory yet. Without a measure, no. On Linux with systemd each process has a memory cap, so an overflow dies alone; Windows and Mac have no
// such cap, and this check at the moment is what protects the computer.
export const cabeOutraPesada = (medida, { recentes = 0 } = {}) =>
  cabeMais(medida, 1 + recentes, { cada: POR_PESADA, reserva: RESERVA }) && Number.isFinite(medida.cpu) && medida.cpu <= CPU_OCUPADA;
