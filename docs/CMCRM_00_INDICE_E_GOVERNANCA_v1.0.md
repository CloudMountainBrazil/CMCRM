# CMCRM — Pacote de Definição de Produto v1.0  
  
**Data de consolidação:** 28 de julho de 2026   
**Status:** conceito funcional consolidado; desenvolvimento de produção bloqueado até aprovação do protótipo navegável e dos spikes tecnológicos   
**Produto:** CMCRM — nome provisório   
**Empresa:** CloudMountain   
**Idioma normativo:** português do Brasil  
  
---  
  
## 1. Finalidade deste pacote  
  
Este conjunto de documentos transforma o brainstorm do CMCRM em uma base organizada para decisões de produto, experiência, arquitetura e implementação.  
  
O pacote **não autoriza o início imediato do desenvolvimento**. A sequência obrigatória é:  
  
1. consolidar conceito, escopo, modelo de dados, agentes e permissões;  
2. aprovar a arquitetura da informação;  
3. validar as jornadas completas e suas exceções;  
4. aprovar os wireframes funcionais;  
5. aprovar um protótipo navegável com dados realistas;  
6. concluir os spikes tecnológicos obrigatórios;  
7. somente então produzir o PRD executável e o plano de construção.  
  
Nenhum agente de desenvolvimento deve interpretar estes documentos como autorização para implementar funcionalidades sem uma especificação de entrega delimitada e aprovada.  
  
---  
  
## 1.1 Repositório oficial e acesso  
  
**Repositório oficial:** `https://github.com/ASFKM/CMCRM` (privado). É a origem canônica a partir de 04/08/2026 — histórico completo (Gates B–D, ADRs dos spikes do Gate E) migrado para lá.  
  
**Cópia de trabalho canônica:** host `cmcrm-dev-01` (192.168.3.197), diretório `/home/sakae/projects/cmcrm`, branch `master`. É onde os spikes do Gate E e o desenvolvimento do Gate F rodam — não um checkout descartável.  
  
**Acesso de push:** via deploy key SSH dedicada ao repositório (`~/.ssh/cmcrm_github_deploy_ed25519` no host `cmcrm-dev-01`, alias `github-cmcrm` em `~/.ssh/config`, remote `origin` configurado como `github-cmcrm:ASFKM/CMCRM.git`). A chave privada não sai do host; qualquer outra máquina que precisar dar push precisa de sua própria deploy key ou de acesso equivalente, nunca reaproveitando esta.  
  
**Protocolo de commit:** cada spike/fase do Gate E (doc 09 §6) commita o próprio trabalho ao concluir — não há commit automático de trabalho em andamento de outra sessão paralela, mesmo que compartilhe o mesmo diretório.  
  
---  
  
## 2. Documentos do pacote  
  
| Ordem | Documento | Função |  
|---|---|---|  
| 00 | `CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md` | Índice, precedência, gates e regras de condução |  
| 01 | `CMCRM_01_CONCEITO_MODELO_FUNCIONAL_E_PERMISSOES_v1.0.md` | Fonte de verdade do produto, domínio comercial, agentes, permissões e Release 1 |  
| 02 | `CMCRM_02_ARQUITETURA_DA_INFORMACAO_v1.0.md` | Navegação, taxonomia, hierarquia de conteúdo, páginas e padrões de interação |  
| 03 | `CMCRM_03_JORNADAS_DETALHADAS_v1.0.md` | Jornadas ponta a ponta, estados alternativos, falhas e critérios de sucesso |  
| 04 | `CMCRM_04_WIREFRAMES_FUNCIONAIS_v1.0.md` | Wireframes textuais, composição das telas e regras visuais funcionais |  
| 05 | `CMCRM_05_ESPECIFICACAO_PROTOTIPO_NAVEGAVEL_v1.0.md` | Escopo, entregáveis, dados, testes e critérios de aprovação do protótipo |  
| 06 | `CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` | Investigação tecnológica, baseline recomendada, riscos, ADRs e spikes |  
| 07 | `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` | Registro de decisões abertas do doc 01 §21 e validação dos Gates B/C/D |  
| 08 | `CMCRM_08_PLANO_GATE_D_PROTOTIPO_v1.0.md` | Plano de implementação em 16 fases do protótipo navegável (Gate D) |  
| 09 | `CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` | Sequenciamento dos 12 spikes técnicos do Gate E e critério de saída para o PRD executável |  
| 10 | `CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md` | Plano de implementação em 15 fases (0-14) do backend/frontend de produção (Gate F), autorizado diretamente pelo proprietário do produto |  
| 11 | `CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md` | Checklist de release-readiness (segurança/e2e/instalação dedicada), runbook de deploy (dedicado + SaaS) e declaração formal de fechamento do Gate F, produzido na Fase 14 |  
  
