# Política de dados — Severin [RASCUNHO — validar com o dono]

- **Segredos**: chaves de provedor LLM fluem só em runtime, via config local do usuário (fora do repo) ou env (`ANTHROPIC_API_KEY`, `CLINE_API_KEY`, `OPENROUTER_API_KEY`). Nunca commitar `.env`, token ou credencial.
- **PII**: o repositório não trata dados pessoais; sem `.env` versionado, sem bancos de dados de usuário no tree. Pack `pii-br` do harness permanece ativo como defesa (CPF/CNPJ literal reprova em diff).
- **Dados de sessão do agente** (transcripts, workspaces do usuário) ficam em armazenamento local do host; não entram no repo.
- **LGPD**: não aplicável ao produto como código-fonte; se Severin passar a processar dados de terceiros, revisar este documento e o pack do perfil antes.
- **Regra para agentes**: nenhum valor de segredo ou dado pessoal em código, log, card, commit ou doc (AGENTS.md §1.6).
