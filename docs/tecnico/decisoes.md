# Decisões

O registro completo, com data e razão, é [05-DECISOES.md](../05-DECISOES.md). Os ADRs estão em [docs/adr](../adr). Esta página lista as decisões que mais moldam o produto.

| Decisão | Efeito | Onde |
|---|---|---|
| Isolamento por organização com RLS no PostgreSQL | Toda consulta passa por `withTenant`. A aplicação não tem bypass | ADR 0002 |
| Temporal como motor de workflows | Jobs, IA e sincronizações são workflows com retentativa | ADR 0003 |
| Autenticação própria, sem Keycloak | O ADR 0004 está vencido. Decisão do dono em 09/09/2026 | [05-DECISOES.md](../05-DECISOES.md) |
| Camada de IA própria, com contrato único de gateway | O CMCRM envia só o tipo de tarefa. Quem escolhe o modelo é o CMSaaS | ADR 0005, 0011 |
| Fronteira externa por MCP | Agentes externos entram por uma porta controlada | ADR 0006 |
| Topologia dedicada | Uma instalação por cliente, em Compose; Kubernetes no modo operado | ADR 0012 |
| Integração com o CMSaaS | Heartbeat, licença e custo de IA centralizados | ADR 0013 |
| Integração com o PreSales por contrato versionado | Handoff de demandas por `external/presales/v1` | ADR 0014 |
| Enriquecimento de oportunidade por edital | Leitura do edital por IA sugere campos da ficha | ADR 0015 |
| Produto instalado não fala com fornecedor externo | CNPJ e IA passam pelo CMSaaS | [04-INTEGRACOES.md](../04-INTEGRACOES.md) |
| Integração entre sistemas por Tailscale | Nome MagicDNS completo, nunca IP de LAN. Dev com dev, demo com demo | [05-DECISOES.md](../05-DECISOES.md) |
| Login único com o CMIaM, em modo `local` por padrão | Nada muda até o modo gerido ser ligado | [01-ARQUITETURA.md](../01-ARQUITETURA.md) |
| Backup só de banco, restauração sempre em banco novo | Nunca restaurar sobre o banco vivo | [operação](operacao.md) |
