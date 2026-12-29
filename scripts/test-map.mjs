#!/usr/bin/env node
// Mapeia testes existentes para um escopo de mudança — a parte determinística do skill
// `mapear-testes`: convenção de sufixo (Node .test.mjs, Dart/Go *_test.*, Python test_*/​*_test.py,
// TS *.test.ts) + grafo (graphify affected por símbolo exportado). Saída humana ou --json;
// --strict reprova quando arquivo de produção ficou sem nenhum teste mapeado.
//   node scripts/test-map.mjs <arquivo|diretório>...
//   node scripts/test-map.mjs --diff [base]     (default: HEAD — mudanças não commitadas + commitadas vs base)
//   flags: --json (saída estável para gate) · --strict (exit 1 com lacuna) · --sem-grafo (pula graphify)
//          --sem-cache (ignora o cache símbolo → testes na leitura e o regrava com o grafo atual)
// Grafo com cache (`quality/.state/test-map.cache.json`): 1 spawn do graphify por símbolo NOVO; as
// entradas valem pela assinatura do `graphify-out/graph.json` — grafo reconstruído, cache descartado.
// Melhor-esforço: graphify ausente ou falho reduz o mapa à convenção, com aviso no stderr.
import { spawnSync } from 'node:child_process';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, flagsDesconhecidas, rodarCli } from '../quality/lib/cli.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../quality/lib/is-main.mjs';
import { assinaturaArquivo, loadCache, saveCache } from '../quality/lib/cache.mjs';
import { repoRoot } from '../quality/lib/util.mjs';

const CODIGO = /\.(mjs|cjs|js|jsx|ts|tsx|dart|go|py|cs|rs|kt|swift)$/;
const TESTE_RE = /(\.test\.(mjs|cjs|js|jsx|ts|tsx|py)|_test\.(dart|go|py))$/;
const TESTE_PY_PREFIXO = /(^|\/)test_[^/]*\.py$/;

/** É arquivo de teste pela convenção de sufixo/prefixo Python (funciona em qualquer subdiretório). */
export function isTeste(p) {
  return TESTE_RE.test(p) || TESTE_PY_PREFIXO.test(p);
}

/** Testes vizinhos por convenção: mesmo diretório e nome contendo a base do arquivo de produção
 * (cobre `x.test.mjs`, `x_test.dart`, `x_test.go`, `x.test.py`) ou o prefixo Python `test_x.py`. */
export function porConvencao(arquivo, todos) {
  const dir = path.posix.dirname(arquivo);
  const base = path.posix.basename(arquivo).replace(/\.[^.]+$/, '');
  return todos.filter((t) => {
    if (!isTeste(t) || path.posix.dirname(t) !== dir) return false;
    const tbase = path.posix.basename(t);
    return (base !== '' && tbase.includes(base)) || tbase === `test_${base}.py`;
  });
}

/** Identificadores exportados de um código (function/const/class/let). Melhor-esforço, teto 8. */
export function simbolosDe(codigo) {
  const out = [];
  const re = /export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/g;
  let m = re.exec(String(codigo));
  while (m && out.length < 8) {
    if (!out.includes(m[1])) out.push(m[1]);
    m = re.exec(String(codigo));
  }
  return out;
}

/** Caminhos de teste citados na saída de `graphify affected`. Linha: `- nome [rel] caminho:LNN`.
 * A linha repete o nome do nó antes do caminho — vale só o ÚLTIMO casamento (o caminho real). */
export function testesNoAffected(saida) {
  const out = [];
  const re = /[\w@./-]+\.(?:test\.mjs|test\.cjs|test\.js|test\.ts|test\.tsx|_test\.dart|_test\.go|test\.py|_test\.py)/g;
  for (const linha of String(saida).split('\n')) {
    if (!linha.startsWith('- ')) continue;
    const matches = [...linha.matchAll(re)];
    if (matches.length === 0) continue;
    const caminho = matches[matches.length - 1][0];
    if (!out.includes(caminho)) out.push(caminho);
  }
  return out;
}

let grafoAusente = false;

/**
 * `graphify affected <símbolo>` → testes. null quando o graphify falhou (falha não vai ao cache).
 * Ausência (ENOENT) é detectada AQUI, na primeira tentativa que precise dele — sem um spawn `--help`
 * só para sondar (~300 ms em todo caminho frio) — e vale para o resto do processo.
 */
