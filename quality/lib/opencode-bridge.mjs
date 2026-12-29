// Ponte OpenCode → hooks do núcleo (a contraparte do cline-bridge.mjs). O plugin em .opencode/plugins/ é só o
// ponto de entrada: o loader do OpenCode trata qualquer .js daquela pasta como plugin, então a lógica mora
// aqui, no núcleo host-agnóstico. Mesmo protocolo de hooks do Claude Code e mesmo roteamento por ferramenta
// nos dois formatos (V1 e V2):
//   antes (execute.before)
//     shell            → quality/hooks/pre-bash-dispatch.mjs (evidência antes de commit/push, gitflow, busca)
//     grep, glob       → o mesmo despachante, como Grep/Glob (guarda de busca; só a NEGAÇÃO vira throw — a
//                        dica do modo suave não tem canal aqui e fica para a regra)
//     edit/write/patch → quality/delivery/guarda-backlog.mjs, só quando o caminho é um backlog.json
//   depois (execute.after)
//     edit/write/patch → a esteira inteira do Claude Code (ESTEIRA_POS_EDICAO), uma vez por arquivo criado
//                        ou atualizado (o patch traz vários em `patchText`), com o payload real da edição;
//                        a reprovação (exit 2 + stderr) vai no veredito
//     shell            → quality/hooks/post-search-graphify.mjs (graphify: abre a janela da guarda de busca)
//                        e quality/hooks/post-bash-gitflow.mjs (git: runbook de conflito)
// Negação (exit 2 + stderr ou permissionDecision deny) vira throw: é o erro do execute.before que faz o
// OpenCode recusar a tool. O veredito do pós-edição vai no CONTEÚDO da tool (o que o modelo lê, medido no
// 2.5.1) e no metadata (o que a interface mostra).
// Sessão (só V2, quality/lib/opencode-sessao.mjs — ADR-0004): o contexto do SessionStart entra pelo hook
// `context`, o Stop roda no hook `experimental.idle` e o bloqueio continua a sessão por `session.synthetic`.
// Duas formas, mesma lógica: `registrarV2` (evento único e mutável, via ctx.tool.hook) e `hooksV1` (par
// input/output, devolvido por server() para o V1 ≥ 1.18.29).
// Falha aberta: harness ausente ou hook sem resposta = a tool segue sem bloqueio.
// Sem optional chaining neste arquivo (quality/lib é medido pelo gate optional-chaining).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BACKLOG } from '../delivery/guarda-backlog.mjs';
import { rodarHookAsync, rodarHookSync } from './executar-hook.mjs';
import { cortar, negacaoDeHook, saidaDeHook } from './saida-de-hook.mjs';
import { STOP_TIMEOUT_MS, registrarSessao } from './opencode-sessao.mjs';

const SHELL_TOOLS = new Set(['bash', 'shell', 'run_commands', 'execute_command']);
const EDIT_TOOLS = new Set(['edit', 'write', 'multiedit', 'patch', 'write_to_file', 'replace_in_file', 'str_replace_editor', 'apply_patch']);
// Ferramentas de busca próprias da V2 (a V1 busca por shell, que já passa pelo despachante).
const BUSCA_TOOLS = new Set(['grep', 'glob']);

const DESPACHANTE = 'quality/hooks/pre-bash-dispatch.mjs';
const GUARDA_BACKLOG = 'quality/delivery/guarda-backlog.mjs';
const POS_BUSCA = 'quality/hooks/post-search-graphify.mjs';
const POS_BASH_GITFLOW = 'quality/hooks/post-bash-gitflow.mjs';
// A esteira do pós-edição: os MESMOS cinco hooks que o Claude Code registra para edição em
// .claude/settings.json, na ordem do Cline (POST_STAGES.edit de cline-post-tool-use.mjs) — o grafo fica por
// último porque é o único que trabalha em segundo plano. O teste de paridade confere a lista contra o
// settings.json. Os dois de .claude/hooks/ vêm em todo host: o init os instala na base do núcleo.
const ESTEIRA_POS_EDICAO = [
  'quality/hooks/post-edit.mjs',
  '.claude/hooks/regras-de-dominio.mjs',
  '.claude/hooks/sync-spec-jira.mjs',
  'quality/delivery/guarda-entrega.mjs',
  'quality/hooks/post-edit-graphify.mjs',
];
// Mesmo orçamento do hook PreToolUse do Claude Code (settings.json); acima disso o spawn é interrompido.
const TEMPO_MAXIMO_MS = 30_000;

