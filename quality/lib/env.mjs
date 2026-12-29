// Namespace neutro de variáveis de ambiente: HARNESS_<NOME> é o único nome aceito. Os aliases
// FLUXO_<NOME> da transição foram REMOVIDOS (decisão do dono, 2026-12-19 — review do v0.16.0):
// quem ainda usa FLUXO_* em scripts/CI deve migrar para HARNESS_*. Nada aqui lança.
const CANONICAL = 'HARNESS_';

/** Valor bruto da variável canônica. undefined se ausente. */
export function harnessEnv(name, env = process.env) {
  return env[`${CANONICAL}${name}`];
}

/** Chave de desligamento por valor "0" (padrão dos switches do harness). */
export function envOff(name, env = process.env) {
  return harnessEnv(name, env) === '0';
}
