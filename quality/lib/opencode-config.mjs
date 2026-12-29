// Config GERADA do OpenCode — o "carrier de configuração" do host (a contraparte, em dado, do que
// .claude/settings.json é para o Claude Code e .clinerules/ para o Cline). O OpenCode não descobre
// `.claude/rules/` nem `.claude/agents/`: só AGENTS.md/CLAUDE.md, mais o array `instructions` da config
// (conferido no opencode v2.5.1 e no fonte dessa tag: packages/core/src/instruction-discovery.ts).
// Sem este arquivo, um hospedeiro `--hosts opencode` roda com AGENTS.md e as skills de .claude/skills, mas
// SEM as regras do núcleo (gitflow, backlog, deploy…) e sem dois freios que o Claude Code tem:
//   - settings.json `permissions.deny: Read(.env)`: na V2 do OpenCode `read *.env` é só `ask` — e o `--auto`
//     aprova sozinho o que não está negado (na V1 era deny por padrão);
//   - regra delegacao-de-subagentes: o agente primário da V2 (`build`, `plan`) não tem regra nenhuma para
//     `subagent` — herda `* → allow`. Negado aqui, o papel do ciclo não vira subagente fora do Claude Code.
// Formato da V2 (`permissions` em lista; ação `subagent`). A V1 usa `permission`/`task`: não é emitido (chave
// que a V2 não conhece, e sem binário V1 para validar) — ver docs/harness/11-agentes-e-skills.md.
// `instructions` é comum às duas versões.
// Sem optional chaining: quality/lib é medido pelo gate optional-chaining.
import fs from 'node:fs';
import path from 'node:path';

export const CAMINHO_CONFIG = '.opencode/opencode.jsonc';
const MARCADOR = '// chiros-swe-loop-harness:';

const NEGA_ENV = [
  { action: 'read', resource: '*.env', effect: 'deny' },
  { action: 'read', resource: '*.env.*', effect: 'deny' },
  // O padrão do OpenCode deixa .env.example legível; a última regra que casa vence, logo a exceção vem depois.
  { action: 'read', resource: '*.env.example', effect: 'allow' },
];

const clones = (regras) => regras.map((r) => ({ ...r }));

/** A config que o harness garante no hospedeiro. Devolve cópias: quem chama pode guardar. */
export function configOpenCode() {
  // Regra do agente é anexada DEPOIS das do projeto: sem elas o `read * → allow` dos subagentes embutidos
  // (general, explore) liberaria o .env que o projeto negou. Vai a lista inteira, com a exceção do
  // .env.example — só com os denies, o deny do agente vencia a exceção do projeto (medido no binário v2.5.1).
  // O deny de `subagent` já é padrão deles.
  const regrasDeEnv = () => clones(NEGA_ENV);
  return {
    $schema: 'https://opencode.ai/config.json',
    instructions: ['.claude/rules/*.md'],
    permissions: [...clones(NEGA_ENV), { action: 'subagent', resource: '*', effect: 'deny' }],
    agents: { general: { permissions: regrasDeEnv() }, explore: { permissions: regrasDeEnv() } },
  };
}

const CABECALHO = [
  `${MARCADOR} config do OpenCode — arquivo GERADO por \`chiros-swe-loop-harness init --hosts opencode\`.`,
  '// Não edite: o init regrava o que é dele. Configuração própria do projeto vai em opencode.jsonc na raiz',
  '// (o OpenCode combina os dois documentos: arrays de instructions e permissions são somados).',
  '// Por que existe: o OpenCode não lê .claude/rules nem .claude/agents — `instructions` devolve as regras ao',
  '// contexto, e `permissions` reproduz o deny Read(.env) de .claude/settings.json e a regra',
  '// delegacao-de-subagentes (subagente negado fora do Claude Code). Detalhe: docs/harness/11-agentes-e-skills.md.',
].join('\n');

const textoDe = (config) => `${CABECALHO}\n${JSON.stringify(config, null, 2)}\n`;

/** O arquivo como o init o instala: JSONC com o cabeçalho que explica a origem. */
export function conteudoOpenCode() {
  return textoDe(configOpenCode());
}

