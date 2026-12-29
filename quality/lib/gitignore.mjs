// Mesclagem do `.gitignore`: o harness só pode ACRESCENTAR as próprias regras ao arquivo do
// hospedeiro, nunca substituí-lo. `chiros-swe-loop-harness init` já chegou a sobrescrever o `.gitignore` do
// projeto de destino (perdendo regras de sigilo do projeto) — daqui em diante o bloco do harness é
// marcado, idempotente e o resto do arquivo não é tocado.

export const INICIO = '# --- chiros-swe-loop-harness:begin — regras do uso do harness (gerenciadas por `chiros-swe-loop-harness init`; edite fora do bloco) ---';
export const FIM = '# --- chiros-swe-loop-harness:end ---';

/**
 * O que o harness GERA no hospedeiro. Num projeto que já tem `.gitignore`, só isto é acrescentado:
 * o resto do arquivo (inclusive a política de IDE e de segredos do projeto) é do hospedeiro.
 */
export const GERADOS = [
  'quality/.state/',
  'quality/reports/',
  '.claude/.state/',
  '.claude/settings.local.json',
  'quality/tools/node_modules/',
  'graphify-out',
];

/** Regras de fato: linhas não vazas e não comentadas (comentários do arquivo-fonte não são copiados). */
export function regrasDe(conteudo) {
  return String(conteudo ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
}

const temBloco = (texto) => texto.includes(INICIO) && texto.includes(FIM);
const semVazioFinal = (texto) => texto.replace(/\s+$/, '');
const bloco = (regras) => [INICIO, ...regras, FIM].join('\n');

/**
 * Conteúdo final do `.gitignore` do destino. `atual` é o conteúdo existente (null se não há arquivo)
 * e `regrasHarness` a linha de base do harness (`quality/config/gitignore.txt`). Sem arquivo: a
 * linha de base inteira. Com arquivo: só GERADOS, num bloco marcado — e `atual` volta intocado
 * quando nada falta. Nunca remove linha do hospedeiro; bloco antigo do harness é atualizado no
 * lugar (regras que deixaram de valer saem, novas entram). Puro.
 */
export function mesclarGitignore(atual, regrasHarness) {
  if (atual == null || atual.trim() === '') return `${semVazioFinal(String(regrasHarness ?? ''))}\n`;
  if (!temBloco(atual)) {
    const faltam = faltantes(atual, GERADOS);
    return faltam.length === 0 ? atual : `${semVazioFinal(atual)}\n\n${bloco(faltam)}`;
  }
  const inicio = atual.indexOf(INICIO);
  const fim = atual.indexOf(FIM) + FIM.length;
  const antes = atual.slice(0, inicio);
  const depois = atual.slice(fim);
  const faltam = faltantes(antes + depois, GERADOS);
  // Bloco antigo: atualizado NO LUGAR; sem nada faltando, sai e as linhas em volta se juntam.
  if (faltam.length === 0) return `${antes.replace(/\n+$/, '\n')}${depois.replace(/^\n/, '')}`;
  return `${antes}${bloco(faltam)}${depois}`;
}

const semBarraFinal = (regra) => regra.replace(/\/+$/, '');

/**
 * A regra já vale no texto? Pela linha exata, ou pela forma curinga "dois asteriscos, barra, último
 * trecho", que no gitignore cobre qualquer profundidade (a regra global de node_modules já cobre a
 * de quality/tools).
 */
export function regraPresente(regra, conteudo) {
  const normas = new Set(regrasDe(conteudo).map(semBarraFinal));
  if (normas.has(semBarraFinal(regra))) return true;
  return normas.has(`**/${semBarraFinal(regra).split('/').pop()}`);
}

function faltantes(texto, regras) {
  return regras.filter((r) => !regraPresente(r, texto));
}

