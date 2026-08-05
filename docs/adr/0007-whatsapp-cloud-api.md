# ADR 0007 — WhatsApp Cloud API: modelo híbrido, webhook autenticado, handoff automatizado→humano e retry via Temporal

**Status:** proposto — arquitetura de canal fechada e revalidada contra referência externa (§10), scaffold técnico completo; teste real contra a Cloud API PENDENTE, adiado por decisão do proprietário do produto (05/08/2026) para um lote de testes consolidado ao final do Gate E, junto do provisionamento do Meta App — não bloqueia a sequência dos demais spikes.
**Data:** criada em 05 de agosto de 2026, decisão de adiamento registrada no mesmo dia
**Spike:** Gate E, Spike 7 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 3 — Integrações externas) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22, Spike 07 (confirmado antes de começar: a numeração dos dois documentos bate para este spike, ao contrário do que aconteceu no Spike 6/MCP). Sem dependência de nenhum spike anterior (Grupo 3 é independente do Grupo 2), mas é o primeiro do grupo pela ordem de prioridade de diferenciação de produto do doc 09 §3.

---

## 1. Contexto

Primeiro spike do Grupo 3 — Integrações externas. Diferencial competitivo explícito sobre o TwentyCRM (que não tem WhatsApp nativo). O modelo híbrido de números (número de equipe compartilhado + número pessoal por vendedor) já foi fechado no Gate C e está registrado no doc 01 §12.1 — **não reaberto por este ADR**, só implementado tecnicamente.

Protótipo de validação isolado em `prototype/packages/spike-07-whatsapp` (não é o backend de produção do Gate F, mesmo padrão dos Spikes 2–6). Depende de `spike-05-ai-runtime` como dependência de workspace (`workspace:*`, mesmo padrão já usado por `spike-06-mcp` → `spike-05-ai-runtime`) para reaproveitar, sem reescrever, o `AgentRuntime`, o `ToolRegistry`, a tool `requestHandoffToHuman` e `sanitizeObjectForLog`.

## 2. Critérios avaliados (doc 09 §3 + doc 06 §22, Spike 07)

Embedded Signup; webhook; status (entrega/leitura); mídia; templates; número comercial; handoff; política (janela de 24h, opt-in); retry.

## 3. Bloqueio real — nenhuma credencial provisionada

Ao contrário do Spike 5 (ADR 0005 §1, chaves de IA reaproveitadas do CMSaaS com autorização explícita), **não existe nenhuma credencial de WhatsApp Cloud API reaproveitável em nenhum lugar do ecossistema**. Checado antes de escrever qualquer código:

- `home-comercial-01` (PreSales) — nenhuma referência a WhatsApp/WABA em `.env*` ou código.
- `saasmanager-01` (CMSaaS) — idem.
- `cmcrm-dev-01` (este repositório) — idem, nenhuma variável `META_*`/`WHATSAPP_*`/`WABA_*` no ambiente.
- Busca semântica no histórico de decisões técnicas não trouxe nada relevante.

Decisão explícita: **não mockar a chamada real à Cloud API**. Em vez disso, o trabalho deste spike foi dividido em (a) tudo que pode ser provado de verdade sem credencial de WhatsApp (§4) e (b) o que fica pronto para rodar assim que a credencial existir (§5), registrado como scaffold, não como resultado.

Como via adicional de desbloqueio, foi adicionado o servidor MCP oficial da Meta (`meta_developer_tools`, `https://mcp.facebook.com/devtools`, beta, documentado em `developers.facebook.com/documentation/mcp/devtools-mcp`) à configuração do Claude Code — autenticação via OAuth da conta real de desenvolvedor Meta (nenhuma credencial passa por este agente). Ele **não cria o App, não gera token de System User nem configura Embedded Signup** — essas continuam sendo ações humanas no console. A única função de escrita que expõe é gerenciamento de inscrição de webhook, o que ajuda no passo de cadastro, não no provisionamento inicial.

## 4. O que já está provado de verdade, sem nenhuma credencial de WhatsApp

