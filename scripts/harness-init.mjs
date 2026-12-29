#!/usr/bin/env node
// Instalador do harness (R4) — semeia o NÚCLEO num repo hospedeiro novo:
//   node scripts/harness-init.mjs <destino> [--nome <projeto>]
// Copia: quality/ (motor de gates, packs, perfil; SEM self-tests — ficam no repo — SEM .state/reports/baseline e SEM configs
// de produto), hooks e settings dos hosts (.claude + pontes), rules e agents do núcleo, docs/harness,
// os CLIs de apoio (harness-init, test-map, prova-dados, saude, scripts/tracker, scripts/dev) e
// .gitignore, e gera o perfil stub do projeto (quality/profile/<nome>.json) + overlay stub
// (.claude/PROJETO.md). NÃO copia skills de domínio (o overlay é do host) nem conteúdo interno do
// repo (quality/examples, docs/assets, README). Ao final roda o sync-clinerules do destino e imprime
// os próximos passos.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOSTS, DEFAULT_HOSTS, parseHosts, carrierFor, resolveHosts, CARRIER_MARKER } from '../quality/lib/hosts.mjs';
import { lerSkillsComMatriz } from '../quality/lib/skills-index.mjs';
import { instalarConfig } from '../quality/lib/opencode-config.mjs';
import { mesclarGitignore } from '../quality/lib/gitignore.mjs';
import { instalarSettingsClaude } from '../quality/lib/claude-settings.mjs';
import { removerMaterialLegado } from '../quality/lib/material-legado.mjs';
import { lerRecursosLocais, gravarRecursosLocais, sondarCapacidade, derivarOrcamento } from '../quality/lib/recursos.mjs';
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, lerPosicionais } from '../quality/lib/cli.mjs';

const AJUDA = textoAjuda({
  programa: 'node scripts/harness-init.mjs',
  usos: '<destino> [--nome <projeto>] [--hosts <a,b,all>]',
  descricao: `Instalador do harness: semeia o NÚCLEO num repo hospedeiro novo — quality/ (motor de gates, packs e perfil; os self-tests ficam no repo),\nhooks e settings dos hosts escolhidos (--hosts), rules e agents, docs/harness e o perfil stub do projeto. Ao final roda o\nsync-clinerules do destino e imprime os próximos passos.\nhosts: ${HOSTS.map((h) => h.id).join(', ')} — default: ${DEFAULT_HOSTS.join(',')}`,
  opcoes: [
    ['--nome <projeto>', 'nome do hospedeiro (vira quality/profile/<nome>.json); padrão: o nome do diretório'],
    ['--hosts <a,b,all>', 'para quais hosts gerar os carriers'],
    ['--locale <en|pt-BR|es>', 'idioma das saídas e dos prompts; padrão: o idioma do ambiente (LANG), senão en'],
    ['--merge-em-main', 'OPT-IN: o agente pode fazer merge em main (gitflow.mergeEmMain no perfil); padrão: desligado (main recebe via esteira/dono)'],
    ['--reset-perfil', 'OPT-IN: sobrescreve quality/profile/<nome>.json existente com o stub; padrão: preserva o perfil do dono e mescla só locale/mergeEmMain da invocação'],
  ],
  codigos: [
    ['0', 'instalado'],
    ['1', 'a instalação falhou (a saída diz o que faltou)'],
    ['2', 'pedido inválido: destino ausente, flag ou host desconhecido'],
  ],
});

