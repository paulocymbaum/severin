// Gates de higiene por entrada (nível rápido).
// G1 (segredos): com GH_ACTIONS=false o Repository Security Guard do Actions não roda mais —
//   o diff adicionado passa a ser conferido aqui (padrões de provedor = fail; genérico = warn).
// G5 (optional chaining): optional chaining dessincroniza o parser do lizard e funde funções num
//   blob de complexidade (custou 4 iterações no QG-022/024) — proibido em código medido dos
//   scripts/libs. A marca de dois caracteres é montada por fromCharCode para o gate não se flagrar.
// Sem optional chaining neste arquivo.
import { isGenerated, isTest } from '../layers.mjs';
import { result } from '../report.mjs';
import { semComentario, stripLiterals } from '../sanitize.mjs';
import { PROFILE } from '../profile.mjs';
import { distanciaDeEdicao } from '../util.mjs';

const MARCA = String.fromCharCode(63, 46); // os dois caracteres de optional chaining, sem digitá-los

/** Padrões de provedor = FAIL. Lista ÚNICA: o G1 (linhas adicionadas) e o G33 (artefato de build)
 *  leem daqui — a do artefato era uma cópia que já tinha divergido (sem github_pat_). */
export const SEGREDOS = [
  ['AWS', /AKIA[0-9A-Z]{16}/],
  ['GitHub', /\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['GitLab', /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ['Slack', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['Google', /AIza[0-9A-Za-z_-]{35}/],
  ['Google OAuth', /\bya29\.[A-Za-z0-9_-]{20,}\b/],
  ['OpenAI/Anthropic', /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/],
  ['Stripe', /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ['Groq', /\bgsk_[A-Za-z0-9]{20,}\b/],
  ['Hugging Face', /\bhf_[A-Za-z0-9]{34}\b/],
  ['npm', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['Shopify', /\bshpat_[a-f0-9]{32}\b/],
  ['SendGrid', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/],
  ['DigitalOcean', /\bdop_v1_[a-f0-9]{64}\b/],
  ['chave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./],
];
/** Atribuição de literal longo a nome de segredo = WARN. O nome aceita prefixo e segmentos `_`/`-`
 *  (`AWS_SECRET_ACCESS_KEY`, `client_secret`, `accessToken`, `signing_key`, `senha`, `PASSWORD`)
 *  mas não sufixo colado (`tokenizer = …` não é segredo). Antes só 5 nomes exatos casavam. */
const SEGREDO_GENERICO = /\w*?(?:api[_-]?key|access[_-]?key|secret[_-]?key|(?:access|auth|refresh|id|session|bearer)[_-]?token|(?:private|signing|encryption|ssh|pgp)[_-]?key|secret|token|senha|password|passwd|pwd|credentials?)(?:[_-]\w+)*\s*[:=]\s*["'][^"'<>\s]{24,}["']/i;
const PLACEHOLDER = /<[^>]*>|\bvalor\b|\bseu[A-Za-z]*\b|\bxxx\b|\.\.\.|\$\{/i;
/** Fixture de teste/documentação: token evidentemente falso (marcador em MAIÚSCULAS — chaves reais
 *  são aleatórias e não carregam FAKE/EXAMPLE/MOCK/DUMMY contíguos). */
export const TOKEN_FALSO = /EXAMPLE|EXEMPLO|FAKE|MOCK|DUMMY|PLACEHOLDER/;
const ESCOPO_QSAFE = /(^|\/)(quality\/lib|scripts)\//;


// Grafia (termos protegidos do PERFIL, `grafia: ["pokayoke"]`): um token a até 2 edições de um
// termo protegido — e que não É o termo — é typo dele. Lista vazia (default) = gate desligado: o
// vocabulário do harness não é imposto ao hospedeiro. Sem literal de typo no código: cobre a
// família inteira de erros de digitação, não só os que já aconteceram.
const TOKEN_GRAFIA = /[A-Za-z]{5,}/g;
const DISTANCIA_MAXIMA = 2;

/** Primeiro token da linha que é typo de um termo protegido: { termo, escrito } ou null. */
function primeiroTypo(texto, termos) {
  for (const escrito of String(texto).match(TOKEN_GRAFIA) || []) {
    const termo = termos.find((t) => escrito.toLowerCase() !== t.toLowerCase()
      && Math.abs(escrito.length - t.length) <= DISTANCIA_MAXIMA
      && distanciaDeEdicao(escrito.toLowerCase(), t.toLowerCase()) <= DISTANCIA_MAXIMA);
    if (termo) return { termo, escrito };
  }
  return null;
}

/** Grafia errada de termo protegido nas linhas ADICIONADAS (qualquer arquivo vivo, inclusive docs). */
export function grafiaGate(e, termos) {
  const protegidos = termos || PROFILE.grafia || [];
  if (!protegidos.length || e.status === 'D' || isGenerated(e.path) || e.newText == null) return [];
  const out = [];
  for (const a of e.added) {
    const typo = primeiroTypo(String(a.text ?? ''), protegidos);
    if (typo) out.push(result('grafia', 'fail', 'grafia.fail', { file: e.path, line: a.line, termo: typo.termo, escrito: typo.escrito }));
  }
  return out.slice(0, 3);
}

/** Entrada elegível a gates por-linha: arquivo vivo, não-teste, com conteúdo novo. */
const aplicavel = (e) => e.status !== 'D' && !isTest(e.path) && e.newText != null;

/** Classifica UMA linha: { status, vendor } ou null. */
function sinalDeSegredo(line) {
  if (TOKEN_FALSO.test(line)) return null;
  for (const [nome, re] of SEGREDOS) {
    if (re.test(line)) return { status: 'fail', vendor: nome };
  }
  if (SEGREDO_GENERICO.test(line) && !PLACEHOLDER.test(line)) return { status: 'warn', vendor: null };
  return null;
}

/** G1 — padrões de segredo nas linhas ADICIONADAS (fail = provedor conhecido; warn = genérico).
 *  Vale para TODO arquivo vivo, inclusive `.md`/`.txt` e testes: doc e fixture são dois dos lugares
 *  mais comuns de vazamento — e com GH_ACTIONS=false este gate substitui o secret scanning do
 *  GitHub, que também não isenta esses arquivos. Fixture evidentemente falsa passa (TOKEN_FALSO). */
export function secretsGate(e) {
  if (e.status === 'D' || isGenerated(e.path) || e.newText == null) return [];
  const out = [];
  for (const a of e.added) {
    const sinal = sinalDeSegredo(String(a.text ?? ''));
    if (!sinal) continue;
    const params = sinal.vendor ? { file: e.path, line: a.line, vendor: sinal.vendor } : { file: e.path, line: a.line };
    out.push(result('segredos', sinal.status, sinal.vendor ? 'secrets.fail' : 'secrets.warn', params));
  }
  return out.slice(0, 3);
}

/** Código (sem comentários/literais) da linha quando contém a marca de optional chaining; null senão. */
const codigoComMarca = (a, e) => {
  const codigo = stripLiterals(semComentario(String(a.text ?? ''), 'javascript', e.path), 'javascript');
  return codigo.includes(MARCA) ? codigo : null;
};

/** G5 — optional chaining em código novo de quality/lib e scripts: funde funções na medição do lizard. */
export function optionalChainingGate(e) {
  if (!aplicavel(e) || !/\.(mjs|js|cjs|ts)$/.test(e.path) || !ESCOPO_QSAFE.test(e.path)) return [];
  const out = [];
  for (const a of e.added) {
    const codigo = codigoComMarca(a, e);
    if (!codigo) continue;
    out.push(result('optional-chaining', 'fail', 'qsafe.fail', { file: e.path, line: a.line, trecho: codigo.trim().slice(0, 60) }));
    if (out.length >= 3) break;
  }
  return out;
}
