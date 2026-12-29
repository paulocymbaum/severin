---
titulo: Gitflow determinístico
atualizado: 2026-11-21
fontes: [quality/hooks/pre-bash-gitflow.mjs, quality/hooks/post-bash-gitflow.mjs, quality/lib/gitflow.mjs, quality/lib/gitstate.mjs, .claude/skills/gitflow/SKILL.md, .claude/rules/gitflow-branches.md]
---

# 5. Gitflow determinístico

## Propósito

O repositório é compartilhado: todo push é observado por pessoas e pela esteira. O gitflow do projeto hospedeiro é garantido por **hooks determinísticos**, não pela memória do agente — taxonomia de branches, branch pai correta, matriz de merges, sincronização obrigatória com origin e runbook de conflitos, com mensagens acionáveis em pt-BR. As regras completas e as receitas: [skill gitflow](../../.claude/skills/gitflow/SKILL.md) e regra [gitflow-branches](../../.claude/rules/gitflow-branches.md).

## Quando dispara

`PreToolUse`/`PostToolUse` de **Bash** (etapas 2 e 3 do despachante, doc 04): criação de branch, merge, commit, pull, push, rebase/reset, delete.

## Peças e arquivos

| Arquivo | Responsabilidade |
|---|---|
| `quality/hooks/pre-bash-gitflow.mjs` | Taxonomia + branch pai na criação (pai sincronizada com origin; startPoint explícito aceito); matriz de merge (inclui `release/x.y.z → RELEASE` para o merge local); commit/push direto em main/develop negado (develop só recebe merge; push de main é liberado pelo opt-in `gitflow.pushMain` do perfil — ex.: trunk sem esteira); **push em RELEASE sem merge commit negado com o comando de retomada do `release-bump.mjs`** (QG-025); pull de trabalho exige `--rebase`; push só com merge commit no develop e sincronizado; `--force` negado (após rebase: `--force-with-lease`, nunca em main/develop/release); delete de main/develop negado; **força e delete são lidos em toda forma que o git aceita** (`-fv`, `--de`, `--force-with-lease=…`, `-c push.force=true`, `remote.*.mirror`), `--mirror` negado à parte, `--all` avalia cada branch permanente; `git pull <remote> <branch>` sem `--rebase` passa pela matriz de merge; cherry-pick em branch permanente é commit direto (negado); remote inacessível pede confirmação humana; **cada comando é avaliado contra o repo ONDE RODA** — o cwd acompanha `cd`/`git -C` (subdiretório resolve para o repo real): repo alvo com harness → perfil DELE; sem harness → nota de auditoria (não bloqueia — o fluxo da sessão nunca decide por outro repo); a contagem atrás/divergido imprime de qual repo veio **e os hashes curtos dos commits que a compõem** (máx. 5, "+N" além — auditoria do número que bloqueou) |
| `quality/hooks/post-bash-gitflow.mjs` | Detecta conflito (merge/rebase/cherry-pick) e **para o fluxo** com runbook: arquivos em conflito, passos por operação, como publicar depois, como abortar; enquanto houver conflito, o Pre nega qualquer git que não seja de resolução |
| `quality/hooks/git-identity-guard.mjs` | Hook **core** de git (`pre-commit`/`pre-push`): commit e push tocando `main` só passam com identidade (autor ou committer) na allowlist do clone (`git config chirossweloopharness.allowed-emails`, semeada pelo `install.mjs` com o `user.email` do dono); allowlist vazia nega (sem lista, qualquer conta passaria). No `pre-push`, cada commit novo levado a `main` precisa ter autor **e** committer na allowlist — alcança o commit feito com `--no-verify` ou noutro clone. Barreira definitiva contra outra conta é o branch protection do GitHub |
| `quality/lib/gitflow.mjs` | Política pura: taxonomia, matriz, decisões, parser |
| `quality/lib/gitstate.mjs` | Branch atual, estado de conflito, sync com origin |
| `quality/messages.pt-BR.json` | Mensagens (`gitflow.*`) |

## Exemplo SaaS canônico e matriz

```text
MAIN → DEVELOP → FEAT ⇄ DEVELOP (versão) → RELEASE (PIPELINE ou LOCAL) → MAIN
```

