// Índice das skills de `.claude/skills/` (fonte única) para os hosts que não descobrem SKILL.md sozinhos.
// O Claude Code e o OpenCode listam as skills nativamente; nos demais o modelo só abre a skill se souber
// que ela existe. Este módulo lê os frontmatters e devolve a tabela "skill → quando abrir" que o carrier
// de cada host (hosts.mjs) e o índice do Cline (agents/sync-clinerules.mjs) incorporam — uma leitura só,
// duas projeções. O gate skills-projecao reprova skill sem frontmatter ou sem projeção.
// Leitura pura: nunca lança (SKILL.md ilegível entra com descrição vazia, e o gate acusa).
import fs from 'node:fs';
import path from 'node:path';

const DIR_DAS_SKILLS = ['.claude', 'skills'];

export const caminhoDaSkill = (root, tema) => path.join(root, ...DIR_DAS_SKILLS, tema, 'SKILL.md');

/** Valor de um campo do frontmatter (`nome: valor` na linha), ou ''. */
export const campo = (frontmatter, nome) => {
  const m = new RegExp(`^${nome}:\\s*(.+)$`, 'm').exec(frontmatter);
  return m ? m[1].trim() : '';
};

/** Description do frontmatter, desdobrando bloco YAML (>- / |) em uma linha só. */
export function descriptionOf(frontmatter) {
  const linhas = frontmatter.split('\n');
  const inicio = linhas.findIndex((l) => /^description:\s*/.test(l));
  if (inicio === -1) return '';
  const primeira = linhas[inicio].replace(/^description:\s*/, '').trim();
  if (!/^[>|][-+0-9]*$/.test(primeira)) return primeira;
  const partes = [];
  for (let i = inicio + 1; i < linhas.length; i++) {
    if (!/^\s+\S/.test(linhas[i])) break;
    partes.push(linhas[i].trim());
  }
  return partes.join(' ');
}

/** Primeira frase do texto, com teto de caracteres (o que cabe numa linha de índice). */
export const primeiraFrase = (texto, max = 110) => {
  const frase = String(texto ?? '').split(/(?<=\.)\s/)[0] ?? '';
  return frase.length > max ? `${frase.slice(0, max - 1)}…` : frase;
};

/** Frontmatter (entre os primeiros `---`) de um SKILL.md, ou '' quando o arquivo falta ou não tem. */
export function frontmatterDe(arquivo) {
  try { return fs.readFileSync(arquivo, 'utf8').split('---')[1] ?? ''; } catch { return ''; }
}

/**
 * Skills de `.claude/skills/<tema>/SKILL.md`, em ordem alfabética: [{ tema, name, description }].
 * `description` é a primeira frase do frontmatter — o que cabe numa tabela de índice.
 */
export function lerSkills(root) {
  const dir = path.join(root, ...DIR_DAS_SKILLS);
  if (!fs.existsSync(dir)) return [];
  const temas = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  return temas.map((tema) => {
    const fm = frontmatterDe(caminhoDaSkill(root, tema));
    return { tema, name: campo(fm, 'name') || tema, description: primeiraFrase(descriptionOf(fm)) };
  });
}

/** Uma linha do índice: `| skill | quando abrir |` — a curadoria da matriz (`quando`) vence a description; a marca opcional vai depois do nome. */
export const linhaDeSkill = ({ tema, description, quando }, marca = '') => `| ${tema}${marca} | ${quando ?? description} |`;

/**
 * A matriz de decisão do doc 11 — a curadoria ("Quando abrir" / "Papel e não confundir") que as projeções
 * levam a todo host. Duas seções: Skills de processo e Skills de frontend e UI/UX. Falha aberta: doc
 * ausente ou linha fora do formato = skill sem curadoria (a projeção cai para a description do frontmatter).
 */
export function lerMatriz(root) {
  const doc = path.join(root, 'docs', 'harness', '11-agentes-e-skills.md');
  if (!fs.existsSync(doc)) return [];
  const texto = fs.readFileSync(doc, 'utf8');
  const linhas = [];
  for (const secao of ['## Skills de processo', '## Skills de frontend e UI/UX']) {
    const pedaco = (texto.split(secao)[1] || '').split('\n## ')[0];
    for (const linha of pedaco.split('\n')) {
      const m = /^\| `?([\w-]+)`? \| (.+?) \| (.+?) \|$/.exec(linha);
      if (m) linhas.push({ tema: m[1], quando: m[2], papel: m[3], secao: secao.replace('## ', '') });
    }
  }
  return linhas;
}

/**
 * Skills com a curadoria da matriz aplicada: `quando`/`papel` da linha do doc 11, caindo para a
 * description do frontmatter quando a skill não tem linha (skill de domínio do hospedeiro, por exemplo).
 * É ESTA lista que alimenta o índice gerado de todo host — a mesma matriz de decisão em todas as IDEs.
 */
export function lerSkillsComMatriz(root) {
  const matriz = new Map(lerMatriz(root).map((linha) => [linha.tema, linha]));
  return lerSkills(root).map((skill) => {
    const linha = matriz.get(skill.tema);
    return linha ? { ...skill, quando: linha.quando, papel: linha.papel } : skill;
  });
}

/**
 * Seção de skills para o carrier de um host sem loader nativo: a tabela inteira, para o modelo saber o que
 * abrir. Vazia quando não há skill (hospedeiro sem `.claude/skills`).
 */
export function secaoDeSkills(skills) {
  if (!skills.length) return '';
  return '\n## Skills — abra `.claude/skills/<skill>/SKILL.md` quando a tarefa casa\n\n'
    + 'Este host não carrega skills sozinho. Antes de executar, abra a skill cuja descrição casa com a tarefa\n'
    + '(o arquivo inteiro, inclusive o que ela citar em `references/`) e siga o passo a passo dela:\n\n'
    + '| Skill | Quando abrir |\n|---|---|\n'
    + `${skills.map((s) => linhaDeSkill(s)).join('\n')}\n`;
}
