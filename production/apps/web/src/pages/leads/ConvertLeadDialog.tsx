import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useEffect, useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  convertLead,
  getLeadBid,
  type ConvertLeadResult,
  type LeadDto,
  type LicitacaoDoLead,
} from "../../api/leads.js";
import { LotesDaConversao, lotesPreenchidos } from "../licitacoes/LotesDaConversao.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { CompanySearchField } from "../opportunities/CompanySearchField.js";
import { InputDeReais, Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { lerNumero } from "../../shared/numero.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/** Lote separado leva o número e o objeto: dois lotes do mesmo órgão não ficam com nome igual. */
export function nomeSugerido(lead: LeadDto, bid: LicitacaoDoLead | null): string {
  const orgao = lead.contactName ? ` — ${lead.contactName}` : "";
  if (!bid?.lote) return orgao ? `Oportunidade${orgao}` : "";
  const objeto = bid.loteObjeto ? `: ${bid.loteObjeto}` : "";
  const cabe = 190 - orgao.length;
  return `Lote ${bid.lote}${objeto}`.slice(0, Math.max(cabe, 20)) + orgao;
}

export interface ConvertLeadDialogProps {
  lead: LeadDto;
  onConverted: (result: ConvertLeadResult) => void;
}

/**
 * "Converter em oportunidade" real (Fase 3, doc 10 §3) — formulário mínimo pedido pelo
 * escopo desta fase: empresa (via `CompanySearchField`, o mesmo autocomplete real usado em
 * `CreateOpportunityDialog`), nome da oportunidade e valor opcional. Chama
 * `POST /leads/:id/convert` de verdade. Este NÃO é o `ConvertLeadDialog` do protótipo
 * (aquele fica dentro do módulo `communications`, Roteiro C, só existe na Fase 5, junto
 * com a fila de conversas de onde a conversão real parte lá) — este é um fluxo simples e
 * direto a partir da tela de Leads, suficiente para o escopo desta fase.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de `CreateLeadDialog`
 * nesta mesma pasta.
 */
export function ConvertLeadDialog({ lead, onConverted }: ConvertLeadDialogProps) {
  const podeEscrever = usePodeEscrever();
  const escrita = useEscritaBloqueada();
  const [open, setOpen] = useState(false);
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A caixa de fornecedores já traz a empresa do CNPJ: não se procura de novo.
  const [companyId, setCompanyId] = useState(lead.convertedCompanyId);
  const [companyName, setCompanyName] = useState(lead.convertedCompanyName);
  /** `null` = a pessoa ainda não digitou: vale a sugestão. */
  const [nomeDigitado, setNomeDigitado] = useState<string | null>(null);
  const [value, setValue] = useState("");
  // CMCRM-039: pré-preenchido com o dono do lead — o default real (lead sem dono → quem
  // converte) é aplicado no backend quando o campo fica vazio, não aqui.
  const [ownerUserId, setOwnerUserId] = useState(lead.ownerUserId ?? "");
  const [users, setUsers] = useState<UserDto[]>([]);
  const [bid, setBid] = useState<LicitacaoDoLead | null>(null);
  const [lotValues, setLotValues] = useState<Record<number, string>>({});

  const opportunityName = nomeDigitado ?? nomeSugerido(lead, bid);

  useEffect(() => {
    // Sem a licitação a conversão segue com o valor único.
    if (open)
      void getLeadBid(lead.id).then(
        (r) => setBid(r.bid),
        () => setBid(null),
      );
  }, [open, lead.id]);

  useEffect(() => {
    void listUsers({ eligibleOwner: true }).then(setUsers);
  }, []);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setError(null);
      setCompanyId(lead.convertedCompanyId);
      setCompanyName(lead.convertedCompanyName);
      setNomeDigitado(null);
      setValue("");
      setLotValues({});
      setOwnerUserId(lead.ownerUserId ?? "");
    }
  }

  async function handleSubmit() {
    if (!companyId) {
      setError("Selecione uma empresa.");
      return;
    }
    if (!opportunityName.trim()) {
      setError("Informe o nome da oportunidade.");
      return;
    }
    if (Number.isNaN(lerNumero(value))) {
      setError("Valor inválido. Use o formato 1.234,56.");
      return;
    }
    const lots = lotesPreenchidos(lotValues);
    if (lots === null) {
      setError("Valor de lote inválido. Use o formato 1.234,56.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const parsedValue = value.trim() ? lerNumero(value) : undefined;
      const result = await criar((chave) =>
        convertLead(
          lead.id,
          {
            companyId,
            opportunityName: opportunityName.trim(),
            value:
              parsedValue !== undefined && Number.isFinite(parsedValue) ? parsedValue : undefined,
            lots: lots.length ? lots : undefined,
            ownerUserId: ownerUserId || undefined,
          },
          chave,
        ),
      );
      onConverted(result);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível converter este lead.");
    } finally {
      setSubmitting(false);
    }
  }

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          disabled={escrita.desabilitado}
          title={escrita.dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          Converter em oportunidade
        </button>
      }
      title="Converter lead em oportunidade"
      description="Cria a oportunidade na empresa escolhida e marca o lead como convertido."
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <Grade>
          <Campo
            label="Empresa"
            htmlFor="convert-lead-company"
            largura="metade"
            help={companyName ? `Selecionada: ${companyName}` : undefined}
          >
            <CompanySearchField
              id="convert-lead-company"
              initialName={lead.convertedCompanyName ?? undefined}
              onSelect={(company) => {
                setCompanyId(company.id);
                setCompanyName(company.name);
              }}
            />
          </Campo>
          <Campo label="Valor (opcional)" htmlFor="convert-lead-value" largura="curto">
            <InputDeReais
              id="convert-lead-value"
              inputMode="decimal"
              placeholder="0,00"
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </Campo>
          <Campo label="Responsável" htmlFor="convert-lead-owner" largura="curto">
            <select
              id="convert-lead-owner"
              value={ownerUserId}
              onChange={(event) => setOwnerUserId(event.target.value)}
              className="border-border-strong bg-surface text-text"
            >
              <option value="">Quem converter</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                </option>
              ))}
            </select>
          </Campo>
          <Campo
            label="Nome da oportunidade"
            htmlFor="convert-lead-opportunity-name"
            largura="inteiro"
          >
            <Input
              id="convert-lead-opportunity-name"
              value={opportunityName}
              onChange={(event) => setNomeDigitado(event.target.value)}
            />
          </Campo>
        </Grade>
        {bid?.itens.length ? (
          <LotesDaConversao itens={bid.itens} valores={lotValues} aoMudar={setLotValues} />
        ) : null}
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Converter" rotuloEnviando="Convertendo…" enviando={submitting} />
      </form>
    </FormDialog>
  );
}
