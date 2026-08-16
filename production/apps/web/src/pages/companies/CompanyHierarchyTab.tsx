import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useState } from "react";
import { Check, ChevronRight, X } from "lucide-react";
import { Badge, Button, EmptyState, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { getCompanyHierarchy, setReportsTo, type HierarchyNodeDto } from "../../api/people.js";
import { influenceBadge, stanceBadge } from "../people/format.js";

/**
 * **Aba Hierarquia** (doc 14 §2 Fase 4, escopo 7 / decisão D12) — o organograma da conta.
 *
 * Duas coisas que este componente NÃO faz, de propósito:
 *
 * 1. **Não grava sugestão.** A sugestão automática por nível de decisão aparece como proposta
 *    com um botão de confirmar. D12 é literal: "manual + sugestão automática **que o usuário
 *    confirma**". Gravar sozinho transformaria um palpite derivado do `nivelDecisao` da
 *    Econodata em fato do CRM.
 * 2. **Não desenha um organograma em SVG.** O escopo alerta que "raízes múltiplas e empresas com
 *    muitos contatos precisam de tratamento visual" — e é justamente por isso que a forma
 *    escolhida é uma **árvore recuada**, não um diagrama de caixas. Um organograma clássico com
 *    quatro raízes e cinquenta pessoas vira uma parede horizontal ilegível; a árvore recuada
 *    rola na vertical, aguenta qualquer número de raízes (cada uma é um bloco) e continua
 *    legível no celular. As guardas contra ciclo vivem no servidor, então a árvore é sempre
 *    finita.
 */

interface TreeNode extends HierarchyNodeDto {
  children: TreeNode[];
}

/**
 * Monta a floresta. "Raiz" é quem não reporta a ninguém **ou** reporta a alguém que não está
 * nesta empresa (acontece de verdade: a pessoa foi vinculada a outra conta depois). Sem esse
 * segundo caso, essas pessoas sumiriam da tela em vez de aparecerem como raiz.
 */
function buildForest(nodes: HierarchyNodeDto[]): TreeNode[] {
  const byId = new Map<string, TreeNode>(nodes.map((node) => [node.id, { ...node, children: [] }]));
  const roots: TreeNode[] = [];
  const attached = new Set<string>();
  for (const node of byId.values()) {
    const parent = node.reportsToPersonId ? byId.get(node.reportsToPersonId) : undefined;
    if (parent) {
      parent.children.push(node);
      attached.add(node.id);
    } else {
      roots.push(node);
    }
  }

  /**
   * **Rede de segurança contra ciclo** (Médio M2 da revisão de segurança da Fase 4). O servidor
   * recusa ciclo, e desde a mesma revisão o faz com lock — mas se um par cíclico existir por
   * qualquer motivo (dado legado, corrida antes da correção), a montagem ingênua acima faz as
   * duas pessoas terem pai e nenhuma ser raiz: elas **somem da tela**, e como esta árvore é a
   * única UI que escreve o vínculo, ele fica irrecuperável.
   *
   * Aqui, quem não é alcançável a partir de nenhuma raiz vira raiz — a pessoa reaparece com o
   * seletor e o botão de desvincular, e o usuário consegue desfazer.
   */
  const reachable = new Set<string>();
  const walk = (node: TreeNode) => {
    if (reachable.has(node.id)) return;
    reachable.add(node.id);
    node.children.forEach(walk);
  };
  roots.forEach(walk);

  for (const node of byId.values()) {
    if (!reachable.has(node.id) && attached.has(node.id)) {
      roots.push(node);
      walk(node);
    }
  }
  return roots;
}

function NodeRow({
  node,
  depth,
  people,
  onChange,
  busyId,
}: {
  node: TreeNode;
  depth: number;
  people: HierarchyNodeDto[];
  onChange: (personId: string, managerId: string | null, fromSuggestion: boolean) => void;
  busyId: string | null;
}) {
  const influence = influenceBadge(node.influence);
  const stance = stanceBadge(node.stance);
  const busy = busyId === node.id;

  return (
    <>
      <div
        className="flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-b-0"
        style={{ paddingLeft: `${depth * 20}px` }}
      >
        {depth > 0 ? (
          <ChevronRight aria-hidden className="h-3 w-3 shrink-0 text-text-muted" />
        ) : null}
        <div className="flex min-w-[180px] flex-1 flex-col">
          <span className="font-sans text-xs font-semibold text-text">{node.name}</span>
          <span className="font-sans text-[11px] text-text-muted">
            {[node.title, node.department].filter(Boolean).join(" · ") || "Cargo não informado"}
          </span>
        </div>
        {/* `nivelDecisao` é vocabulário da Econodata — exibido como veio, não traduzido. */}
        {node.decisionLevel ? (
          <span className="font-sans text-[10px] uppercase tracking-wide text-text-muted">
            {node.decisionLevel}
          </span>
        ) : null}
        {influence ? <Badge variant={influence.variant}>{influence.label}</Badge> : null}
        {stance ? <Badge variant={stance.variant}>{stance.label}</Badge> : null}

        {node.reportsToPersonId ? (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => onChange(node.id, null, false)}
            aria-label={`Remover o vínculo de reporte de ${node.name}`}
          >
            <X aria-hidden className="h-3.5 w-3.5" />
            Desvincular
          </Button>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {/**
             * Largura mínima: sem ela o seletor colapsa e o texto "Reporta a…" some, deixando um
             * controle vazio que parece quebrado (visto na captura de 1440px).
             */}
            <Select
              aria-label={`Definir a quem ${node.name} reporta`}
              /**
               * `value` fica indefinido e o texto vai em `placeholder`, não como uma opção de
               * valor "". O Radix trata string vazia como AUSÊNCIA de valor: uma opção com
               * `value=""` nunca casa, e o gatilho renderizava um seletor em branco (visto na
               * captura). Mesmo motivo pelo qual `CompaniesPage` usa o sentinela `"todos"`.
               */
              placeholder="Reporta a…"
              onValueChange={(value) => onChange(node.id, value || null, false)}
              className="w-44"
              options={people
                .filter((other) => other.id !== node.id)
                .map((other) => ({ value: other.id, label: other.name }))}
            />
            {/**
             * A sugestão nunca substitui o seletor manual: o usuário pode aceitar o palpite ou
             * escolher outra pessoa, e as duas ações passam pelo mesmo endpoint com as mesmas
             * guardas.
             *
             * O nome sugerido fica FORA do botão. Colocá-lo dentro (a primeira versão fazia isso)
             * quebrava o rótulo em três linhas com nomes reais como "DANIEL DOMENEGHETTI" e
             * esticava a linha inteira da árvore — visível na captura de 1440px.
             */}
            {node.suggestedManagerId ? (
              <span className="flex items-center gap-1.5">
                <span className="font-sans text-[11px] text-text-muted">
                  Sugestão: <span className="text-text">{node.suggestedManagerName}</span>
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => onChange(node.id, node.suggestedManagerId, true)}
                  aria-label={`Confirmar ${node.suggestedManagerName} como gestor de ${node.name}`}
                  title={`Sugestão baseada no nível de decisão: ${node.suggestedManagerName}`}
                >
                  <Check aria-hidden className="h-3.5 w-3.5" />
                  Confirmar
                </Button>
              </span>
            ) : null}
          </div>
        )}
      </div>
      {node.children.map((child) => (
        <NodeRow
          key={child.id}
          node={child}
          depth={depth + 1}
          people={people}
          onChange={onChange}
          busyId={busyId}
        />
      ))}
    </>
  );
}