function testesPorGrafo(simbolo, timeoutMs) {
  const r = spawnSync('graphify', ['affected', simbolo], { encoding: 'utf8', timeout: timeoutMs });
  if (r.error != null && r.error.code === 'ENOENT' && !grafoAusente) {
    grafoAusente = true;
    process.stderr.write('Aviso: graphify ausente — mapa só por convenção.\n');
  }
  if (r.status !== 0) return null;
  return testesNoAffected(r.stdout);
}

const IGNORAR = new Set(['node_modules', '.git']);

/** Caminhada iterativa: junta em `out` os arquivos de código (sem testes) sob `dir`. Teto 500. */
function caminhar(dir, out) {
  const pilha = [dir];
  while (pilha.length > 0 && out.length < 500) {
    const atual = pilha.pop();
    let entradas = [];
    try { entradas = fs.readdirSync(atual, { withFileTypes: true }); } catch { continue; }
    for (const e of entradas) {
      if (IGNORAR.has(e.name) || e.name.startsWith('.state')) continue;
      const cheio = path.posix.join(atual, e.name);
      if (e.isDirectory()) pilha.push(cheio);
      else if (CODIGO.test(e.name) && !isTeste(cheio)) out.push(cheio);
    }
  }
}

/** Lista arquivos de código do escopo: arquivos apontados ou caminhada de diretório. */
function expandirEscopo(alvos) {
  const out = [];
  for (const alvo of alvos) {
    let st = null;
    try { st = fs.statSync(alvo); } catch { continue; }
    if (st.isFile()) out.push(alvo);
    else caminhar(alvo, out);
  }
  return [...new Set(out)].slice(0, 500);
}