// Antes de qualquer efeito (o destino é criado logo abaixo): --help e o erro de uso.
const argv = process.argv.slice(2);
if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
const { motivo, dados: [dest] } = lerPosicionais(argv, { obrigatorios: ['<destino>'], aceitas: ['--nome', '--hosts', '--merge-em-main', '--locale', '--reset-perfil'], comValor: ['--nome', '--hosts', '--locale'] });
const mergeEmMain = argv.includes('--merge-em-main');
const resetPerfil = argv.includes('--reset-perfil');
const pega = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
const IDIOMAS = ['en', 'pt-BR', 'es'];
const localeBruto = pega('--locale');
// Idioma efetivo: flag > idioma do AMBIENTE do dono (LC_ALL/LC_MESSAGES/LANG) — um host novo numa
// máquina pt-BR nasce pt-BR (o job-scout do dono nasceu en; feedback 2026-12-21). Re-init sem flag
// nunca reseta o locale do perfil existente (ver mescla abaixo).
const localeDoAmbiente = () => {
  const l = String(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '').toLowerCase();
  if (l.startsWith('pt')) return 'pt-BR';
  if (l.startsWith('es')) return 'es';
  return 'en';
};
const locale = localeBruto ? String(localeBruto).trim() : localeDoAmbiente();
const localeProblema = IDIOMAS.includes(locale) ? null : `--locale inválido: ${JSON.stringify(localeBruto)} — use en, pt-BR ou es`;
const hostParsed = parseHosts(pega('--hosts') ?? '');
const problema = motivo || (hostParsed.erros.length ? hostParsed.erros.join('; ') : null) || localeProblema;
if (problema) usoInvalido(problema, AJUDA);
// O nome vira NOME DE ARQUIVO (quality/profile/<nome>.json): sanitiza para nunca atravessar o
// destino — sem isso, --nome '../../x' gravava fora do hospedeiro (achado do code review).
// Sem --nome, o re-init REUSA o nome do perfil existente quando há exatamente um (o default
// basename criaria um SEGUNDO perfil e o discovery cairia nos defaults, silenciosamente).
const sanitizaNome = (bruto) => String(bruto).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60);
let nome = pega('--nome') ? sanitizaNome(pega('--nome')) : '';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DST = path.resolve(dest);
fs.mkdirSync(DST, { recursive: true });
if (!nome) {
  const dirPerfis = path.join(DST, 'quality', 'profile');
  const perfis = fs.existsSync(dirPerfis) ? fs.readdirSync(dirPerfis).filter((f) => f.endsWith('.json')) : [];
  if (perfis.length === 1) nome = sanitizaNome(perfis[0].replace(/\.json$/, ''));
  else if (perfis.length > 1) usoInvalido(`--nome exigido: quality/profile/ tem ${perfis.length} perfis (${perfis.map((p) => p.replace(/\.json$/, '')).join(', ')}) — indique qual perfil este init atualiza`, AJUDA);
  else nome = sanitizaNome(path.basename(DST));
}
// Hosts RESOLVIDOS contra o destino: um quality/hosts.json pré-existente no hospedeiro
// (re-init) sobrescreve paths de estruturas proprietárias sem tocar o núcleo.
const RESOLVIDO = resolveHosts(DST);
const RESOLVED = RESOLVIDO.hosts;
// hosts.json é dado do repo: override inválido ou com caminho fora do destino é REJEITADO (os defaults
// do núcleo valem para ele) e o init termina PARCIAL — nunca grava fora de DST por causa dele.
for (const erro of RESOLVIDO.erros) {
  console.error(`✗ quality/hosts.json: ${erro}`);
  process.exitCode = 1;
}
console.log(`hosts: ${hostParsed.ids.join(', ')}`);