// Casa, nesta ordem, uma string (com escapes), um comentário de linha ou um de bloco. Estrela simples: sem
// quantificador aninhado, o casamento é linear no tamanho do texto.
const PEDACO = /"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

/** O texto sem comentários (de linha e de bloco). String casa antes dos comentários e volta inteira: `//` dentro dela fica. */
function semComentarios(texto) {
  return texto.replace(PEDACO, (pedaco) => (pedaco.startsWith('/') ? '' : pedaco));
}

/** JSONC tolerante: tira comentário de linha e de bloco e a vírgula final, sem tocar dentro de string. */
export function jsoncParaJson(texto) {
  return semComentarios(texto).replace(/,(\s*[}\]])/g, '$1');
}

const eObjeto = (valor) => valor !== null && typeof valor === 'object' && !Array.isArray(valor);

/** Lista atual + o que falta de `nossos` (comparação por conteúdo), sem repetir item. */
function somarLista(atual, nossos) {
  const base = Array.isArray(atual) ? atual : [];
  const jaTem = new Set(base.map((item) => JSON.stringify(item)));
  return [...base, ...nossos.filter((item) => !jaTem.has(JSON.stringify(item)))];
}

/** Lista: a do usuário + o que falta da nossa; null se o que existe não é lista (não há mesclagem segura). */
function mesclarLista(atual, nossos) {
  if (atual !== undefined && !Array.isArray(atual)) return null;
  return somarLista(atual, nossos);
}

/** Soma o que falta de `nossos` em `atual`: lista concatena, objeto desce, escalar só entra onde não existe. */
function mesclarObjeto(atual, nosso) {
  const saida = { ...atual };
  for (const [chave, valor] of Object.entries(nosso)) {
    const existe = Object.prototype.hasOwnProperty.call(saida, chave);
    if (Array.isArray(valor)) {
      const lista = mesclarLista(saida[chave], valor);
      if (!lista) return null;
      saida[chave] = lista;
    } else if (eObjeto(valor)) {
      const abaixo = existe ? mesclarConfig(saida[chave], valor) : valor;
      if (!abaixo) return null;
      saida[chave] = abaixo;
    } else if (!existe) {
      saida[chave] = valor;
    }
  }
  return saida;
}

/** Mescla a config do harness num documento existente; null quando não há mesclagem segura (tipo conflitante). */
export function mesclarConfig(atual, nosso) {
  return eObjeto(atual) ? mesclarObjeto(atual, nosso) : null;
}

const lerJsonc = (texto) => {
  try {
    return JSON.parse(jsoncParaJson(texto));
  } catch {
    return null;
  }
};

/**
 * Instala (ou põe em dia) a config em `destino`. Nunca destrói o que não é seu:
 *   criada     — não havia arquivo;
 *   em-dia     — já é exatamente a nossa;
 *   atualizada — é nossa (tem o marcador) e faltava regra: completa e preserva o que o usuário acrescentou;
 *   preservada — existe e não é do harness, ou é nosso mas ilegível: fica intocado; `motivo` diz por quê.
 */
export function instalarConfig(destino, rel = CAMINHO_CONFIG) {
  const caminho = path.join(destino, rel);
  const conteudo = conteudoOpenCode();
  if (!fs.existsSync(caminho)) {
    fs.mkdirSync(path.dirname(caminho), { recursive: true });
    fs.writeFileSync(caminho, conteudo);
    return { acao: 'criada', caminho };
  }
  const atual = fs.readFileSync(caminho, 'utf8');
  if (atual === conteudo) return { acao: 'em-dia', caminho };
  if (!atual.includes(MARCADOR)) return { acao: 'preservada', caminho, motivo: 'o arquivo existente não é do harness' };
  const documento = lerJsonc(atual);
  const mesclado = documento ? mesclarConfig(documento, configOpenCode()) : null;
  if (!mesclado) return { acao: 'preservada', caminho, motivo: 'o arquivo do harness não é JSONC legível' };
  // Já tem tudo (só difere na formatação ou em chave do usuário): nada a regravar.
  if (JSON.stringify(mesclado) === JSON.stringify(documento)) return { acao: 'em-dia', caminho };
  fs.writeFileSync(caminho, textoDe(mesclado));
  return { acao: 'atualizada', caminho };
}

