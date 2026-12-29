#!/usr/bin/env node
// CLI do Chiros SWE Loop Harness (R-distribuição): o mesmo núcleo, distribuído como o pacote npm chiros-swe-loop-harness.
//   chiros-swe-loop-harness init <destino> [--nome X] [--hosts a,b,all]   semeia o núcleo num repo hospedeiro (harness-init)
//   chiros-swe-loop-harness sync [destino]              projeções do hospedeiro em dia: .clinerules e índice de skills nos carriers (default: cwd)
//   chiros-swe-loop-harness doctor [destino]            checa node, ferramentas e perfil do hospedeiro
//   chiros-swe-loop-harness --version | -v | -h
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveHosts } from '../quality/lib/hosts.mjs';
import { loadLimits, scopeAvailable } from '../quality/lib/limits.mjs';
import { lerRecursosLocais, gravarRecursosLocais, sondarCapacidade, resolverLimites, resumoRecursos, arquivoRecursos } from '../quality/lib/recursos.mjs';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, problemasComuns, primeiroMotivo, posicionais, temChave, rodarCli } from '../quality/lib/cli.mjs';
import { loadProfile } from '../quality/lib/profile.mjs';
import { sugestoesDeEscopo, sugestoesDePokayoke } from '../quality/lib/debito-de-config.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const cmd = argv.find((a) => !a.startsWith('-')) ?? '';
const flags = argv.filter((a) => a.startsWith('-'));

const AJUDA = textoAjuda({
  programa: 'chiros-swe-loop-harness',
  usos: ['init <destino> [--nome X] [--hosts a,b,all]', 'sync [destino]', 'doctor [destino] [--sem-cache] [--recalcular-recursos] [--registro]', 'hosts [destino] [--json]', 'tools [destino] [--install] [--json]', '--version | -v'],
  descricao: 'chiros-swe-loop-harness — núcleo agnóstico de agentes de código, distribuído como o pacote npm chiros-swe-loop-harness.',
  opcoes: [
    ['init', 'semeia o núcleo num repo hospedeiro'],
    ['sync', 'põe em dia as projeções do hospedeiro: espelho .clinerules e índice de skills nos carriers (default: cwd)'],
    ['doctor', 'checa node, ferramentas, recursos da máquina, perfil e VERSÃO do hospedeiro (manifesto × pacote em execução)'],
    ['hosts', 'hosts suportados e paths resolvidos (com overrides)'],
    ['tools', 'plano dinâmico das ferramentas que os gates precisam (perfil + tree → mínimo); --install instala só as faltantes. Sai 1 se, ao fim, alguma ferramenta derivada ainda falta'],
    ['--nome X', '(em init) nome do projeto hospedeiro'],
    ['--hosts a,b,all', '(em init) para quais hosts gerar os carriers'],
    ['--sem-cache', '(em doctor) mede as ferramentas de novo, sem o cache de 1 h'],
    ['--recalcular-recursos', '(em doctor) mede a capacidade da máquina de novo e regrava o arquivo local'],
    ['--registro', '(em doctor) compara também com a última versão publicada no npm (rede; sem a flag, o doctor é offline)'],
    ['--json', '(em hosts e tools) saída em JSON'],
    ['--version, -v', 'versão do pacote'],
  ],
  codigos: [
    ['0', 'comando executado (ou --help / --version)'],
    ['1', 'execução falhou (doctor também sai 1 com node < 22; tools sai 1 se faltar ferramenta ou o registro estiver ausente)'],
    ['2', 'pedido inválido: comando ou flag desconhecida, argumento ausente'],
  ],
});

function nodeVersionOk() {
  const major = Number(process.versions.node.split('.')[0]);
  return major >= 22 ? true : `node ${process.versions.node} < 22`;
}

const DOCTOR_TOOLS = ['git', 'rtk', 'graphify', 'pnpm', 'dotnet', 'flutter', 'uv'];
const DOCTOR_TTL_MS = 3600_000;
// `sync`: as projeções geradas do hospedeiro, na ordem — regras/índice do Cline e índice de skills nos carriers.
const SYNC_DO_HOSPEDEIRO = ['sync-clinerules.mjs', 'sync-skills.mjs'];

/** Probe de UMA ferramenta (`--version`, teto de 10 s). Assíncrono: as sete rolam em paralelo. */
function sondar(tool) {
  return new Promise((resolve) => {
    execFile(tool, ['--version'], { timeout: 10_000 }, (err) => resolve(!err || err.code !== 'ENOENT'));
  });
}