| Tipo | Nasce de | Volta para | Nome | Commit direto |
|---|---|---|---|---|
| `feat/` | develop | develop | `feat/<slug>` | não (só via merge) |
| `fix/` | develop | develop | `fix/<slug>` | não |
| `chore/` | develop | develop | `chore/<slug>` | não |
| `hotfix/` | main | main + develop (backmerge) | `hotfix/<slug>` | sim (estabilização) |
| `release/` | develop | main + RELEASE + develop (backmerge) | `release/x.y.z[-sufixo]` | via fix/ e hotfix/ |

Bloqueios de merge: main ← feat/fix/chore/develop; develop ← main ou branch fora da taxonomia; trabalho ← trabalho/main; hotfix ← develop; release ← develop/feat/main. **Publicar main é papel da esteira da release — ou do gêmeo local (doc 06) quando a esteira está sem minutos.**

## Exemplo SaaS passo a passo (receitas resumidas)

```bash
# Feature (FEAT ⇄ DEVELOP)
git switch develop && git pull --ff-only && git switch -c feat/<slug>
# … trabalho, commits …
git push -u origin feat/<slug>
git switch develop && git merge feat/<slug> && git push origin develop

# Hotfix (main → main + develop)
git switch main && git pull --ff-only && git switch -c hotfix/<slug>
# … correção …
git push -u origin hotfix/<slug>          # merge em main via PR/patch
git switch develop && git merge hotfix/<slug> && git push origin develop

# Release (develop → release/x.y.z → RELEASE/main/develop) — doc 06
```

```mermaid
flowchart TD
  C["git switch -c …"] --> P{"branch pai correta e<br/>sincronizada com origin?"}
  P -- não --> X1["negado: mensagem diz o pai certo"]
  P -- sim --> M["trabalho, commits"]
  M --> PU["git push / merge"]
  PU --> MAT{"matriz de merges"}
  MAT -- fora --> X2["negado: caminho certo na mensagem"]
  MAT -- ok --> S{"origin sincronizado?"}
  S -- "atrás" --> RB["pull --rebase (trabalho)"]
  S -- divergido --> RB
  RB --> S
  S -- ok --> DONE["publicado"]
  DONE --> CONF{"conflito?"}
  CONF -- sim --> RUN["post-bash para o fluxo:<br/>arquivos, passos, abortar"]
  RUN --> RES["resolver → add → concluir → publicar"]
  RES --> DONE
```

## Opt-in: merge em main (`gitflow.mergeEmMain`)

Por padrão, main não recebe merge do agente — quem publica main é a esteira de release ou o dono.
O **opt-in** do onboarding inicial muda isso por hospedeiro:

- **Onde vive:** o perfil do hospedeiro (`quality/profile/<nome>.json`) → `"gitflow": { "mergeEmMain": true }`.
- **Como é decidido:** pergunta explícita da entrevista do onboarding (`onboarding-assessment`,
  bloco 7 — "main recebe merge direto do agente, ou só via esteira/PR?") e flag do instalador
  (`harness-init --merge-em-main`). O stub semeado traz a chave `mergeEmMain: false` — sempre
  explícita, para o dono virar depois.
- **O que habilita:** com ligado, `mergeDecision` aceita em main o trabalho da taxonomia declarada
  e a família main (incluindo `origin/main` — a integração do main publicado, caso que motivou o
  opt-in). O que a matriz `mergeOk` do perfil já permite continua valendo sem o opt-in.
- **O que NÃO muda:** commit direto em main segue bloqueado. Push em main continua negado por
  padrão — salvo o segundo opt-in abaixo.
- **Desligado:** o hook nega com `gitflow.merge.mainOptIn` — a mensagem ensina as duas portas
  (flag do init e campo do perfil).
- **Schema:** `gitflow.mergeEmMain` é booleano opcional; tipo errado vira erro de schema (o gate de
  perfil reprova).

## Opt-in: push em main (`gitflow.pushMain`)

Para hospedeiros trunk **sem esteira de release** (o workflow do npm publica direto do main, por
exemplo), o dono pode autorizar o agente a **empurrar** main:

- **Onde vive:** o perfil do hospedeiro → `"gitflow": { "pushMain": true }`. É opt-in **só de
  perfil** (sem flag de instalador): a decisão é do dono, editada à mão.
- **O que habilita:** `pushDecision` libera push de trabalho em main (inclusive refspec
  `feat/x:main` e fast-forward sem merge commit). O allow sai **com audit trail** no transcript
  (`gitflow.push.mainOptin` — "push autorizado pelo opt-in…"), então push de agente nunca é
  indistinguível de push do dono.