// Base SEMPRE (núcleo host-agnóstico + conteúdo: regras/agents são material de leitura em qualquer host).
// `.claude/hooks` entra na base porque as pontes do Cline e do OpenCode chamam os mesmos scripts do Claude
// Code (regras-de-dominio e sync-spec-jira na esteira de edição, lembrar-documentacao no Stop): sem ele, um
// hospedeiro `--hosts opencode` ficava sem metade da esteira.
// As duas listas são lidas COMO TEXTO pelo gate do pacote (quality/test/package.test.mjs): mantenha o
// formato `const X = [ 'a', 'b' ];` com strings entre aspas simples.
const BASE_DIRS = [
  'quality/lib', 'quality/hooks', 'quality/agents', 'quality/delivery', 'quality/packs',
  'quality/version', 'quality/tools', 'quality/config',
  'scripts/tracker', 'scripts/dev',
  '.claude/rules', '.claude/agents', '.claude/skills', '.claude/hooks', 'docs/harness',
];
const BASE_FILES = [
  'quality/run.mjs', 'quality/loop.mjs', 'quality/baseline.mjs',
  'quality/messages.en.json', 'quality/messages.pt-BR.json', 'quality/messages.es.json',
  'quality/tools/biome.json', 'quality/tools/package.json', 'quality/tools/package-lock.json',
  'scripts/harness-init.mjs', 'scripts/test-map.mjs', 'scripts/prova-dados.mjs',
  'scripts/pokayoke-precision.mjs',
  'docs/pokayoke-gates.md', 'docs/fmea-frontend.md', 'docs/fmea-backend-servidor.md',
  'bin/chiros-swe-loop-harness.mjs',
  'AGENTS.md',
];
// Exclusões da base (lidas como TEXTO pelo gate do pacote): assets do próprio repo, não-material de hospedeiro.
const BASE_EXCLUDES = [
  'docs/harness/diagramas',
  // Self-tests do próprio harness ficam no REPOSITÓRIO (CI/runner do publish): o hospedeiro
  // recebe o motor de gates + as validações do SISTEMA dele (runners por stack + perfil).
  'quality/test',
  'quality/integration',
  '.claude/hooks/test',
  'scripts/tracker/test-funcional.mjs',
  'scripts/tracker/test-integracao.mjs',
];
// `.gitignore` NÃO entra aqui: o do destino é do projeto. Mais abaixo ele recebe só o que o harness gera.
// Integrações POR HOST ficam no registro (quality/lib/hosts.mjs) e podem ser sobrescritas
// pelo hospedeiro em quality/hosts.json (resolveHosts).

// Dependências instaladas num checkout de desenvolvimento (ex.: quality/tools/node_modules, o Biome de
// 170 MB) nunca vão para o hospedeiro: o pacote do npm não as traz, e o init não pode depender de onde
// roda. O filtro nega o diretório e, com ele, tudo abaixo dele. Assets de README do próprio harness
// (docs/harness/diagramas — referenciados pelos READMEs publicados) também ficam fora do hospedeiro.
const semDependencias = (origem) => {
  if (path.basename(origem) === 'node_modules') return false;
  const rel = origem.split(path.sep).join('/');
  return !BASE_EXCLUDES.some((ex) => rel.includes(ex));
};
// Manifesto do que ESTE init gravou (quality/semeadura.json, no destino): o motor isenta exatamente
// esses arquivos como "material do harness" — nunca por lista de diretório no núcleo, porque o
// hospedeiro mistura o dele com o nosso (ex.: hooks próprios em .claude/hooks/). O filtro de cópia
// vê cada arquivo de BASE_DIRS e das integrações; BASE_FILES, carriers e configs registram à mão.
const SEMEADOS = new Set();
const registrar = (rel) => SEMEADOS.add(String(rel).split(path.sep).join('/'));
const semDependenciasRegistrando = (origem) => {
  if (!semDependencias(origem)) return false;
  try { if (fs.statSync(origem).isFile()) registrar(path.relative(SRC, origem)); } catch { /* alvo some no meio: cpSync trata */ }
  return true;
};
let copiados = 0;
const DIRETORIOS_SEMEADOS = [];
for (const rel of BASE_DIRS) {
  const from = path.join(SRC, rel);
  if (fs.existsSync(from)) {
    DIRETORIOS_SEMEADOS.push(rel); fs.cpSync(from, path.join(DST, rel), { recursive: true, filter: semDependenciasRegistrando }); copiados += 1; }
  else { console.error(`✗ arquivo do núcleo ausente na fonte: ${rel}`); process.exitCode = 1; }
}
for (const rel of BASE_FILES) {
  const from = path.join(SRC, rel);
  if (fs.existsSync(from)) { fs.cpSync(from, path.join(DST, rel)); registrar(rel); copiados += 1; }
  else { console.error(`✗ arquivo do núcleo ausente na fonte: ${rel}`); process.exitCode = 1; }
}

