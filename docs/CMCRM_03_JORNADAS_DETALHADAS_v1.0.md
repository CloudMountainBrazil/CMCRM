# CMCRM — Jornadas Detalhadas v1.0  
  
**Status:** proposta para validação   
**Data:** 28 de julho de 2026   
**Objetivo:** definir as jornadas ponta a ponta que deverão ser reproduzidas no protótipo e posteriormente implementadas.  
  
---  
  
# 1. Como ler este documento  
  
Cada jornada contém:  
  
- **ator principal**;  
- **gatilho**;  
- **pré-condições**;  
- **fluxo principal**;  
- **papel da IA**;  
- **regras de permissão**;  
- **exceções e recuperação**;  
- **auditoria**;  
- **critério de sucesso**.  
  
Nenhuma jornada é considerada completa se funcionar apenas no cenário ideal. Erros de integração, permissões, dados ambíguos, falta de IA e retomada devem estar previstos.  
  
---  
  
# 2. Jornada 01 — Primeira inicialização de uma instalação dedicada  
  
## Ator principal  
  
Super Admin da instalação ou responsável técnico autorizado.  
  
## Gatilho  
  
A aplicação é aberta pela primeira vez e ainda não foi inicializada.  
  
## Pré-condições  
  
- imagens ou pacotes da aplicação implantados;  
- banco acessível ou configurável;  
- nenhum administrador criado;  
- endpoint de status indica somente `initialized=false`.  
  
## Fluxo principal  
  
1. O usuário acessa a aplicação.  
2. O sistema redireciona para `/setup`.  
3. A tela de boas-vindas explica o processo e o tempo estimado.  
4. O usuário escolhe idioma, país, fuso e moeda.  
5. O wizard valida a conexão do banco e a capacidade de criar as estruturas.  
6. O sistema executa migrations e mostra progresso por etapa.  
7. O usuário cria a conta do Super Admin.  
8. O usuário cadastra a organização inicial.  
9. O sistema gera segredos técnicos necessários sem expô-los.  
10. O usuário escolhe configuração de IA:  
 - pular;  
 - chave própria;  
 - consumo CloudMountain.  
11. O usuário configura ou pula integrações.  
12. O usuário revisa o resumo.  
13. O sistema inicializa a instalação.  
14. O setup é bloqueado para reutilização normal.  
15. O usuário é direcionado ao onboarding da organização.  
  
## Papel da IA  
  
Nenhum requisito de IA para concluir a instalação.  
  
## Permissões  
  
Antes da criação do Super Admin, apenas o token temporário de instalação ou acesso local autorizado poderá operar o setup.  
  
## Exceções e recuperação  
  
- banco indisponível: testar novamente sem perder os dados preenchidos;  
- migration falha: indicar etapa, permitir retry seguro e manter instalação como não inicializada;  
- navegador fechado: retomar do último passo persistido;  
- IA inválida: permitir corrigir ou pular;  
- integração inválida: permitir pular;  
- instalação já inicializada: `/setup` informa que a configuração foi concluída e oferece login.  
  
## Auditoria  
  
- início;  
- testes de conexão;  
- migrations;  
- criação do administrador;  
- criação da organização;  
- conclusão;  
- falhas técnicas sanitizadas.  
  
## Critério de sucesso  
  
Uma pessoa autorizada conclui a instalação sem editar arquivos, acessar banco manualmente ou criar usuário diretamente no provedor de identidade.  
  
---  
  
# 3. Jornada 02 — Provisionamento de uma organização no SaaS  
  
## Ator principal  
  
Operador CloudMountain ou fluxo comercial automatizado.  
  
## Gatilho  
  
Novo cliente aprovado para ativação.  
  
## Pré-condições  
  
- plano definido;  
- domínio do cliente conhecido;  
- contato administrador informado;  
- tenant ainda inexistente.  
  
## Fluxo principal  
  
1. O operador abre a administração da plataforma.  
2. Seleciona “Nova organização”.  
3. Informa nome, plano, região, administrador e data de ativação.  
4. O sistema valida duplicidade de domínio e identificação fiscal.  
5. A organização é criada em estado “Aguardando configuração”.  
6. Um convite seguro é enviado ao administrador.  
7. O administrador aceita, cria credenciais e MFA quando exigido.  
8. O onboarding organizacional começa.  
9. O operador vê apenas status de provisionamento, não dados comerciais.  
10. Ao concluir, a organização fica ativa.  
  
