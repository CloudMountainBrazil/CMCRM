# Semente de demonstração (K-CRM-SEED)

Cenário **fictício** para a demonstração e as capturas do manual: uma integradora inventada, a **CloudMountain** (a empresa usuária do CRM na demonstração), com equipe, funis, clientes, oportunidades, propostas com desconto em cada alçada, metas, agenda, tarefas e 60 dias de histórico. Nada aqui é dado real: e-mails só em `@exemplo.invalid`, CNPJ com dígito verificador válido na raiz `99.9xx.xxx` (fora da numeração emitida) e a tag `demo-ficticio` em toda empresa, telefones no bloco `5550-01xx`.

## Como rodar

Há três formas. A padrão é a do ambiente real da demo: a organização **já existe** (a pareada com o PreSales) e as pessoas **já existem no IdP (CMIaM)**.

```
# 1) padrão — usuários do IdP, dentro da organização existente
pnpm --filter api exec tsx scripts/seed-demo.ts --org <id-da-organização>

# 2) passo separado e opcional — deixa a organização limpa para gravar
pnpm --filter api exec tsx scripts/seed-demo.ts --org <id-da-organização> --preparar-video

# 3) modo antigo (não é o padrão) — organização NOVA com contas locais e senhas
pnpm --filter api exec tsx scripts/seed-demo.ts --criar-org-local [--arquivo-de-senhas=<caminho>]
```

Em instalação dedicada, a mesma forma de `f4-senha-do-master.ts` (ver `production/infra/dedicated/INSTALACAO.md`): `docker compose -f docker-compose.install.yml exec -T api pnpm exec tsx scripts/seed-demo.ts --org <id>`.

### Modo "usuários do IdP" (`--org`)

- **Não cria conta nem senha** e não grava arquivo de senhas. Cada personagem é resolvido pelo **e-mail**, dentro da organização; só conta **ativa** vale.
- O administrador da organização (Marcos Teixeira Lima) é obrigatório: sem ele o comando para com erro claro. Os demais podem faltar.
- **Quem falta é dito**: o comando imprime "FALTAM" com e-mail, perfil e motivo, e quanto de cada entidade ficou adiado. Hoje faltam Helena Duarte e Mariana Costa até o conserto CRM-SCOPE. Tudo o que tem como dono (ou como organizadora, participante, aprovadora, cadastradora de metas) um personagem faltante **não é criado pela metade**: espera a rodada seguinte.
- **2ª rodada** (depois que os usuários existirem): rode o mesmo comando. Cria só o que faltou, atribui aos donos certos, define a gestora da equipe e não duplica nada (chave natural por entidade; a 3ª rodada grava zero, provado em `seed-demo-idp.spec.ts`).
- A equipe é do CRM, não do IdP: o comando cria as duas equipes se faltarem e põe na equipe quem ainda não tem uma (`updateUserAssignment`); se o produto recusar, vira aviso, não erro.
- Se os personagens já estão numa equipe própria (na demo 341, "Comercial", sem gestor), a semente **usa essa equipe** em vez de criar uma paralela: define a Mariana como gestora dela, e é isso que a faz gestora direta dos executivos e dona da decisão da alçada. Se a equipe já tem outro gestor, a semente não troca: avisa no relatório. Provado em `seed-demo-idp-equipe.spec.ts`.
- **A equipe é escolhida pelos membros, nunca primeiro pelo nome** (CRM-SEED6). Se uma rodada parcial anterior deixou criada, vazia, a equipe da semente, a reexecução ainda usa a equipe onde os personagens estão (cada equipe serve a um papel só). A equipe vazia fica como está (trilha: a semente não apaga nem altera); só é usada pelo nome quando nenhum personagem do papel tem equipe.
- **Quem age em cada passo é quem tem escopo sobre ele** (o produto está certo em negar aos demais). A alçada é decidida pela gestora só quando ela é o gestor direto de quem criou a proposta; senão, pelo Administrador, que o produto autoriza a decidir (na demo 341 o gestor da equipe é o pré-vendas, sem a capacidade de decidir). A tarefa concluída da semente é concluída pelo responsável, que a enxerga; o dono da oportunidade, que só a cadastrou, pode não enxergá-la. Uma rodada interrompida que deixou alçada pendente é retomada na seguinte. Provado, inclusive a 2ª rodada sem duplicar, em `seed-demo-idp-gestor-real.spec.ts`.
- Sobe os limites de SLA da organização para 30/60 dias a cada rodada (mesma razão do modo local).
- **Nome de exibição:** a semente não renomeia a organização existente; o nome de exibição da demo será ajustado pela tela (função CRM-ORGNAME, em outro lote). O produto **não oferece caminho** para trocar o nome da organização depois de criada (o campo só é gravado no bootstrap; `updateOperationalSettings` e as rotas de organização não o aceitam). A semente não força por SQL. No modo local a organização nasce como "CloudMountain".