// Material do seed ANTIGO que o núcleo não semeia mais (BASE_EXCLUDES): a atualização atualiza o
// quality/lib e deixa os self-tests VELHOS para trás — que então reprovam contra o núcleo novo (o
// dono viu 83 falhas de FLUXO_AUTOFIX no primeiro --relatorio pós-update da v1.2.0). O re-init remove
// exatamente os arquivos que existem na FONTE sob os caminhos excluídos (arquivo próprio do dono no
// mesmo diretório fica). Rodando do PACOTE npm (npx), a fonte desses caminhos não existe (negada em
// `files`) e a lista vem do manifesto publicado — a lógica vive em quality/lib/material-legado.mjs.

// Conteúdo que SAIU do núcleo e vivia em instalações antigas: removido no re-init (cruft não acumula).
const OBSOLETOS_BASE = ['scripts/dev/gerar-png-debito.mjs', 'docs/harness/diagramas'];
for (const rel of OBSOLETOS_BASE) {
  const alvo = path.join(DST, rel);
  fs.rmSync(alvo, { recursive: true, force: true });
  const pasta = path.dirname(alvo);
  if (fs.existsSync(pasta) && fs.readdirSync(pasta).length === 0) fs.rmdirSync(pasta);
}

// O `.gitignore` do destino é do projeto: o harness só ACRESCENTA, num bloco marcado, o que ele
// gera — ou dá a linha de base quando ainda não há arquivo. Substituir o arquivo (comportamento
// antigo) apagava regras de sigilo do projeto e impunha a política de IDE de outro repositório.
const GITIGNORE_DO_DESTINO = path.join(DST, '.gitignore');
const gitignoreAtual = fs.existsSync(GITIGNORE_DO_DESTINO) ? fs.readFileSync(GITIGNORE_DO_DESTINO, 'utf8') : null;
const gitignoreMesclado = mesclarGitignore(gitignoreAtual, fs.readFileSync(path.join(SRC, 'quality', 'config', 'gitignore.txt'), 'utf8'));
if (gitignoreMesclado !== gitignoreAtual) {
  fs.writeFileSync(GITIGNORE_DO_DESTINO, gitignoreMesclado);
  console.log(gitignoreAtual == null
    ? '✓ .gitignore criado com a linha de base do harness'
    : '✓ .gitignore do projeto preservado — regras do harness mescladas no bloco marcado');
}

// O índice das skills do destino lido UMA vez (com `--hosts all` são 10 carriers lendo os mesmos arquivos) —
// já com a curadoria da matriz do doc 11 aplicada.
const skillsDoDestino = lerSkillsComMatriz(DST);
let settingsParaMesclar = false;
for (const id of hostParsed.ids) {
  const host = RESOLVED.find((h) => h.id === id);
  for (const rel of host.integration) {
    // settings.json do Claude Code NUNCA é cópia pura: é o arquivo do hospedeiro (permissões, hooks e
    // env próprios) — o harness mescla as entradas dele depois que todo o material já foi copiado.
    if (rel === '.claude/settings.json') { settingsParaMesclar = true; continue; }
    const from = path.join(SRC, rel);
    const to = path.join(DST, rel);
    if (rel.endsWith('/')) {
      // Mesmo filtro da base: a integração `.claude/hooks/` não pode levar os self-tests do hook.
      if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true, filter: semDependenciasRegistrando });
      else { console.error(`✗ integração ausente no núcleo: ${rel}`); process.exitCode = 1; }
    } else if (fs.existsSync(from)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.cpSync(from, to);
      registrar(rel);
    } else {
      console.error(`✗ integração ausente no núcleo: ${rel}`);
      process.exitCode = 1;
    }
  }
  // Integração que saiu do núcleo (host.obsoletos): arquivo de instalação anterior que hoje quebraria o host.
  for (const rel of host.obsoletos ?? []) {
    const alvo = path.join(DST, rel);
    fs.rmSync(alvo, { force: true });
    const pasta = path.dirname(alvo);
    if (fs.existsSync(pasta) && fs.readdirSync(pasta).length === 0) fs.rmdirSync(pasta);
  }
  // O carrier fecha com o índice gerado das skills do DESTINO (as do núcleo mais as de domínio que o
  // hospedeiro já tenha): host sem loader nativo só abre a skill que sabe que existe.
  const carrier = carrierFor(host, nome, skillsDoDestino);
  if (carrier) {
    const alvo = path.join(DST, carrier.relPath);
    const atual = fs.existsSync(alvo) ? fs.readFileSync(alvo, 'utf8') : null;
    // Só regrava o que o harness gerou: arquivo alheio no mesmo caminho (ou editado fora do formato) fica intocado.
    if (atual !== null && !atual.includes(CARRIER_MARKER)) {
      console.error(`✗ carrier ${carrier.relPath} já existe e não foi gerado pelo harness — preservado (remova-o ou restaure a linha "${CARRIER_MARKER}" para o init atualizá-lo)`);
      process.exitCode = 1;
    } else {
      fs.mkdirSync(path.join(DST, carrier.dir), { recursive: true });
      fs.writeFileSync(alvo, carrier.content);
      registrar(carrier.relPath);
    }
  }
  // Config gerada do host (ex.: .opencode/opencode.jsonc): criada ou posta em dia; arquivo alheio fica intocado.
  if (host.config) {
    const cfg = instalarConfig(DST, host.config.path);
    const rel = path.relative(DST, cfg.caminho).split(path.sep).join('/');
    const frase = {
      criada: 'criada — regras de .claude/rules no contexto; leitura de .env e subagente negadas',
      'em-dia': 'em dia',
      atualizada: 'atualizada — regras do harness completadas, chaves suas preservadas',
      preservada: `${cfg.motivo} — preservado. Acrescente à mão: "instructions": [".claude/rules/*.md"] e as "permissions" de docs/harness/11-agentes-e-skills.md`,
    }[cfg.acao];
    console.log(`${cfg.acao === 'preservada' ? '·' : '✓'} config do ${id}: ${rel} ${frase}`);
    registrar(rel);
  }
  console.log(`✓ host ${host.nome} (${id}) — ${host.nota}`);
}

