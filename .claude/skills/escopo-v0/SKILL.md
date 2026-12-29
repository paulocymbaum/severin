---
name: escopo-v0
description: Fatiar um pedido ou spec em V0 — o menor incremento fim-a-fim que fecha o veredito pronto com gates verdes — e diferir V1/V2 para o backlog ou parking-lot, evitando features grandes e complexas sem necessidade. Use quando o usuário pedir "V0", "MVP", "versão mínima", pedir para reduzir/cortar escopo, ou quando um spec cresceu além do que uma sessão implementa.
---

## Escopo

Esta skill existe para **reduzir** escopo, nunca para ampliá-lo: nada além do V0 — ele fecha o veredito pedido e V1/V2 viram cards, não trabalho desta sessão. Ação com efeito externo ou irreversível (deploy, publish/release, merge em `main`, push, apagar dados, escrever em serviço de terceiros como o Jira) **só ocorre se for literalmente a tarefa** ou com aprovação explícita do dono — em caso de dúvida, pare e confirme antes de agir.

> **Neste harness:** aplica o princípio "menor mudança que fecha a tarefa" (AGENTS.md §1) na
> frente de entrada do ciclo: o V0 vira a primeira tarefa do `backlog.json` (spec ready antes
> de codificar, doc 07); V1/V2 viram cards futuros via `product-owner`. Gates e homologação
> não são negociáveis — V0 não é atalho de qualidade.

# Escopo V0

## 1. Definição

**V0 = o menor caminho fim-a-fim que um usuário consegue percorrer, com gates verdes e
veredito pronto.** V0 não é protótipo (tem gates, teste e entrega) nem versão completa
(não tem o que ninguém pediu). Se não fecha fim-a-fim, são **dois V0s** — não um V0 grande.

## 2. Testes de corte — o que NUNCA entra no V0

| Padrão de excesso | Corte porque |
|---|---|
| Abstração sem segundo chamador | você está adivinhando o futuro |
| Feature/flag que ninguém pediu | custo agora, valor zero agora |
| Configuração/opcionalidade | hardcode o valor; generizar quando houver o 2º caso |
| i18n, telemetria, dark mode | não fazem o caminho fim-a-fim existir |
| Performance prematura | gates pegam o mecânico; otimize quando medir |
| UI polida / estados exóticos | funcional primeiro; `frontend-ui-ux` no V1 |
| Migração "para o futuro" | V0 usa o estado atual; migrar quando o V1 exigir |

Cada corte é uma **decisão registrada** no spec (seção "Fora do V0"), não na cabeça.

## 3. Procedimento

1. Liste as capacidades do pedido (uma linha cada, sem design).
2. Marque cada uma: **Essencial** (o caminho fim-a-fim não existe sem ela) / **Agora-não**.
3. **V0** = só as Essenciais. Se ainda estiver grande, fatie por corte vertical (menos
   capacidades), nunca por camada (só backend, só tela).
4. O que sobrou vira V1/V2: cards no backlog (`product-owner`) ou linha no parking-lot
   (`brainstorm-ideias`).

## 4. Formato de saída

~~~markdown
# V0: <pedido>

**O V0 prova:** <a pergunta que o V0 responde / o valor fim-a-fim>
| Fase | Capacidade | Por quê | Custo (arquivos) |
|---|---|---|---|
| V0 | <capacidade> | essencial — fecha fim-a-fim | <~arquivos> |
| V1 | <capacidade> | agora-não: <motivo do corte> | — |
| V2 | <capacidade> | agora-não: <motivo do corte> | — |

**Risco do V0:** <o que o V0 NÃO responde e pode invalidar o V1>
~~~

## 5. Anti-abusos

- **V0 não pula gates nem homologação** — o veredito "pronto" vale igual; sem gates é
  protótipo, e protótipo não entra na main.
- **"V0" não desculpa zero teste** — o caminho V0 fecha com o teste da convenção do vizinho
  (`mapear-testes` mostra onde ele nasce).
- **V0 grande é sinal de corte faltando** — se a tabela do V0 tem mais de ~5 capacidades,
  refaça a pergunta 2: o que você classificou como Essencial que é só Essencial *para o
  V1*?
- **Corte não é decisão silenciosa** — o spec carrega a seção "Fora do V0"; quem ler o
  card entende por que a feature não está lá.

## Fonte

Skill original do chiros-swe-loop-harness (princípio: AGENTS.md §1 "menor mudança que fecha a
tarefa"). Pares: `product-owner` (vira V1/V2 em cards), `planejador` (ordena o V0 em
tarefas), `entrega-em-ciclo` (executa). Índice vivo: AGENTS.md §7.

