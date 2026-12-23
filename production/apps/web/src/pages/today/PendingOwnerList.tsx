import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { assignUnownedCompany } from "../../api/companies.js";
import type { TodayOverviewDto } from "../../api/today.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventDateShort } from "../../shared/datetime.js";
import { OwnerSelect } from "../../shared/OwnerSelect.js";
import { useOwnerUsers } from "../../shared/useOwnerUsers.js";
import { Button } from "./ui.js";
import { OPPORTUNITY_ORIGIN_LABEL } from "../../api/opportunities.js";
import { rotuloDe } from "../../shared/rotulos.js";

/**
 * Painel do 8º contador da Central de pendências — "Contas sem dono" (Obra 1, 16/11/2026).
 *
 * **Por que não é um `PendingList`.** `PendingList` é somente leitura, mostra 4 itens e serve a
 * outros 4 painéis; este precisa de 5 contas, cada uma com seletor de responsável e "Atribuir".
 * Inflar `PendingList` com isso mudaria a anatomia de quatro painéis que não têm nada a ver
 * com dono de conta — por isso a variante própria.
 *
 * **Sem recarregar a tela.** Atribuir chama `PATCH /companies/sem-dono/:id/dono`; no sucesso a
 * conta sai da lista e o total cai um (`onAssigned`, atualização local), e só então a tela busca
 * o bloco de novo em segundo plano para repor a 5ª linha. Nenhum esqueleto de carregamento.
 *
 * Estados: lista vazia ("Nada pendente."), usuários carregando/erro, modo leitura (`podeAtribuir`
 * falso: vê a fila, Select e "Atribuir" desabilitados COM o motivo), sucesso, 409 (alguém chegou
 * antes: avisa e recarrega o bloco), 403, 422 (dono escolhido inválido). Todo retorno vai para
 * uma região `aria-live` que fica montada o tempo todo — a linha some quando a atribuição dá
 * certo, e a mensagem não pode sumir junto com ela.
 */
export const READ_ONLY_REASON =
  "Você vê esta fila, mas atribuir exige permissão para editar dados comerciais.";

type Feedback = { kind: "ok" | "erro"; text: string } | null;

type OwnerlessBlock = NonNullable<TodayOverviewDto["pending"]["contasSemDono"]>;

function rowDetail(item: OwnerlessBlock["itens"][number]): string {
  const criada = `criada em ${formatEventDateShort(item.createdAt)}`;
  return item.origin ? `${criada} · ${rotuloDe(OPPORTUNITY_ORIGIN_LABEL, item.origin)}` : criada;
}

export function PendingOwnerList({
  block,
  onAssigned,
  onReload,
  onSeeAll,
}: {
  block: OwnerlessBlock;
  /** A conta saiu da fila: quem chama tira a linha e diminui o total, sem tela de carregamento. */
  onAssigned: (companyId: string) => void;
  /** Rele o bloco em segundo plano (409: alguém atribuiu antes; sucesso: repor a 5ª linha). */
  onReload: () => void;
  onSeeAll: () => void;
}) {
  const { users, loading, erro } = useOwnerUsers(true);
  const [choices, setChoices] = useState<Record<string, string | null>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const readOnly = !block.podeAtribuir;
  const options = users.map((user) => ({ id: user.id, name: user.name, status: user.status }));

  async function assign(item: OwnerlessBlock["itens"][number]) {
    const ownerUserId = choices[item.id];
    if (!ownerUserId || busyId) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      await assignUnownedCompany(item.id, { ownerUserId });
      const ownerName = users.find((user) => user.id === ownerUserId)?.name ?? "o responsável";
      setFeedback({
        kind: "ok",
        text: `${item.name} atribuída a ${ownerName}. ${Math.max(0, block.total - 1)} conta(s) sem responsável.`,
      });
      onAssigned(item.id);
      onReload();
    } catch (err) {
      const status = err instanceof ApiError ? err.status : null;
      if (status === 409) {
        setFeedback({
          kind: "erro",
          text: `${item.name} já tem responsável — alguém atribuiu antes de você. A lista foi atualizada.`,
        });
        onReload();
      } else if (status === 403) {
        setFeedback({
          kind: "erro",
          text: "Você não tem permissão para atribuir esta conta.",
        });
      } else if (status === 422) {
        setFeedback({
          kind: "erro",
          text:
            err instanceof ApiError && err.message
              ? err.message
              : "O responsável escolhido precisa ser um usuário ativo da organização.",
        });
      } else {
        setFeedback({ kind: "erro", text: "Não foi possível atribuir a conta. Tente de novo." });
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-page-bg px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="type-eyebrow text-text-muted">Contas sem responsável</h3>
        <span className="font-sans text-xs font-semibold text-text tabular-nums">
          {block.total}
        </span>
      </div>

      {erro ? <InlineError message={erro} /> : null}

      {block.itens.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">Nada pendente.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {block.itens.map((item) => {
            const selected = choices[item.id] ?? null;
            const bloqueado = readOnly || loading || busyId !== null;
            const motivo = readOnly ? READ_ONLY_REASON : undefined;
            return (
              <li
                key={item.id}
                className="flex flex-col gap-1.5 md:flex-row md:items-center md:justify-between md:gap-3"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="truncate type-aux text-text" title={item.name}>
                    {item.name}
                  </span>
                  <span className="truncate font-sans type-aux text-text-muted">
                    {rowDetail(item)}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <OwnerSelect
                    value={selected}
                    onChange={(ownerUserId) =>
                      setChoices((current) => ({ ...current, [item.id]: ownerUserId }))
                    }
                    users={options}
                    disabled={bloqueado}
                    disabledReason={motivo}
                    aria-label={`Responsável pela conta ${item.name}`}
                    className="w-44"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={bloqueado || !selected}
                    title={motivo}
                    aria-label={`Atribuir a conta ${item.name}`}
                    onClick={() => void assign(item)}
                  >
                    Atribuir
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div aria-live="polite" aria-atomic="true">
        {feedback ? (
          <p
            className={`font-sans type-aux ${feedback.kind === "erro" ? "text-danger" : "text-success"}`}
          >
            {feedback.text}
          </p>
        ) : null}
      </div>

      {block.total > 0 ? (
        <button
          type="button"
          onClick={onSeeAll}
          className="-my-1 self-start py-1 font-sans text-xs font-medium text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Ver todas ({block.total})
        </button>
      ) : null}
    </div>
  );
}