// Configs que eram do perfil legado do Exemplo SaaS: um host novo começa SEM elas (o perfil manda).
for (const legado of ['layers.json', 'risk-matrix.json', 'plan-baseline-routes.json', 'plan-gated-routes.json']) {
  fs.rmSync(path.join(DST, 'quality', 'config', legado), { force: true });
}

// A capacidade da máquina é avaliada NA INSTALAÇÃO e gravada no arquivo local do dono
// (~/.config/chiros-swe-loop-harness/recursos.json): o orçamento dos gates nasce daqui. Arquivo existente
// é preservado — a escolha do dono sobrevive a re-init e upgrade; `chiros-swe-loop-harness doctor
// --recalcular-recursos` mede de novo por pedido dele.
const local = lerRecursosLocais(process.env);
if (local) {
  console.log(`✓ recursos da máquina: arquivo local existente preservado (modo ${local.modo ?? 'padrao'})`);
} else {
  const capacidade = sondarCapacidade();
  gravarRecursosLocais(process.env, { capacidade, modo: 'padrao' });
  const orcamento = derivarOrcamento(capacidade);
  console.log(`✓ recursos da máquina medidos e gravados: ${capacidade.ramTotalMB} MB de RAM (${capacidade.ramLivreMB} MB livres), ${capacidade.cpus} CPUs`);
  console.log(`  → orçamento dos gates (modo padrao): teto ${orcamento.memoriaMaxMB} MB, CPU ${orcamento.cpuQuotaPercent}%, ${orcamento.grupos} grupos em paralelo, heap ${orcamento.nodeHeapMB} MB`);
}

