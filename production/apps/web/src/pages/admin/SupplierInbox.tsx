import { useState, type FormEvent } from "react";
import { ApiError } from "../../api/client.js";
import {
  gerarChave,
  salvarCaixa,
  verCaixa,
  type CaixaDeFornecedores,
} from "../../api/fornecedores.js";
import { FormDialog } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

const BOTAO =
  "inline-flex min-h-10 items-center rounded-lg border border-border-strong bg-surface px-3 type-button text-text hover:bg-neutral-100 disabled:opacity-45";
const CAMPO =
  "block w-full rounded-lg border border-border-strong bg-surface px-2.5 py-2 font-sans text-sm text-text";

const MOTIVO: Record<string, string> = {
  destinatario: "Endereçada a outra caixa",
  "origem-nao-autenticada": "Remetente não autenticado",
  "dominio-desconhecido": "Portal não autorizado",
  "anexo-infectado": "Anexo com vírus",
  formato: "Fora do formato esperado",
  "versao-divergente": "Mesma versão com outro conteúdo",
};

function Formulario({
  caixa,
  salvo,
}: {
  caixa: CaixaDeFornecedores;
  salvo: (c: CaixaDeFornecedores) => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [chave, setChave] = useState<{ key: string; organizationId: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const inbox = caixa.inbox;

  async function fazer(acao: () => Promise<unknown>) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setOcupado(false);
    }
  }

  function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const dados = new FormData(event.currentTarget);
    void fazer(async () =>
      salvo(
        await salvarCaixa({
          address: String(dados.get("address")),
          domains: String(dados.get("domains"))
            .toLowerCase()
            .split(/[\s,;]+/)
            .filter(Boolean),
          enabled: dados.has("enabled"),
        }),
      ),
    );
  }

  return (
    <div className="flex flex-col gap-4 type-aux text-text">
      <form className="flex flex-col gap-3" onSubmit={salvar}>
        <label>
          Endereço exclusivo da caixa
          <input
            className={CAMPO}
            name="address"
            type="email"
            required
            defaultValue={inbox?.address}
          />
        </label>
        <label>
          Domínios dos portais autorizados, separados por vírgula
          <input
            className={CAMPO}
            name="domains"
            required
            defaultValue={inbox?.domains.join(", ")}
          />
        </label>
        <label className="flex items-center gap-2">
          <input name="enabled" type="checkbox" defaultChecked={inbox?.enabled ?? false} />
          Receber mensagens
        </label>
        <button disabled={ocupado} className={`${BOTAO} self-start`}>
          Salvar configuração
        </button>
      </form>

      {inbox ? (
        <section className="border-t border-border pt-3">
          <h3 className="font-semibold">Chave do servidor de e-mail</h3>
          <p className="text-text-muted">
            {inbox.keyAt
              ? `Gerada em ${formatEventDateTime(inbox.keyAt)}. Gerar outra invalida a atual.`
              : "Ainda não gerada: sem chave, nada é recebido."}
          </p>
          {chave ? (
            <p className="mt-2 rounded-lg border border-warning p-2">
              Copie agora, ela não será mostrada de novo.
              <code className="mt-1 block break-all">
                CMCRM_SUPPLIER_ORG={chave.organizationId}
              </code>
              <code className="block break-all">CMCRM_SUPPLIER_KEY={chave.key}</code>
            </p>
          ) : null}
          <button
            type="button"
            className={`${BOTAO} mt-2`}
            disabled={ocupado}
            onClick={() =>
              void fazer(async () => {
                setChave(await gerarChave());
                salvo(await verCaixa());
              })
            }
          >
            Gerar chave
          </button>
        </section>
      ) : null}

      {erro ? <InlineError message={erro} /> : null}

      <section className="border-t border-border pt-3">
        <h3 className="font-semibold">Mensagens isoladas</h3>
        {caixa.isolated.length === 0 ? (
          <p className="text-text-muted">Nenhuma.</p>
        ) : (
          <ul className="divide-y divide-border">
            {caixa.isolated.map((i) => (
              <li key={i.id} className="py-1.5">
                {MOTIVO[i.reason] ?? i.reason}
                <span className="block text-text-muted">
                  {formatEventDateTime(i.at)}
                  {i.domain ? ` · ${i.domain}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Conteudo() {
  const consulta = useAsyncData(verCaixa, []);
  const [salva, setSalva] = useState<CaixaDeFornecedores | null>(null);
  const caixa = salva ?? consulta.data;
  if (consulta.error) return <InlineError message="Não foi possível consultar a caixa." />;
  if (!caixa) return <p className="type-aux text-text-muted">Carregando…</p>;
  return <Formulario caixa={caixa} salvo={setSalva} />;
}

export function SupplierInbox() {
  const [aberto, setAberto] = useState(false);
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4">
      <div className="min-w-0">
        <h2 className="type-card-title text-text">Caixa de fornecedores</h2>
        <p className="type-aux text-text-soft">
          Endereço exclusivo para os portais. A equipe vê só os dados comerciais.
        </p>
      </div>
      <FormDialog
        open={aberto}
        onOpenChange={setAberto}
        title="Caixa de fornecedores"
        description="Use um endereço técnico reservado aos portais, nunca o de uma pessoa."
        trigger={
          <button type="button" className={BOTAO}>
            Configurar caixa
          </button>
        }
      >
        <Conteudo />
      </FormDialog>
    </section>
  );
}