/** Arquivos do diff vs base (git). Vazio = mudanças não commitadas contra HEAD. */
function arquivosDoDiff(base) {
  const r = spawnSync('git', ['diff', '--name-only', base], { encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').map((s) => s.trim()).filter((s) => s !== '' && CODIGO.test(s) && !isTeste(s));
}

/** Monta o mapa: por arquivo de produção, testes por convenção + por grafo. Puro exceto ler/grafo. */
export function montarMapa({ arquivos, todos, usaGrafo, timeoutMs = 20_000, ler = (p) => fs.readFileSync(p, 'utf8'), grafoTestes = grafoTestesDoGrafo }) {
  const mapa = {};
  for (const arquivo of arquivos) {
    const convencao = porConvencao(arquivo, todos);
    const grafo = [];
    if (usaGrafo) {
      let simbolos = [];
      try { simbolos = simbolosDe(ler(arquivo)); } catch { /* ilegível: só convenção */ }
      for (const s of simbolos) {
        for (const t of grafoTestes(s, timeoutMs)) {
          if (!grafo.includes(t)) grafo.push(t);
        }
      }
    }
    mapa[arquivo] = { convencao, grafo };
  }
  return mapa;
}

/** Todos os testes rastreados pelo git (a lista que a convenção consulta). */
function listaTodos() {
  const r = spawnSync('git', ['ls-files'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout) return [];
  return r.stdout.split('\n').map((s) => s.trim()).filter((s) => s !== '' && isTeste(s));
}

/** Impressão humana: mapa por arquivo + comandos prontos em fatias de 5. */
function imprimirMapa(mapa) {
  const linhas = [];
  for (const arquivo of Object.keys(mapa).sort()) {
    const { convencao, grafo } = mapa[arquivo];
    linhas.push(`${arquivo}`);
    linhas.push(`  convenção: ${convencao.length > 0 ? convencao.join(', ') : '(nenhum vizinho)'}`);
    linhas.push(`  grafo:     ${grafo.length > 0 ? grafo.join(', ') : '—'}`);
  }
  process.stdout.write(`${linhas.join('\n')}\n`);
  const testes = [...new Set(Object.values(mapa).flatMap((m) => m.convencao.concat(m.grafo)))].sort();
  for (let i = 0; i < testes.length; i += 5) {
    process.stdout.write(`node --test ${testes.slice(i, i + 5).join(' ')}\n`);
  }
}

/** Exit code: 1 em modo --strict quando algum arquivo ficou sem teste mapeado. */
function statusFinal(mapa, flags) {
  const lacunas = Object.keys(mapa).filter((a) => mapa[a].convencao.length + mapa[a].grafo.length === 0);
  if (lacunas.length === 0) return 0;
  process.stderr.write(`Lacunas (sem teste mapeado): ${lacunas.join(', ')}\n`);
  return flags.includes('--strict') ? 1 : 0;
}

const CACHE_GRAFO = 'test-map.cache.json';

/** Assinatura do grafo ativo (`graphify-out/graph.json`, pelo symlink ou in-tree); null = sem cache. */
export function assinaturaGrafo(root = repoRoot()) {
  return assinaturaArquivo(path.join(root, 'graphify-out', 'graph.json'));
}

/** Default do montarMapa: nunca devolve null (falha do graphify vira lista vazia). */
function grafoTestesDoGrafo(simbolo, timeoutMs) {
  return testesPorGrafo(simbolo, timeoutMs) ?? [];
}

/**
 * `grafoTestes` com memória: símbolo já visto no `memo` custa O(1) — zero spawns, nem sonda o CLI.
 * Símbolo novo faz 1 spawn. graphify ausente (visto na primeira tentativa) ou falha do spawn
 * devolve [] e não entra no memo (é transitório, não dado).
 */
export function grafoComCache(memo, { spawnar = testesPorGrafo, ausente = () => grafoAusente } = {}) {
  return (simbolo, timeoutMs) => {
    if (memo.has(simbolo)) return memo.get(simbolo);
    if (ausente()) return [];
    const testes = spawnar(simbolo, timeoutMs);
    if (testes === null) return [];
    memo.set(simbolo, testes);
    return testes;
  };
}

/** Arquivos de produção do escopo pedido: --diff [base], caminhos apontados ou diff vs HEAD. */
function escopoDe(flags, rest) {
  if (flags.includes('--diff')) return arquivosDoDiff(rest.length > 0 ? rest[0] : 'HEAD');
  if (rest.length > 0) return expandirEscopo(rest);
  return arquivosDoDiff('HEAD');
}

/** Grafo do mapa: desligado (`--sem-grafo`) ou com cache. `--sem-cache` só ignora a leitura — regrava. */
function grafoDe(flags) {
  if (flags.includes('--sem-grafo')) return { usaGrafo: false, grafoTestes: undefined, gravar: null };
  const sig = assinaturaGrafo();
  const guardados = flags.includes('--sem-cache') ? null : loadCache(CACHE_GRAFO, sig);
  const memo = new Map(Object.entries(guardados ?? {}));
  return {
    usaGrafo: true,
    grafoTestes: grafoComCache(memo),
    gravar: sig == null ? null : () => saveCache(CACHE_GRAFO, sig, Object.fromEntries(memo)),
  };
}

const AJUDA = textoAjuda({
  programa: 'node scripts/test-map.mjs',
  usos: ['<arquivo|diretório>...', '--diff [base]'],
  descricao: 'Mapeia os testes existentes para um escopo de mudança — a parte determinística do skill mapear-testes:\nconvenção de sufixo (Node .test.mjs, Dart/Go *_test.*, Python test_*/​*_test.py, TS *.test.ts) + grafo\n(graphify affected por símbolo exportado). Melhor-esforço: graphify ausente ou falho reduz o mapa à convenção,\ncom aviso no stderr.',
  opcoes: [
    ['--diff [base]', 'escopo = mudanças não commitadas + commitadas vs base (padrão: HEAD)'],
    ['--json', 'saída estável para gate'],
    ['--strict', 'exit 1 quando arquivo de produção ficou sem nenhum teste mapeado'],
    ['--sem-grafo', 'pula o graphify (só a convenção)'],
    ['--sem-cache', 'ignora o cache símbolo → testes na leitura e o regrava com o grafo atual'],
  ],
  codigos: [
    ['0', 'mapa emitido'],
    ['1', '--strict: há arquivo de produção sem teste mapeado (as lacunas vão no stderr)'],
    ['2', 'pedido inválido: flag desconhecida'],
  ],
});

function principal(argv) {
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const [desconhecida] = flagsDesconhecidas(argv, ['--diff', '--json', '--strict', '--sem-grafo', '--sem-cache']);
  if (desconhecida) return erroDeUso(`flag desconhecida: ${desconhecida}`, AJUDA);
  const flags = argv.filter((a) => a.startsWith('--'));
  const rest = argv.filter((a) => !a.startsWith('--'));
  const arquivos = escopoDe(flags, rest);
  if (arquivos.length === 0) {
    process.stdout.write('Escopo vazio: nenhum arquivo de código para mapear.\n');
    return 0;
  }
  const grafo = grafoDe(flags);
  const mapa = montarMapa({ arquivos, todos: listaTodos(), usaGrafo: grafo.usaGrafo, grafoTestes: grafo.grafoTestes });
  if (grafo.gravar) grafo.gravar();
  if (flags.includes('--json')) process.stdout.write(`${JSON.stringify(mapa, null, 2)}\n`);
  else imprimirMapa(mapa);
  return statusFinal(mapa, flags);
}

if (isMain(import.meta.url)) {
  rodarCli(() => principal(process.argv.slice(2)));
}