/**
 * Presença de um host no destino: tudo o que ele precisa ter lá (carrier, config gerada e integrações — não
 * basta um) existe? Host sem arquivo próprio (só AGENTS.md) conta como instalado quando AGENTS.md existe.
 */
function presencaDo(host, root) {
  const partes = [host.carrier ? host.carrier.path : null, host.config ? host.config.path : null, ...host.integration].filter(Boolean);
  const alvos = partes.length > 0 ? partes : ['AGENTS.md'];
  return { instalado: alvos.every((rel) => fs.existsSync(path.join(root, rel))), onde: partes.join(', ') || 'AGENTS.md' };
}

function listarHostsInstalados(root) {
  for (const host of resolveHosts(root).hosts) {
    const { instalado, onde } = presencaDo(host, root);
    console.log(`${instalado ? '✓' : '·'} ${host.nome} (${host.id}) — ${onde}${instalado ? '' : ' — não instalado (init --hosts)'}`);
  }
}

/**
 * Presença de cada ferramenta do doctor. Os probes rodam EM PARALELO (tempo = o mais lento, não a
 * soma — eram ~5 s em série) e só o resultado PRESENTE tem validade de 1 h em
 * `quality/.state/doctor.cache.json`, chaveada pelo PATH: ausente é remedido a cada rodada
 * (instalar aparece logo) e presente só é reaproveitado se o executável segue no PATH
 * (desinstalar aparece logo). `--sem-cache` mede tudo de novo.
 */
async function medirFerramentas(root) {
  const cache = await import('../quality/lib/cache.mjs');
  const { which } = await import('../quality/lib/tools.mjs');
  // Cache no ESTADO do host; num destino que não é host (sem quality/lib), na config do usuário — o doctor
  // não pode criar quality/ num diretório alheio só para guardar o próprio cache.
  const dir = process.env.QUALITY_STATE_DIR || (ehHostDoHarness(root) ? path.join(root, 'quality', '.state') : configDoUsuario());
  const sig = `path:${cache.hashDe(process.env.PATH ?? '')}`;
  const guardadas = flags.includes('--sem-cache') ? {} : cache.vigentes(cache.loadCache('doctor.cache.json', sig, dir), DOCTOR_TTL_MS);
  const faltam = DOCTOR_TOOLS.filter((t) => guardadas[t] == null || !which(t));
  const medidos = await Promise.all(faltam.map(sondar));
  const resultado = { ...guardadas };
  faltam.forEach((t, i) => { resultado[t] = { ok: medidos[i] }; });
  const presentes = Object.fromEntries(Object.entries(resultado).filter(([, v]) => v.ok));
  cache.saveCache('doctor.cache.json', sig, cache.carimbar(presentes), dir);
  return resultado;
}

/** Recursos da máquina para o doctor: capacidade medida (+ regravada em --recalcular-recursos),
 *  política do hospedeiro e orçamento efetivo com a origem de cada número. */
function recursosDo(root, { recalcular = false } = {}) {
  let politica = {};
  try { politica = JSON.parse(fs.readFileSync(path.join(root, 'quality', 'config', 'resources.json'), 'utf8')); } catch { /* política padrão do pacote */ }
  const capacidade = sondarCapacidade();
  let local = lerRecursosLocais(process.env);
  if (local && recalcular) gravarRecursosLocais(process.env, { capacidade, modo: local.modo ?? 'padrao' }, { forcar: true });
  if (!local) gravarRecursosLocais(process.env, { capacidade, modo: 'padrao' });
  local = lerRecursosLocais(process.env);
  const resolvido = resolverLimites({ local, politica, capacidade });
  return { local, politica, limites: { ...resolvido, capacidade } };
}

function secaoRecursos(root) {
  const { local, politica, limites } = recursosDo(root, { recalcular: flags.includes('--recalcular-recursos') });
  const resumo = resumoRecursos({ limites, politica });
  const escopo = scopeAvailable(loadLimits({})) ? 'disponível (teto duro por run)' : 'indisponível (modo orientável: heap, workers e vigia)';
  console.log(`✓ recursos: ${resumo.linhaMaquina}`);
  console.log(`  ${resumo.linhaOrcamento}`);
  console.log(`  escopo cgroup: ${escopo}`);
  console.log(`  ${resumo.linhaOrigem}`);
  console.log(`  arquivo local: ${arquivoRecursos(process.env)} (modo ${local?.modo ?? 'padrao'}; recalcular: doctor --recalcular-recursos)`);
}