## Exceções  
  
- convite expirado;  
- domínio já usado;  
- administrador já pertence a outra organização;  
- falha de e-mail;  
- plano sem capacidade;  
- provisionamento parcial.  
  
## Critério de sucesso  
  
Organização criada, isolada e acessível ao administrador sem intervenção técnica manual.  
  
---  
  
# 4. Jornada 03 — Onboarding da organização  
  
## Ator principal  
  
Administrador da organização.  
  
## Gatilho  
  
Primeiro login em organização ainda não configurada.  
  
## Etapas  
  
1. Boas-vindas e objetivo do produto.  
2. Dados da organização.  
3. Equipes e estrutura comercial.  
4. Pipeline inicial.  
5. Usuários e convites.  
6. Inteligência Artificial.  
7. Google Workspace.  
8. Microsoft 365.  
9. WhatsApp comercial.  
10. Privacidade e retenção.  
11. Importação.  
12. Revisão e ativação.  
  
## Regras  
  
- progresso persistido;  
- etapas opcionais claramente marcadas;  
- integrações podem ser concluídas depois;  
- o CRM pode ser ativado sem IA;  
- dados de demonstração somente por opção explícita;  
- o wizard não usa o App Shell completo;  
- o usuário pode voltar sem perder dados;  
- erros não apagam passos já concluídos.  
  
## Resultado  
  
A organização entra no CMCRM com:  
  
- pipeline utilizável;  
- pelo menos um administrador;  
- configurações regionais;  
- política inicial;  
- próximos passos claros.  
  
---  
  
# 5. Jornada 04 — Convite e primeiro acesso de um usuário  
  
## Ator principal  
  
Administrador e usuário convidado.  
  
## Fluxo  
  
1. Administrador informa e-mail, papel, equipes e escopo.  
2. O sistema mostra o impacto das permissões.  
3. Convite é enviado.  
4. Usuário abre o link.  
5. O sistema valida expiração e organização.  
6. Usuário cria ou vincula identidade.  
7. Configura MFA quando requerido.  
8. Preenche nome, cargo, fuso e preferências.  
9. Revê políticas de comunicação e privacidade.  
10. Acessa o Meu Dia em estado inicial.  
11. Recebe orientação para conectar conta pessoal de e-mail/calendário quando aplicável.  
  
## Exceções  
  
- convite expirado;  
- usuário já existente;  
- papel alterado antes do aceite;  
- organização suspensa;  
- e-mail diferente;  
- SSO obrigatório.  
  
## Critério de sucesso  
  
Usuário entra com o papel e o escopo corretos, sem acesso temporário excessivo.  
  
---  
  
# 6. Jornada 05 — Conectar Google Workspace  
  
## Ator principal  
  
Administrador ou usuário, conforme o tipo de conexão.  
  
## Fluxo  
  
1. Usuário abre Administração → Integrações → Google Workspace ou sua configuração pessoal.  
2. O sistema explica escopos e dados importados.  
3. Usuário seleciona “Conectar”.  
4. OAuth é iniciado.  
5. Usuário concede os escopos.  
6. Callback valida estado, organização e identidade.  
7. O sistema mostra caixas e calendários disponíveis.  
8. Usuário escolhe:  
 - caixas;  
 - calendários;  
 - período inicial;  
 - labels;  
 - remetentes excluídos;  
 - tratamento de eventos privados.  
9. O sistema testa leitura.  
10. Inicia sincronização inicial em background.  
11. A tela mostra progresso e quantidade.  
12. O usuário pode sair.  
13. Ao terminar, o sistema apresenta associações, pendências e itens para revisão.  
  
## Papel da IA  
  
- associar comunicações;  
- resumir;  
- extrair compromissos;  
- nunca bloquear a sincronização se estiver indisponível.  
  
## Exceções  
  
- consentimento negado;  
- escopo insuficiente;  
- conta pessoal proibida;  
- domínio não permitido;  
- watch expirado;  
- webhook atrasado;  
- quota;  
- token revogado;  
- mensagem duplicada.  
  
## Recuperação  
  