export function CompanyHierarchyTab({ companyId }: { companyId: string }) {
  const [nodes, setNodes] = useState<HierarchyNodeDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setNodes(await getCompanyHierarchy(companyId));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "não foi possível carregar a hierarquia");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — `load` é
   * chamada e AGUARDADA (`await load()`) em `handleChange` ANTES do `finally` liberar
   * `busyId` — sem o `await`, o botão reabilitaria antes do organograma refletir o novo
   * vínculo. `useAsyncData.refetch()` não é aguardável, mudaria essa ordem.
   */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: `load` é reaproveitada (aguardada) fora deste efeito também.
    void load();
  }, [load]);

  async function handleChange(personId: string, managerId: string | null, fromSuggestion: boolean) {
    setBusyId(personId);
    setError(null);
    try {
      await setReportsTo(personId, managerId, fromSuggestion);
      await load();
    } catch (err) {
      // A recusa de ciclo chega aqui como 400 com a explicação do servidor — mostrada como
      // está, porque é exatamente o que o usuário precisa saber para escolher outra pessoa.
      setError(err instanceof ApiError ? err.message : "não foi possível gravar o vínculo");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <p className="font-sans text-xs text-text-muted">Carregando organograma…</p>;

  if (nodes.length === 0) {
    return (
      <EmptyState
        title="Nenhum contato para organizar"
        description="A hierarquia é montada a partir das pessoas vinculadas a esta empresa. Cadastre contatos ou enriqueça a empresa para trazer os decisores."
      />
    );
  }

  const forest = buildForest(nodes);
  const withoutManager = nodes.filter((node) => !node.reportsToPersonId).length;

  return (
    <div className="flex flex-col gap-3">
      {error ? <InlineError message={error} className="text-xs" /> : null}
      <div className="rounded-ds border border-border bg-surface px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Organograma
          </h4>
          <span className="font-sans text-[11px] text-text-muted">
            {nodes.length} {nodes.length === 1 ? "pessoa" : "pessoas"}
            {withoutManager > 0 ? ` · ${withoutManager} sem gestor definido` : ""}
          </span>
        </div>
        {forest.map((root) => (
          <NodeRow
            key={root.id}
            node={root}
            depth={0}
            people={nodes}
            onChange={(personId, managerId, fromSuggestion) =>
              void handleChange(personId, managerId, fromSuggestion)
            }
            busyId={busyId}
          />
        ))}
      </div>
      <p className="font-sans text-[11px] text-text-muted">
        As sugestões vêm do nível de decisão trazido pelo enriquecimento (C-LEVEL › DIREÇÃO ›
        GERÊNCIA › COORDENAÇÃO › OPERACIONAL) e da área da pessoa. Elas nunca são gravadas sozinhas
        — você confirma. Vínculos que criariam um ciclo são recusados.
      </p>
    </div>
  );
}
