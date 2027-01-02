// Audio to text on this machine, for whoever needs it: the chat's microphone, WhatsApp and the gateway (gateway-audio.mjs).
// The audio goes to the worker by stdin: it never touches the disk, and never leaves this machine, not even when this fails.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { erro } from "../common/util.mjs";
import { modelFolder } from "./model.mjs";

const WORKER = fileURLToPath(new URL("./worker.mjs", import.meta.url));
// 10 minutes of audio, the longest accepted, take about 2 on a small server; the rest is for waiting its turn.
export const DEADLINE_MS = 4 * 60_000;
const REFUSALS = {
  format: [415, "Não consigo ler esse formato de áudio aqui. Grave de novo ou escreva."],
  long: [413, "Áudio longo demais para transcrever aqui. Mande até 10 minutos por vez."],
  memory: [503, "Falta memória livre para transcrever no computador do Revy Agents. Feche algum programa e tente de novo."],
  engine: [502, "Não foi possível transcrever agora. Escreva a mensagem."],
  deadline: [504, "A transcrição demorou demais. Tente de novo daqui a pouco."],
};
const refusal = (code) => Object.assign(erro(...REFUSALS[code] ?? REFUSALS.engine), { code });
// The worker sees none of the keys in this process's environment.
const ENVIRONMENT = ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "ELECTRON_RUN_AS_NODE", "LD_LIBRARY_PATH"];

/** The spoken text, or "" when there is no voice in it. Throws with `code`, `status` and a sentence for the chat's screen. `trying`: see worker.mjs. */
export function transcribeLocally(raiz, bytes, { deadlineMs = DEADLINE_MS, trying = false, signal, command = [process.execPath, WORKER, modelFolder(raiz), ...(trying ? ["try"] : [])] } = {}) {
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(ENVIRONMENT.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
    const child = spawn(command[0], command.slice(1), { stdio: ["pipe", "pipe", "ignore"], env, windowsHide: true, signal, killSignal: "SIGKILL" });
    let out = "", late = false;
    const clock = setTimeout(() => { late = true; child.kill("SIGKILL"); }, deadlineMs);
    child.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
    child.stdin.on("error", () => {}); // it ended before reading everything: the answer says why
    child.on("error", () => { clearTimeout(clock); reject(refusal("engine")); });
    child.on("close", () => {
      clearTimeout(clock);
      let answer = null;
      try { answer = JSON.parse(out.trim().split("\n").at(-1)); } catch { /* it died without answering */ }
      if (typeof answer?.text === "string") return resolve(answer.text);
      if (answer?.detail) console.error(`transcription: ${answer.detail}`);
      reject(refusal(late ? "deadline" : answer?.error ?? "engine"));
    });
    child.stdin.end(bytes);
  });
}
