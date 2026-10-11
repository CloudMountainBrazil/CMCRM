import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { ApiError } from "../../api/client.js";
import { useNavigate, useParams } from "@tanstack/react-router";
import { getPerson, type PersonDetailDto } from "../../api/people.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

/**
 * Detalhe real de pessoa (Fase 2, doc 10 §3, módulo `people`) — dado via `GET /people/:id`,
 * inclui empresas vinculadas reais (`company_people`).
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma técnica já aplicada a `EconomicGroupDetailPage.tsx`.
 */
export function PersonDetailPage() {
  const params = useParams({ strict: false }) as { personId?: string };
  const navigate = useNavigate();
  const personId = params.personId;

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` para `useAsyncData` — `person` não
   * tem mutação local em outro ponto do arquivo, então é puramente derivado (sem precisar do
   * padrão de sincronização usado em `LeadDetailPage.tsx`). `notFound` deriva de
   * `!loading && person === null` (mesmo critério do original).
   */
  const personQuery = useAsyncData<PersonDetailDto | null>(async () => {
    if (!personId) return null;
    try {
      return await getPerson(personId);
    } catch (erro) {
      /*
       * Fase 8 do doc 19: `catch { return null }` engolia TODO erro e o traduzia como "não
       * encontrado". Com o backend em 500, a tela dizia que o registro não existe — uma
       * afirmação sobre o dado que quem não conseguiu ler não tem como fazer. 404 é a única
       * resposta que significa "não existe"; o resto significa "não deu para saber".
       */
      if (erro instanceof ApiError && erro.status === 404) return null;
      throw erro;
    }
  }, [personId]);
  const loading = personQuery.loading;
  const person = personQuery.data;
  const notFound = !loading && person === null;

  if (loading) {
    return (
      <div
        className="flex flex-col gap-3 px-4 py-6 lg:px-6 lg:py-8"
        aria-live="polite"
        aria-busy="true"
      >
        <div className="flex max-w-[420px] flex-col gap-2.5">
          <div className="skeleton-line" style={{ width: "30%" }} />
          <div className="skeleton-line" style={{ width: "70%" }} />
          <div className="skeleton-line" style={{ width: "50%" }} />
        </div>
      </div>
    );
  }

  if (personQuery.error) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <InlineError
          message={mensagemDeCarregamento(personQuery.error, "esta pessoa")}
          variant="banner"
        />
      </div>
    );
  }

  if (notFound || !person) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-neutral-50 px-6 py-7">
          <h4 className="font-sans text-sm font-semibold text-text">Pessoa não encontrada</h4>
          <p className="max-w-[46ch] font-sans text-sm text-text-soft">
            Este contato não existe ou você não tem acesso a ele.
          </p>
          <button
            type="button"
            onClick={() => navigate({ to: "/app/people" })}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 text-sm font-semibold text-text hover:bg-neutral-100"
          >
            Voltar para Pessoas
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-4 py-3.5 shadow-sm">
        <h2 className="text-[19px] font-semibold text-text">{person.name}</h2>
        <span className="font-sans text-xs text-text-soft">
          {[person.title, person.department].filter(Boolean).join(" · ") || "—"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Contato
          </h4>
          <p className="font-sans text-xs text-text">E-mail: {person.emails[0] ?? "—"}</p>
          <p className="font-sans text-xs text-text">Telefone: {person.phones[0] ?? "—"}</p>
          <p className="font-sans text-xs text-text">Responsável: {person.ownerName ?? "—"}</p>
          <p className="font-sans text-xs text-text">Status: {person.status}</p>
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Empresas vinculadas
          </h4>
          {person.companyLinks.length === 0 ? (
            <p className="font-sans text-xs text-text-muted">Nenhuma empresa vinculada ainda.</p>
          ) : (
            person.companyLinks.map((link) => (
              <button
                key={link.companyId}
                type="button"
                className="flex items-center justify-between gap-2 py-0.5 text-left font-sans text-xs hover:text-accent"
                onClick={() => void navigate({ to: `/app/companies/${link.companyId}` })}
              >
                <span className="font-semibold text-text">{link.companyName}</span>
                <span className="text-[11px] text-text-muted">{link.title ?? link.linkType}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