- reconciliação periódica;  
- botão reconectar;  
- reprocessamento idempotente;  
- status claro;  
- comunicação não perdida por falha de IA.  
  
## Critério de sucesso  
  
E-mails e eventos autorizados aparecem associados ou na fila de revisão, sem duplicação perceptível.  
  
---  
  
# 7. Jornada 06 — Conectar Microsoft 365  
  
Semelhante à jornada Google, com particularidades:  
  
1. OAuth via identidade Microsoft.  
2. Seleção de caixas e calendários.  
3. Configuração de caixas compartilhadas.  
4. Assinaturas de mudança.  
5. Renovação automática.  
6. Delta query e reconciliação.  
7. Política de importação.  
8. teste de rascunho.  
9. sincronização inicial.  
  
## Exceções específicas  
  
- administrador do tenant precisa consentir;  
- mailbox compartilhada sem licença ou permissão;  
- assinatura expirada;  
- throttling;  
- mudança de UPN;  
- conta desabilitada.  
  
## Critério de sucesso  
  
Mesma experiência funcional do Google, sem obrigar o usuário a conhecer o Graph.  
  
---  
  
# 8. Jornada 07 — Conectar WhatsApp comercial  
  
## Ator principal  
  
Administrador.  
  
## Pré-condições  
  
- número pertencente à empresa;  
- configuração empresarial elegível;  
- equipe e pipeline definidos.  
  
## Fluxo  
  
1. Administração → Integrações → WhatsApp.  
2. O sistema informa que números pessoais não são permitidos.  
3. O administrador seleciona “Adicionar número comercial”.  
4. Conclui o fluxo oficial de vinculação.  
5. O sistema recebe identificação da conta e do número.  
6. Administrador define:  
 - nome do canal;  
 - equipe;  
 - pipeline;  
 - horários;  
 - responsáveis;  
 - fila;  
 - agente;  
 - autonomia;  
 - mensagem fora de horário;  
 - regras de handoff;  
 - templates.  
7. O sistema executa um teste de webhook.  
8. O canal fica “Pronto”.  
9. O administrador envia uma mensagem de teste autorizada.  
10. O sistema confirma recebimento e status.  
  
## Exceções  
  
- número pessoal;  
- número já vinculado;  
- conta não aprovada;  
- webhook sem validação;  
- template rejeitado;  
- política de mensageria;  
- token revogado;  
- indisponibilidade.  
  
## Critério de sucesso  
  
Uma mensagem real entra, é exibida, associada ou encaminhada à revisão e pode receber resposta sem duplicação.  
  
---  
  
# 9. Jornada 08 — Importar empresas, pessoas e oportunidades por CSV  
  
## Ator principal  
  
Administrador ou gestor autorizado.  
  
## Fluxo  
  
1. Usuário escolhe o objeto.  
2. Baixa um modelo ou envia arquivo.  
3. O backend valida tamanho, encoding, colunas e malware.  
4. O sistema apresenta amostra.  
5. Usuário mapeia colunas.  
6. Define regras:  
 - criar;  
 - atualizar;  
 - ignorar;  
 - resolver duplicidade;  
 - associação a equipe/pipeline.  
7. O sistema simula o resultado.  
8. Usuário revisa contagens e erros.  
9. Confirma.  
10. Job processa em background.  
11. Progresso fica visível.  
12. Relatório final apresenta:  
 - criados;  
 - atualizados;  
 - ignorados;  
 - ambíguos;  
 - rejeitados.  
13. O usuário baixa o arquivo de erros.  
14. A operação pode ser revertida quando tecnicamente segura.  
  
## Papel da IA  
  
Opcional para sugestão de mapeamento e normalização, nunca para alterar silenciosamente identificadores fiscais.  
  
## Critério de sucesso  
  
Importação rastreável, reexecutável e sem duplicar registros por retry.  
  
---  
  
# 10. Jornada 09 — Primeiro valor percebido  
  
## Ator principal  
  
Executivo comercial recém-integrado.  
  
## Fluxo  
  
1. Usuário conecta e-mail e calendário.  
2. O sistema sincroniza período inicial.  
3. Associa registros conhecidos.  
4. Mostra fila de associações ambíguas.  
5. Usuário resolve os itens prioritários.  
6. A IA gera:  
 - reuniões próximas;  
 - clientes aguardando;  
 - tarefas sugeridas;  
 - oportunidades sem ação;  
 - briefing inicial.  
