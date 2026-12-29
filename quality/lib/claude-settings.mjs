// Merge de `.claude/settings.json` do hospedeiro com o do harness (Claude Code).
// O arquivo do host é DELE: permissões, env, model e hooks próprios ficam exatamente como estão; o
// harness só (1) acrescenta suas permissões e hooks e (2) troca as entradas DELE que já existiam
// (versões velhas de re-init) pelas atuais. "É do harness" não é lista de nome: é o caminho citado
// na entrada (hook ou permissão) estar entre os arquivos que o init gravou — assim um hook próprio
// do host em .claude/hooks/ nunca é confundido com o nosso.
import fs from 'node:fs';
import path from 'node:path';

const CAMINHOS = /(?:\$CLAUDE_PROJECT_DIR\/|(?<=[\s"'(]))((?:quality|\.claude)\/[A-Za-z0-9_./-]+)/g;

/** Caminhos de arquivos citados numa entrada (comando de hook ou regra de permissão). */
function caminhosDe(texto) {
  return [...String(texto).matchAll(CAMINHOS)].map((m) => m[1].replace(/[.,;:)]+$/, ''));
}

/** A entrada de hook ({ matcher?, hooks: [{ command }] }) cita só material do harness? */
function entradaDoHarness(entrada, ehDoHarness) {
  const comandos = ((entrada && entrada.hooks) || []).map((h) => h && h.command).filter(Boolean);
  return comandos.length > 0 && comandos.every((c) => caminhosDe(c).some(ehDoHarness));
}

function mesclarHooks(atual, harness, ehDoHarness) {
  const eventos = [...new Set([...Object.keys(atual || {}), ...Object.keys(harness || {})])];
  const saida = {};
  for (const evento of eventos) {
    const doHost = (atual && Array.isArray(atual[evento]) ? atual[evento] : []).filter((entrada) => !entradaDoHarness(entrada, ehDoHarness));
    const doHarness = (harness && Array.isArray(harness[evento]) ? harness[evento] : []).filter((entrada) => entradaDoHarness(entrada, ehDoHarness));
    saida[evento] = [...doHost, ...doHarness];
  }
  return saida;
}

/** permissions: listas (allow/deny/ask…) = as do host (as que não são do harness) + as atuais do
 *  harness; escalares (defaultMode…) são do host. Entrada do harness: cita material do manifesto (ex.:
 *  `Bash(node quality/run.mjs *)`) OU é idêntica a uma que o harness declara (ex.: `Read(.env)`, que não
 *  cita caminho) — sem o segundo critério uma negação sem caminho se perderia no merge. */
function mesclarPermissoes(atual, harness, ehDoHarness) {
  const saida = Object.assign({}, atual || {});
  for (const [regra, valor] of Object.entries(harness || {})) {
    if (!Array.isArray(valor)) { if (!(regra in saida)) saida[regra] = valor; continue; }
    const doHarness = (item) => valor.includes(item) || caminhosDe(item).some(ehDoHarness);
    const doHost = (Array.isArray(saida[regra]) ? saida[regra] : []).filter((item) => !doHarness(item));
    saida[regra] = [...doHost, ...valor.filter((item) => !doHost.includes(item))];
  }
  return saida;
}

/** Settings mesclados: chaves do host na frente e intactas; `permissions` e `hooks` mesclados;
 *  chave do harness que o host não tem é acrescentada. Puro — recebe o critério de posse. */
export function mesclarSettingsClaude(atual, harness, ehDoHarness) {
  const base = atual && typeof atual === 'object' && !Array.isArray(atual) ? atual : {};
  const novo = harness && typeof harness === 'object' ? harness : {};
  const saida = Object.assign({}, base);
  for (const [chave, valor] of Object.entries(novo)) {
    if (!(chave in saida) && chave !== 'permissions' && chave !== 'hooks') saida[chave] = valor;
  }
  saida.permissions = mesclarPermissoes(base.permissions, novo.permissions, ehDoHarness);
  saida.hooks = mesclarHooks(base.hooks, novo.hooks, ehDoHarness);
  return saida;
}

/** Instala/repõe o settings do harness no destino: criada (não havia arquivo), em-dia, atualizada
 *  (merge preserva tudo que é do host) ou preservada (o arquivo do host não é JSON legível — o
 *  harness não sobrescreve arquivo alheio; os hooks do Claude Code ficam por conta do dono). */
export function instalarSettingsClaude(destino, rel, settingsDoHarness, ehDoHarness) {
  const caminho = path.join(destino, rel);
  if (!fs.existsSync(caminho)) {
    fs.mkdirSync(path.dirname(caminho), { recursive: true });
    fs.writeFileSync(caminho, `${JSON.stringify(settingsDoHarness, null, 2)}\n`);
    return { acao: 'criada', caminho };
  }
  const atual = fs.readFileSync(caminho, 'utf8');
  let documento = null;
  try { documento = JSON.parse(atual); } catch { documento = null; }
  if (!documento || typeof documento !== 'object' || Array.isArray(documento)) {
    return { acao: 'preservada', caminho, motivo: 'o arquivo existente não é JSON legível' };
  }
  const mesclado = mesclarSettingsClaude(documento, settingsDoHarness, ehDoHarness);
  const texto = `${JSON.stringify(mesclado, null, 2)}\n`;
  if (texto === atual) return { acao: 'em-dia', caminho };
  if (JSON.stringify(mesclado) === JSON.stringify(documento)) return { acao: 'em-dia', caminho };
  fs.writeFileSync(caminho, texto);
  return { acao: 'atualizada', caminho };
}