/** O que o hook tem a dizer ao agente: a reprovação e os avisos — a mesma leitura das outras pontes. */
function linhasDoVeredito(r) {
  const { bloqueio, avisos } = saidaDeHook(r);
  return [bloqueio, ...avisos].filter(Boolean);
}

// Dentro do OpenCode o plugin roda em Bun, e lá `process.execPath` é o PRÓPRIO binário do OpenCode (medido no
// v2.5.1: execPath=/opt/OpenCode/resources/opencode-cli, bun=1.4.4). Os hooks do núcleo precisam do Node >= 22:
// fora do Node, o executável é resolvido UMA vez por processo, nesta ordem — HARNESS_NODE (caminho explícito),
// o `node` do PATH, os caminhos fixos e as versões do nvm. Sem Node ao alcance, a ponte fica em falha aberta
// e avisa uma vez no stderr do servidor.
const CAMINHOS_NODE = ['/usr/bin/node', '/usr/local/bin/node', '/opt/homebrew/bin/node'];
const NODE_MINIMO = 22;
const SEM_HOOK = { code: 0, stdout: '', stderr: '', json: null };
let executavelResolvido;

/** Versão maior reportada pelo executável, ou 0 quando ele não é um Node que responde. */
function versaoMaior(executavel, env) {
  const r = spawnSync(executavel, ['-p', 'process.versions.node'], { encoding: 'utf8', timeout: 5000, env });
  return r.status === 0 ? Number.parseInt(r.stdout, 10) || 0 : 0;
}

/** Onde procurar o Node: override explícito, PATH, caminhos fixos e as versões do nvm (da maior para a menor). */
function candidatosNode(env) {
  const nvm = path.join(env.HOME || '', '.nvm', 'versions', 'node');
  const versoes = fs.existsSync(nvm) ? fs.readdirSync(nvm) : [];
  const major = (v) => Number.parseInt(v.replace(/^v/, ''), 10) || 0;
  const doNvm = versoes.sort((a, b) => major(b) - major(a)).map((v) => path.join(nvm, v, 'bin', 'node'));
  return [env.HARNESS_NODE, 'node', ...CAMINHOS_NODE, ...doNvm].filter(Boolean);
}

function executavelNode(env) {
  if (!process.versions.bun) return process.execPath;
  if (executavelResolvido !== undefined) return executavelResolvido;
  executavelResolvido = candidatosNode(env).find((c) => versaoMaior(c, env) >= NODE_MINIMO) || null;
  if (!executavelResolvido) process.stderr.write('chiros-swe-loop-harness: Node >= 22 não encontrado para os hooks — aponte HARNESS_NODE; a ponte fica em falha aberta.\n');
  return executavelResolvido;
}

/**
 * Roda um hook do núcleo no Node, com o payload do protocolo do Claude Code no stdin. `tempoMaximoMs` é o
 * prazo do spawn (o de uma chamada de tool por padrão; o do Stop nos eventos de sessão) e `extraEnv` entra
 * por cima do ambiente — é como o hook fica sabendo o próprio prazo (HOOK_TIMEOUT_MS).
 */
function rodarPadrao(root, tempoMaximoMs = TEMPO_MAXIMO_MS, extraEnv = {}) {
  const node = executavelNode(process.env);
  if (!node) return () => SEM_HOOK;
  return (script, payload) => rodarHookSync({
    caminhoDoScript: path.join(root, script),
    cwd: root,
    payload,
    node,
    timeoutMs: tempoMaximoMs,
    extraEnv,
    pularAusente: true,
  });
}

