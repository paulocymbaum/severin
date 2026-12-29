#!/usr/bin/env node
// Espelha as regras sempre ativas de .claude/rules/ para o Cline (.clinerules/*.md, formato
// de diretório lido por todas as versões do Cline). O Cline não resolve `@import`, então a
// regra vira cópia gerada; --check reprova (exit 2) se a cópia divergir da fonte.
// Também gera o índice de skills e agentes (.clinerules/80-skills-e-agentes.md): o Cline não
// tem loader de skills/agents do Claude — o índice diz o que existe e qual arquivo ler.
//   node quality/agents/sync-clinerules.mjs          grava/atualiza as cópias e o índice
//   node quality/agents/sync-clinerules.mjs --check  só verifica (CI e testes)
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../lib/util.mjs';
import { isMain } from '../lib/is-main.mjs';
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, problemasComuns, primeiroMotivo } from '../lib/cli.mjs';
import { PROFILE } from '../lib/profile.mjs';
import { campo, descriptionOf, primeiraFrase, lerSkillsComMatriz, linhaDeSkill } from '../lib/skills-index.mjs';

/** fonte em .claude/rules → destino em .clinerules (prefixo numérico define a ordem de leitura). */
export const MIRRORS = [
  { source: 'economia-de-tokens.md', target: '10-economia-de-tokens.md' },
  { source: 'autofix-gates.md', target: '20-autofix-gates.md' },
  { source: 'comandos-curtos.md', target: '30-comandos-curtos.md' },
  { source: 'deploy-actions-billing.md', target: '40-deploy-actions-billing.md' },
  { source: 'gitflow-branches.md', target: '50-gitflow-branches.md' },
  { source: 'backlog-e-gates.md', target: '60-backlog-e-gates.md' },
  { source: 'delegacao-de-subagentes.md', target: '70-delegacao-de-subagentes.md' },
];

const header = (source) => `<!-- GERADO por quality/agents/sync-clinerules.mjs a partir de .claude/rules/${source}. Não edite aqui. -->\n\n`;

export function expected(root, mirror) {
  return header(mirror.source) + fs.readFileSync(path.join(root, '.claude', 'rules', mirror.source), 'utf8');
}

/**
 * Índice gerado dos frontmatters de .claude/skills (tema)/SKILL.md e .claude/agents (papel).md — as skills
 * vêm de quality/lib/skills-index.mjs, a mesma fonte do índice que os carriers dos demais hosts carregam.
 */
function generateIndex(root) {
  const banner = '<!-- GERADO por quality/agents/sync-clinerules.mjs. Não edite aqui. -->\n\n'
    + '# Skills e agentes do harness (Claude Code ↔ Cline)\n\n'
    + 'Um conteúdo, dois hosts: o Claude Code carrega estes arquivos automaticamente; no Cline,\n'
    + 'LEIA o arquivo indicado antes de editar o domínio correspondente (AGENTS.md §7).\n'
    + 'Os papéis são subagentes só no Claude Code: no Cline a sessão principal executa o papel lendo o arquivo\n'
    + 'e grava o handoff com `node quality/delivery/handoff.mjs gravar <arquivo.md>` (regra `70-delegacao-de-subagentes`).\n\n';
  // Skills de domínio do projeto (perfil, prompt.domainSkills) ganham a marca de overlay. A coluna "Quando
  // abrir" vem da curadoria da matriz do doc 11 (lerSkillsComMatriz), não da description crua.
  const overlaySkills = (PROFILE.prompt && PROFILE.prompt.domainSkills) || [];
  const linhasSkills = lerSkillsComMatriz(root).map((skill) => linhaDeSkill(skill, overlaySkills.includes(skill.tema) ? ' *(overlay)*' : ''));
  const agentsDir = path.join(root, '.claude', 'agents');
  const agentes = fs.existsSync(agentsDir)
    ? fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md')).sort()
    : [];
  const linhasAgents = agentes.map((arquivo) => {
    const fm = (() => {
      try { return fs.readFileSync(path.join(agentsDir, arquivo), 'utf8').split('---')[1] ?? ''; } catch { return ''; }
    })();
    return `| ${campo(fm, 'name') || arquivo.replace('.md', '')} | ${primeiraFrase(descriptionOf(fm))} |`;
  });
  return banner
    + '## Skills — leia `.claude/skills/<tema>/SKILL.md` antes de editar o domínio\n\n'
    + '| Tema | Quando ler |\n|---|---|\n'
    + `${linhasSkills.join('\n')}\n\n`
    + '## Agents — leia `.claude/agents/<papel>.md` antes de delegar/imitar o papel\n\n'
    + '| Papel | Quando usar |\n|---|---|\n'
    + `${linhasAgents.join('\n')}\n`;
}

