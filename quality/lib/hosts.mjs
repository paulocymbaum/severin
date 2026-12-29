// Registro de hosts de agente (R-distribuição): o núcleo (quality/) é host-agnóstico e é
// instalado SEMPRE; o que muda por host é a camada de integração. Hosts com adapter de hooks
// (Claude Code, Cline, OpenCode) recebem os hooks; os demais recebem um CARRIER de instruções
// apontando para AGENTS.md + CLI do motor (node quality/run.mjs), porque o harness ainda não tem
// adapter nativo para eles — alguns JÁ têm hooks de repositório (Codex, Kiro, VS Code); ver a nota de cada host.
//
// `obsoletos` (opcional): integração que saiu do núcleo e que o init remove de instalações anteriores.
//
// R-pendência (estruturas proprietárias mudam rápido): os PATHS são DADO, não código. Os
// defaults estão aqui; o hospedeiro sobrescreve o que quiser em `quality/hosts.json`
// (formato: { "hosts": { "<id>": { "carrier": "...", "config": "<caminho>", "integration": [...] } } }) —
// resolvido por resolveHosts(root). Assim, quando o vendor mudar o caminho, atualiza dado, não lib.
//
// `config` (opcional): config GERADA pelo init no caminho dado (quality/lib/opencode-config.mjs). O init
// cria ou põe em dia a dele e nunca substitui arquivo alheio — diferente do `carrier`, que é sempre regravado.
import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './util.mjs';
import { secaoDeSkills } from './skills-index.mjs';

/**
 * Complemento do carrier para os IDEs JetBrains: como os gates rodam lá. O contrato em si (via CLI)
 * já está no carrier genérico; aqui entra o que é específico do IDE (Run Configurations, hooks de git).
 * Os nomes das três configurações batem com .idea/runConfigurations/Chiros_SWE_Loop_Harness_*.xml.
 */
const NO_JETBRAINS = `
## Neste IDE (IntelliJ IDEA, Rider)

- **Gates pelo menu Run:** configurações compartilhadas em \`.idea/runConfigurations/\` — "Chiros SWE Loop Harness · rápido",
  "Chiros SWE Loop Harness · rotina" e "Chiros SWE Loop Harness · instalar hooks de git". A saída abre na janela Run, com
  \`arquivo:linha:col\` clicáveis.
- **Automático no commit e no push:** depois de rodar "Chiros SWE Loop Harness · instalar hooks de git" (ou
  \`node quality/hooks/install.mjs\`), o \`pre-commit\` roda os gates rápidos e o \`pre-push\` guarda a
  identidade de \`main\`. O IDE executa os hooks de git por padrão.
- **Sem hook de edição:** o IDE não avisa o agente a cada edição; antes de encerrar a tarefa rode
  "Chiros SWE Loop Harness · rápido" e trate o veredito — ALERTA e IGNORADO não são aprovação.
`;