---  
  
## 3. Precedência normativa  
  
Em caso de conflito, prevalece a ordem abaixo:  
  
1. decisões explícitas aprovadas pelo proprietário do produto;  
2. documento 01 — conceito e modelo funcional;  
3. documento 02 — arquitetura da informação;  
4. documento 03 — jornadas;  
5. documento 04 — wireframes;  
6. documento 05 — protótipo;  
7. documento 06 — stack;  
8. documentos históricos do CRM Inteligente;  
9. código do protótipo anterior.  
  
O código anterior é um experimento descartável. Ele não é fonte da verdade e não pode limitar o novo desenho.  
  
---  
  
## 4. Gates de aprovação  
  
### Gate A — Produto  
  
Requer aprovação de:  
  
- proposta de valor;  
- público B2B;  
- canais;  
- objetos comerciais;  
- papéis;  
- autonomia da IA;  
- limites da Release 1.  
  
**Situação:** consolidado neste pacote.  
  
### Gate B — Informação e jornadas  
  
Requer:  
  
- mapa de navegação;  
- taxonomia;  
- jornadas principais;  
- estados vazios;  
- falhas;  
- permissões;  
- recuperação.  
  
**Situação:** aprovado em 28/07/2026 (ver `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2 para o registro da validação).  
  
### Gate C — Wireframes  
  
Requer aprovação visual de:  
  
- App Shell;  
- Meu Dia;  
- Comunicações;  
- Empresas;  
- Empresa 360;  
- Oportunidades;  
- Oportunidade 360;  
- Reuniões;  
- Aprovações;  
- Administração;  
- Setup.  
  
**Situação:** aprovado em 28/07/2026 (ver `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2 para o registro completo — wireframes de alta fidelidade das 11 telas em `design/*.html`).  
  
### Gate D — Protótipo navegável  
  
Requer:  
  
- navegação completa;  
- dados realistas;  
- densidade correta;  
- responsividade mínima;  
- estados de loading, vazio, erro e permissão;  
- execução das jornadas;  
- validação manual nas resoluções definidas;  
- ausência de IDs, mensagens técnicas e widgets de desenvolvimento.  
  
**Situação:** concluído tecnicamente em 01/08/2026 (`CMCRM_08_PLANO_GATE_D_PROTOTIPO_v1.0.md` v1.16, 16/16 fases, `VALIDATION_REPORT.md`, 17/18 critérios técnicos atendidos) — falta só o item 18 (aprovação visual final), decisão humana do proprietário do produto, ainda pendente. Corrigido em 05/08/2026 (esta linha dizia "não construído", desatualizada desde 01/08/2026).  
  
### Gate E — Tecnologia  
  
Requer a conclusão dos spikes obrigatórios do documento 06.  
  
**Situação:** os 12 spikes técnicos concluídos em 05/08/2026, ADRs 0001-0012 registrados em `docs/adr/` (`CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md`). A auditoria formal do critério de saída (doc 09 §5) não foi feita item a item — fica como trabalho paralelo recomendado, não bloqueante (ver `CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md` §0 para o registro da decisão do proprietário do produto de autorizar o Gate F sem esperar essa auditoria).  
  
### Gate F — Desenvolvimento  
  
Somente após os Gates A a E.  
  
**Situação:** FECHADO em 06/08/2026 — as 15 fases (0-14) do plano `CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md` foram executadas; escopo entregue = Gate F inteiro MENOS a Fase 13 (PreSales Bridge, bloqueada por pré-requisito externo ao CMCRM, não reaberta por decisão desta fase) e os recortes parciais já registrados das Fases 5/7 (credencial externa ausente) e 10 (parcial por escopo, não credencial) — ver a declaração formal de fechamento em `CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md` §4 para o detalhe completo, incluindo checklist de segurança e resultado da suíte E2E. Autorizado diretamente pelo proprietário do produto em 05/08/2026, antes da conclusão formal do Gate E (ver Situação do Gate E acima) — decisão explícita, topo da precedência normativa (§3 item 1), nunca revisitada durante a execução. **Correção 09/08/2026 (doc 10 §6 v1.18):** este fechamento cobria backend/RLS/segurança/E2E, nunca fidelidade visual pixel-a-pixel — `CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md` (aberto 07/08/2026 após constatação ao vivo do proprietário do produto) auditou tela a tela e corrigiu 17 divergências reais + registrou 8 gaps para decisão; não reabre nem invalida este Gate F.  
  