### 4.1 Assinatura HMAC do webhook (`src/webhook/verifySignature.ts`)

Implementação real de `X-Hub-Signature-256` (HMAC-SHA256, comparação em tempo constante via `timingSafeEqual`). Testado com payload sintético: assinatura válida aceita, corpo adulterado rejeitado, header ausente rejeitado, assinatura de outro secret rejeitada. 4 testes automatizados passando. **Pendente:** prova end-to-end contra um evento real disparado pela Meta (precisa de `META_APP_SECRET` real + túnel HTTPS público).

### 4.2 Política de janela de 24h e opt-in (`src/policy/window.ts`)

Lógica pura, sem chamada de rede: janela de atendimento de 24h calculada a partir do último inbound; mensagem de sessão livre exige janela aberta E opt-in real (nunca assumido); template pré-aprovado é a única saída permitida fora da janela, e mesmo assim exige opt-in. 6 testes automatizados passando.

### 4.3 Handoff automatizado→humano (`src/handoff/bridge.ts`)

Reaproveita literalmente o mecanismo já provado no Spike 5 (ADR 0005 §3.11: tool `requestHandoffToHuman`, `stoppedReason: "handoff"`) — nenhum mecanismo de transferência novo foi inventado para o canal WhatsApp. Executado de verdade contra um provider de IA real (mesmas chaves já provisionadas para o Spike 5, ADR 0005 §1 — nenhuma credencial de WhatsApp envolvida): uma mensagem dentro do escopo do Agente de Atendimento Inicial foi respondida automaticamente (coleta de dados de qualificação); uma mensagem pedindo desconto de 30% foi corretamente escalada com `requestHandoffToHuman`, sem nenhuma instrução hardcoded direcionando esse resultado — o modelo decidiu sozinho, mesma garantia estrutural do Spike 5. 2 testes automatizados cobrem o mapeamento puro do resultado do runtime para a decisão de handoff.

### 4.4 Retry — mecanismo pronto, sem chamada real ainda dentro dele

Modelado como política nativa do Temporal (`src/workflows/workflows.ts`, `proxyActivities` com `retry: { initialInterval, backoffCoefficient, maximumAttempts }`), reaproveitando o mesmo servidor Temporal já validado nos Spikes 4/5 (task queue própria `cmcrm-spike07-whatsapp`, sem subir um segundo cluster). Nenhum backoff manual foi escrito para este spike — decisão deliberada, mesmo raciocínio do Spike 5 (ADR 0005 §4.6). **Pendente:** a chamada real dentro da Activity (`sendTemplateWithRetryActivity`) só se exercita com `META_ACCESS_TOKEN`/`META_PHONE_NUMBER_ID` reais.

## 5. O que depende de credencial real — nenhuma prova ainda

- **Embedded Signup** — metade client-side (popup do Facebook Login for Business, inerente ao fluxo da Meta, não automatizável por API) + metade de backend (`exchangeEmbeddedSignupCode`, troca do `code` por token, implementada e pronta para rodar).
- **Número comercial** — verificação/qualidade via `getPhoneNumberStatus` (implementado, não executado).
- **Templates** — envio de template real via `sendTemplateMessage` (implementado, não executado) e listagem/status de aprovação via `listMessageTemplates`.
- **Status de entrega/leitura** — chegam como eventos de webhook depois de um envio real; depende de #webhook real estar funcionando.
- **Mídia** — envio (`sendMediaMessage`, implementado) e recebimento (via webhook).
- **Retry contra falha real** — a política está configurada (§4.4), mas nunca foi exercitada contra uma resposta de erro real da Cloud API.

## 6. Modelo híbrido — implementação técnica (doc 01 §12.1, decisão herdada, não reaberta)