export const HOSTS = [
  {
    id: 'claude-code',
    nome: 'Claude Code',
    integration: ['.claude/settings.json', '.claude/hooks/'],
    nota: 'hooks nativos (SessionStart/PreToolUse/PostToolUse/Stop/SubagentStop) registrados no settings.json',
  },
  {
    id: 'cline',
    nome: 'Cline',
    integration: [
      // Escopo CommonJS local: os hooks não têm extensão; sem este package.json eles herdam o `type` do
      // package.json mais próximo (type:module num projeto moderno) e quebram em require().
      '.clinerules/hooks/package.json',
      '.clinerules/hooks/PreToolUse',
      '.clinerules/hooks/PostToolUse',
      '.clinerules/hooks/TaskStart',
      '.clinerules/hooks/TaskResume',
      '.clinerules/hooks/TaskComplete',
    ],
    nota: 'hooks finos que delegam ao cline-bridge; regras espelhadas em .clinerules/*.md pelo sync',
  },
  {
    id: 'codex',
    nome: 'Codex CLI (OpenAI)',
    integration: [],
    nota: 'lê AGENTS.md da raiz (padrão cross-tool); hooks de repositório EXISTEM (.codex/hooks.json em projeto confiável, SubagentStop por agent_type), mas o harness não tem adapter nativo nesta versão: a doc limita o timeout de command hooks a 1–3 s e exige confiança revisada — portar só com o Codex instalado para validar; gates via CLI',
  },
  {
    id: 'vscode',
    nome: 'VS Code (Copilot)',
    carrier: { path: '.github/copilot-instructions.md' },
    integration: [],
    nota: 'custom instructions do Copilot Chat apontam para AGENTS.md e os gates via CLI; o VS Code já tem Agent Hooks (um hook Stop com escopo de agente é tratado como SubagentStop), mas o harness não tem adapter nativo nesta versão — na máquina medida o Copilot Chat não está instalado: sem sessão, sem payload para validar',
  },
  {
    id: 'antigravity',
    nome: 'Antigravity (Google)',
    carrier: { path: '.antigravity/rules/chiros-swe-loop-harness.md' },
    integration: [],
    nota: 'carrier de regras do workspace; o AGENTS.md da raiz também é lido',
  },
  {
    id: 'kiro',
    nome: 'Kiro (AWS)',
    carrier: { path: '.kiro/steering/chiros-swe-loop-harness.md' },
    integration: [],
    nota: 'steering sempre-on; o Kiro já tem hooks de projeto (.kiro/hooks/*.json, com PreToolUse entre os gatilhos), mas o harness não tem adapter nativo nesta versão; specs do Kiro continuam no fluxo do hospedeiro — na instalação medida (0.6.0) o pacote só reconhece o caminho .kiro/hooks/, sem executar hooks: capture o payload com quality/hooks/capturar-payload.mjs numa versão que execute',
  },
  {
    id: 'cursor',
    nome: 'Cursor (Grok Build)',
    carrier: {
      path: '.cursor/rules/chiros-swe-loop-harness.mdc',
      frontmatter: '---\ndescription: Chiros SWE Loop Harness — regras núcleo (motor quality/, gates, ciclo de entrega)\nalwaysApply: true\n---\n',
    },
    integration: [],
    nota: 'carrier .mdc sempre-no-contexto; hooks SEM arquivo próprio: o Cursor importa os hooks do protocolo Claude Code direto do .claude/settings.json (Third-Party Imports, default ON) — ADR-0001; a maquinaria de hooks (preToolUse, stop, subagentStop e decision: block) foi conferida no workbench do 3.24 — a prova funcional numa sessão de agente segue pendente',
  },
  {
    id: 'opencode',
    nome: 'OpenCode',
    integration: ['.opencode/plugins/chiros-swe-loop-harness.js'],
    // Config GERADA (quality/lib/opencode-config.mjs): o OpenCode não lê .claude/rules nem .claude/agents —
    // `instructions` devolve as regras ao contexto e `permissions` nega a leitura de .env e o subagente.
    config: { path: '.opencode/opencode.jsonc' },
    // Plugin V1 (harness ≤ 0.9.5): o loader do V2 também lê .opencode/plugin/ e exige default export com
    // id + setup — o arquivo antigo daria LoadError em todo OpenCode V2, então o init o remove.
    obsoletos: ['.opencode/plugin/chiros-swe-loop-harness.js'],
    nota: 'lê AGENTS.md nativamente; plugin na forma dupla em .opencode/plugins (setup para o V2, server para o V1 ≥ 1.18.29) sobre quality/lib/opencode-bridge.mjs: shell e busca (grep/glob) passam pelo despachante (evidência, gitflow, guarda de busca), edições pela esteira inteira do Claude Code (post-edit, regras de domínio, espelho da spec no Jira, guarda da entrega e grafo do graphify) com o veredito no resultado da tool, pós-bash (janela da guarda + gitflow) e eventos de sessão no V2 (contexto no início, Stop entre turnos — ADR-0004); config gerada em .opencode/opencode.jsonc põe as regras de .claude/rules no contexto (o OpenCode não as lê) e nega leitura de .env e subagente (formato V2)',
  },
  {
    id: 'kimicode',
    nome: 'Kimi Code CLI (Moonshot)',
    integration: [],
    nota: 'lê AGENTS.md da raiz; lifecycle hooks nativos existem, mas o formato público ainda não está estável — gates via CLI',
  },
  {
    id: 'jetbrains',
    nome: 'JetBrains (IntelliJ IDEA, Rider)',
    carrier: { path: '.junie/guidelines.md', extra: NO_JETBRAINS },
    integration: [
      '.idea/runConfigurations/Chiros_SWE_Loop_Harness_rapido.xml',
      '.idea/runConfigurations/Chiros_SWE_Loop_Harness_rotina.xml',
      '.idea/runConfigurations/Chiros_SWE_Loop_Harness_instalar_hooks_de_git.xml',
    ],
    nota: 'Junie lê .junie/guidelines.md; AGENTS.md da raiz é o padrão cross-tool para os demais agentes; sem hooks de IDE — gates pelas Run Configurations compartilhadas (.idea/runConfigurations), pelo terminal e pelos hooks de git (pre-commit/pre-push) que o IDE já roda',
  },
];

