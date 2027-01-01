// `fazer(sinal)` runs against the clock: on timeout, rejects with `aoEstourar` and aborts the signal. Always aborts at the end,
// so no download or connection is left hanging.
export async function comPrazo(ms, aoEstourar, fazer) {
  const controle = new AbortController();
  let relogio;
  try {
    return await Promise.race([fazer(controle.signal), new Promise((_, nao) => { relogio = setTimeout(() => nao(aoEstourar), ms); })]);
  } finally { clearTimeout(relogio); controle.abort(); }
}