- **Número de equipe** → mensagens inbound acionam `runInitialTriage` (`src/handoff/bridge.ts`), o Agente de Atendimento Inicial, com handoff real quando aplicável (§4.3).
- **Número pessoal do vendedor** → não aciona o agente automatizado (o contato já é conhecido, doc 01 §12.1). Resumo e sugestão de rascunho da IA para este canal ficam fora do escopo deste spike — registrado como trabalho futuro explícito, não uma lacuna silenciosa.
- Cada número (equipe ou pessoal) exige seu próprio processo de verificação na Cloud API e é custeado separadamente pela Meta — nenhuma modelagem de custo por vendedor foi feita neste spike (fora de escopo técnico).

## 7. Consequências

- O scaffold em `prototype/packages/spike-07-whatsapp` (README.md) é o contrato de referência para quem retomar este spike: qual script prova qual critério, o que já roda hoje e o que precisa de credencial.
- Débito técnico documentado, não bloqueante: nenhuma prova real de Embedded Signup, webhook end-to-end, envio/recebimento de mensagem, status ou retry contra falha real da Cloud API foi feita — a lacuna concreta é exclusivamente falta de credencial, não uma decisão de arquitetura em aberto.
- A adição do `meta_developer_tools` MCP (§3) fica registrada como ferramenta de apoio operacional para quando a conexão OAuth for concluída — não é parte da arquitetura de produção do CMCRM, só uma ferramenta de trabalho deste agente/sessão.
- Painel de Integrações do CMCRM (`design/gate-e-painel-spikes.html` e `/app/admin/integrations/whatsapp` no protótipo Gate D) ganhou um formulário de cadastro simulado para as credenciais técnicas (App ID, App Secret, token, Configuration ID, verify token, URL do webhook) — não persiste nada real, é só o cadastro do protótipo Fase 11.

## 8. Alternativas descartadas

- **Mockar a chamada real à Cloud API para "fechar" o spike sem credencial** — descartado por instrução explícita: um resultado simulado teria o mesmo risco que o Spike 5 evitou deliberadamente ao usar chamadas reais a OpenAI/Anthropic/Google em vez de stubs — não teria validado nada que um teste de unidade já não provasse, e daria falsa confiança sobre um fluxo (Embedded Signup, webhook assinado, retry contra erro real da Meta) que só se comporta de um jeito específico contra a API de verdade.
- **Reimplementar retry/backoff manual em vez de usar a política nativa do Temporal** — descartado pelo mesmo motivo do Spike 4/5: o motor de retry já é um componente validado (ADR 0003), reescrevê-lo por spike introduziria divergência de comportamento sem ganho.
- **Inventar um mecanismo de handoff específico do canal WhatsApp** — descartado: o handoff já é uma decisão fechada e provada no nível do `AgentRuntime` (ADR 0005 §3.11), independente de canal; reaproveitar é o que garante que WhatsApp, e-mail (Spike 8/9) e qualquer canal futuro se comportem de forma consistente.
- **Canal não-oficial (wrapper de WhatsApp Web tipo WAHA/Baileys/whatsapp-web.js)** — avaliado e descartado, ver §10. Reconfirma, não reabre, a decisão já fechada em doc 01 §12.1/doc 06 §13.3 ("ambos via Cloud API oficial, nenhum número usa o aplicativo pessoal do WhatsApp").
- **BSP (Business Solution Provider) como intermediário da Cloud API (ex.: 360dialog, Gupshup, Twilio, Zenvia)** — avaliado e descartado por ora, ver §10. Continua sendo Cloud API oficial (não é a mesma categoria de risco do item acima); registrado como opção futura documentada, não uma lacuna silenciosa.

## 9. Decisão de adiamento (05/08/2026) e próximos passos

**Decisão do proprietário do produto:** o provisionamento do Meta App e o teste real contra a Cloud API ficam para o final do Gate E, num lote de testes consolidado (provavelmente junto de credenciais equivalentes de outros spikes de integração — Google Workspace, Microsoft 365). Isso **não bloqueia** a sequência dos spikes seguintes: o Spike 8 (Google Workspace) segue imediatamente com a mesma política sempre que o mesmo tipo de bloqueio de credencial se repetir (arquitetura + scaffold + tudo que for provável sem credencial + ADR com status pendente, sem parar o Gate E).