### Passo `--preparar-video`

Separado da semente, nunca roda sozinho e exige `--org`. Usa só caminhos que o produto já tem, no contexto do administrador:
- **arquiva** (`archived`) empresas, pessoas, leads, tarefas, atividades e documentos cujo nome/título/assunto/arquivo começa com `[T0612]` ou `[HML`, e as propostas das oportunidades assim prefixadas;
- **não toca nas oportunidades**: o produto só as exclui logicamente e o dono decidiu deixar à mostra os nomes amigáveis de teste. O comando lista **id e título atual** de cada oportunidade prefixada (`oportunidades a renomear pela tela`), para renomear pela interface; sem `deleted_at`;
- **desativa** (`deactivateUser`, que encerra as sessões e mantém o histórico) os usuários cujo e-mail começa com `t0612-` ou `hml`.
Nunca há DELETE, e `audit_log`, `approval_items`, eventos de demanda e histórico de etapas não são tocados pela rotina (a trilha só ganha as linhas que o próprio produto escreve). Lista o que arquivou e o que o produto recusou. Idempotente.

### Modo local (`--criar-org-local`)

Cria a organização nova e as contas, com o comportamento do K-CRM-SEED original. O comando imprime só e-mail e perfil de cada conta e a contagem por entidade. **A senha nunca é impressa nem vai em argumento**: cada conta recebe uma senha sorteada (24 caracteres, política padrão), gravada em `--arquivo-de-senhas` (modo 0600).

Precisa do ambiente da API (`APP_DATABASE_URL`, `BOOTSTRAP_DATABASE_URL`, `AUTH_JWT_SECRET`, `FILESYSTEM_STORAGE_ROOT`) e, para retrodatar o histórico, de `MIGRATOR_DATABASE_URL` (a instalação já a tem para migrar). Sem ela o cenário sai igual, com tudo carimbado "agora" (aviso no relatório).

## Idempotência

Cada entidade tem chave natural (e-mail, nome, título) e só é criada se não existir; a retrodatação só roda sobre o que a própria execução criou. Rodar de novo não cria nem duplica nada (provado por `apps/api/test/integration/seed-demo.spec.ts`). Perdida a primeira execução, as senhas não se recuperam: redefina pela tela de Usuários.

## O que cria

No modo padrão, dentro da organização **existente** (`--org`); no modo local, uma **organização nova** (slug `cloudmountain-demo`). Pelos mesmos serviços do produto, no contexto de cada pessoa (RLS, escopo por perfil, alçada, auditoria e automações valem). SQL direto existe só em dois pontos, ambos declarados no código: ativar a conta convidada (o produto ativa no primeiro acesso) e **retrodatar** carimbos, porque os serviços carimbam "agora".

