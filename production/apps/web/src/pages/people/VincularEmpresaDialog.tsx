import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { listCompanies, type CompanyListItemDto } from "../../api/companies.js";
import { linkPersonCompany } from "../../api/people.js";
import { Acoes, Campo, FormDialog, Grade, Input, Selecao } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

export const TIPOS = [
  { value: "funcionario", label: "Funcionário" },
  { value: "consultor", label: "Consultor" },
  { value: "terceiro", label: "Terceiro" },
  { value: "socio", label: "Sócio" },
];

export function nomeDoVinculo(tipo: string): string {
  return TIPOS.find((item) => item.value === tipo)?.label ?? tipo;
}

export function VincularEmpresaDialog({
  personId,
  onFechar,
  onVinculado,
}: {
  personId: string;
  onFechar: () => void;
  onVinculado: () => void;
}) {
  const empresas = useAsyncData<CompanyListItemDto[]>(() => listCompanies(), []);
  const [companyId, setCompanyId] = useState("");
  const [cargo, setCargo] = useState("");
  const [tipo, setTipo] = useState("funcionario");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await linkPersonCompany(personId, {
        companyId,
        linkType: tipo,
        ...(cargo.trim() ? { title: cargo.trim() } : {}),
      });
      onVinculado();
      onFechar();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível vincular a empresa.");
      setSalvando(false);
    }
  }

  return (
    <FormDialog
      open
      tamanho="curto"
      onOpenChange={(open) => !open && onFechar()}
      title="Vincular empresa"
    >
      <Grade>
        <Campo label="Empresa" htmlFor="vinculo-empresa" largura="inteiro">
          <Selecao
            id="vinculo-empresa"
            aria-label="Empresa"
            value={companyId}
            onValueChange={setCompanyId}
            options={(empresas.data ?? []).map((e) => ({ value: e.id, label: e.name }))}
          />
        </Campo>
        <Campo label="Cargo" htmlFor="vinculo-cargo" largura="medio">
          <Input id="vinculo-cargo" value={cargo} onChange={(e) => setCargo(e.target.value)} />
        </Campo>
        <Campo label="Vínculo" htmlFor="vinculo-tipo" largura="medio">
          <Selecao
            id="vinculo-tipo"
            aria-label="Vínculo"
            value={tipo}
            onValueChange={setTipo}
            options={TIPOS}
          />
        </Campo>
      </Grade>
      {erro ? <InlineError message={erro} /> : null}
      <Acoes
        rotulo="Vincular"
        desabilitado={!companyId || salvando}
        onConfirmar={() => void salvar()}
        onCancelar={onFechar}
      />
    </FormDialog>
  );
}