7. Meu Dia passa do estado vazio para uma lista útil.  
8. Usuário abre uma recomendação.  
9. Revê a evidência.  
10. Aprova ou edita uma ação.  
11. O sistema registra o resultado.  
  
## Meta  
  
Chegar a uma ação útil em até 30 minutos após as integrações estarem disponíveis.  
  
---  
  
# 11. Jornada 10 — Dia normal do executivo comercial  
  
## Fluxo  
  
1. Usuário abre Meu Dia.  
2. Vê o que é urgente, reuniões e respostas.  
3. Filtra por “Agora”.  
4. Abre uma comunicação aguardando resposta.  
5. Revê contexto.  
6. Solicita rascunho.  
7. Edita e envia.  
8. A tarefa correspondente é concluída.  
9. Prepara a próxima reunião.  
10. Após a reunião, processa notas.  
11. Aprova tarefas e atualização da oportunidade.  
12. Adia uma recomendação de baixa prioridade.  
13. Encerra o dia vendo o progresso.  
  
## Regras  
  
- Meu Dia não repete itens;  
- uma ação concluída desaparece ou muda de seção;  
- adiar requer data ou motivo simples;  
- ignorar pode alimentar aprendizado, mas não cria regra automática sem consentimento;  
- itens do gestor não aparecem sem permissão.  
  
## Métrica  
  
Percentual de ações resolvidas sem navegar por várias telas.  
  
---  
  
# 12. Jornada 11 — Receber e responder um e-mail comercial  
  
## Fluxo  
  
1. E-mail chega ao provedor.  
2. Notificação ou reconciliação o captura.  
3. Sistema deduplica.  
4. Resolve remetente e participantes.  
5. Tenta associar a empresa e oportunidade.  
6. Se inequívoco, registra a atividade.  
7. Se ambíguo, cria item de revisão.  
8. IA resume e identifica pedido, prazo e compromissos.  
9. Meu Dia mostra a ação quando necessário.  
10. Usuário abre a thread.  
11. Vê contexto e evidência.  
12. Solicita rascunho.  
13. IA produz rascunho alinhado à memória e à política.  
14. Usuário edita.  
15. Envia.  
16. Sistema registra mensagem, atualiza última interação e conclui a pendência.  
  
## Exceções  
  
- IA indisponível: responder manualmente;  
- envio falha: manter rascunho e permitir retry;  
- associação errada: corrigir e reaplicar à thread;  
- mensagem privada: excluir do CRM;  
- anexos bloqueados: informar sem quebrar a thread.  
  
## Critério de sucesso  
  
Resposta enviada com contexto e histórico atualizado, sem ação automática crítica.  
  
---  
  
# 13. Jornada 12 — Novo lead no WhatsApp comercial  
  
## Fluxo  
  
1. Mensagem chega em número comercial.  
2. Sistema valida webhook e deduplica.  
3. Identifica se existe pessoa, lead ou empresa.  
4. Sem correspondência, cria lead provisório.  
5. Roteador seleciona Atendimento Inicial.  
6. Agente saúda e coleta informações.  
7. Consulta a base para perguntas factuais.  
8. Atualiza somente campos autorizados.  
9. Se qualificado:  
 - sugere empresa;  
 - cria ou complementa lead;  
 - coleta necessidade;  
 - solicita agenda ou transferência.  
10. Em assunto sensível ou pedido explícito, realiza handoff.  
11. Atendente recebe resumo e histórico.  
12. Gestor ou vendedor converte o lead quando aplicável.  
  
## Guardrails  
  
- sem preço especial;  
- sem promessa contratual;  
- sem resposta sem conhecimento em tema factual sensível;  
- sem dois agentes respondendo;  
- opt-out respeitado;  
- horário e pacing;  
- handoff silencioso após transferência.  
  
## Critério de sucesso  
  
Lead chega ao humano com contexto útil e sem compromissos indevidos.  
  
---  
  
# 14. Jornada 13 — Preparar uma reunião  
  
## Fluxo  
  
