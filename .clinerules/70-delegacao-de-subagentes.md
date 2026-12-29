<!-- GERADO por quality/agents/sync-clinerules.mjs a partir de .claude/rules/delegacao-de-subagentes.md. Não edite aqui. -->

# Regra de delegação — papel do ciclo só vira subagente onde há hook de handoff

Aplicada em toda sessão (Claude Code, Cline, OpenCode e demais agentes). Detalhe: `docs/harness/11-agentes-e-skills.md`.

## Regra

1. **No Claude Code**, os papéis de `.claude/agents/` rodam como subagentes (`Agent tool` com `subagent_type=<papel>`) e o hook `SubagentStop` grava o handoff. Delegue só nos pontos explícitos do ciclo.
2. **Em qualquer outro host, a sessão principal executa o papel**: leia o arquivo do papel em `.claude/agents/`, siga-o e registre o handoff com `node quality/delivery/handoff.mjs gravar <arquivo.md>`.
3. **Não delegue papel do ciclo a subagente genérico** (`spawn_agent` do Cline CLI/Desktop, `subagent` do OpenCode): ele não tem o arquivo de papel, não dispara o hook de handoff e pode disparar novos subagentes.
4. **Subagente não dispara subagente**: nenhum `tools:` de papel lista `Agent`/`Task`. Papel citado em skill ou doc do harness precisa existir em `.claude/agents/`. O gate EG-AGENTES confere os dois.
5. **Handoff sempre**: com ou sem subagente, a fase só termina com o bloco `## HANDOFF` válido.
6. **Teto de paralelismo**: no máximo 3 subagentes simultâneos, um por tarefa — nunca dois papéis sobre a mesma tarefa ao mesmo tempo. A skill manda delegar o investigador-de-spec "para cada tarefa pendente": é em lotes de até 3, não uma chamada por tarefa de uma vez. O teto é texto (nenhum hook o mede); no OpenCode ele não se aplica porque a config gerada nega `subagent`. O EG-AGENTES confere que a skill repete o número.

## Erro que já aconteceu (não repita)

- A skill `entrega-em-ciclo` mandava delegar a `revisor-de-dominio` e o papel não existia em `.claude/agents/`; nenhuma das listas de papéis era conferida por teste. Hoje o EG-AGENTES amarra skill, docs, settings e hook.