---  
  
## 5. Regras de condução  
  
1. Cada entrega terá um objetivo funcional e visual claramente delimitado.  
2. Build, lint e testes automatizados não substituem validação visual e de jornada.  
3. Agentes de código não podem decidir livremente identidade visual, nomenclatura, navegação ou comportamento.  
4. Alterações de escopo exigem registro no documento normativo correspondente.  
5. O design system será implementado e aprovado antes das páginas de negócio.  
6. Dados de demonstração devem representar vendas B2B reais, sem UUIDs ou textos técnicos visíveis.  
7. Nenhuma integração externa será considerada concluída apenas por mock.  
8. Funcionalidades de IA precisam registrar evidência, nível de confiança, ação e resultado.  
9. O produto deve funcionar sem IA quando a organização não contratar ou configurar um provedor.  
10. SaaS e instalação dedicada devem compartilhar o mesmo produto, com variações de implantação, não forks funcionais.  
11. O protótipo navegável será um artefato separado do repositório de produção.  
12. A cada novo módulo, a jornada será validada antes da arquitetura técnica detalhada.  
13. A interface será aprovada manualmente em desktop e mobile antes de merge.  
14. Nenhuma tela pode exibir nomes internos de eventos, tabelas, rotas, IDs ou códigos de erro.  
15. Alterações críticas da IA devem ser reversíveis ou exigir aprovação.  
16. Responsividade é obrigatória em toda tela, sem exceção: nenhum container pode ter largura máxima artificial que desperdice espaço em telas largas, e nenhum layout pode depender de rolagem horizontal evitável. Vale para wireframes do Gate C, protótipo do Gate D e produto final. Toda tela deve ser validada nas resoluções do doc 04 §23 (1366×768, 1440×900, 1920×1080, 390×844) antes de ser considerada aprovada.  
  
---  
  
## 6. Definição de pronto para iniciar o PRD executável  
  
O PRD executável poderá ser produzido quando:  
  
- as decisões abertas estiverem classificadas como aprovadas, postergadas ou rejeitadas;  
- o protótipo tiver sido aprovado;  
- os fluxos de integração tiverem sido validados;  
- a stack baseline tiver sido confirmada pelos spikes;  
- os critérios de aceite de UX tiverem medidas objetivas;  
- a Release 1 tiver uma sequência de entregas verticalizada por valor de usuário;  
- os riscos de licença e dependências externas estiverem documentados;  
- a estratégia de operação SaaS e dedicada tiver runbooks preliminares.  
  
---  
  
## 7. Registro de alterações  
  
| Versão | Data | Alteração |  
|---|---|---|  
| 1.0 | 28/07/2026 | Consolidação inicial do novo conceito do CMCRM após reinício do brainstorm |  
| 1.1 | 04/08/2026 | Adicionada seção 1.1 registrando `https://github.com/ASFKM/CMCRM` como repositório oficial e o modelo de acesso (deploy key dedicada em `cmcrm-dev-01`) |
| 1.2 | 05/08/2026 | Registrado `CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md` na tabela de documentos (§2). Corrigida a Situação do Gate D (§4), desatualizada desde 01/08/2026 ("não construído" → concluído tecnicamente, só falta aprovação visual). Atualizada a Situação do Gate E (12/12 spikes concluídos, auditoria formal do critério de saída pendente como trabalho paralelo). Adicionada Situação do Gate F: autorizado diretamente pelo proprietário do produto, antes da conclusão formal do Gate E — decisão explícita registrada em doc 10 §0. |
| 1.3 | 06/08/2026 | Gate F FECHADO — Fase 14 (última do plano) concluída. Registrado `CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md` na tabela de documentos (§2). Atualizada a Situação do Gate F (§3): de "execução em andamento a partir da Fase 0" para fechado, com o escopo entregue explicitado (Gate F menos Fase 13, bloqueada por pré-requisito externo, e menos os recortes parciais já registrados das Fases 5/7/10) — detalhe completo na declaração formal do doc 11 §4. |  