Quando o lote de testes for executado (retomada deste spike especificamente):

1. Proprietário do produto provisiona o Meta App de teste (App ID/Secret, token de System User permanente, Configuration ID de Embedded Signup) e decide o túnel HTTPS (ngrok/Cloudflare Tunnel) — roteiro completo em `prototype/packages/spike-07-whatsapp/README.md`.
2. Preencher `.env` a partir de `.env.example`.
3. Rodar, nesta ordem: `prove:number-status` → `prove:send-template` → subir `webhook:serve` atrás do túnel e cadastrar a URL/verify token no Meta App Dashboard → enviar mensagem real de um número de teste para confirmar o webhook → `prove:media` → `start:retry-workflow`/`check:retry-workflow` (com `pnpm worker` rodando).
4. Atualizar este ADR com os resultados reais (status → "aceito") e marcar o Spike 7 como concluído (não mais "adiado") em `design/gate-e-painel-spikes.html`.
5. Confirmar, no critério de saída do Gate E (doc 09 §5), que o teste real deste spike (e dos demais adiados pela mesma razão) foi concluído antes de autorizar o PRD executável — a ausência de teste real não impede o AVANÇO dos spikes, mas impede o FECHAMENTO do Gate E.

## 10. Estudo comparativo de estabilidade/segurança do canal (referência externa + decisão de fornecedor)

### 10.1 Referência externa: DeskcommCRM (`github.com/melgarafael/DeskcommCRM`)

CRM open-source comparável (self-hosted, IA nativa, multi-tenant, LGPD) analisado em 05/08/2026 como ponto de comparação real, não hipotético. Dois achados relevantes:

1. **Mesmo bloqueio, mesma recusa em mockar.** O handoff do projeto (`docs/handoffs/HANDOFF-canais-oficial.md`) registra literalmente: *"Bloqueio conhecido — recurso externo: App Meta + WABA (...) Mock não substitui — a doutrina de QA Visual do repo já diz que mock não estressa o egress real."* — a mesma decisão tomada neste ADR (§3), de forma independente, por outro projeto. Reforça que o bloqueio é estrutural da Cloud API (qualquer integração séria esbarra nele), não uma falha de preparação deste spike.
2. **Validação cruzada da implementação de webhook.** `lib/channels/meta/webhook.ts` usa exatamente o mesmo mecanismo implementado em `src/webhook/verifySignature.ts` deste spike: HMAC-SHA256 sobre o corpo bruto, header `X-Hub-Signature-256` no formato `sha256=<hex>`, comparação em tempo constante, e handshake `hub.challenge` devolvido em texto puro (não JSON). Achado adicional deles, útil para quando os testes reais rodarem: número de celular brasileiro pode chegar no `wa_id` sem o 9º dígito — quem resolve o contato precisa considerar as duas variantes, ou duplica a pessoa.

**Arquitetura deles é diferente da nossa por design, não por descuido:** o canal principal de produção é o WAHA (WhatsApp HTTP API), um wrapper não-oficial do WhatsApp Web (conexão por QR code, sem App Meta). O canal oficial (Cloud API, `meta_cloud`) está sendo construído em paralelo como uma segunda opção, atrás de um `ChannelAdapter` comum ("seam de canais") — ou seja, eles suportam os dois, com o não-oficial como padrão.

### 10.2 As três opções técnicas avaliadas para o CMCRM