1. Evento de calendário é sincronizado.  
2. Participantes são associados.  
3. Empresa e oportunidade são identificadas.  
4. Antes do horário configurado, o agente gera briefing.  
5. Briefing contém:  
 - objetivo;  
 - participantes;  
 - histórico;  
 - oportunidades;  
 - pendências;  
 - decisões anteriores;  
 - riscos;  
 - perguntas;  
 - resultado esperado.  
6. Usuário abre pela agenda ou Meu Dia.  
7. Corrige associações se necessário.  
8. Adiciona notas e objetivos.  
9. Marca itens que deseja levar.  
10. Entra na reunião.  
  
## Exceções  
  
- evento pessoal;  
- participantes desconhecidos;  
- nenhuma oportunidade;  
- dados insuficientes;  
- IA indisponível;  
- reunião cancelada.  
  
## Critério de sucesso  
  
Briefing legível em menos de dois minutos e claramente fundamentado.  
  
---  
  
# 15. Jornada 14 — Processar reunião e aprovar pacote de ações  
  
## Fluxo  
  
1. Reunião termina.  
2. Usuário abre o pós-reunião.  
3. Adiciona notas, transcrição ou áudio.  
4. Backend processa em background.  
5. IA produz:  
 - resumo;  
 - decisões;  
 - tarefas;  
 - responsáveis;  
 - prazos;  
 - riscos;  
 - objeções;  
 - atualizações sugeridas;  
 - follow-up.  
6. Tela apresenta comparação e evidências.  
7. Usuário marca ou desmarca ações.  
8. Edita campos.  
9. Aprova o pacote.  
10. Sistema:  
 - salva resumo;  
 - cria tarefas;  
 - atualiza dados autorizados;  
 - registra riscos;  
 - prepara rascunho.  
11. Usuário revisa e envia o follow-up.  
12. A timeline registra tudo.  
  
## Exceções  
  
- transcrição falha;  
- áudio ilegível;  
- participante não identificado;  
- prazo ambíguo;  
- ação sem responsável;  
- conflito com dado existente;  
- aprovação parcial;  
- usuário fecha a tela.  
  
## Recuperação  
  
Estado do processamento e das escolhas deve ser persistido. O usuário retoma sem repetir a transcrição.  
  
## Critério de sucesso  
  
Nenhuma ação é aplicada antes da aprovação, e o usuário pode aplicar apenas parte do pacote.  
  
---  
  
# 16. Jornada 15 — Avançar uma oportunidade  
  
## Fluxo  
  
1. Usuário abre Oportunidade 360 ou Kanban.  
2. Visualiza critérios e dados obrigatórios.  
3. Solicita mudança de etapa ou arrasta o card.  
4. Sistema valida:  
 - próxima ação;  
 - previsão;  
 - campos;  
 - aprovações;  
 - regras.  
5. Se faltarem dados, mostra uma correção compacta.  
6. IA pode sugerir evidência e campos.  
7. Usuário confirma.  
8. Sistema grava histórico.  
9. Atualiza visualizações.  
10. Reavalia riscos e recomendações.  
  
## Exceções  
  
- etapa inválida;  
- regressão proibida;  
- concorrência;  
- oportunidade fechada;  
- falta de permissão;  
- regra alterada enquanto a tela estava aberta.  
  
## Critério de sucesso  
  
Nenhuma oportunidade “some” ou muda para estágio inválido; o histórico permanece íntegro.  
  
---  
  
# 17. Jornada 16 — Revisão gerencial do pipeline  
  
## Ator  
  
Gestor comercial.  
  
## Fluxo  
  
1. Abre visão de equipe.  
2. Vê pipeline por etapa, aging, fechamento e risco.  
3. Abre “em risco”.  
4. Analisa explicação e evidências.  
5. Filtra por responsável.  
6. Abre painel de uma oportunidade.  
7. Verifica última interação, stakeholders e próxima ação.  
8. Adiciona comentário ou tarefa.  
9. Solicita revisão ao vendedor.  
10. Registra decisão de forecast.  
11. Exporta snapshot se autorizado.  
  
## Regras  
  
- métricas têm definição;  
- IA distingue atividade humana de agente;  
- risco não pode ser apresentado sem motivo;  
- valores respeitam permissão;  
- snapshot preserva filtros e data.  
  
## Critério de sucesso  
  
Gestor chega da visão agregada à ação sem reconstruir o contexto.  
  