export const DEFAULT_HOSTS = ['claude-code', 'cline'];
export const ALL_IDS = HOSTS.map((h) => h.id);

/** Normaliza carrier de um host resolvido: string | { path, frontmatter?, extra? } → { path, frontmatter?, extra? }. */
function normalizeCarrier(host) {
  const c = host.carrier;
  if (c == null) return null;
  if (typeof c === 'string') return { path: c };
  return { path: c.path, frontmatter: c.frontmatter, extra: typeof c.extra === 'string' ? c.extra : undefined };
}

/** Lê os overrides do hospedeiro (quality/hosts.json ou HARNESS_HOSTS_JSON). porId quando válido; null com erros[] quando ausente/ilegível/malformado. */
function loadOverrides(root, env, erros) {
  const overridePath = env.HARNESS_HOSTS_JSON || path.join(root, 'quality', 'hosts.json');
  if (!fs.existsSync(overridePath)) return null;
  const overrides = readJson(overridePath, null);
  if (overrides == null) {
    erros.push(`hosts.json ilegível (JSON inválido): ${overridePath}`);
    return null;
  }
  const porId = overrides.hosts && typeof overrides.hosts === 'object' && !Array.isArray(overrides.hosts) ? overrides.hosts : null;
  if (!porId) {
    if (overrides.hosts != null) erros.push('hosts.json: "hosts" deve ser objeto { <id>: { carrier, integration } }');
  }
  return porId;
}

/** Primeira linha de todo carrier gerado: o init só REGRAVA o arquivo quando ela está lá
 *  (arquivo alheio ou editado pelo dono fora do formato fica intocado). */
export const CARRIER_MARKER = 'Chiros SWE Loop Harness — instruções do agente';

/** Caminho RELATIVO que fica dentro do destino (nem absoluto, nem com `..` que saia). O
 *  hosts.json é dado do repo — um repo clonado pode trazê-lo hostil: sem isto o init gravaria
 *  ou copiaria arquivos PARA FORA do destino (ex.: carrier em ../../.ssh/authorized_keys). */
function dentroDoDestino(root, rel) {
  if (typeof rel !== 'string' || !rel.trim() || path.isAbsolute(rel)) return false;
  const raiz = path.resolve(root);
  const alvo = path.resolve(raiz, rel);
  return alvo !== raiz && alvo.startsWith(raiz + path.sep);
}