/**
 * Roda um hook SEM bloquear o laço de eventos do servidor — o plugin roda dentro do processo do OpenCode, e
 * um Stop pode levar minutos: síncrono aqui congelaria a interface e as outras sessões. Mesma forma de
 * resultado de `rodarPadrao`; o prazo interrompe o filho.
 */
function rodarSemBloquear(root, tempoMaximoMs, extraEnv) {
  return (script, payload) => rodarHookAsync({
    caminhoDoScript: path.join(root, script),
    cwd: root,
    payload,
    node: executavelNode(process.env),
    timeoutMs: tempoMaximoMs,
    extraEnv,
    pularAusente: true,
  });
}

/**
 * `deps` é a costura de teste ({ rodar, negacao, rodarSessao }); sem ela os hooks rodam de verdade. A
 * `negacao` é a leitura comum de antes (saida-de-hook.mjs) e o `rodarSessao` leva o orçamento do Stop
 * (prazo longo e HOOK_TIMEOUT_MS para o filho), sem bloquear o servidor.
 */
function resolverDeps(root, deps) {
  const d = deps || {};
  return {
    rodar: d.rodar || rodarPadrao(root),
    negacao: d.negacao || negacaoDeHook,
    rodarSessao: d.rodarSessao || rodarSemBloquear(root, STOP_TIMEOUT_MS, { HOOK_TIMEOUT_MS: String(STOP_TIMEOUT_MS - 10_000) }),
  };
}

const ferramenta = (evento) => String((evento && evento.tool) || '').toLowerCase();
const sessaoDe = (evento) => (evento && evento.sessionID) || 'opencode';

/** Audit trail pendente do allow do opt-in (pushMain): o despachante roda no ANTES; a linha de
 *  contexto vira metadata da tool no DEPOIS (mesmo caminho do veredito). Por sessão — os shells
 *  de uma sessão do OpenCode são sequenciais; consumido é apagado (nunca vaza para outro comando). */
const auditPendente = new Map();

/** Negação do hook → a tool falha com o motivo (é o que o OpenCode entrega ao agente). */
function negarSe(deps, r) {
  const motivo = deps.negacao(r);
  if (motivo) throw new Error(`BLOQUEADO pelo harness do projeto: ${motivo}`);
}

/** Roda o despachante para cada comando; a primeira negação vira erro (o OpenCode entrega ao agente).
 *  Allow COM audit trail (opt-in pushMain) fica pendente e vira metadata no DEPOIS do shell. */
function antesDoShell(deps, sessao, args) {
  const a = args || {};
  const commands = Array.isArray(a.commands) ? a.commands : (a.command ? [a.command] : []);
  const linhas = [];
  for (const command of commands) {
    const r = deps.rodar(DESPACHANTE, { tool_name: 'Bash', tool_input: { command }, session_id: sessao, event: 'PreToolUse' });
    negarSe(deps, r);
    linhas.push(...linhasDoVeredito(r));
  }
  if (linhas.length) auditPendente.set(sessao, linhas);
}

/** grep/glob da V2 pelo despachante, com o payload de Grep/Glob do Claude Code. Só a negação vira throw. */
function antesDaBusca(deps, sessao, nome, args) {
  const a = args || {};
  const tool_input = nome === 'grep' ? { pattern: a.pattern, path: a.path, glob: a.include } : { pattern: a.pattern, path: a.path };
  negarSe(deps, deps.rodar(DESPACHANTE, { tool_name: nome === 'grep' ? 'Grep' : 'Glob', tool_input, session_id: sessao, event: 'PreToolUse' }));
}

const CABECALHO_DE_SECAO = /^\*\*\* (Add|Update|Delete) File: (.+)$/;
const OPERACOES = { Add: 'add', Update: 'update', Delete: 'delete' };
// Linhas de contexto que acompanham o par antigo/novo: bastam para o par casar num lugar só do arquivo.
const CONTEXTO_MAX = 3;