| Entidade | Quantidade |
| --- | --- |
| Contas | 7: Administrador da organização (Marcos Teixeira Lima), Diretor Comercial (Helena Duarte), Gestor Comercial (Mariana Costa), 2 Executivos Comerciais (Diego Matos Pereira, Camila Rocha Andrade — equipe da Mariana), Pré-vendas (Rafael Albuquerque), Visualizador (Patrícia Moreira) |
| Equipes | 2 (Comercial Corporativo e Governo; Engenharia de Pré-venda) |
| Funis | 2: "Vendas Diretas" (7 etapas) e "Renovações e Contratos Recorrentes" (5) |
| Catálogo | 13 produtos (CFTV, controle de acesso, rede, energia, climatização, serviços) |
| Empresas / pessoas | 13 / 26 (todas fictícias; a Petrobras não está aqui) |
| Oportunidades | 27: 18 abertas nas etapas, 6 ganhas, 3 perdidas com motivo, 1 reaberta, 1 vinda de lead convertido |
| Propostas | 9: ≤15% enviadas direto; 15–30% pendente do gestor; 30–50% pendente da diretoria; 1 aprovada (18%, decidida pela gestora ou, se ela não é a gestora direta, pelo Administrador); 2 aceitas; 1 recusada |
| Leads | 7 (novo, em qualificação, qualificado, descartado, convertido) |
| Metas do mês | 12: 10 de liderança (receita da organização, da equipe e de 3 pessoas, em cascata, negócios ganhos, reuniões, e "Negócios do mês" da Visualizadora, que lê só a própria meta) e 2 PESSOAIS (Diego e Camila, negócios ganhos, cadastradas por eles) |
| Agenda / tarefas | 10 eventos da semana com participantes / 32 tarefas (8 concluídas, 24 abertas, 2 vencidas) |
| Atividades | 98, espalhadas por ~9 semanas |
| Documentos | 4 PDFs gerados na hora, com nome e texto de trabalho (sem marca de teste na tela) |
| Reunião do dia | 1: a do Diego, no dia em que a semente roda (14h, Meu Dia) |
| Automações | 2 (criar tarefa ao criar oportunidade, ligada; avisar mudança de etapa, desligada), criadas por último |

**Para o vídeo:** a cliente das cenas do negócio é a **Petrobras** (Petróleo Brasileiro S.A.), e a semente **não cria** nem a empresa nem a oportunidade dela: as duas nascem ao vivo, pelo "+ Empresa" com o enriquecimento da cadeia real e pela criação da oportunidade. O restante do elenco de clientes é só pano de fundo para relatórios, funil, metas e histórico (CNPJ na raiz `999`, tag `demo-ficticio`, sem nome de empresa real). Rafael, Mariana e Helena só existem como equipe vendedora, nunca como contato de cliente.

## Quem lê o que a semente grava

- **Varredor de SLA** (`runSlaSweep`): alerta oportunidade aberta sem contato há 7 dias e **reatribui ao gestor da equipe aos 14**. A semente sobe os limites da organização para 30 e 60 dias e deixa o último contato das abertas nos últimos 6 dias; passado esse tempo, gravar o vídeo sem semear de novo ainda é seguro.
- **Prazo de alçada** (`sweepApprovalDeadlines`): alçada pendente sobe de nível no prazo (24 h/48 h). A semente move o prazo das pendentes para 21 dias.
- **Relatórios e painéis** leem `opportunity_stage_history.changed_at` (data de ganho e perda), `activities.occurred_at`, `tasks.completed_at` e as metas do mês corrente; é por isso que a retrodatação existe.
- **Automações**: a regra "nova oportunidade" cria uma tarefa para o dono ao vivo, no cadastro do vídeo.
- **Documentos**: o envio do PDF dispara o processamento no Temporal (varredura e leitura). Sem worker o PDF e a linha existem, mas o status fica "processando".
- Nada é enviado para fora: o enriquecimento por CNPJ é desligado dentro da semente (os CNPJs não existem); o enriquecimento do vídeo é feito ao vivo.

## Uma organização só ou várias?

