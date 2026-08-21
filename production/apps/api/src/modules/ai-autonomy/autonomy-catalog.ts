import { AGENT_CATALOG, type AgentKey } from "../ai-agents/agent-catalog.js";

/**
 * Fase 0 do doc 20 ("Fundação de autonomia") — o instrumento que torna a promoção de autonomia
 * uma consequência de medição, e não uma aposta. Este arquivo é a parte ESTÁTICA do
 * instrumento: o que o produto sabe, por leitura do próprio código, sobre cada `actionType`
 * que a IA consegue propor.
 *
 * Nada aqui é opinião sobre risco. Cada campo abaixo é verificável contra um arquivo real:
 * - `entityTables` e `undoVerdict` vêm de `AiActionsService.undo` (o `switch` por
 *   `entity_table` e as recusas explícitas de cada ramo);
 * - `blockedByD02` vem da decisão D02 do dono (§2 do doc 20), não de nenhuma medição;
 * - `agentKeys` vem do catálogo de agentes e do dispatcher de
 *   `ai-approval-decision.listener.ts`.
 *
 * ⚠ Se `AiActionsService.undo` ganhar (ou perder) um ramo, ESTE arquivo precisa acompanhar —
 * é ele que a tela de Autonomia mostra ao dono como "o desfazer reverte de fato?". O teste
 * `autonomy-catalog.spec.ts` prende os dois: ele exercita o `undo` real contra dado real e
 * confere que o veredito declarado aqui bate com o que o serviço faz.
 */

/** Os seis `actionType` que o dispatcher de `ai-approval-decision.listener.ts` executa de fato. */
export type ActionType =
  | "create_task"
  | "create_meeting_action_items"
  | "update_lead_field"
  | "mark_opportunity_at_risk"
  | "sync_meeting_to_crm"
  | "draft_communication_reply"
  | "triage_inbound_lead"
  | "merge_duplicate_company";

/**
 * O veredito de reversibilidade (D05: "só é promovível o `actionType` cujo desfazer reverte de
 * fato"). Três valores, e a diferença entre os dois últimos é o que a Fase 0 existe para
 * tornar visível:
 * - `reverte`: `AiActionsService.undo` tem um ramo real para este `entity_table`/payload e o
 *   ramo executa a reversão. Pode recusar por segurança (alguém mexeu depois), o que é o
 *   comportamento correto e não uma falha de cobertura.
 * - `reverte_com_lacuna`: o ramo existe, mas depende de um dado que o executor NÃO grava hoje
 *   — na prática recusa. Era o veredito de `update_lead_field` e de `draft_communication_reply`
 *   até a Fase 1 do doc 20, que capturou os dois `previousValue` que faltavam; nenhum
 *   `actionType` está neste estado hoje, e o valor continua existindo porque é ele que impede
 *   um "reverte" declarado por otimismo de virar promoção.
 * - `nao_reverte`: cai no `default` do `switch` ou tem recusa incondicional.
 */
export type UndoVerdict = "reverte" | "reverte_com_lacuna" | "nao_reverte";

export interface ActionTypeAudit {
  actionType: ActionType;
  /** Rótulo em português para a tela — mesmo vocabulário de `AdminAiActionsPage`. */
  label: string;
  /** Agentes que sabem propor este `actionType` (dispatcher + catálogo). */
  agentKeys: AgentKey[];
  /** `ai_action_undo_log.entity_table` que este `actionType` grava. */
  entityTables: string[];
  undoVerdict: UndoVerdict;
  /** O ramo real de `AiActionsService.undo` que trata este caso — citado para auditoria. */
  undoBranch: string;
  /** Por que o veredito é esse, em uma frase que o dono consegue conferir. */
  undoReason: string;
  /** D02: a IA nunca fala com o cliente sem revisão — bloqueio permanente, taxa de aceite irrelevante. */
  blockedByD02: boolean;
}