/** Fecha o bloco de troca aberto: vira um par { old_string, new_string }. */
function fecharBloco(secao) {
  if (secao.bloco) secao.edits.push({ old_string: secao.bloco.old.join('\n'), new_string: secao.bloco.new.join('\n') });
  secao.bloco = null;
}

/** Uma linha do corpo de uma seção: `-`/`+` é troca, o resto é contexto; `@@` é âncora e `***` é diretiva. */
function anexarLinha(secao, linha) {
  if (linha.startsWith('***')) return;
  if (linha.startsWith('@@')) {
    fecharBloco(secao);
    secao.antes = [];
    return;
  }
  if (secao.operacao === 'add') {
    if (linha.startsWith('+')) secao.conteudo.push(linha.slice(1));
    return;
  }
  if (linha[0] === '-' || linha[0] === '+') anexarTroca(secao, linha);
  else anexarContexto(secao, linha);
}

/** `-`/`+` entra no bloco de troca (aberto se preciso, já com o contexto acumulado nos dois lados). */
function anexarTroca(secao, linha) {
  if (!secao.bloco) secao.bloco = { old: [...secao.antes], new: [...secao.antes] };
  secao.bloco[linha[0] === '-' ? 'old' : 'new'].push(linha.slice(1));
}

/** Contexto depois de uma troca fecha o bloco; antes, acumula até o teto (é a âncora do par). */
function anexarContexto(secao, linha) {
  fecharBloco(secao);
  if (secao.antes.length < CONTEXTO_MAX) secao.antes.push(linha.slice(1));
}

/**
 * Seções de um patch do OpenCode (`*** Add File`, `*** Update File`, `*** Delete File`). Em cada atualização os
 * blocos de mudança viram pares { old_string, new_string } — o que a guarda do backlog lê como MultiEdit.
 * Atualização sem troca (só âncora ou vazia) não entra no resultado.
 */
export function lerPatch(texto) {
  const secoes = [];
  let atual = null;
  for (const linha of String(texto ?? '').split('\n')) {
    const cabecalho = CABECALHO_DE_SECAO.exec(linha);
    if (cabecalho) {
      if (atual) fecharBloco(atual);
      atual = { operacao: OPERACOES[cabecalho[1]], arquivo: cabecalho[2].trim(), edits: [], conteudo: [], antes: [], bloco: null };
      secoes.push(atual);
      continue;
    }
    if (atual) anexarLinha(atual, linha);
  }
  if (atual) fecharBloco(atual);
  return secoes.filter((s) => s.operacao !== 'update' || s.edits.length > 0);
}

const secoesDe = (args) => lerPatch(args.patchText ?? args.patch_text);
const caminhoDe = (args) => args.filePath ?? args.file_path ?? args.path;

/** O que a guarda do backlog precisa ver de uma edição, no formato Edit/Write/MultiEdit do Claude Code. */
function alvosDaGuarda(nome, args) {
  if (nome === 'patch' || args.patchText != null || args.patch_text != null) {
    return secoesDe(args).filter((s) => s.operacao !== 'delete').map((s) => (s.operacao === 'add'
      ? { tool_name: 'Write', tool_input: { file_path: s.arquivo, content: s.conteudo.join('\n') } }
      : { tool_name: 'MultiEdit', tool_input: { file_path: s.arquivo, edits: s.edits } }));
  }
  const caminho = caminhoDe(args);
  if (!caminho) return [];
  if (nome === 'write') return [{ tool_name: 'Write', tool_input: { file_path: caminho, content: args.content } }];
  if (Array.isArray(args.edits)) {
    const edits = args.edits.map((e) => ({ old_string: e.oldString ?? e.old_string, new_string: e.newString ?? e.new_string }));
    return [{ tool_name: 'MultiEdit', tool_input: { file_path: caminho, edits } }];
  }
  return [{ tool_name: 'Edit', tool_input: { file_path: caminho, old_string: args.oldString ?? args.old_string, new_string: args.newString ?? args.new_string, replace_all: args.replaceAll ?? args.replace_all } }];
}

