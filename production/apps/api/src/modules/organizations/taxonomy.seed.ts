import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A8) — taxonomias de uma
 * organização NOVA.
 *
 * Mesmo motivo de `approval-tiers.seed.ts`: a migration 0043 semeou as taxonomias das
 * organizações existentes, e sem este seed toda organização criada depois nasceria com as listas
 * **vazias** — origem de lead, tipo de empresa, prioridade de tarefa e status de proposta sem
 * nenhuma opção para escolher, o que trava a criação de dado básico no primeiro uso.
 *
 * Os valores são exatamente os enums que os DTOs praticavam antes desta fase (`LEAD_ORIGINS`,
 * `COMPANY_TYPES`, `TASK_PRIORITIES`, `PROPOSAL_STATUSES`), na mesma ordem — a ordem vira
 * `sort_order`, então a tela nasce com a ordem que o produto já usava.
 *
 * **`loss_reason` nasce vazio de propósito** (motivos de perda). Não há valor histórico legítimo
 * a preservar — `opportunities.outcome_reason` sempre foi texto livre — e inventar uma taxonomia
 * de motivos de perda que o dono do produto não escolheu seria fabricar decisão de negócio
 * (doc 14 §1.2 princípio 5). Enquanto a lista estiver vazia o campo segue aceitando texto livre;
 * quando o admin cadastrar o primeiro motivo, passa a exigir um da lista.
 */
export const TAXONOMY_SEEDS: Record<string, readonly { slug: string; label: string }[]> = {
  lead_origin: [
    { slug: "whatsapp", label: "WhatsApp" },
    { slug: "formulario", label: "Formulário" },
    { slug: "email", label: "E-mail" },
    { slug: "evento", label: "Evento" },
    { slug: "indicacao", label: "Indicação" },
    { slug: "importacao", label: "Importação" },
    { slug: "api", label: "API" },
    { slug: "integracao", label: "Integração" },
    { slug: "manual", label: "Manual" },
  ],
  company_type: [
    { slug: "prospect", label: "Prospect" },
    { slug: "cliente", label: "Cliente" },
    { slug: "parceiro", label: "Parceiro" },
    { slug: "distribuidor", label: "Distribuidor" },
    { slug: "integrador", label: "Integrador" },
    { slug: "fornecedor", label: "Fornecedor" },
    { slug: "concorrente", label: "Concorrente" },
    { slug: "orgao-publico", label: "Órgão público" },
    { slug: "inativa", label: "Inativa" },
  ],
  task_priority: [
    { slug: "alta", label: "Alta" },
    { slug: "media", label: "Média" },
    { slug: "baixa", label: "Baixa" },
  ],
  proposal_status: [
    { slug: "rascunho", label: "Rascunho" },
    { slug: "aceita", label: "Aceita" },
    { slug: "recusada", label: "Recusada" },
  ],
  /**
   * Fase 4 do doc 14 (escopo 6 / decisão D11) — **postura** do contato. Campo NOVO, que convive
   * com `influence` e `decision_role`.
   *
   * ⚠ Nenhum termo se chama "patrocinador"/"sponsor", e isso é a correção da armadilha do §4.2:
   * `decision_role` já tem `patrocinador`. Papel na decisão e atitude em relação a nós são
   * coisas distintas, e repetir a palavra nos dois deixaria a ficha ilegível. A escala aqui vai
   * de `promotor` a `opositor`; do outro lado, o rótulo de `decision_role.patrocinador` passou a
   * ser "Patrocinador orçamentário".
   */
  contact_stance: [
    { slug: "promotor", label: "Promotor" },
    { slug: "favoravel", label: "Favorável" },
    { slug: "neutro", label: "Neutro" },
    { slug: "cetico", label: "Cético" },
    { slug: "opositor", label: "Opositor" },
    { slug: "desconhecido", label: "Desconhecido" },
  ],
  /**
   * Fase 4 do doc 14 (§4.2) — grafia **única** de influência. Havia duas em produção:
   * `alta/media/baixa` (persistida em `people.influence`) e `alto/medio/baixo` (na saída do
   * agente de inteligência de conta e no `AccountIntelligencePanel`). Vence a persistida; a
   * outra passou a ser normalizada na leitura, sem reescrever dado nenhum.
   */
  contact_influence: [
    { slug: "alta", label: "Alta" },
    { slug: "media", label: "Média" },
    { slug: "baixa", label: "Baixa" },
  ],
};

/**
 * Chamado dentro da transação de bootstrap, mesma disciplina de `insertSystemProfiles`.
 * `is_system = true`: os termos semeados podem ser renomeados e desativados, mas o `slug` é
 * imutável e não podem ser excluídos — é o valor persistido em `companies.type`, `leads.origin`,
 * `tasks.priority` e `proposals.status`.
 */
export async function insertTaxonomySeeds(
  trx: Transaction<Database>,
  organizationId: string,
): Promise<void> {
  const rows = Object.entries(TAXONOMY_SEEDS).flatMap(([kind, terms]) =>
    terms.map((term, index) => ({
      organization_id: organizationId,
      kind,
      slug: term.slug,
      label: term.label,
      sort_order: index,
      is_active: true,
      is_system: true,
    })),
  );
  await trx.insertInto("taxonomy_terms").values(rows).execute();
}