/** Config gerada do override (string | { path }) → host.config = { path }; tipo ou caminho errado vira erros[]. */
function applyConfig(host, over, erros, root) {
  const config = over.config;
  if (config == null) return;
  const caminho = typeof config === 'string' ? config : (config && typeof config === 'object' ? config.path : undefined);
  if (typeof caminho !== 'string') erros.push(`hosts.json: config de "${host.id}" deve ser um caminho ou { path }`);
  else if (!dentroDoDestino(root, caminho)) erros.push(`hosts.json: config de "${host.id}" precisa ser caminho relativo DENTRO do destino (recebido: ${caminho}) — default do núcleo mantido`);
  else host.config = { path: caminho };
}

/** Carrier do override (string | { path, frontmatter?, extra? }) → host.carrier normalizado;
 *  caminho fora do destino vira erros[] e o default do núcleo prevalece. */
function applyCarrier(host, over, erros, root) {
  const carrier = over.carrier;
  if (carrier == null) return;
  const c = typeof carrier === 'string' ? { path: carrier } : carrier;
  if (!dentroDoDestino(root, c && c.path)) {
    erros.push(`hosts.json: carrier de "${host.id}" precisa ser caminho relativo DENTRO do destino (recebido: ${c && c.path}) — default do núcleo mantido`);
    return;
  }
  // Carrier é GERADO no destino (não copiado do núcleo): nunca entra em integration.
  host.carrier = normalizeCarrier({ carrier: c });
}

/** Integration do override: a lista substitui a do núcleo; tipo errado vira erros[] e entrada
 *  fora do destino é ignorada (o init copia `SRC/<rel>` → `DST/<rel>` para cada entrada). */
function applyIntegration(host, over, erros, root) {
  const integration = over.integration;
  if (integration == null) return;
  if (!Array.isArray(integration)) {
    erros.push(`hosts.json: integration de "${host.id}" deve ser lista`);
    return;
  }
  for (const rel of integration) {
    if (!dentroDoDestino(root, rel)) erros.push(`hosts.json: integration de "${host.id}" fora do destino ignorada (recebido: ${rel})`);
  }
  host.integration = integration.filter((rel) => dentroDoDestino(root, rel));
}

/** Aplica um override { carrier, config, integration } a um host resolvido; tipo ou caminho errado vira erros[], nunca lança. */
function applyOverride(host, over, erros, root) {
  if (over == null || typeof over !== 'object' || Array.isArray(over)) {
    erros.push(`hosts.json: override de "${host.id}" deve ser objeto`);
    return;
  }
  applyConfig(host, over, erros, root);
  applyCarrier(host, over, erros, root);
  applyIntegration(host, over, erros, root);
}


/**
 * Hosts RESOLVIDOS para um repositório hospedeiro: defaults do núcleo + overrides de
 * `quality/hosts.json` (dado do host — estruturas proprietárias mudam sem tocar a lib).
 * Nunca lança: override ilegível é reportado em erros[] e os defaults prevalecem.
 */
export function resolveHosts(root, env = process.env) {
  const erros = [];
  const resolved = HOSTS.map((h) => ({ ...h, integration: [...h.integration], carrier: normalizeCarrier(h) }));
  if (!root) return { hosts: resolved, erros };
  const porId = loadOverrides(root, env, erros);
  if (!porId) return { hosts: resolved, erros };
  for (const [id, over] of Object.entries(porId)) {
    const host = resolved.find((h) => h.id === id);
    if (!host) { erros.push(`hosts.json: override para host desconhecido "${id}"`); continue; }
    applyOverride(host, over, erros, root);
  }
  return { hosts: resolved, erros };
}