A instalação aceita **várias organizações no modelo de dados** (RLS por organização; a suíte e2e cria dezenas). O que é singleton é o **bootstrap por HTTP** (`POST /organizations/bootstrap`, recusado com 409 quando já há organização; a flag `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE` é proibida em produção). A semente não passa por ele: monta a organização com os mesmos blocos (`insertSystemProfiles`, `insertAdminUser`, `insertTeams`, `seedDefaultPipeline`, alçadas e taxonomias) dentro de uma transação do papel `cmcrm_bootstrap`. **A licença e o par com o PreSales são da instalação** (`platform_installation_status` e `platform_presales_pair` são linhas únicas, sem `organization_id`), não da organização.

### Isolar o cenário do vídeo das contas de teste [T0612]

> **Decisão do dono (07/12/2026):** o vídeo usa a organização **existente** da demo (a pareada com a 342, em modo gerenciado), com as pessoas do CMIaM. O isolamento passa a ser feito pelo `--preparar-video` (arquiva os registros de teste e desativa as contas de teste), e o item 3 abaixo deixa de valer; os itens 1 e 2 ficam como histórico.

1. **Organização nova na mesma instalação (recomendada; é o que a semente faz).** O login é pelo e-mail, único na instalação, e as contas do vídeo só enxergam a própria organização (RLS). As contas [T0612] e os dados do HML46 ficam intactos na organização antiga. Custo: as duas organizações compartilham a licença, o par com o PreSales e o orçamento de IA; os varredores passam pelas duas.
2. **Instalação separada** (outro banco/VM). Isolamento total, inclusive de par e licença; custa uma instalação a mais, outra chave de par e outro ciclo de publicação. Só se o dono quiser a demonstração fora do ambiente do HML46.
3. **Usar a organização existente.** Mistura a semente com as contas de teste, mostra empresas e usuários de teste no vídeo e arrisca o HML46; não recomendada.

## Pareamento com o PreSales (342)

O pareamento **não é da organização**: a chave do par chega na licença da instalação (`platform_presales_pair`, verificada por assinatura) e o PreSales identifica o lado do CRM pelo `installation_id` da chave. A organização nova usa o par que a instalação já tem; nada é gravado nela para isso, e a semente não pareia. Para o operador conferir antes de gravar:

- A instalação tem a chave do par ativa (`GET /presales/status` com `integrado: true`) e o `crossEnvironment` coerente (demo ↔ demo).
- `PRESALES_BASE_URL` aponta para o nome Tailscale completo da 342, e `CRM_PUBLIC_BASE_URL` (ou a primeira origem de `WEB_ORIGIN`) é uma URL única e válida, usada como endereço de retorno.
- No CMSaaS, o par da instalação aponta para o tenant "CloudMountain Demonstração" da 342. **Se o par atual da instalação apontar para outro tenant, repontar muda o destino do HML46.**
- Quem envia precisa de `business.write` e ser dono (ou ter escopo sobre) a oportunidade: Diego Matos Pereira, executivo comercial da equipe da Mariana, atende para a oportunidade que ele criar ao vivo. A ficha do projeto exige os campos obrigatórios (`faltamNaFicha`) e documentos com hash e texto.
- O modo `managed` do CMIaM (`iam_integration`) é **por organização** e não é pré-requisito do par. A organização da semente fica sem integração com o CMIaM (login local), que é o que permite as senhas do arquivo.
- Não verificado do lado do PreSales por esta entrega: se o tenant da 342 espera que o solicitante exista lá pelo mesmo e-mail.

## Prova

`apps/api/test/integration/seed-demo.spec.ts` sobe um banco temporário próprio, migra do zero, roda a semente **duas vezes** e confere: contas e perfis, contagens, alçadas, histórico espalhado, segunda execução sem nenhum registro novo (contagem de 22 tabelas igual antes e depois), ausência de nome real (lista de proibidos), todos os e-mails em `@exemplo.invalid`, todos os CNPJs válidos e fictícios, e a senha só no arquivo 0600.