const INDEX_TARGET = '80-skills-e-agentes.md';

/**
 * Compara um destino de .clinerules com o conteúdo que ele deveria ter: registra o drift e regrava
 * (fora de --check). Devolve false quando já está em sincronia.
 */
function espelhar(root, alvo, conteudo, check, drift) {
  const caminho = path.join(root, '.clinerules', alvo);
  const atual = fs.existsSync(caminho) ? fs.readFileSync(caminho, 'utf8') : null;
  if (atual === conteudo) return false;
  drift.push(alvo);
  if (!check) {
    fs.mkdirSync(path.dirname(caminho), { recursive: true });
    fs.writeFileSync(caminho, conteudo);
  }
  return true;
}

/** Índice (80) só quando o root tem skills/agents: em raiz sem fontes, gerar o índice criava drift falso (bug herdado do monorepo — corrigido na apartação do Chiros SWE Loop Harness). */
function temFonteDeIndice(root) {
  return fs.existsSync(path.join(root, '.claude', 'skills')) || fs.existsSync(path.join(root, '.claude', 'agents'));
}

/** R2 — espelho do overlay de projeto quando o perfil o define (.clinerules/85-projeto.md). O arquivo-fonte deve existir NO root informado (em repo de teste sem overlay, nada a fazer). */
function espelharOverlay(root, check, drift) {
  const overlayRel = PROFILE.prompt && PROFILE.prompt.overlay;
  if (!overlayRel) return;
  const overlayAbs = path.join(root, overlayRel);
  if (!fs.existsSync(overlayAbs)) return;
  const cabecalho = `<!-- GERADO por quality/agents/sync-clinerules.mjs a partir de ${overlayRel}. Não edite aqui. -->\n\n`;
  espelhar(root, '85-projeto.md', cabecalho + fs.readFileSync(overlayAbs, 'utf8'), check, drift);
}

export function sync(root, { check = false } = {}) {
  const drift = [];
  for (const mirror of MIRRORS) espelhar(root, mirror.target, expected(root, mirror), check, drift);
  if (temFonteDeIndice(root)) espelhar(root, INDEX_TARGET, generateIndex(root), check, drift);
  espelharOverlay(root, check, drift);
  return drift;
}

const AJUDA = textoAjuda({
  programa: 'node quality/agents/sync-clinerules.mjs',
  usos: '[--check]',
  descricao: 'Espelha as regras sempre ativas de .claude/rules/ para o Cline (.clinerules/*.md) e gera o índice de skills\ne agentes (.clinerules/80-skills-e-agentes.md). O Cline não resolve `@import`: a regra vira cópia gerada.',
  opcoes: [['--check', 'só verifica; reprova (exit 1) se a cópia divergir da fonte — CI e testes']],
  codigos: [
    ['0', 'espelhado, ou cópia em sincronia (--check)'],
    ['1', '--check: cópia fora de sincronia (a mensagem diz o que rodar)'],
    ['2', 'pedido inválido: flag desconhecida'],
  ],
});

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
  const motivo = primeiroMotivo(problemasComuns(argv, { aceitas: ['--check'] }));
  if (motivo) usoInvalido(motivo, AJUDA);
  const check = argv.includes('--check');
  const drift = sync(repoRoot(), { check });
  if (check && drift.length) {
    process.stderr.write(`✗ .clinerules fora de sincronia (${drift.join(', ')}). Rode: node quality/agents/sync-clinerules.mjs\n`);
    process.exit(EXIT.FALHA);
  }
  process.stdout.write(check ? 'ok: .clinerules em sincronia\n' : `espelhado: ${drift.length ? drift.join(', ') : 'nada a mudar'}\n`);
}
