#!/usr/bin/env node
// Auditor de prova de dados: percorre a evidência que os hooks gravam (recordEvidence —
// `quality/.state/evidence/<hash-da-árvore>.json`) e dá veredito determinístico sobre uma
// alegação: PROVADO (existe run de nível ≥ X, escopo compatível, status pass), REPROVADO
// (só fail) ou AUSENTE (nada). `--atual` recomputa o hash da árvore AGORA — código mudou
// desde a evidência = VOID (a prova morreu com o hash).
//   node scripts/prova-dados.mjs                       inventário de todas as evidências
//   node scripts/prova-dados.mjs --atual [--tier rotina] [--scope session]
//   node scripts/prova-dados.mjs --hash <h> [--tier rotina] [--scope session]
//   flags: --json · --strict (exit 1 quando o veredito ≠ PROVADO)
// Precisão determinística: mesmo estado da árvore + mesmo comando = mesmo veredito; a data
// entra no relatório como contexto, nunca como parte da prova.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../quality/lib/is-main.mjs';
import { findEvidence } from '../quality/lib/state.mjs';
import { worktreeHash } from '../quality/lib/git.mjs';
import { stateDir, TIERS } from '../quality/lib/util.mjs';
import { repoRoot } from '../quality/lib/util.mjs';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, problemasComuns, primeiroMotivo, rodarCli } from '../quality/lib/cli.mjs';

/** Resumo determinístico de um arquivo de evidência ({runs:[...]}). Puro. */
export function resumeRuns(runs) {
  const lista = Array.isArray(runs) ? runs : [];
  const pass = lista.filter((r) => r.status === 'pass');
  const fail = lista.filter((r) => r.status === 'fail');
  const tiers = pass.map((r) => TIERS.indexOf(r.tier)).filter((i) => i >= 0);
  const ultimo = lista.length > 0 ? lista[lista.length - 1] : null;
  return {
    total: lista.length,
    pass: pass.length,
    fail: fail.length,
    tierMax: tiers.length > 0 ? TIERS[Math.max(...tiers)] : null,
    ultimoAt: ultimo ? ultimo.at : null,
  };
}

/** Veredito sobre os runs de um hash para a alegação {minTier, scope}. Puro (usa findEvidence). */
export function vereditoEvidencia(hash, { minTier = 'rapido', scope = 'session' } = {}) {
  const { pass, lastFail } = findEvidence(hash, { minTier, scope });
  if (pass) return { verdict: 'PROVADO', run: pass };
  if (lastFail) return { verdict: 'REPROVADO', run: lastFail };
  return { verdict: 'AUSENTE', run: null };
}