export const ACTION_TYPE_AUDIT: ActionTypeAudit[] = [
  {
    actionType: "create_task",
    label: "Tarefa criada",
    agentKeys: ["qualidade-crm"],
    entityTables: ["tasks"],
    undoVerdict: "reverte",
    undoBranch: "AiActionsService.undoTaskOrPersonDelete('tasks')",
    undoReason:
      "apaga a tarefa criada, depois de confirmar que ninguém a editou (created_at ≈ updated_at) e reaplicando o recorte de perfil de TasksService — recusar tarefa já tocada por humano é o comportamento correto, não falta de cobertura",
    blockedByD02: false,
  },
  {
    actionType: "create_meeting_action_items",
    label: "Item de ação de reunião",
    agentKeys: ["reunioes"],
    entityTables: ["tasks"],
    undoVerdict: "reverte",
    undoBranch: "AiActionsService.undoTaskOrPersonDelete('tasks')",
    undoReason:
      "cada item vira uma tarefa real com entrada própria de desfazer, gravada dentro de TasksService.create (origin 'reuniao') — reverte pelo mesmo caminho de create_task",
    blockedByD02: false,
  },
  {
    actionType: "mark_opportunity_at_risk",
    label: "Risco marcado na oportunidade",
    agentKeys: ["inteligencia-oportunidade", "gestor-comercial"],
    entityTables: ["opportunities"],
    undoVerdict: "reverte",
    undoBranch: "AiActionsService.undoRiskMark",
    undoReason:
      "remove do array opportunities.risks exatamente o risco que a IA acrescentou, e só se ele ainda estiver lá — nunca sobrescreve o array inteiro",
    blockedByD02: false,
  },
  {
    actionType: "sync_meeting_to_crm",
    label: "Sincronização de reunião com o CRM",
    agentKeys: ["reunioes"],
    entityTables: ["tasks", "people", "account_objections", "opportunities"],
    undoVerdict: "reverte",
    undoBranch:
      "AiActionsService.undoTaskOrPersonDelete / undoObjectionDelete / undoStageChange (uma entrada por sub-ação)",
    undoReason:
      "é um actionType COMPOSTO: cada sub-ação real (tarefa, contato novo, objeção, mudança de etapa) grava a própria entrada de desfazer e é revertida isoladamente — não existe um 'desfazer o pacote', e é assim que a falha parcial de uma sub-ação nunca derruba as demais",
    blockedByD02: false,
  },
  {
    actionType: "update_lead_field",
    label: "Campo do lead atualizado",
    agentKeys: ["qualidade-crm"],
    entityTables: ["leads"],
    undoVerdict: "reverte",
    undoBranch: "AiActionsService.undoLeadFieldChange",
    undoReason:
      'volta contact_name para o valor anterior, inclusive quando esse valor era vazio — o caso de uso real deste actionType é PREENCHER um contact_name em branco, e até a Fase 1 do doc 20 o desfazer recusava (409) as 39 de 39 entradas reais medidas em 21/08/2026, porque UpdateLeadDto não tinha semântica de limpar campo. Passou a ter (contactName aceita null como limpeza explícita), e o ramo usa: o actionType de maior taxa de aceite do inventário deixou de ser o que não se desfaz. Limitação que permanece, e é declarada: sem checagem de "ninguém mexeu depois", porque o undo_payload guarda o valor anterior e não o que a IA gravou',
    blockedByD02: false,
  },
  {
    actionType: "triage_inbound_lead",
    label: "Triagem de lead inbound",
    agentKeys: ["atendimento-inicial-whatsapp"],
    entityTables: ["leads"],
    undoVerdict: "reverte",
    undoBranch: "AiActionsService.undoLeadTriage (ramo 'leads' com payload.fields)",
    undoReason:
      "o executor lê o estado anterior dos três campos (status, contact_name, owner_user_id) ANTES de escrever e grava os três inteiros no undo_payload, então a reversão volta ao estado exato de antes — inclusive quando esse estado era vazio, que é o caso comum de um inbound novo. Nasce reversível por construção, diferente de update_lead_field, que precisou de uma fase inteira para chegar lá (achado A09). O rascunho de resposta é nota interna e nunca sai para o cliente",
    blockedByD02: false,
  },
  {
    actionType: "merge_duplicate_company",
    label: "Duplicata de empresa resolvida",
    agentKeys: ["qualidade-crm"],
    entityTables: ["entity_merges"],
    undoVerdict: "reverte",
    undoBranch: "AiActionsService.undo — ramo 'entity_merges' via DedupService.undo",
    undoReason:
      "o merge guarda o snapshot completo do perdedor (loser_snapshot) e a lista exata de FKs reatribuídas (reassigned_refs), e o desfazer RECRIA o perdedor com o mesmo id e reverte só aquelas FKs — é um desfazer que reconstrói, não um que apaga. Só o critério OBJETIVO executa: os dois CNPJs normalizados precisam ser idênticos, conferido no banco pelo executor e não no que o modelo disse; semelhança de nome nunca resolve sozinha",
    blockedByD02: false,
  },
  {
    actionType: "draft_communication_reply",
    label: "Resposta/ação de comunicação",
    agentKeys: ["comunicacao"],
    entityTables: ["people", "tasks", "account_objections"],
    undoVerdict: "reverte",
    undoBranch:
      "AiActionsService.undoContactFieldMerge / undoTaskOrPersonDelete / undoObjectionDelete (uma entrada por sub-ação)",
    undoReason:
      "cada sub-ação reverte isoladamente: a nota interna do rascunho nunca sai para o cliente (kind 'note'), contato novo e objeção são apagados, tarefa idem, e o merge de campo de contato — que até a Fase 1 do doc 20 recusava por não guardar o valor anterior — passou a restaurar o estado real de antes (o array INTEIRO de telefones, porque merge não é substituição; ou o cargo anterior, que pode ser null). Continua permanentemente FORA da promoção pela D02: a IA nunca fala com o cliente sem revisão humana, qualquer que seja a taxa de aceite — reversível e promovível são eixos diferentes, e este é o caso que mostra por quê. Entradas gravadas antes daquela fase não têm o valor anterior e seguem recusando",
    blockedByD02: true,
  },
];