---  
  
# 18. Jornada 17 — Enviar uma oportunidade para a pré-venda  
  
> Reescrita em 26/08/2026 (ADR 0014). A jornada anterior descrevia um acionamento que entregava  
> contexto direto a uma pessoa de pré-vendas, incluindo as pessoas do cliente. O fluxo decidido tem  
> fila, atribuição, devolução e cancelamento, e **não leva contato pessoal nenhum**. O lado de quem  
> atende está na Jornada 17B.  
  
## Ator  
  
Executivo de contas, na oportunidade.  
  
## Fluxo  
  
1. Executivo identifica necessidade técnica.  
2. Anexa os documentos do edital à oportunidade.  
3. Seleciona “Enviar para pré-vendas”, disponível apenas no modo integrado.  
4. A IA lê os documentos e propõe a ficha: vertical, prazo de entrega, validade da proposta,  
 modalidade de compra e orientação de marca.  
5. Executivo revisa a ficha, informa o objetivo e confirma. Ficha incompleta não envia.  
6. O sistema entrega em segundo plano, com repetição automática, e mostra o estado real:  
 entregando, entregue ou falhou.  
7. A oportunidade passa a exibir a demanda, com estado e tempo decorrido.  
8. Executivo é notificado nos marcos: assumida, devolvida, proposta pronta.  
9. Recebendo devolução, completa o que faltou e reenvia.  
10. Precisando cancelar, justifica; o líder direto aprova.  
11. Aceita a proposta, o sistema sugere marcar a oportunidade como ganha, e ele confirma.  
  
## Exceções  
  
- PreSales indisponível — a entrega fica pendente e repete, sem travar o executivo;  
- ficha incompleta — o envio é bloqueado antes de sair;  
- demanda devolvida por informação insuficiente;  
- cancelamento sem aprovação do líder;  
- oportunidade perdida com trabalho técnico em andamento;  
- par desligado — o histórico permanece visível, congelado.  
  
## Critério de sucesso  
  
O executivo não digita nada que já existe no CRM, e sabe a qualquer momento em que pé está o  
trabalho técnico sem perguntar a ninguém.  
  
---  
  
# 18.1 Jornada 17B — Atender a fila de demandas  
  
> Nova em 26/08/2026 (ADR 0014). Numerada como 18.1 de propósito: inseri-la como seção 19  
> renumeraria treze seções e quebraria toda referência existente a “Jornada 18” em diante.  
  
## Ator  
  
Pré-vendas, e o gerente de pré-vendas quando existir.  
  
## Fluxo  
  
1. A demanda chega à fila, sem dono, com prazo derivado do prazo de entrega.  
2. A equipe inteira vê a fila, com filtros por prazo, valor e vertical.  
3. Alguém assume. Conforme a política da instalação, o próprio pré-vendas pega, o gerente  
 direciona, ou o sistema distribui para quem tem menos carga.  
4. Ao assumir, a demanda vira projeto e a análise começa.  
5. Faltando informação, devolve com motivo; havendo gerente, ele aprova a devolução.  
6. O trabalho segue: análise, precificação, POC, proposta.  
7. Cada avanço relevante volta ao CRM: marcos, riscos, escopo, POC, valor e proposta.  
8. Mudanças feitas no CRM depois do envio chegam como atualização pendente, com o antes e o  
 depois, e são incorporadas por decisão de quem assumiu.  
9. Vencido o prazo sem dono, o gerente é alertado e a demanda sobe na fila.  
  
## Exceções  
  
- ninguém assume até o prazo;  
- oportunidade perdida no CRM durante a análise;  
- pedido de cancelamento com trabalho já em andamento;  
- CRM indisponível no retorno — o envio fica pendente e repete;  
- expurgo do documento no CRM, que apaga a cópia local.  
  
## Critério de sucesso  
  
Nenhuma demanda fica sem dono sem que alguém saiba, e todo tempo gasto é medido.  
  
---  
  
# 19. Jornada 18 — Configurar, testar e publicar um agente  
  
## Ator  
  
Administrador.  
  
## Fluxo  
  
1. Administração → IA → Agentes.  
2. Cria ou abre agente.  
3. Define:  
 - função;  
 - instruções;  
 - modelo;  
 - credencial;  
 - tools;  
 - memória;  
 - conhecimento;  
 - skills;  
 - canal;  
 - equipe;  
 - autonomia;  
 - orçamento.  