/** A guarda só interessa a backlog.json: nos demais arquivos a ponte nem gasta processo. */
const eBacklog = (alvo) => BACKLOG.test(String(alvo.tool_input.file_path).split(path.sep).join('/'));

function antesDaEdicao(deps, sessao, nome, args) {
  for (const alvo of alvosDaGuarda(nome, args || {}).filter(eBacklog)) {
    negarSe(deps, deps.rodar(GUARDA_BACKLOG, { ...alvo, session_id: sessao, event: 'PreToolUse' }));
  }
}

/** Mesmo roteamento nos dois formatos: a ferramenta decide qual hook roda antes da chamada. */
function rotearAntes(deps, sessao, evento, args) {
  const nome = ferramenta(evento);
  if (SHELL_TOOLS.has(nome)) antesDoShell(deps, sessao, args);
  else if (EDIT_TOOLS.has(nome)) antesDaEdicao(deps, sessao, nome, args);
  else if (BUSCA_TOOLS.has(nome)) antesDaBusca(deps, sessao, nome, args);
}

const comandoDe = (args) => {
  const a = args || {};
  return Array.isArray(a.commands) ? a.commands.join('\n') : (a.command ?? '');
};
const E_GRAPHIFY = /\bgraphify\b/;
const E_GIT = /\bgit\b/;

/**
 * Depois de uma edição: a esteira inteira roda uma vez por arquivo criado ou atualizado (o apagado não tem
 * arquivo), com o payload REAL da edição — as regras de domínio leem o texto que acabou de ser escrito, não
 * o arquivo do disco. Mesma esteira do Claude Code e do Cline. Sem ela a sessão do OpenCode ficava sem
 * regras de domínio, sem espelho da spec no Jira e sem guarda de escopo da entrega, e o grafo do graphify
 * envelhecia a cada edição (post-edit-graphify é falha-aberta: sem grafo, sem CLI ou dentro do debounce ele
 * sai 0 sem nada).
 */
function linhasDaEdicao(deps, sessao, nome, args) {
  return alvosDaGuarda(nome, args).flatMap((alvo) => {
    const payload = { ...alvo, session_id: sessao, event: 'PostToolUse' };
    return ESTEIRA_POS_EDICAO.flatMap((script) => linhasDoVeredito(deps.rodar(script, payload)));
  });
}

/** Depois do shell: graphify abre a janela da guarda de busca; git pode ter deixado conflito (runbook).
 *  Audit trail do allow do opt-in (pushMain) pendente do ANTES entra nas primeiras linhas. */
function linhasDoShell(deps, sessao, args, saida) {
  const command = comandoDe(args);
  const pendente = auditPendente.get(sessao);
  auditPendente.delete(sessao);
  if (!E_GRAPHIFY.test(command) && !E_GIT.test(command)) return pendente ?? [];
  const base = { tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: saida }, session_id: sessao, event: 'PostToolUse' };
  const linhas = [];
  if (pendente && pendente.length) linhas.push(...pendente);
  if (E_GRAPHIFY.test(command)) linhas.push(...linhasDoVeredito(deps.rodar(POS_BUSCA, base)));
  if (E_GIT.test(command)) linhas.push(...linhasDoVeredito(deps.rodar(POS_BASH_GITFLOW, base)));
  return linhas;
}

/** Depois da chamada: a ferramenta decide o hook; devolve as linhas do veredito. */
function rotearDepois(deps, evento, args, saida) {
  const nome = ferramenta(evento);
  if (EDIT_TOOLS.has(nome)) return linhasDaEdicao(deps, sessaoDe(evento), nome, args || {});
  if (SHELL_TOOLS.has(nome)) return linhasDoShell(deps, sessaoDe(evento), args, saida);
  return [];
}