export function getActionTypeAudit(actionType: string): ActionTypeAudit | undefined {
  return ACTION_TYPE_AUDIT.find((entry) => entry.actionType === actionType);
}

/**
 * D05 + D02 juntos: elegível é o `actionType` cujo desfazer reverte DE FATO e que não está
 * bloqueado pela decisão de contato com o cliente. `reverte_com_lacuna` NÃO é elegível — é
 * exatamente a distinção que a Fase 0 existe para não deixar passar.
 */
export function isEligibleForPromotion(entry: ActionTypeAudit): boolean {
  return entry.undoVerdict === "reverte" && !entry.blockedByD02;
}

export const ELIGIBLE_ACTION_TYPES: ActionType[] = ACTION_TYPE_AUDIT.filter(
  isEligibleForPromotion,
).map((entry) => entry.actionType);

/**
 * O limiar de promoção — o número, e o motivo do número.
 *
 * **Taxa**: 95% de aceite, calculada como `aprovados / (aprovados + rejeitados)`, ignorando
 * pendentes (achado A04: `aprovados / itens` mede quem esqueceu de decidir e apresenta isso
 * como recusa).
 *
 * **`MIN_HUMAN_DECISIONS = 30`, e por que 30.** O que interessa não é a taxa observada, é
 * quanta incerteza ela ainda carrega. Com `n` decisões e nenhuma rejeição, o limite superior
 * do intervalo de confiança de 95% para a taxa REAL de rejeição é aproximadamente `3/n`
 * (a "regra dos três", o caso limite da binomial quando o numerador é zero). Isso dá a
 * régua inteira:
 * - `n = 3`: 3/3 → a taxa real de rejeição pode ser de até 100%. Três decisões seguidas de
 *   aceite não são evidência de nada, e é por isso que um limiar sobre 3 decisões seria
 *   teatro estatístico com aparência de rigor.
 * - `n = 30`: 3/30 → 10%. A promoção passa a ser feita sabendo que a rejeição real está,
 *   com 95% de confiança, abaixo de 10%.
 * - `n = 60`: 3/60 → 5%, que é o que sustentaria o limiar de 95% com folga total.
 *
 * 60 seria estatisticamente mais forte e foi descartado por um motivo declarado: no volume
 * real de uma organização deste produto, exigir 60 decisões humanas do MESMO `actionType`
 * empurraria a primeira promoção para meses adiante, e a Fase 0 deixaria de produzir decisão
 * nenhuma. 30 é o ponto onde o número já reduz a incerteza a uma ordem de grandeza utilizável
 * — e o risco residual entre 5% e 10% é absorvido por duas travas que já existem e não são
 * negociáveis: a promoção é PROPOSTA ao dono e nunca automática (D03), e só é promovível o que
 * o desfazer reverte de fato (D05). O número informa a decisão humana; não a substitui.
 *
 * **`MIN_DISTINCT_DECIDERS = 2`**: uma pessoa aceitando tudo mede o hábito daquela pessoa, não
 * a qualidade da proposta. ⚠ Este critério é necessário e NÃO é suficiente para separar uso
 * humano de execução de suíte: medido em 21/08/2026, o banco de desenvolvimento tinha 96
 * decisores distintos em `create_task`, todos efêmeros — cada rodada da suíte cria a própria
 * organização e o próprio usuário. O que separa de verdade é o recorte por tenant, que a RLS
 * já aplica em toda leitura: nos dois tenants de trabalho existe 1 item de IA no total.
 *
 * **`WINDOW_DAYS = 90`**: a taxa precisa refletir o comportamento atual do agente e do time,
 * não o de uma versão antiga do prompt. Decisões mais velhas continuam na trilha de auditoria,
 * só não contam para promover.
 */
export const PROMOTION_THRESHOLD = {
  minAcceptanceRate: 0.95,
  minHumanDecisions: 30,
  minDistinctDeciders: 2,
  windowDays: 90,
} as const;

/**
 * O limite superior do IC 95% para a taxa real de rejeição, dado `n` decisões sem nenhuma
 * rejeição (regra dos três). A tela mostra este número junto da taxa para que "100% de aceite"
 * nunca apareça sozinho, sem a incerteza que o acompanha.
 */
export function rejectionUpperBound(decisions: number): number | null {
  if (decisions <= 0) return null;
  return Math.min(1, 3 / decisions);
}

/** Agentes que sabem propor pelo menos um `actionType` — os outros são `automatico_informativo` (achado A01). */
export const ACTING_AGENT_KEYS: AgentKey[] = AGENT_CATALOG.filter((agent) =>
  ACTION_TYPE_AUDIT.some((entry) => entry.agentKeys.includes(agent.key)),
).map((agent) => agent.key);
