import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, EmptyState, Field, Select, SectionCard, SkeletonStack } from "./ui.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  getValueTrailKpi,
  type ValueTrailKpiDto,
  type ValueTrailKpiRowDto,
} from "../../api/value-trail.js";
import { formatCurrencyBRL } from "../opportunities/format.js";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (D21) — **estimativa contra
 * realidade**.
 *
 * Este relatório é o motivo pelo qual a D21 escolheu sobrescrever o valor da oportunidade em vez de
 * guardar duas colunas. Com duas colunas dava para mostrar a diferença de HOJE; com a trilha, dá
 * para responder a pergunta que muda comportamento: *em que etapa, e com quem, a nossa estimativa
 * costuma errar — e para que lado.*
 *
 * ## O que é comparado com o quê
 *
 * Um par é a última estimativa humana de uma oportunidade e a primeira correção vinda da conta
 * (precificação ou proposta do Pre-Sales) que veio depois dela. A etapa e o vendedor do par são os
 * da ESTIMATIVA, não os da correção: é a estimativa que está sendo medida, e atribuir o desvio à
 * etapa em que a resposta chegou responderia outra pergunta.
 *
 * ## Por que ele pode aparecer vazio, e por que isso está certo
 *
 * Uma instalação sem par nenhum não recebe uma tabela de zeros — recebe a frase que diz que ainda
 * não há o que comparar. Zero com cara de medição é pior do que a ausência declarada: leva alguém a
 * concluir que a estimativa está perfeita.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline, sem o
 * pacote compartilhado — peças locais em `./ui.tsx`, mesma técnica já aplicada a
 * `OpportunitiesPage.tsx` (tela-modelo).
 */

const JANELAS = [
  { value: "90", label: "Últimos 90 dias" },
  { value: "180", label: "Últimos 180 dias" },
  { value: "365", label: "Último ano" },
  { value: "1095", label: "Últimos 3 anos" },
];

function formatarDesvio(valor: number | null): string {
  if (valor === null) return "—";
  // CMCRM-011 + 034 (QA F4, 10/11/2026): `toFixed` sempre usa ponto decimal (locale
  // `en-US` embutido no método) — `toLocaleString("pt-BR", ...)` é o que o resto da casa já
  // usa para número localizado (ver `formatPercentFromPoints` em `shared/number.ts`).
  const sinal = valor > 0 ? "+" : "";
  return `${sinal}${valor.toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function colunas(cabecalho: string): ColumnDef<ValueTrailKpiRowDto>[] {
  return [
    { accessorKey: "rotulo", header: cabecalho },
    {
      accessorKey: "oportunidades",
      header: "Pares",
      meta: { align: "right" },
    },
    {
      id: "estimado",
      header: "Estimado",
      meta: { align: "right" },
      cell: ({ row }) => formatCurrencyBRL(row.original.estimado),
    },
    {
      id: "realizado",
      header: "Precificado",
      meta: { align: "right" },
      cell: ({ row }) => formatCurrencyBRL(row.original.realizado),
    },
    {
      id: "desvio",
      header: "Desvio",
      meta: { align: "right" },
      cell: ({ row }) => formatarDesvio(row.original.desvioPercentual),
    },
  ];
}

export function ValueAccuracyTab() {
  const [janela, setJanela] = useState("180");
  const {
    data: kpi,
    loading,
    error,
  } = useAsyncData<ValueTrailKpiDto>(() => getValueTrailKpi(Number(janela)), [janela]);

  return (
    <div className="flex flex-col gap-3">
      <Field label="Janela" htmlFor="value-accuracy-janela">
        <Select
          id="value-accuracy-janela"
          value={janela}
          onValueChange={setJanela}
          options={JANELAS}
        />
      </Field>

      {error ? <InlineError message={error.message} /> : null}
      {loading ? <SkeletonStack /> : null}

      {!loading && kpi ? (
        kpi.paresMedidos === 0 ? (
          <EmptyState
            title="Ainda não há o que comparar"
            description="Um par é uma estimativa de valor feita por gente e a correção que veio depois dela, da precificação ou de uma proposta do Pre-Sales. Nesta janela não houve nenhum — o relatório aparece assim que a primeira correção chegar, em vez de mostrar uma tabela de zeros que pareceria uma medição."
          />
        ) : (
          <>
            <p className="font-sans type-aux text-text-muted">
              {kpi.paresMedidos} {kpi.paresMedidos === 1 ? "par medido" : "pares medidos"}. Desvio
              positivo significa que a conta veio ACIMA do que se estimava.
            </p>
            <SectionCard title="Por etapa do funil">
              <DataTable
                columns={colunas("Etapa em que se estimou")}
                data={kpi.porEtapa}
                getRowId={(row) => row.chave}
                caption="Estimativa contra realidade por etapa"
                emptyMessage="Nenhuma etapa com par medido nesta janela."
              />
            </SectionCard>
            <SectionCard title="Por vendedor">
              <DataTable
                columns={colunas("Quem estimou")}
                data={kpi.porVendedor}
                getRowId={(row) => row.chave}
                caption="Estimativa contra realidade por vendedor"
                emptyMessage="Nenhum vendedor com par medido nesta janela."
              />
            </SectionCard>
          </>
        )
      ) : null}
    </div>
  );
}