/** Todas as evidências do estado (mais nova primeiro). I/O de leitura, direto do diretório. */
export function inventario() {
  const dir = path.join(stateDir(), 'evidence');
  let arquivos = [];
  try { arquivos = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const f of arquivos) {
    if (!f.endsWith('.json')) continue;
    const hash = f.replace(/\.json$/, '');
    let data = { runs: [] };
    try { data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    const r = resumeRuns(data.runs);
    out.push({ hash, ...r, runs: data.runs });
  }
  return out.sort((a, b) => (a.ultimoAt < b.ultimoAt ? 1 : -1));
}

/** Alegação pela CLI: --hash <h> (ou --atual recomputa worktreeHash). Devolve {hash, ...veredito}. */
export function alegacao(argv, root) {
  const i = argv.indexOf('--hash');
  if (i >= 0 && argv[i + 1]) return { hash: argv[i + 1], atual: false };
  return { hash: worktreeHash(root), atual: true };
}

function imprimirInventario(lista, json = false) {
  if (lista.length === 0) { process.stdout.write('Nenhuma evidência gravada (rode node quality/run.mjs primeiro).\n'); return; }
  if (json) { process.stdout.write(`${JSON.stringify(lista, null, 2)}\n`); return; }
  for (const e of lista) {
    process.stdout.write(`${e.hash.slice(0, 12)}  ${e.tierMax ?? '?'}  pass=${e.pass} fail=${e.fail}  ${e.ultimoAt ?? ''}\n`);
  }
  process.stdout.write(`${lista.length} evidência(s) — cada uma vale para a árvore EXATA do hash; código mudou = void.\n`);
}

const AJUDA = textoAjuda({
  programa: 'node scripts/prova-dados.mjs',
  usos: ['[--json]', '--atual [--tier <nível>] [--scope <escopo>] [--json] [--strict]', '--hash <h> [--tier <nível>] [--scope <escopo>] [--json] [--strict]'],
  descricao: 'Auditor de prova de dados: dá veredito determinístico sobre a evidência que os hooks gravam — PROVADO (existe run\ndo nível pedido, escopo compatível, status pass), REPROVADO (só fail) ou AUSENTE (nada). Com --atual o hash da\nárvore é recomputado: código mudou desde a evidência = VOID (a prova morreu com o hash).',
  opcoes: [
    ['--atual', 'alegação sobre a árvore AGORA (recomputa o hash)'],
    ['--hash <h>', 'alegação sobre um hash já gravado'],
    ['--tier <nível>', 'nível mínimo exigido (rapido | rotina | completo; padrão: rapido)'],
    ['--scope <escopo>', 'escopo exigido (padrão: session)'],
    ['--json', 'saída em JSON'],
    ['--strict', 'exit 1 quando o veredito não é PROVADO'],
  ],
  codigos: [
    ['0', 'atendido: inventário, ou veredito emitido (com --strict, só quando PROVADO)'],
    ['1', '--strict: veredito diferente de PROVADO'],
    ['2', 'pedido inválido: flag ou nível desconhecido, ou --strict/--tier/--scope sem --atual nem --hash'],
  ],
});

/** Motivo do pedido inválido, ou null. `--strict`, `--tier` e `--scope` só valem para uma alegação explícita. */
function motivoDeUso(argv) {
  const pega = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const semAlegacao = !argv.includes('--atual') && !argv.includes('--hash');
  return primeiroMotivo([
    ...problemasComuns(argv, { aceitas: ['--json', '--strict', '--atual'], comValor: ['--hash', '--tier', '--scope'] }),
    [pega('--tier') != null && !TIERS.includes(pega('--tier')), `--tier inválido: "${pega('--tier')}". Valores: ${TIERS.join(', ')}`],
    [semAlegacao && ['--strict', '--tier', '--scope'].some((f) => argv.includes(f)), '--strict, --tier e --scope só valem com --atual ou --hash'],
  ]);
}

function principal(argv) {
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const motivo = motivoDeUso(argv);
  if (motivo) return erroDeUso(motivo, AJUDA);
  // Sem alegação explícita é o INVENTÁRIO — o modo sem argumentos que a skill e o cabeçalho documentam.
  if (!argv.includes('--atual') && !argv.includes('--hash')) { imprimirInventario(inventario(), argv.includes('--json')); return EXIT.OK; }
  const pega = (nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : undefined; };
  const json = argv.includes('--json');
  const strict = argv.includes('--strict');
  const aleg = alegacao(argv, repoRoot());
  const minTier = pega('--tier') ?? 'rapido';
  const scope = pega('--scope') ?? 'session';
  const veredito = vereditoEvidencia(aleg.hash, { minTier, scope });
  imprimirVeredito({ hash: aleg.hash.slice(0, 12), arvoreAtual: aleg.atual, minTier, scope, ...veredito }, json);
  return strict && veredito.verdict !== 'PROVADO' ? EXIT.FALHA : EXIT.OK;
}

/** Saída do veredito: JSON, ou as linhas legíveis (com o caminho a seguir quando a prova está ausente). */
function imprimirVeredito(saida, json) {
  if (json) { process.stdout.write(`${JSON.stringify(saida, null, 2)}\n`); return; }
  process.stdout.write(`${saida.arvoreAtual ? 'Árvore ATUAL' : 'Hash citado'}: ${saida.hash} · alegação: tier≥${saida.minTier}, escopo=${saida.scope}\n`);
  process.stdout.write(`Veredito: ${saida.verdict}${saida.run ? ` (${saida.run.tier}/${saida.run.scope} em ${saida.run.at})` : ''}\n`);
  if (saida.verdict === 'AUSENTE') process.stdout.write('Nenhuma run compatível — capture a prova agora: node quality/run.mjs --tier <nivel>.\n');
}

if (isMain(import.meta.url)) {
  rodarCli(() => principal(process.argv.slice(2)));
}
