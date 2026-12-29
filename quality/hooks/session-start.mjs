#!/usr/bin/env node
// SessionStart: prepara ferramentas, limpa estado antigo e informa o agente (no idioma do perfil:
// en default, pt-BR ou es) sobre os gates ativos — e pede que ele responda nesse idioma.
import { readStdinJson } from '../lib/util.mjs';
import { lizardCommand, warmLizard, toolInventory } from '../lib/tools.mjs';
import { pruneState } from '../lib/state.mjs';
import { loadLimits } from '../lib/limits.mjs';
import { resumoRecursos } from '../lib/recursos.mjs';
import { t, idioma } from '../lib/messages.mjs';
import { repoRoot } from '../lib/util.mjs';
import { graphifyAvailable, graphStatus } from '../lib/search-guard.mjs';
import { healGraphLink } from '../lib/graph-storage.mjs';
import { graphHint } from '../lib/search-message.mjs';

try {
  readStdinJson();
  // Sem git NÃO silencia: o contexto de gates/ferramentas continua válido em hospedeiro novo
  // (a evidência por hash é que requer git — documentado em docs/harness/02-ciclo-de-sessao.md).
  pruneState();
  if (!lizardCommand()) warmLizard();
  const inv = toolInventory();
  const tools = Object.entries(inv).map(([k, v]) => `${k} ${v ? '✔' : '✘'}`).join(', ');
  // Orçamento de recursos derivado desta máquina (doc 10): o agente sabe que o ritmo varia.
  const resumo = resumoRecursos({ limites: loadLimits() });
  // Dica do grafo (ausente ou velho) só faz sentido com a CLI instalada e a guarda ligada.
  healGraphLink(repoRoot());
  const hint = graphifyAvailable() && process.env.GRAPHIFY_HOOK_STRICT !== '0' ? graphHint(graphStatus(repoRoot())) : null;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: [idioma(), t('hook.session', { tools }), t('hook.session.recursos', { resumo: resumo.linhaOrcamento }), hint].filter(Boolean).join('\n') },
  }));
} catch (err) {
  // Um hook de qualidade nunca deve impedir a sessão de começar.
  process.stderr.write(`quality/session-start: ${err.message}\n`);
}
process.exit(0);
