import { useState } from "react";
import { QualificacaoSocietaria } from "../../shared/QualificacaoSocietaria.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { VincularEmpresaDialog } from "./VincularEmpresaDialog.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { ApiError } from "../../api/client.js";
import { useNavigate, useParams } from "@tanstack/react-router";
import { getPerson, updatePerson, type PersonDetailDto } from "../../api/people.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import {
  ArchiveConfirmDialog,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import { CustomFieldsDetailSection } from "../../shared/CustomFieldsSection.js";
import { rotuloDe } from "../../shared/rotulos.js";
import { nomeDoVinculo } from "./VincularEmpresaDialog.js";
import { EditarPessoaDialog } from "./EditarPessoaDialog.js";
import { FotoDoCadastro } from "../../shared/FotoDoCadastro.js";
import { MESES } from "./camposPessoais.js";

const STATUS_PESSOA_LABEL: Record<string, string> = { ativo: "Ativo", inativo: "Inativo" };

function AniversarioERedes({ person }: { person: PersonDetailDto }) {
  return (
    <>
      {person.birthDay && person.birthMonth ? (
        <p className="font-sans type-aux text-text">
          Aniversário: {person.birthDay} de {MESES[person.birthMonth - 1]}
          {person.birthYear ? ` de ${person.birthYear}` : ""}
          {person.birthdayReminder ? " · lembrete ativo" : ""}
        </p>
      ) : null}
      {[
        ...(person.linkedinUrl ? [{ url: person.linkedinUrl, rotulo: "LinkedIn" }] : []),
        ...(person.socialLinks ?? []).map((url) => ({ url, rotulo: url })),
      ].map((rede) => (
        <a
          key={rede.url}
          href={rede.url}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex min-h-6 items-center self-start break-all type-aux font-semibold text-accent hover:underline"
        >
          {rede.rotulo}
        </a>
      ))}
    </>
  );
}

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
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — selo + desarquivar na ficha aberta por link direto. */
  const archiveAction = useArchiveAction(updatePerson);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  const podeEscrever = usePodeEscrever();
  const [vinculando, setVinculando] = useState(false);
  const escrita = useEscritaBloqueada();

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
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Pessoa não encontrada</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Este contato não existe ou você não tem acesso a ele.
          </p>
          <button
            type="button"
            onClick={() => navigate({ to: "/app/people" })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
          >
            Voltar para Pessoas
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3.5 shadow-sm">
        <FotoDoCadastro tipo="person" id={person.id} nome={person.name} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-2">
            <h2 className="type-page-title text-text">{person.name}</h2>
            <ArchivedBadge archivedAt={person.archivedAt} />
          </span>
          <span className="font-sans type-aux text-text-soft">
            {[person.title, person.department].filter(Boolean).join(" · ") || "—"}
          </span>
        </div>
        {!person.archivedAt && !person.anonymizedAt ? (
          <EditarPessoaDialog person={person} onSaved={() => void personQuery.refetch()} />
        ) : null}
        {person.archivedAt && isOrgAdmin ? (
          <button
            type="button"
            onClick={() => archiveAction.request(person.id, person.name, "unarchive")}
            disabled={escrita.desabilitado}
            title={escrita.dica}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Desarquivar
          </button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
          <h4 className="type-eyebrow text-text-muted">Contato</h4>
          <p className="font-sans type-aux text-text">E-mail: {person.emails[0] ?? "—"}</p>
          <p className="font-sans type-aux text-text">Telefone: {person.phones[0] ?? "—"}</p>
          <p className="font-sans type-aux text-text">Responsável: {person.ownerName ?? "—"}</p>
          <p className="font-sans type-aux text-text">
            Situação: {rotuloDe(STATUS_PESSOA_LABEL, person.status)}
          </p>
          <AniversarioERedes person={person} />
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
          <h4 className="type-eyebrow text-text-muted">Empresas vinculadas</h4>
          {person.companyLinks.length === 0 ? (
            <p className="font-sans type-aux text-text-muted">Nenhuma empresa vinculada ainda.</p>
          ) : (
            person.companyLinks.map((link) => (
              <button
                key={link.companyId}
                type="button"
                className="flex items-center justify-between gap-2 py-0.5 text-left font-sans text-xs hover:text-accent"
                onClick={() => void navigate({ to: `/app/companies/${link.companyId}` })}
              >
                <span className="min-w-0">
                  <span className="font-semibold text-text">{link.companyName}</span>
                  <QualificacaoSocietaria
                    qualificacao={link.partnerQualification}
                    fonte={link.partnerQualificationSource}
                    em={link.partnerQualificationAt}
                  />
                </span>
                <span className="type-aux text-text-muted">
                  {link.title ?? nomeDoVinculo(link.linkType)}
                </span>
              </button>
            ))
          )}
          {podeEscrever ? (
            <button
              type="button"
              className="min-h-6 self-start type-aux font-semibold text-accent hover:underline"
              disabled={escrita.desabilitado}
              title={escrita.dica}
              onClick={() => setVinculando(true)}
            >
              + Vincular empresa
            </button>
          ) : null}
          {vinculando ? (
            <VincularEmpresaDialog
              personId={person.id}
              onFechar={() => setVinculando(false)}
              onVinculado={() => personQuery.refetch()}
            />
          ) : null}
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
          <h4 className="type-eyebrow text-text-muted">Campos personalizados</h4>
          <CustomFieldsDetailSection entityType="person" entityId={person.id} />
        </div>
      </div>
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => personQuery.refetch())}
        onClose={archiveAction.close}
      />
    </div>
  );
}