| Opção | O que é | Estabilidade | Segurança/risco | Custo/complexidade |
|---|---|---|---|---|
| **A — Cloud API oficial direta** (adotada, já implementada no scaffold) | CMCRM fala direto com `graph.facebook.com`, cada organização com seu próprio Meta App/WABA (BYO) | Depende só da Meta; exposta à variação de `quality_rating`/limites de conta, mas sem camada extra de indisponibilidade | Sem ToS violado; risco de suspensão de conta gerido diretamente com a Meta; menor superfície de terceiros tocando dado de conversa (só Meta + CMCRM) | Sem custo de intermediário; mais engenharia própria (Embedded Signup, rotação de token, monitorar `quality_rating`) |
| **B — BSP/parceiro oficial** (ex.: 360dialog, Gupshup, Twilio, Zenvia, Take Blip) | Ainda Cloud API oficial, mas através de um revendedor autorizado pela Meta que gerencia parte da relação técnica/comercial com a WABA | BSP pode amortecer problema de conta (suporte dedicado), mas adiciona um segundo ponto de falha (outage do BSP derruba o canal mesmo com a Meta no ar) | Ainda oficial (sem risco de ban por ToS), mas mais um terceiro processando dado de conversa — exige DPA/contrato adicional, mais superfície LGPD | Custo recorrente de markup sobre o preço da Meta; menos engenharia própria (alguns BSPs já entregam Embedded Signup pronto) |
| **C — Wrapper não-oficial de WhatsApp Web** (WAHA/Baileys/whatsapp-web.js, canal principal do DeskcommCRM) | Automação de uma sessão de WhatsApp Web via protocolo não documentado publicamente pela Meta | Depende de engenharia reversa que quebra sempre que a Meta muda o protocolo do WhatsApp Web — o próprio DeskcommCRM precisou construir uma camada de abstração (`ChannelAdapter`) antecipando essa troca | **Viola os Termos de Serviço do WhatsApp** para uso comercial automatizado; risco real de banimento do número sem canal de recurso oficial — para um cliente B2B pagante, perder o número comercial é um dano grave e um risco reputacional/legal para o CMCRM como fornecedor | Sem custo de API (grátis), mas custo de manutenção contínua da engenharia reversa e risco operacional muito maior |

### 10.3 Decisão

**Manter a Opção A — Cloud API oficial direta, sem BSP.** Reconfirma doc 01 §12.1/doc 06 §13.3, não reabre.

Razões, para estabilidade e segurança especificamente (pergunta que motivou este estudo):

1. **Opção C está descartada por segurança, não é uma questão técnica de gosto.** Um wrapper não-oficial expõe o cliente do CMCRM (uma empresa pagante) ao risco de perder o número comercial de WhatsApp sem nenhum canal de recurso — inaceitável para um CRM B2B que já trata retenção, RLS e auditoria como requisitos de primeira classe em todo o resto do produto (Spikes 2/3). A instabilidade de manutenção (protocolo não documentado, quebra a cada mudança da Meta) é o próprio DeskcommCRM quem demonstra, ao precisar de uma camada de abstração de canal só para poder trocar de fornecedor quando (não se) o WAHA parar de funcionar.
2. **Opção B (BSP) não é descartada por insegurança, mas por desalinhamento arquitetural e de custo.** O CMCRM já fechou, no Spike 5 (ADR 0005 §4, item 7), que **BYO é a via primária de credencial** — cada organização traz sua própria chave/conta, plataforma é só fallback. Isso é exatamente o modelo de Opção A (cada tenant com seu próprio Meta App/WABA) e conflita com o modelo comercial típico de BSP (que tende a intermediar/revender a relação com a WABA). Adotar um BSP agora quebraria essa consistência sem resolver um problema real que o CMCRM tenha hoje — fica documentado como opção futura (§10.4), não uma necessidade atual.
3. **Direta é o que já está construído e provado tecnicamente** (§4) — nenhum retrabalho de arquitetura é necessário; a decisão de fornecedor não muda nada do scaffold, só confirma que ele é o caminho certo.

### 10.4 Trabalho futuro documentado (não bloqueante)

Se a fricção de onboarding do Meta App/verificação de negócio se mostrar um problema real para clientes menores do CMCRM (App Review da Meta pode ser lento para empresas novas/pequenas), reavaliar um BSP como **opção adicional opcional** por tenant — nunca como substituto único —, mantendo a Opção A como caminho padrão. Não é uma decisão a antecipar agora (doc 00 §3, regra 1: não planejar o que depende de um problema ainda não observado).