/** Metadata da tool com o veredito (ou o mesmo objeto quando não há linhas). */
const comVeredito = (metadata, linhas) => (linhas.length ? { ...(metadata || {}), harness: linhas.join('\n') } : metadata);

/** Teto do bloco de veredito que entra no resultado da tool: um relatório longo não pode engolir o contexto. */
const TETO_VEREDITO = 2_000;

/**
 * O veredito também entra no CONTEÚDO da tool — é o que o modelo lê (medido no 2.5.1: o resultado é
 * { output, content, metadata }, o modelo recebe `content` e `output` é objeto). No Claude Code o exit 2 do
 * hook devolve o relatório ao agente; no OpenCode o `execute.after` só repassa ao resultado o que o handler
 * põe em `event.result`, então o texto entra como uma parte de texto a mais, com teto. Conteúdo que não é
 * lista fica como veio: formato desconhecido não se inventa.
 */
function comBloco(content, linhas) {
  if (!linhas.length || !Array.isArray(content)) return content;
  return [...content, { type: 'text', text: `[harness]\n${cortar(linhas.join('\n'), TETO_VEREDITO)}` }];
}/** Resultado da tool com o veredito: no conteúdo (o modelo lê) quando há lista de partes, e no metadata (a interface mostra). */
function comVereditoNoResultado(result, linhas) {
  if (!linhas.length) return result;
  const noModelo = Array.isArray(result.content) ? { content: comBloco(result.content, linhas) } : {};
  return { ...result, ...noModelo, metadata: comVeredito(result.metadata, linhas) };
}

/** V2: `ctx.location.directory`; V1 (server): `ctx.directory`. Sem contexto, o cwd. */
function diretorioDe(ctx) {
  if (ctx && ctx.location && ctx.location.directory) return ctx.location.directory;
  if (ctx && ctx.directory) return ctx.directory;
  return process.cwd();
}

/** V1 (o OpenCode ≥ 1.18.29 chama `server(ctx)`): handlers `(input, output)` por chave de evento. */
export async function hooksV1(ctx) {
  const d = resolverDeps(diretorioDe(ctx), ctx && ctx.deps);
  return {
    'tool.execute.before': (input, output) => {
      rotearAntes(d, sessaoDe(input), input, output && output.args);
    },
    'tool.execute.after': (input, output) => {
      if (!output) return;
      output.metadata = comVeredito(output.metadata, rotearDepois(d, input, output.args, output.output));
    },
  };
}

/** O texto que a tool devolveu (para os hooks de pós-shell): a saída quando é texto, senão as partes de texto do conteúdo. */
function textoDaSaida(result) {
  if (typeof result.output === 'string') return result.output;
  if (!Array.isArray(result.content)) return '';
  return result.content.filter((parte) => parte && typeof parte.text === 'string').map((parte) => parte.text).join('\n');
}

/**
 * V2 (`setup(ctx)`): registra em `ctx.tool.hook` os handlers do evento único e mutável. O throw no
 * execute.before é a única falha que o OpenCode usa para recusar a chamada (packages/core/src/plugin/hooks.ts).
 */
export async function registrarV2(ctx) {
  const c = ctx || {};
  const root = diretorioDe(c);
  const d = resolverDeps(root, c.deps);
  // SessionStart e Stop (ADR-0004): os eventos de sessão são do V2; ctx sem session.hook segue só com as tools.
  await registrarSessao(c, root, d.rodarSessao);
  await c.tool.hook('execute.before', (event) => {
    rotearAntes(d, sessaoDe(event), event, event && event.input);
  });
  await c.tool.hook('execute.after', (event) => {
    if (!event || event.status !== 'completed' || !event.result) return;
    const linhas = rotearDepois(d, event, event.input, textoDaSaida(event.result));
    // O veredito vai ao MODELO pelo conteúdo da tool e à interface pelo metadata.
    if (linhas.length) event.result = comVereditoNoResultado(event.result, linhas);
  });
}