// Perfil stub do projeto + overlay stub. O gitflow é SEMPRE explícito no stub: o opt-in
// merge-em-main (pergunta do onboarding inicial) fica visível e editável pelo dono.
const perfil = {
  schemaVersion: 1,
  name: nome,
  locale,
  packs: ['pii-br'],
  gitflow: { mergeEmMain },
  prompt: { overlay: '.claude/PROJETO.md', domainSkills: [], domainRules: [] },
  tracker: { provider: 'none' },
};
fs.mkdirSync(path.join(DST, 'quality', 'profile'), { recursive: true });
const perfilAlvo = path.join(DST, 'quality', 'profile', `${nome}.json`);
if (fs.existsSync(perfilAlvo) && !resetPerfil) {
  // Re-init: o perfil é do DONO (pushMain, packs, tracker, camadas…). Preserva tudo e mescla
  // só o que a invocação decide (locale e mergeEmMain da flag). JSON inválido NÃO é lavado
  // silenciosamente: exige --reset-perfil para sobrescrever de propósito.
  let existente = null;
  try { existente = JSON.parse(fs.readFileSync(perfilAlvo, 'utf8')); } catch { existente = null; }
  if (existente == null || typeof existente !== 'object') {
    console.error(`✗ perfil existente é JSON inválido: ${perfilAlvo} — decida: --reset-perfil sobrescreve de propósito, ou conserte o arquivo à mão`);
    process.exitCode = 1;
  } else {
    existente.schemaVersion = existente.schemaVersion ?? 1;
    existente.name = existente.name ?? nome;
    // Só mescla o que a invocação DECLAROU: re-init sem --locale não pode resetar o idioma
    // escolhido pelo dono para o default en (review iter-2 — mudança silenciosa de comportamento).
    if (localeBruto != null) existente.locale = locale;
    existente.gitflow = { ...(existente.gitflow ?? {}), mergeEmMain };
    fs.writeFileSync(perfilAlvo, `${JSON.stringify(existente, null, 2)}\n`);
    const mesclado = [`gitflow.mergeEmMain=${mergeEmMain}${localeBruto != null ? `, locale=${locale}` : ' (locale do dono preservado)'}`];
    console.log(`· perfil existente PRESERVADO — mesclado da invocação: ${mesclado.join(', ')} (--reset-perfil sobrescreve de propósito)`);
  }
} else {
  fs.writeFileSync(perfilAlvo, `${JSON.stringify(perfil, null, 2)}\n`);
  if (resetPerfil) console.log('✓ perfil sobrescrito de propósito (--reset-perfil): stub novo gravado');
}
fs.mkdirSync(path.join(DST, '.claude'), { recursive: true });
const overlayAlvo = path.join(DST, '.claude', 'PROJETO.md');
if (!fs.existsSync(overlayAlvo)) fs.writeFileSync(overlayAlvo, `# PROJETO — ${nome}\n\n> Overlay do projeto (fonte viva). Descreva aqui missão, domínios e restrições.\n\n## Missão\n\nTODO\n\n## Restrições\n\nTODO\n`);

// Sync do destino: gera .clinerules/80 (índice) e 85 (overlay), sem drift.
const sync = spawnSync(process.execPath, [path.join(DST, 'quality', 'agents', 'sync-clinerules.mjs')], { cwd: DST, encoding: 'utf8' });

const parcial = process.exitCode === 1;
console.log(`${parcial ? '✗ harness semeado PARCIALMENTE — veja os ✗ acima' : `✓ harness semeado em ${DST}`} (perfil: quality/profile/${nome}.json; ${copiados} itens do núcleo copiados)`);
console.log(`✓ merge em main (opt-in): ${mergeEmMain ? 'LIGADO — o agente pode mesclar trabalho e a família main em main (publicar continua sendo da esteira/do dono)' : 'desligado — o agente não mescla em main; habilite com --merge-em-main no re-init ou gitflow.mergeEmMain no perfil'}`);
console.log('✓ push em main (opt-in trunk sem esteira): desligado — o dono pode autorizar o agente com gitflow.pushMain = true no perfil (force/delete de main seguem proibidos; docs/harness/05)');
console.log(`✓ idioma das saídas e dos prompts aos agentes: ${locale} (en é o default; mude com --locale no re-init ou locale no perfil)`);
console.log(`✓ sync-clinerules: ${sync.status === 0 ? 'em sincronia' : `falhou (exit ${sync.status})`}`);
// Ferramentas dinâmicas: o plano é derivado do perfil+tree do destino. O init NÃO toca o
// package.json do hospedeiro (contrato: quality/test/package.test.mjs) — o comando é
// autocontido, com o bin que o próprio init copiou para o destino.
// settings.json do Claude Code: merge com o do harness — o critério de posse é o manifesto (caminho citado
// na entrada ∈ o que o init gravou), já completo aqui. Arquivo do host ilegível fica intocado (✗).
if (settingsParaMesclar) {
  const fonte = JSON.parse(fs.readFileSync(path.join(SRC, '.claude', 'settings.json'), 'utf8'));
  // Entrada é do harness se cita arquivo do manifesto, OU se cita arquivo que sumiu dentro de um diretório
  // que o init semeia inteiro (entrada velha de versão anterior). Hook do dono que EXISTE em .claude/hooks/ nunca cai nisso.
  const r = instalarSettingsClaude(DST, '.claude/settings.json', fonte, (rel) => SEMEADOS.has(rel)
    || (DIRETORIOS_SEMEADOS.some((d) => rel.startsWith(`${d}/`)) && !fs.existsSync(path.join(DST, rel))));
  if (r.acao === 'preservada') {
    console.error(`✗ .claude/settings.json preservado (${r.motivo}) — acrescente à mão os hooks e as permissões do harness (docs/harness/11-agentes-e-skills.md)`);
    process.exitCode = 1;
  } else {
    console.log(`${r.acao === 'atualizada' ? '✓' : '✓'} settings do Claude Code: ${r.acao}${r.acao === 'atualizada' ? ' — permissões, hooks e chaves suas preservados; entradas do harness repostas em dia' : ''}`);
  }
}

