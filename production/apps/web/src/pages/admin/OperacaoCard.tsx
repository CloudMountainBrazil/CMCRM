import { avisoDoNumero, lerInteiro } from "../../shared/numero.js";
import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { updateOperationalSettings, type OrganizationDto } from "../../api/organizations.js";
import { Grade, InputNumero } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { Button, Checkbox, Field, SectionCard, Select } from "./ui.js";

const MEGA = 1024 * 1024;

const FUSOS = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Cuiaba",
  "America/Rio_Branco",
  "America/Belem",
  "America/Fortaleza",
  "America/Recife",
  "America/Noronha",
];

const NOME_DO_FUSO: Record<string, string> = {
  "America/Sao_Paulo": "Brasília (São Paulo)",
  "America/Manaus": "Manaus",
  "America/Cuiaba": "Cuiabá",
  "America/Rio_Branco": "Rio Branco",
  "America/Belem": "Belém",
  "America/Fortaleza": "Fortaleza",
  "America/Recife": "Recife",
  "America/Noronha": "Fernando de Noronha",
};

/**
 * As configurações operacionais que o produto de fato lê: prazos do aviso e da redistribuição de
 * oportunidade parada, contagem em dias úteis, fuso e o teto de tamanho de arquivo.
 */
function Operacao({
  organization,
  podeAdministrar,
}: {
  organization: OrganizationDto;
  podeAdministrar: boolean;
}) {
  const [aviso, setAviso] = useState(String(organization.slaAlertThresholdDays ?? ""));
  const [redistribuir, setRedistribuir] = useState(
    String(organization.slaReassignThresholdDays ?? ""),
  );
  const [uteis, setUteis] = useState(Boolean(organization.businessDaysOnly));
  const [arquivo, setArquivo] = useState(
    organization.uploadMaxBytes ? String(Math.round(organization.uploadMaxBytes / MEGA)) : "",
  );
  const [fuso, setFuso] = useState(organization.timezone);
  const fusos = FUSOS.includes(organization.timezone) ? FUSOS : [organization.timezone, ...FUSOS];
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    setSalvo(false);
    try {
      await updateOperationalSettings({
        slaAlertThresholdDays: lerInteiro(aviso),
        slaReassignThresholdDays: lerInteiro(redistribuir),
        businessDaysOnly: uteis,
        timezone: fuso,
        ...(arquivo ? { uploadMaxBytes: lerInteiro(arquivo) * MEGA } : {}),
      });
      setSalvo(true);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  const prazosValidos = [aviso, redistribuir].every((dias) => lerInteiro(dias) > 0);

  return (
    <SectionCard title="Operação" headingLevel={3} bodyClassName="formulario flex flex-col gap-3">
      <Grade>
        <Field label="Avisar oportunidade parada após (dias)" htmlFor="op-aviso" largura="medio">
          <InputNumero
            inteiro
            id="op-aviso"
            value={aviso}
            onChange={(e) => setAviso(e.target.value)}
          />
        </Field>
        <Field label="Redistribuir após (dias)" htmlFor="op-redistribuir" largura="medio">
          <InputNumero
            inteiro
            id="op-redistribuir"
            value={redistribuir}
            onChange={(e) => setRedistribuir(e.target.value)}
          />
        </Field>
        <Field label="Tamanho máximo de arquivo (MB)" htmlFor="op-arquivo" largura="medio">
          <InputNumero
            inteiro
            id="op-arquivo"
            placeholder="padrão da instalação"
            value={arquivo}
            onChange={(e) => setArquivo(e.target.value)}
          />
        </Field>
        <Field label="Fuso horário" htmlFor="op-fuso" largura="medio">
          <Select
            id="op-fuso"
            aria-label="Fuso horário"
            value={fuso}
            onValueChange={setFuso}
            options={fusos.map((f) => ({ value: f, label: NOME_DO_FUSO[f] ?? f }))}
          />
        </Field>
      </Grade>
      <label className="flex items-center gap-2 type-aux text-text">
        <Checkbox id="op-uteis" checked={uteis} onChange={(e) => setUteis(e.target.checked)} />
        Contar os prazos só em dias úteis
      </label>
      {erro ? <InlineError message={erro} /> : null}
      {salvo ? <p className="type-aux text-success">Salvo.</p> : null}
      <Button
        variant="primary"
        className="self-start"
        disabled={
          !podeAdministrar || salvando || !prazosValidos || avisoDoNumero(arquivo, true) !== null
        }
        onClick={() => void salvar()}
      >
        {salvando ? "Salvando…" : "Salvar operação"}
      </Button>
    </SectionCard>
  );
}

export function OperacaoCard({
  organization,
  podeAdministrar,
}: {
  organization: OrganizationDto | null;
  podeAdministrar: boolean;
}) {
  if (!organization) return null;
  return <Operacao organization={organization} podeAdministrar={podeAdministrar} />;
}