4. Salva rascunho.  
5. Executa dry-run com cenário realista anonimizado ou fixture.  
6. Revê trace:  
 - entrada;  
 - roteamento;  
 - tools;  
 - evidências;  
 - resposta;  
 - custo;  
 - latência;  
 - aprovação.  
7. Corrige.  
8. Publica.  
9. Versão anterior é preservada.  
10. Próximas execuções usam a nova versão.  
11. Se houver problema, faz rollback.  
  
## Regras  
  
- versão publicada é imutável;  
- secrets não aparecem;  
- tools críticas destacadas;  
- publicação exige permissão;  
- agente sem credencial válida não publica, salvo modo sem IA;  
- teste não envia mensagens reais.  
  
## Critério de sucesso  
  
O administrador consegue provar o comportamento antes de afetar usuários ou clientes.  
  
---  
  
# 20. Jornada 19 — Configurar credencial própria de IA  
  
## Fluxo  
  
1. Administração → IA → Credenciais.  
2. Seleciona provedor.  
3. Informa nome e chave.  
4. Sistema cifra imediatamente.  
5. Testa a credencial.  
6. Exibe apenas últimos caracteres e modelos disponíveis.  
7. Administrador vincula a agentes.  
8. Monitora consumo.  
9. Pode rotacionar a chave.  
10. Revogação bloqueia novas execuções, sem apagar histórico.  
  
## Exceções  
  
- chave inválida;  
- modelo sem acesso;  
- quota;  
- região;  
- rotação parcial;  
- agente depende da chave.  
  
## Critério de sucesso  
  
A chave nunca retorna ao navegador após salvar e sua rotação é controlada.  
  
---  
  
# 21. Jornada 20 — Utilizar consumo CloudMountain  
  
## Fluxo  
  
1. Administrador escolhe consumo CloudMountain.  
2. O sistema apresenta plano, franquia e excedente.  
3. Ativa modelos permitidos.  
4. Define limites organizacionais.  
5. Configura alertas de 70%, 90% e 100%.  
6. Execuções registram custo.  
7. Ao atingir limite:  
 - ações opcionais são suspensas;  
 - ações essenciais seguem política;  
 - usuários recebem explicação;  
 - CRM continua funcional.  
8. Administrador compra capacidade ou espera renovação.  
  
## Critério de sucesso  
  
Nenhuma surpresa de consumo e nenhum bloqueio total do CRM.  
  
---  
  
# 22. Jornada 21 — Revisar associação ambígua  
  
## Fluxo  
  
1. Comunicação não encontra associação única.  
2. Item aparece em “Não associados”.  
3. Sistema apresenta candidatos com motivos.  
4. Usuário escolhe empresa, pessoa e oportunidade.  
5. Pode criar novo registro.  
6. Pode aplicar associação a toda a thread.  
7. Pode criar regra futura limitada.  
8. Sistema atualiza timeline.  
9. Correção alimenta métricas de matching.  
  
## Critério de sucesso  
  
Ambiguidade é resolvida com poucos cliques, sem mostrar identificadores técnicos.  
  
---  
  
# 23. Jornada 22 — Corrigir uma ação automática da IA  
  
## Fluxo  
  
1. IA realiza associação automática de baixo risco.  
2. Usuário observa erro.  
3. Seleciona “Corrigir”.  
4. Vê:  
 - ação;  
 - fonte;  
 - regra;  
 - registro anterior.  
5. Escolhe destino correto.  
6. Sistema desfaz efeitos derivados seguros.  
7. Reassocia.  
8. Registra correção.  
9. Oferece ajuste de regra somente a administradores.  
  
## Critério de sucesso  
  
Correção simples e rastreável, sem obrigar exclusão manual de várias atividades.  
  
---  
  
# 24. Jornada 23 — Falha e recuperação de integração  
  
## Fluxo  
  
1. Conector detecta token revogado, assinatura expirada ou falha persistente.  
2. Status muda para “Ação necessária”.  
3. Notificação vai a responsáveis.  
4. Dados já sincronizados continuam disponíveis.  
5. A tela informa:  
 - impacto;  
 - desde quando;  
 - última sincronização;  
 - ação.  
