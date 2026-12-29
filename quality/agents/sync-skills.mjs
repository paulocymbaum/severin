#!/usr/bin/env node
// Põe em dia a projeção do índice de skills nos hosts que não as descobrem sozinhos: o carrier de cada
// host instalado (Cursor, VS Code, Kiro, Antigravity, JetBrains) recebe a tabela "skill → quando abrir",
// gerada dos frontmatters de .claude/skills (quality/lib/skills-index.mjs — a mesma fonte do índice do
// Cline, que segue com o sync-clinerules). O init já grava os carriers com o índice; este sync serve ao
// hospedeiro que acrescentou ou mudou uma skill. Host não instalado não nasce aqui: carrier é criado pelo
// init, e arquivo alheio no caminho do carrier não é tocado.
//   node quality/agents/sync-skills.mjs          grava/atualiza os carriers instalados
//   node quality/agents/sync-skills.mjs --check  só verifica (CI e testes); reprova (exit 1) se divergir
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../lib/util.mjs';
import { isMain } from '../lib/is-main.mjs';
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, problemasComuns, primeiroMotivo } from '../lib/cli.mjs';
import { resolveHosts, carrierFor } from '../lib/hosts.mjs';
import { lerSkillsComMatriz } from '../lib/skills-index.mjs';

/** Nome do projeto que o carrier já traz na linha `Projeto:` — o sync preserva o que o init gravou; null quando o arquivo não é um carrier do harness. */
const nomeNoCarrier = (conteudo) => (/^Projeto: (.+)$/m.exec(conteudo) ?? [])[1] ?? null;

/**
 * Compara o carrier de cada host que tem um (e cujo arquivo já existe no root) com o conteúdo que ele
 * deveria ter; regrava fora de --check. Devolve os caminhos em drift.
 */
export function syncSkills(root, { check = false } = {}) {
  const skills = lerSkillsComMatriz(root);
  const drift = [];
  for (const host of resolveHosts(root).hosts) {
    if (!host.carrier) continue;
    const caminho = path.join(root, host.carrier.path);
    if (!fs.existsSync(caminho)) continue;
    const atual = fs.readFileSync(caminho, 'utf8');
    const nome = nomeNoCarrier(atual);
    if (nome === null) continue;
    const esperado = carrierFor(host, nome, skills).content;
    if (atual === esperado) continue;
    drift.push(host.carrier.path);
    if (!check) fs.writeFileSync(caminho, esperado);
  }
  return drift;
}

const AJUDA = textoAjuda({
  programa: 'node quality/agents/sync-skills.mjs',
  usos: '[--check]',
  descricao: 'Põe em dia o índice de skills nos carriers dos hosts que não as descobrem sozinho (Cursor, VS Code,\nKiro, Antigravity, JetBrains): a tabela "skill → quando abrir", gerada dos frontmatters de .claude/skills.',
  opcoes: [['--check', 'só verifica; reprova (exit 1) se algum carrier divergir — CI e testes']],
  codigos: [
    ['0', 'carriers em sincronia (ou atualizados)'],
    ['1', '--check: carrier fora de sincronia (a mensagem diz quais)'],
    ['2', 'pedido inválido: flag desconhecida'],
  ],
});

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
  const motivo = primeiroMotivo(problemasComuns(argv, { aceitas: ['--check'] }));
  if (motivo) usoInvalido(motivo, AJUDA);
  const check = argv.includes('--check');
  const drift = syncSkills(repoRoot(), { check });
  if (check && drift.length) {
    process.stderr.write(`✗ carriers fora de sincronia (${drift.join(', ')}). Rode: node quality/agents/sync-skills.mjs\n`);
    process.exit(EXIT.FALHA);
  }
  process.stdout.write(check ? 'ok: carriers com o índice de skills em sincronia\n' : `índice de skills: ${drift.length ? `atualizado em ${drift.join(', ')}` : 'nada a mudar'}\n`);
}