/** 'all' | 'a,b,c' → ids válidos; id desconhecido devolve erro em erros[]. */
export function parseHosts(spec, erros = []) {
  const pedido = (spec ?? '').trim();
  if (!pedido) return { ids: [...DEFAULT_HOSTS], erros };
  if (pedido === 'all' || pedido === '*') return { ids: [...ALL_IDS], erros };
  const ids = pedido.split(',').map((s) => s.trim()).filter(Boolean);
  const inválidos = ids.filter((id) => !ALL_IDS.includes(id));
  if (inválidos.length) erros.push(`hosts desconhecidos: ${inválidos.join(', ')} (válidos: ${ALL_IDS.join(', ')})`);
  return { ids: ids.filter((id) => ALL_IDS.includes(id)), erros };
}

/**
 * Carrier de instruções para hosts sem hooks de repositório. Conteúdo autocontido: as regras fixas do
 * contrato via CLI e, no fim, o índice gerado das skills (`skills`, de quality/lib/skills-index.mjs) —
 * host sem loader nativo só abre a skill que sabe que existe.
 */
export function carrierContent(nomeProjeto, skills = []) {
  return `# ${CARRIER_MARKER} (host sem hooks de repositório)

Projeto: ${nomeProjeto || '(projeto hospedeiro)'}

Este projeto usa o **Chiros SWE Loop Harness** (motor Node 22 em \`quality/\`). Este host não executa os hooks
do harness — então a disciplina vira **contrato que VOCÊ executa via CLI**, na ordem:

1. **Contexto primeiro:** leia \`AGENTS.md\` na raiz (núcleo) e o overlay do projeto indicado no
   perfil (\`quality/profile/\`, campo \`prompt.overlay\`). Docs por workflow: \`docs/harness/INDEX.md\`.
2. **Buscar código:** \`graphify query "<Identificador>"\` antes de Grep/Glob; depois \`Read\` com
   \`offset\`/\`limit\` só nos trechos apontados.
3. **Antes de terminar qualquer tarefa:** rode o motor e trate o veredito — \`ALERTA\`/\`IGNORADO\`
   não são aprovação:

   \`\`\`bash
   node quality/run.mjs --tier rapido
   node quality/delivery/backlog.mjs status docs/entregas/<slug>   # se houver entrega ativa
   \`\`\`

4. **Regras permanentes:** \`.claude/rules/\` (economia de tokens, comandos curtos, autofix,
   gitflow, tracker, layering do projeto). São texto — leia as citadas pela tarefa.
5. **Perfil:** tudo que varia por projeto (camadas, fronteiras, runners, tracker, gitflow, PII,
   locale) vive em \`quality/profile/\` — nunca no motor.
6. **Saída de comandos:** o \`rtk\` filtra a saída (log integral: \`rtk read <log>\`; saída crua:
   \`rtk proxy <cmd>\`). Comando demorado: redirecione para arquivo (\`> /tmp/x.log 2>&1\`) e leia
   com \`Read\` — o buffer do terminal não é confiável.

Referência completa: \`docs/harness/INDEX.md\` · Instalador: \`chiros-swe-loop-harness init <destino>\`.
${secaoDeSkills(skills)}`;
}

/**
 * Carrier de um host (objeto resolvido ou id): { relPath, content, dir } | null. `skills` é o índice de
 * quality/lib/skills-index.mjs: fecha o carrier, depois do que é específico do host (é a última coisa que o
 * modelo lê antes de executar).
 */
export function carrierFor(hostOrId, nomeProjeto, skills = []) {
  const host = typeof hostOrId === 'string'
    ? HOSTS.find((h) => h.id === hostOrId)
    : hostOrId;
  const c = host && host.carrier;
  if (!host || !c || !c.path) return null;
  const relPath = c.path;
  const corpo = carrierContent(nomeProjeto);
  const comFrontmatter = c.frontmatter ? `${c.frontmatter}\n${corpo}` : corpo;
  const content = `${c.extra ? `${comFrontmatter}\n${c.extra}` : comFrontmatter}${secaoDeSkills(skills)}`;
  return { relPath, content, dir: path.posix.dirname(relPath) };
}