/** Versão do host: manifesto (o que semeou) × núcleo em execução ×, com --registro, a publicada no npm.
 *  Aviso acionável — nunca silêncio: host sem manifesto, mais velho ou mais novo que o pacote, cada um
 *  com o comando que resolve. */
async function secaoVersao(root) {
  const { diagnosticoDeVersao, versaoDoHost, versaoDoNucleo, versaoPublicada, versaoPublicadaEmCache } = await import(path.join(PKG, 'quality', 'lib', 'versao.mjs'));
  // --registro força a rede e renova o cache (1 h); o doctor comum só LÊ o cache — offline e instantâneo.
  const publicada = flags.includes('--registro') ? await versaoPublicada(undefined, { forcar: true }) : versaoPublicadaEmCache();
  const { linhas } = diagnosticoDeVersao({ ehHost: ehHostDoHarness(root), ehRepoDoHarness: root === path.resolve(PKG) && PKG_EH_O_HARNESS(PKG), host: versaoDoHost(root), nucleo: versaoDoNucleo(PKG), publicada });
  for (const linha of linhas) console.log(linha);
}

/** Dívida de CONFIGURAÇÃO (como o biome): código gerado fora do generatedGlobs e campos poka-yoke
 *  que deixam gates ignorados — cada linha diz o campo exato que liga o que está desligado. */
function secaoDebitoDeConfig(root) {
  const perfil = loadProfile({ root, env: process.env }).profile;
  for (const s of sugestoesDeEscopo(root, perfil)) {
    console.log(`· escopo: ${s.arquivo} declara ser AUTO-GENERADO e está fora do generatedGlobs — dívida de build não é sua; sugestão: "${s.glob}" (quality/profile/<nome>.json)`);
  }
  for (const s of sugestoesDePokayoke(perfil)) {
    console.log(`· pokayoke: ${s.gates} ignorado — declare ${s.campo} no perfil (${s.acao})`);
  }
}

async function doctor(dest) {
  const root = path.resolve(dest ?? process.cwd());
  const nodeCheck = nodeVersionOk();
  console.log(`${nodeCheck === true ? '✓' : '✗'} node ${process.versions.node}${nodeCheck === true ? '' : ` — ${nodeCheck} (núcleo exige >= 22)`}`);
  const ferramentas = await medirFerramentas(root);
  for (const tool of DOCTOR_TOOLS) {
    const ok = ferramentas[tool].ok;
    console.log(`${ok ? '✓' : '·'} ${tool}${ok ? '' : ' — ausente (recursos relacionados ficam desligados)'}`);
  }
  secaoRecursos(root);
  const biome = path.join(root, 'quality', 'tools', 'node_modules', '.bin', 'biome');
  console.log(`${fs.existsSync(biome) ? '✓' : '·'} biome (quality/tools: npm ci para ligar o lint do autofix)`);
  const perfil = path.join(root, 'quality', 'profile');
  if (fs.existsSync(perfil)) {
    const perfis = fs.readdirSync(perfil).filter((f) => f.endsWith('.json'));
    console.log(`✓ perfil: ${perfis.join(', ') || 'nenhum (defaults genéricos do núcleo)'}`);
  } else {
    console.log('· perfil: sem quality/profile/ no hospedeiro (defaults genéricos do núcleo)');
  }
  await secaoVersao(root);
  secaoDebitoDeConfig(root);
  console.log('hosts instalados:');
  listarHostsInstalados(root);
  if (nodeCheck !== true) process.exit(1);
}

/** `init <destino> [--nome X] [--hosts a,b,all]`: repassa o resto da linha ao harness-init do pacote. */
function comandoInit(resto, dest) {
  if (!dest) return erroDeUso('init precisa do destino: chiros-swe-loop-harness init <destino> [--nome X] [--hosts a,b,all]', AJUDA);
  const r = spawnSync(process.execPath, [path.join(PKG, 'scripts', 'harness-init.mjs'), ...resto], { stdio: 'inherit' });
  return r.status ?? 1;
}

/** `sync [destino]`: põe em dia as projeções DO HOSPEDEIRO (default: cwd) — o espelho .clinerules e o índice de skills nos carriers. */
function comandoSync(dest) {
  const alvo = path.resolve(dest ?? process.cwd());
  const agentes = path.join(alvo, 'quality', 'agents');
  if (!fs.existsSync(path.join(agentes, 'sync-clinerules.mjs'))) return erroDeUso(`sem ${path.join(agentes, 'sync-clinerules.mjs')} — rode dentro do hospedeiro (ou: chiros-swe-loop-harness init <destino>)`, AJUDA);
  for (const nome of SYNC_DO_HOSPEDEIRO) {
    const r = spawnSync(process.execPath, [path.join(agentes, nome)], { cwd: alvo, stdio: 'inherit' });
    if (r.status !== 0) return r.status ?? 1;
  }
  return EXIT.OK;
}