// Limpeza do seed legado: da fonte (repo) ou do manifesto publicado (pacote npm) — sem fonte
// confiável avisa e pula, NUNCA crasha (o init precisa sempre chegar ao semeadura.json).
const legado = removerMaterialLegado(DST, BASE_EXCLUDES, SRC);
if (legado.removidos > 0) console.log(`✓ material do seed antigo removido: ${legado.removidos} arquivo(s) em ${BASE_EXCLUDES.join(', ')} — o núcleo novo não os semeia mais (self-tests ficam no repositório do harness)`);
if (legado.semFonte.length) console.log(`⚠ limpeza do seed legado sem fonte para: ${legado.semFonte.join(', ')} — self-tests velhos podem reprovar contra o núcleo novo; rode o init a partir do repositório-fonte do harness`);

// Manifesto do host: versão do harness que semeou + caminhos gravados. É o que `chiros-swe-loop-harness --version`
// mostra num hospedeiro (o package.json da raiz é do projeto) e o que isenta o material do harness
// dos gates de código (layers.mjs → ehSemeadoPeloHarness). Commit no repo do hospedeiro.
const pkgFonte = fs.existsSync(path.join(SRC, 'package.json')) ? JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8')) : null;
const versaoHarness = pkgFonte && pkgFonte.name === 'chiros-swe-loop-harness' ? pkgFonte.version : 'dev';
fs.writeFileSync(path.join(DST, 'quality', 'semeadura.json'), `${JSON.stringify({
  pacote: 'chiros-swe-loop-harness', versao: versaoHarness, quando: new Date().toISOString(),
  diretorios: DIRETORIOS_SEMEADOS, arquivos: [...SEMEADOS].sort(),
}, null, 2)}\n`);
console.log(`✓ manifesto do host: quality/semeadura.json (${SEMEADOS.size} arquivos do harness, versão ${versaoHarness}) — commit junto com o seed`);

console.log('Próximos passos:');
console.log('  1. cd ' + DST + ' && (git init, se ainda não for um repo)');
console.log('  2. cd quality/tools && npm ci        # Biome para o lint do autofix');
console.log('  3. node bin/chiros-swe-loop-harness.mjs tools   # plano das ferramentas que os gates precisam (perfil+tree → mínimo); acrescente --install para instalar só as faltantes');
console.log('  4. SKILL onboarding-assessment: leitura do repo + entrevista + documentos → gera o PLANO-ADAPTACAO (adaptar o harness ao projeto)');
console.log('  5. Execute o plano aprovado: perfil (camadas, runners, fronteiras), skills de domínio, tracker/gitflow');
console.log('  6. Edite quality/profile/' + nome + '.json e .claude/PROJETO.md conforme o plano; sync + testes');