- **O que NÃO muda em nenhuma hipótese:** `--force`/`--force-with-lease` e delete de main
  continuam negados; commit direto em main segue bloqueado; a identidade do commit passa pelo
  `git-identity-guard` como antes.
- **Como o hook lê as opções (revisão de 2026-12-20):** por prefixo, não por token exato. Cluster
  curto (`-fv` contém `-f`), `--opcao=valor` e prefixo de opção longa (`--forc`, `--de`) contam como
  a opção; a config da linha de comando (`-c push.force=true`, `-c remote.x.mirror=true`) muda o
  significado do push e é lida; `--mirror` nega com `gitflow.push.mirror`; `--all`/`--branches`
  tornam cada branch permanente um alvo. O guard é conservador de propósito — negar a mais nunca
  reescreve `main`; negar a menos, sim. Falsos positivos conhecidos são opções que começam com as
  mesmas letras (`--follow-tags` não é `--force`) e estão cobertos em `quality/test/gitflow.test.mjs`.
- **Desligado (default):** o hook nega com `gitflow.push.main` — a mensagem ensina o opt-in.
- **Schema:** `gitflow.pushMain` é booleano opcional; tipo errado vira erro de schema.
- **Risco residual aceito pelo dono:** o opt-in vive num arquivo que o agente também pode escrever —
  virar `pushMain` no working tree não deixa trilho e não pede confirmação; o trilho do allow é
  apenas de transcript (não há artefato durável nem server-side). A barreira forte continua sendo o
  `git-identity-guard` (allowlist do dono no pre-push) e o branch protection do GitHub. Postura
  revisável: mover o opt-in para armazenamento fora do repo (`~/.config/chiros-swe-loop-harness/`).
- **Depende do host:** o audit trail do allow aparece no Claude Code e no Cline (transcript/contexto);
  no OpenCode a ponte o entrega como metadata da tool. Em hosts sem ponte de hooks, o motor via CLI
  não produz trilho — os gates seguem valendo.

## Modos de falha e runbook

- **"hotfix/ nasce de main":** a mensagem traz o pai correto — refazer o `switch -c` do jeito indicado.
- **Commit/push em main de outra conta:** o hook core `git-identity-guard.mjs` nega com a allowlist impressa. Dono do clone: `git config --add chirossweloopharness.allowed-emails <email>`; conta nova legítima entra na allowlist, nunca se desliga a guarda. Hook local se contorna com `--no-verify`. `git -c user.email=…` e `--author` de outra conta também são negados (o git repassa os dois ao hook); commit já feito com identidade estranha é barrado no `pre-push`, que lista os commits fora da allowlist.
- **Barreira server-side (repo `paulocymbaum/chiros-swe-loop-harness`, desde 2026-11-28):** branch protection em `main` com force-push/delete negados e `enforce_admins` (vale para o próprio owner). Em repo **pessoal** o GitHub não tem allowlist de push por usuário (`restrictions` só em repos de organização); a garantia de contas é estrutural — só owner e colaboradores convidados têm push (conferido: único colaborador é o dono). Em repo de organização, adicionar `restrictions.users` com a conta do dono.
- **Push de develop negado:** develop só aceita merge commit no HEAD; volte para a branch de trabalho e abra o PR/merge.
- **Conflito:** seguir o runbook impresso (`git status` → resolver blocos → `git add` → `git commit`/`git rebase --continue`/`git cherry-pick --continue` → publicar). Nunca contornar com `--no-verify` ou trocar de branch para driblar.
- **Remote inacessível:** o hook pede confirmação humana em vez de operar sem sync.
- **Erro clássico:** commitar direto na `RELEASE`/`main` — sempre `git branch --show-current` antes do primeiro `Edit`.

## Testes que provam o comportamento

`node --test quality/test/gitflow.test.mjs quality/test/gitflow-hooks.test.mjs` (política e hooks, por arquivo).

## Fontes

- [pre-bash-gitflow.mjs](../../quality/hooks/pre-bash-gitflow.mjs) · [post-bash-gitflow.mjs](../../quality/hooks/post-bash-gitflow.mjs) · [gitflow.mjs](../../quality/lib/gitflow.mjs)
- [SKILL.md do gitflow](../../.claude/skills/gitflow/SKILL.md) · [gitflow-branches.md](../../.claude/rules/gitflow-branches.md)