/** `hosts [destino] [--json]`: hosts suportados e paths resolvidos (com overrides). */
function comandoHosts(dest, asJson) {
  const alvo = path.resolve(dest ?? process.cwd());
  const resolved = resolveHosts(alvo).hosts;
  if (asJson) { console.log(JSON.stringify(resolved, null, 2)); return EXIT.OK; }
  for (const host of resolved) {
    const { instalado, onde } = presencaDo(host, alvo);
    console.log(`${instalado ? '✓' : '·'} ${host.id} — ${host.nome}: ${onde}${instalado ? ' [instalado]' : ''}`);
  }
  return EXIT.OK;
}

/** O destino é um hospedeiro do harness: tem o núcleo (quality/lib). Só `quality/` não basta — o próprio
 *  doctor já chegou a criar quality/.state num diretório qualquer e o transformava em "host". */
const ehHostDoHarness = (dir) => fs.existsSync(path.join(dir, 'quality', 'lib'));

/** Config do usuário (~/.config/chiros-swe-loop-harness, ou XDG_CONFIG_HOME): estado que não pertence a um repo. */
const configDoUsuario = () => {
  const dir = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const alvo = path.join(dir, 'chiros-swe-loop-harness');
  fs.mkdirSync(alvo, { recursive: true });
  return alvo;
};

/** A raiz onde o bin está é o PRÓPRIO pacote do harness (npm install / checkout do repo), não um host. */
const PKG_EH_O_HARNESS = (dir) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'chiros-swe-loop-harness'; } catch { return false; }
};

/** `tools [destino] [--install] [--json]`: plano dinâmico das ferramentas que os gates
 *  precisam — perfil do DESTINO (stacks) + gatilhos de arquivo no tree + registro
 *  quality/config/ferramentas.json. Sem --install: só o plano. Com --install: instala só as
 *  faltantes e devolve o veredito da instalação (o nível rápido roda só como informação). */
async function comandoTools(dest, flags) {
  const alvo = path.resolve(dest ?? process.cwd());
  const mods = await importarToolsDinamicas();
  if (!ehHostDoHarness(alvo)) {
    console.log(`✖ ${alvo} não é um hospedeiro do harness (sem quality/lib) — rode dentro do destino ou após chiros-swe-loop-harness init.`);
    return EXIT.USO;
  }
  const plano = mods.planoDe(alvo);
  if (plano.erro) {
    if (flags.includes('--json')) console.log(JSON.stringify({ erro: plano.erro }));
    else console.log(`✖ não auditado: ${plano.erro}`);
    return EXIT.FALHA;
  }
  const resultados = flags.includes('--install') ? mods.instalarFaltantes(alvo, plano) : [];
  if (flags.includes('--install')) mods.registrarEstado(alvo, { plano: plano.ferramentas, resultados });
  if (flags.includes('--json')) {
    console.log(JSON.stringify({ destino: alvo, ferramentas: plano.ferramentas, faltantes: plano.faltantes, resultados }, null, 2));
    return resumoExit(plano, resultados);
  }
  for (const f of plano.ferramentas) console.log(linhaDaFerramenta(f));
  for (const f of plano.faltantes) console.log(linhaDaFaltante(f));
  if (plano.faltantes.length === 0) console.log('✓ ferramentas em dia: nada a instalar.');
  for (const r of resultados) console.log(linhaDoResultado(r));
  return resumoExit(plano, resultados);
}

function linhaDaFerramenta(f) {
  const icone = f.presente ? '✓' : '·';
  const versao = f.versao ? ` ${f.versao}` : '';
  const minimo = f.minVersion ? ` (mín ${f.minVersion})` : '';
  const motivo = f.motivo === 'stack do perfil' ? 'stack' : 'gatilho';
  const abaixo = !f.presente && f.caminho && f.minVersion ? ` — abaixo do mínimo ou versão não conferida` : '';
  return `${icone} [${f.id}] ${f.bin}${versao}${minimo} — gates: ${f.gates.join(', ') || '—'} [${motivo}]${abaixo}`;
}

