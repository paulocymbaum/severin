// Carrega as credenciais do Jira: ambiente do processo > .env.local > .env.
// Nunca sobrescreve o que já está definido; .env.local entra primeiro, .env só completa o que falta.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const ENV_FILES = ['.env.local', '.env'];

function parseEnv(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const isJira = (k) => k.startsWith('JIRA_');
/** Só o que o rastreio lê entra no ambiente: um .env com NODE_OPTIONS ou PATH valeria para todo node filho daqui em diante. */
const ehDoRastreio = (k) => isJira(k) || k.startsWith('HARNESS_');

/**
 * Preenche `env` com as variáveis ausentes, na ordem .env.local, .env.
 * As credenciais JIRA_* são um conjunto: o primeiro arquivo que tem JIRA_API_TOKEN fornece todas
 * as JIRA_* e os seguintes não entram, para não casar o token de uma pessoa com o e-mail de outra.
 */
/** Variáveis de um arquivo de ambiente; {} quando o arquivo não existe ou não pode ser lido. */
const lerArquivo = (arquivo) => {
  try {
    return parseEnv(readFileSync(arquivo, 'utf8'));
  } catch {
    return {};
  }
};

/** Esta variável deste arquivo entra no ambiente? Só o que o rastreio lê e ainda não está definido; JIRA_* só do arquivo que fornece o conjunto. */
const deveEntrar = (env, arquivo, jiraFrom, k, v) => {
  if (!ehDoRastreio(k) || !v || env[k]) return false;
  return !isJira(k) || jiraFrom === arquivo;
};

export function loadEnv(root, env = process.env) {
  let jiraFrom = null;
  const tokenPreset = Boolean(env.JIRA_API_TOKEN);
  for (const file of ENV_FILES) {
    const vars = lerArquivo(path.join(root, file));
    if (!jiraFrom && vars.JIRA_API_TOKEN) jiraFrom = file;
    for (const [k, v] of Object.entries(vars)) {
      if (deveEntrar(env, file, jiraFrom, k, v)) env[k] = v;
    }
  }
  // quem é o dono do token: só o .env.local é pessoal (ver scripts/tracker/status.mjs, claimCard)
  const source = tokenPreset ? 'ambiente' : jiraFrom;
  if (source && !env.HARNESS_JIRA_CRED_SOURCE) env.HARNESS_JIRA_CRED_SOURCE = source;
  return env;
}
