import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { NovaMemoriaDialog } from "./NovaMemoriaDialog.js";
import { useShellData } from "../../shell/useSession.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, SectionCard, SkeletonStack } from "./ui.js";
import { archiveMemoryEntry, listMemoryEntries, type MemoryEntryDto } from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { formatPercentFromRatio } from "../../shared/number.js";

const SCOPE_LABEL: Record<string, string> = {
  corporativa: "Corporativa",
  empresa: "Empresa",
  oportunidade: "Oportunidade",
  lead: "Lead",
  pessoal: "Pessoal",
};

/**
 * `/app/admin/privacy` (Fase 10, doc 10 §3) — era `StubPage`. Escopo desta fase (doc 10
 * prompt): estritamente governança de IA — o que os agentes podem acessar (explicação real
 * das regras estruturais, doc 01 §13.7: sem SQL irrestrito, sem herança de admin, sem acesso
 * cruzado, escopo herdado da entidade associada) + governança real da memória (doc 01 §8.7:
 * "possibilidade de corrigir/arquivar", "memória de um tenant nunca alimenta outro").
 * Auditoria/analytics geral do sistema é a Fase 11, fora de escopo aqui.
 */
export function AdminPrivacyPage() {
  const { pedir, dialogo } = useConfirmacao();
  const [entries, setEntries] = useState<MemoryEntryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [novaMemoria, setNovaMemoria] = useState(false);
  const podeCurar = useShellData().user?.role === "org_admin";

  useEffect(() => {
    let cancelled = false;
    listMemoryEntries()
      .then((data) => !cancelled && setEntries(data))
      .catch((err) => !cancelled && setError(mensagemDeCarregamento(err, "a memória")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [generation]);

  async function handleArchive(id: string) {
    try {
      await archiveMemoryEntry(id);
      setGeneration((g) => g + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível arquivar.");
    }
  }

  return (
    <AdminLayout
      active="privacidade"
      title="Privacidade"
      publishTitle
      description="O que os agentes de IA podem acessar, e a memória que guardaram."
    >
      <SectionCard
        title="Regras que sempre valem"
        headingLevel={3}
        bodyClassName="flex flex-col gap-2"
      >
        <ul className="list-disc pl-4 font-sans type-aux text-text-soft">
          <li>
            Cada agente só usa as ferramentas liberadas para ele (ver "Agentes e habilidades") e não
            consulta o banco de dados por conta própria.
          </li>
          <li>
            Cada agente só vê os dados do registro em que está trabalhando (lead, oportunidade ou
            empresa), nunca os de outra organização.
          </li>
          <li>
            Nenhum agente ganha permissão de Administrador: o que exige aprovação passa pela fila de
            Aprovações, categoria "IA".
          </li>
          <li>Tudo o que a IA faz fica registrado (ver "Auditoria de IA" e "Execuções").</li>
        </ul>
      </SectionCard>

      {podeCurar ? (
        <Button variant="secondary" className="self-start" onClick={() => setNovaMemoria(true)}>
          + Memória
        </Button>
      ) : null}
      {novaMemoria ? (
        <NovaMemoriaDialog
          onFechar={() => setNovaMemoria(false)}
          onCriada={() => setGeneration((g) => g + 1)}
        />
      ) : null}

      {loading ? (
        <SkeletonStack />
      ) : error ? (
        /*
         * Fase 8 do doc 19: o erro subiu para antes do estado vazio. Ele existia, mas morava
         * DENTRO do ramo que só roda quando há entradas — então a tela que falhou ao ler
         * afirmava "Nenhuma memória registrada ainda", que é justamente o que ninguém sabe.
         */
        <InlineError message={error} variant="banner" />
      ) : entries.length === 0 ? (
        <EmptyState
          title="Nenhuma memória registrada ainda"
          description="Memórias reais aparecem aqui conforme os agentes aprendem sobre leads/oportunidades/empresas."
        />
      ) : (
        <div className="flex flex-col gap-2">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-4 py-3"
            >
              <div className="flex items-center justify-between gap-2">
                <Badge variant="inactive">{SCOPE_LABEL[entry.scopeType] ?? entry.scopeType}</Badge>
                <span className="type-aux text-text-muted">v{entry.version}</span>
              </div>
              <p className="font-sans type-aux text-text">{entry.content}</p>
              <p className="type-aux text-text-muted">
                Fonte: {entry.source}
                {entry.confidence
                  ? ` · Confiança: ${formatPercentFromRatio(Number(entry.confidence))}`
                  : ""}
              </p>
              {!entry.archivedAt ? (
                <div>
                  <Button
                    variant="secondary"
                    className="px-2.5 py-1 type-button-sm"
                    onClick={() =>
                      pedir({
                        titulo: "Arquivar esta memória",
                        texto:
                          "A IA deixa de usar esta informação. Não há como reativar por esta tela.",
                        rotulo: "Arquivar",
                        perigo: true,
                        acao: () => handleArchive(entry.id),
                      })
                    }
                  >
                    Arquivar
                  </Button>
                </div>
              ) : (
                <Badge variant="inactive">Arquivada</Badge>
              )}
            </div>
          ))}
        </div>
      )}
      {dialogo}
    </AdminLayout>
  );
}