function linhaDaFaltante(f) {
  const fonte = f.instalador;
  const como = !fonte ? 'sem instalador para este destino' : f.manual ? `manual: ${fonte.instrucao}` : f.comando;
  return `  · [${f.id}] ${f.bin} — ${como} (${f.escopo}) — gates: ${f.gates.join(', ') || '—'}`;
}

function linhaDoResultado(r) {
  const icone = r.status === 'instalado' ? '✓' : r.status === 'manual' ? '·' : '✖';
  const via = r.gerenciador ? ` via ${r.gerenciador}` : '';
  const detalhe = r.instrucao ? ` — ${r.instrucao}` : r.versao ? ` ${r.versao}` : '';
  return `${icone} [${r.id}] ${r.status}${via}${detalhe}`;
}

/** Exit honesto: 0 só quando, ao fim do comando, toda ferramenta derivada está presente — sem
 *  --install é o plano; com --install é o resultado (manual e falha continuam faltando no host). */
function resumoExit(plano, resultados) {
  const pendentes = resultados.length ? resultados.filter((r) => r.status !== 'instalado') : plano.faltantes;
  return pendentes.length ? EXIT.FALHA : EXIT.OK;
}

function importarToolsDinamicas() {
  // import dinâmico: o pacote publicado traz quality/lib — o checkout de desenvolvimento também.
  return import(path.join(PKG, 'quality', 'lib', 'tools-dinamicas.mjs'));
}

/** `doctor [destino]`: assíncrono; espera terminar, e o erro vira exit 1 com a mensagem. */
async function comandoDoctor(dest) {
  try {
    return await doctor(dest);
  } catch (err) {
    console.error(`chiros-swe-loop-harness doctor: ${err.message}`);
    return EXIT.FALHA;
  }
}

/** Um comando por entrada: o que executa, e as flags que aceita (sem valor / com valor). O help e a validação saem daqui. */
const COMANDOS = {
  init: { rodar: (resto, dest) => comandoInit(resto, dest), semValor: [], comValor: ['--nome', '--hosts'] },
  sync: { rodar: (resto, dest) => comandoSync(dest), semValor: [], comValor: [] },
  doctor: { rodar: (resto, dest) => comandoDoctor(dest), semValor: ['--sem-cache', '--recalcular-recursos', '--registro'], comValor: [] },
  hosts: { rodar: (resto, dest) => comandoHosts(dest, flags.includes('--json')), semValor: ['--json'], comValor: [] },
  tools: { rodar: (resto, dest) => comandoTools(dest, flags), semValor: ['--install', '--json'], comValor: [] },
};

async function main() {
  if (flags.includes('--version') || flags.includes('-v')) {
    // No pacote npm o package.json da raiz é do harness; num hospedeiro semeado é o do PROJETO —
    // aí a versão é a do harness que semeou (quality/semeadura.json), nunca a do projeto do dono.
    const { PACOTE, versaoDoNucleo } = await import(path.join(PKG, 'quality', 'lib', 'versao.mjs'));
    const nucleo = versaoDoNucleo(PKG);
    console.log(PKG_EH_O_HARNESS(PKG) ? `${PACOTE} ${nucleo}` : `chiros-swe-loop-harness ${nucleo}`);
    return EXIT.OK;
  }

  // Sem argumentos é o help (como `git`); flag desconhecida sem comando é erro de uso.
  if (pediuAjuda(argv) || argv.length === 0) { process.stdout.write(AJUDA); return EXIT.OK; }
  const comando = temChave(COMANDOS, cmd) ? COMANDOS[cmd] : null;
  // O primeiro posicional é o comando; o resto da linha (antes e depois dele) é o que ele recebe.
  const idx = argv.indexOf(cmd);
  const resto = [...argv.slice(0, idx), ...argv.slice(idx + 1)];
  // init, sync, doctor e hosts aceitam UM posicional (o destino); o nome do comando já saiu da linha.
  const sobra = posicionais(resto, comando ? comando.comValor : []);
  const motivo = comando
    ? primeiroMotivo([
        ...problemasComuns(resto, { aceitas: comando.semValor, comValor: comando.comValor }).slice(0, 2),
        [sobra.length > 1, `argumento inesperado: ${sobra[1]}`],
      ])
    : cmd
      ? `comando desconhecido: ${cmd}. Disponíveis: ${Object.keys(COMANDOS).join(', ')}`
      : `flag desconhecida: ${flags[0]} — informe um comando: ${Object.keys(COMANDOS).join(', ')}`;
  if (motivo) return erroDeUso(motivo, AJUDA);
  return comando.rodar(resto, sobra[0]);
}

rodarCli(main);
