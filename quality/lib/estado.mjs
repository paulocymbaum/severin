// O diretório de estado do harness: `<repo>/quality/.state` (ou QUALITY_STATE_DIR).
// Módulo FOLHA de propósito: importa nada do núcleo, então limits.mjs, util.mjs e as pontes podem
// usá-lo sem criar ciclo — era a duplicação que montava `quality/quality/.state` e vazou artefato do
// vigia para o tree (commitado por engano em `2fb8aea`).
// Sem optional chaining (gate G5 do quality/lib).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** A raiz do REPO (a pasta que contém `quality/`), derivada da localização deste módulo: lib → quality → repo. */
const raizDoRepo = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url)))).split(path.sep).join('/');

/**
 * O diretório de estado: QUALITY_STATE_DIR vence; sem ela, `<raiz>/quality/.state` — NUNCA
 * `quality/quality/.state`. A âncora, em ordem: `raiz` (chamador explícito — as pontes passam a raiz
 * do ctx do host), QUALITY_ROOT (o repo ALVO avaliado — os scripts de delivery) e, por fim, a raiz
 * deste repo (o engine). Exportada para o gate de regressão travar o formato do caminho.
 */
export function dirDeEstado(env = process.env, raiz) {
  if (env.QUALITY_STATE_DIR) return env.QUALITY_STATE_DIR;
  const base = String(raiz ?? env.QUALITY_ROOT ?? raizDoRepo).split(path.sep).join('/');
  return path.join(base, 'quality', '.state').split(path.sep).join('/');
}
