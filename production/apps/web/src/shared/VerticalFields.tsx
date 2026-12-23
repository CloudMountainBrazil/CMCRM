/**
 * "Vertical" e "Subvertical" (0174), o mesmo par em criar e editar oportunidade e na ficha de
 * Pré-vendas. A segunda lista só as da primeira e zera quando ela muda. Item desativado só aparece
 * quando já é o escolhido.
 */
import { useEffect, useState } from "react";
import { listVerticals, type SubverticalDto, type VerticalDto } from "../api/verticals.js";
import { useShellData } from "../shell/useSession.js";
import { Campo } from "./Formulario.js";
import { chaveDoNome, nomeNoCatalogo } from "./vertical.js";

export interface EscolhaDeVertical {
  verticalId: string;
  subverticalId: string;
}

export const SEM_ESCOLHA: EscolhaDeVertical = { verticalId: "", subverticalId: "" };

/** Carrega o catálogo quando `ativo` (popup aberto). `null` enquanto carrega. */
export function useVerticals(ativo: boolean) {
  const [verticals, setVerticals] = useState<VerticalDto[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  useEffect(() => {
    if (!ativo) return;
    let cancelado = false;
    listVerticals()
      .then((lista) => {
        if (cancelado) return;
        setVerticals(lista);
        setFalhou(false);
      })
      .catch(() => {
        if (!cancelado) setFalhou(true);
      });
    return () => {
      cancelado = true;
    };
  }, [ativo]);
  return { verticals, falhou };
}

export function catalogoVazio(verticals: VerticalDto[] | null): boolean {
  return verticals !== null && !verticals.some((v) => v.isActive);
}

/** Liga pelo `id` e, sem ele, pelo nome igual (texto da IA ou de uma demanda anterior). */
export function escolhaPeloNome(
  verticals: VerticalDto[],
  de: {
    vertical_id?: string;
    vertical?: string;
    subvertical_id?: string;
    subvertical?: string;
  },
): EscolhaDeVertical {
  const casa = <T extends SubverticalDto>(itens: T[], id?: string, nome?: string) =>
    itens.find((i) => i.id === id) ??
    (nome ? itens.find((i) => i.isActive && chaveDoNome(i.name) === chaveDoNome(nome)) : undefined);
  const vertical = casa(verticals, de.vertical_id, de.vertical);
  if (!vertical) return SEM_ESCOLHA;
  const sub = casa(vertical.subverticals, de.subvertical_id, de.subvertical);
  return { verticalId: vertical.id, subverticalId: sub?.id ?? "" };
}

export function AvisoSemVertical({ antesDeEnviar }: { antesDeEnviar?: boolean }) {
  const administrador = useShellData().user?.role === "org_admin";
  return (
    <p role={antesDeEnviar ? "alert" : undefined} className="font-sans type-aux text-warning">
      {antesDeEnviar
        ? "Antes de enviar é preciso ter uma vertical cadastrada. "
        : "Nenhuma vertical cadastrada. "}
      {administrador ? (
        <a className="font-semibold text-accent underline" href="/app/admin/verticals">
          Cadastrar vertical
        </a>
      ) : (
        "Peça ao administrador da organização para cadastrar em Administração › Verticais."
      )}
    </p>
  );
}

export function VerticalFields({
  idPrefix,
  verticals,
  falhou,
  value,
  onChange,
  opcional = false,
  textoAntigo,
}: {
  idPrefix: string;
  verticals: VerticalDto[] | null;
  falhou?: boolean;
  value: EscolhaDeVertical;
  onChange: (value: EscolhaDeVertical) => void;
  opcional?: boolean;
  /** Texto livre de antes do cadastro, mostrado enquanto nada foi escolhido. */
  textoAntigo?: string | null;
}) {
  const escolhida = verticals?.find((v) => v.id === value.verticalId);
  const opcoes = (itens: SubverticalDto[], atual: string) =>
    itens.filter((i) => i.isActive || i.id === atual);
  const sufixo = opcional ? " (opcional)" : "";
  let ajuda: string | undefined;
  if (falhou) ajuda = "Não foi possível carregar a lista. Feche e abra de novo.";
  else if (!value.verticalId && textoAntigo) ajuda = `Informada antes: ${textoAntigo}`;
  const vazio = verticals === null && !falhou ? "Carregando…" : "Sem vertical";
  return (
    <>
      <Campo
        label={`Vertical${sufixo}`}
        htmlFor={`${idPrefix}-vertical`}
        largura="curto"
        help={ajuda}
        error={falhou}
      >
        <select
          id={`${idPrefix}-vertical`}
          className="border-border-strong bg-surface text-text"
          value={value.verticalId}
          disabled={verticals === null}
          onChange={(event) => onChange({ verticalId: event.target.value, subverticalId: "" })}
        >
          <option value="">{vazio}</option>
          {opcoes(verticals ?? [], value.verticalId).map((v) => (
            <option key={v.id} value={v.id}>
              {nomeNoCatalogo(v.name, v.isActive)}
            </option>
          ))}
        </select>
      </Campo>
      <Campo
        label={`Subvertical${sufixo}`}
        htmlFor={`${idPrefix}-subvertical`}
        largura="curto"
        help={escolhida ? `Só as de ${escolhida.name}.` : "Escolha a vertical antes."}
      >
        <select
          id={`${idPrefix}-subvertical`}
          className="border-border-strong bg-surface text-text"
          value={value.subverticalId}
          disabled={!escolhida}
          onChange={(event) => onChange({ ...value, subverticalId: event.target.value })}
        >
          <option value="">Sem subvertical</option>
          {opcoes(escolhida?.subverticals ?? [], value.subverticalId).map((s) => (
            <option key={s.id} value={s.id}>
              {nomeNoCatalogo(s.name, s.isActive)}
            </option>
          ))}
        </select>
      </Campo>
    </>
  );
}