6. Administrador reconecta.  
7. Sistema retoma pelo cursor ou reconcilia.  
8. Duplicatas são evitadas.  
9. Status volta a “Saudável”.  
10. Incidente fica no histórico.  
  
## Critério de sucesso  
  
Nenhuma perda silenciosa e nenhuma necessidade de apagar a integração para refazê-la.  
  
---  
  
# 25. Jornada 24 — IA indisponível  
  
## Fluxo  
  
1. Provedor falha ou orçamento bloqueia.  
2. A ação de IA muda para estado indisponível.  
3. A operação manual permanece:  
 - abrir comunicação;  
 - responder;  
 - criar tarefa;  
 - atualizar oportunidade;  
 - registrar reunião.  
4. Jobs que podem esperar ficam pendentes.  
5. Jobs críticos expiram conforme política.  
6. Usuário recebe mensagem clara.  
7. Ao recuperar, o sistema retoma ou solicita nova confirmação.  
8. Nenhuma ação é duplicada.  
  
## Critério de sucesso  
  
O CRM continua utilizável e o usuário sabe o que não foi processado.  
  
---  
  
# 26. Jornada 25 — Acesso temporário de suporte  
  
## Ator  
  
Administrador do cliente e operador CloudMountain.  
  
## Fluxo  
  
1. Cliente abre solicitação.  
2. Administrador autoriza acesso.  
3. Define:  
 - motivo;  
 - escopo;  
 - duração;  
 - dados permitidos.  
4. Operador recebe privilégio temporário.  
5. Banner de suporte ativo fica visível.  
6. Todas as ações são auditadas.  
7. Acesso expira automaticamente.  
8. Cliente revê o log.  
  
## Regras  
  
- sem acesso padrão;  
- sem segredo em texto;  
- sem exportação não autorizada;  
- menor privilégio;  
- revogação imediata.  
  
## Critério de sucesso  
  
Suporte técnico possível sem acesso permanente e invisível.  
  
---  
  
# 27. Jornada 26 — Exportação e encerramento  
  
## Fluxo  
  
1. Administrador solicita exportação.  
2. Escolhe escopo e formato.  
3. Sistema calcula volume.  
4. Job gera snapshot.  
5. Arquivo é cifrado e disponibilizado por prazo.  
6. Download é auditado.  
7. Em encerramento:  
 - integrações são revogadas;  
 - jobs são concluídos ou cancelados;  
 - retenção contratual é aplicada;  
 - exclusão/anonimização segue política;  
 - certificado de encerramento é gerado.  
  
## Critério de sucesso  
  
Cliente consegue portar seus dados sem depender de acesso direto ao banco.  
  
---  
  
# 28. Métricas transversais das jornadas  
  
- tempo de conclusão;  
- abandono;  
- retomada;  
- erros por etapa;  
- ações manuais evitadas;  
- aprovações;  
- rejeições;  
- correções;  
- retries;  
- incidentes;  
- custo de IA;  
- valor percebido;  
- acessibilidade;  
- sucesso em mobile.  
  
---  
  
# 29. Jornadas obrigatórias no protótipo  
  
O protótipo navegável deve permitir executar integralmente:  
  
1. onboarding resumido;  
2. primeiro valor;  
3. Meu Dia;  
4. responder e-mail;  
5. novo lead WhatsApp;  
6. preparar reunião;  
7. processar reunião;  
8. aprovar pacote;  
9. avançar oportunidade;  
10. revisão gerencial;  
11. associação ambígua;  
12. configurar e testar agente;  
13. falha de integração;  
14. IA indisponível.  
  
---  
  
# 30. Critérios gerais de aceite  
  
- fluxo sem becos sem saída;  
- ação principal visível;  
- retorno preserva contexto;  
- nenhum dado técnico na interface;  
- estados persistem;  
- erros têm recuperação;  
- permissões são demonstradas;  
- IA explica o que propõe;  
- ações críticas exigem confirmação;  
- mobile cobre jornadas prioritárias;  
- nenhum cenário depende de “imaginar” uma tela ausente.  
  
---  
  
# 31. Registro  
  
| Versão | Data | Alteração |  
|---|---|---|  
| 1.0 | 28/07/2026 | Jornadas iniciais detalhadas |  
