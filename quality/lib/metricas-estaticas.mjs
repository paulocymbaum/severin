// Métricas estáticas de todas as camadas do relatório: linhas por arquivo, arquivos grandes, supressões de
// lint/coverage e complexidade por função (lizard). Separado de relatorio.mjs, que orquestra as execuções.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, countNonBlank, countMatches } from './util.mjs';
import { isTest, isSource, languageOf } from './layers.mjs';
import { lizardOnFiles, lizardCommand } from './tools.mjs';
import { stripLiterals } from './sanitize.mjs';
import { result } from './report.mjs';
import { fmtNumber } from './messages.mjs';

const TH = loadConfig('thresholds');

const SUPPRESSION_RE = /\/\/\s*ignore(_for_file)?:|(\/\/|\/\*)\s*eslint-disable|\/\/\s*@ts-(ignore|expect-error|nocheck)|#pragma\s+warning\s+disable|\[\s*ExcludeFromCodeCoverage|#\s*noqa|#\s*type:\s*ignore|(\/\/|\/\*)\s*(c8|istanbul)\s+ignore/;

const ceilingText = () => {
  const c = TH.functionCc.ceiling;
  return `${c.default}; C# ${c.csharp}, Python ${c.python}`;
};

/** Por arquivo-fonte: linhas não vazias, arquivos acima do limite e quantas supressões de lint/coverage. */
function medirArquivos(src, root, m) {
  for (const f of src) {
    let text = '';
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    const n = countNonBlank(text);
    m.nloc += n;
    if (n > TH.fileNloc.limit) m.big.push({ f, n });
    m.suppressions += countMatches(stripLiterals(text, languageOf(f)), new RegExp(SUPPRESSION_RE.source, 'g'));
  }
  m.big.sort((a, b) => b.n - a.n);
}

/** Teto de complexidade da linguagem do arquivo (o do perfil, ou o padrão). */
const tetoDe = (arquivo) => {
  const lang = languageOf(arquivo) ?? 'default';
  return TH.functionCc.ceiling[lang] ?? TH.functionCc.ceiling.default;
};

/** Funções acima do teto e funções longas, por função medida pelo lizard. */
function medirFuncoes(fns, m) {
  for (const fn of fns) {
    const ceiling = tetoDe(fn.file);
    if (fn.ccn > ceiling) m.ccOver.push({ ...fn, ceiling });
    if (fn.nloc > TH.functionNloc.ceiling) m.longFns++;
  }
  m.ccOver.sort((a, b) => b.ccn - a.ccn);
  m.ccTarget = fns.filter((fn) => fn.ccn > TH.functionCc.target).length;
}

/** Complexidade por função: reprova acima do teto e avisa função longa; sem o lizard, vira aviso de ferramenta. */
function resultadoDaComplexidade(src, root, m, out) {
  if (!src.length) return;
  if (!lizardCommand()) {
    out.push(result('ferramentas', 'warn', 'tool.missing', { tool: 'lizard', impact: 'Complexidade por função não medida.' }));
    return;
  }
  const fns = lizardOnFiles(root, src.filter((f) => languageOf(f)), languageOf) ?? [];
  m.ccMeasured = true;
  m.fns = fns.length;
  medirFuncoes(fns, m);
  const top = m.ccOver.slice(0, 3).map((fn) => `${fn.name} (${fn.ccn}, ${fn.file}:${fn.start})`).join('; ');
  out.push(m.ccOver.length
    ? result('complexidade', 'fail', 'report.ccOver', { limit: ceilingText(), value: m.ccOver.length, total: m.fns, top })
    : result('complexidade', 'pass', 'report.ccOk', { limit: ceilingText(), total: m.fns }));
  out.push(result('tamanho-funcao', m.longFns ? 'warn' : 'pass', 'report.longFns', { limit: TH.functionNloc.ceiling, value: m.longFns }));
}

/** Mede os arquivos-fonte e os de teste de uma camada, registra os resultados e devolve as métricas. */
export function staticMetrics(layer, files, root, out) {
  const src = files.filter((f) => isSource(f) && !isTest(f));
  const tests = files.filter((f) => isTest(f) && isSource(f));
  const m = { src: src.length, tests: tests.length, nloc: 0, big: [], suppressions: 0, fns: 0, ccOver: [], longFns: 0, ccMeasured: false };
  medirArquivos(src, root, m);

  // Tamanho de arquivo
  out.push(m.big.length
    ? result('tamanho', 'fail', 'report.bigFiles', { limit: TH.fileNloc.limit, value: m.big.length, top: m.big.slice(0, 3).map((b) => `${b.f} (${fmtNumber(b.n)})`).join(', ') })
    : result('tamanho', 'pass', 'report.bigFilesNone', { limit: TH.fileNloc.limit }));

  // Complexidade por função
  resultadoDaComplexidade(src, root, m, out);

  out.push(result('supressoes', m.suppressions ? 'warn' : 'pass', 'report.suppressions', { value: m.suppressions }));
  m.bigNloc = m.big.reduce((a, b) => a + b.n, 0);
  return m;
}
