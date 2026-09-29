import { useState, type ReactNode } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Bot, Cloud, ListChecks, User, Zap } from "lucide-react";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  KpiCard,
  KpiRow,
  SectionCard,
  SkeletonStack,
  Tabs,
} from "design-system";
import {
  getAiCard,
  getAiUsage,
  type AiBillingCardDto,
  type AiUsageDto,
  type AiUsageGroupBy,
  type AiUsageRowDto,
} from "../../api/billing.js";
import { getOrgAiSettings, updateOrgAiSettings } from "../../api/ai.js";
import { deltaDeContagem, serieOuNada } from "../../api/trends.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatUsd } from "../../shared/currency.js";
import { formatEventDate, formatEventDateShort } from "../../shared/datetime.js";
import { mensagemDeAcao, mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatCount, formatPercentFromPoints } from "../../shared/number.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { AdminLayout } from "./AdminLayout.js";

/**
 * `/app/admin/ai/usage` — **Consumo de IA**, no lugar da antiga "Credenciais de IA".
 *
 * A chave de IA passa a viver no CMSaaS: uma por instalação, com markup e ciclo próprios. A
 * tela deixa de pedir chave (o formulário anterior nem funcionava mais — `UpdateOrgAiSettings
 * Dto` não aceita mais campo de chave desde a decisão D01, e a API roda com
 * `forbidNonWhitelisted`, então "Salvar chave" e "Remover" respondiam 400) e passa a responder
 * a pergunta que sobrou: quanto esta instalação consumiu no ciclo, e por quem.
 *
 * **Todo valor exibido aqui já é o faturado, com markup embutido.** Custo bruto e margem são
 * dado da plataforma e não descem para a instalação — nem no payload: o backend parou de
 * mandar `markup_percent`, que era o que permitia a tela de Dados e branding reconstruir o
 * custo bruto por divisão.
 *
 * **Por que há duas contagens por linha.** O dinheiro vem do CMSaaS, que fatura. As execuções
 * vêm de `ai_runs`, porque hoje quase toda IA do CMCRM roda com credencial da própria
 * organização e o CMSaaS não a enxerga. Somar as duas numa coluna só seria confortável agora e
 * errado depois: quando o worker passar a rotear pela plataforma, a mesma execução vai existir
 * dos dois lados. Elas ficam lado a lado, com a origem no cabeçalho, e a coluna de dinheiro
 * existe só do lado faturado — nada é estimado.
 */

const RECORTES: { value: AiUsageGroupBy; label: string; coluna: string; icon: ReactNode }[] = [
  { value: "user", label: "Por usuário", coluna: "Usuário", icon: <User /> },
  { value: "agent", label: "Por agente", coluna: "Agente", icon: <Bot /> },
  { value: "task", label: "Por tarefa", coluna: "Tarefa", icon: <ListChecks /> },
  { value: "trigger", label: "Por gatilho", coluna: "Gatilho", icon: <Zap /> },
  { value: "provider", label: "Por provedor", coluna: "Provedor", icon: <Cloud /> },
];

/** `—` em célula de número é ausência de dado naquela fonte, nunca zero medido. */
const AUSENTE = "—";

const LEGENDA_DO_CICLO: Record<AiUsageDto["cycleSource"], string> = {
  cmsaas: "ciclo de faturamento do CMSaaS",
  heartbeat: "último ciclo recebido no heartbeat",
  "mes-corrente": "mês corrente — nenhum ciclo recebido do CMSaaS",
};

function tokens(entrada: number | null, saida: number | null): string | null {
  if (entrada === null && saida === null) return null;
  return `${formatCount(entrada ?? 0)} entrada · ${formatCount(saida ?? 0)} saída`;
}

function contagem(valor: number | null): string {
  return valor === null ? AUSENTE : formatCount(valor);
}

function CelulaComTokens({ principal, detalhe }: { principal: string; detalhe: string | null }) {
  if (detalhe === null) {
    return <span className="font-sans text-xs text-text-muted">{principal}</span>;
  }
  return (
    <div className="flex flex-col">
      <span className="font-sans text-xs text-text">{principal}</span>
      <span className="font-sans text-[11px] text-text-muted">{detalhe}</span>
    </div>
  );
}

/**
 * `accessorFn` usa `-1` para o que não existe naquela fonte, e não `0`: assim a ordenação por
 * coluna separa "não faturou nada" (0) de "esta linha não existe do lado faturado" (`null`),
 * que é a distinção que a tela inteira sustenta.
 */
function colunasDoRecorte(recorte: AiUsageGroupBy): ColumnDef<AiUsageRowDto>[] {
  const coluna = RECORTES.find((r) => r.value === recorte)?.coluna ?? "Recorte";
  return [
    {
      id: "label",
      header: coluna,
      accessorFn: (row) => row.label,
      cell: ({ row }) => (
        <span className="font-sans text-xs font-medium text-text">{row.original.label}</span>
      ),
    },
    {
      id: "billedCostUsd",
      header: "Valor faturado",
      accessorFn: (row) => row.billedCostUsd ?? -1,
      cell: ({ row }) => (
        <span className="font-sans text-xs tabular-nums text-text">
          {row.original.billedCostUsd === null ? AUSENTE : formatUsd(row.original.billedCostUsd)}
        </span>
      ),
    },
    {
      id: "billedCalls",
      header: "Chamadas faturadas (CMSaaS)",
      accessorFn: (row) => row.billedCalls ?? -1,
      cell: ({ row }) => (
        <CelulaComTokens
          principal={contagem(row.original.billedCalls)}
          detalhe={tokens(row.original.billedInputTokens, row.original.billedOutputTokens)}
        />
      ),
    },
    {
      id: "localRuns",
      header: "Execuções registradas (esta instalação)",
      accessorFn: (row) => row.localRuns ?? -1,
      cell: ({ row }) => (
        <CelulaComTokens
          principal={contagem(row.original.localRuns)}
          detalhe={tokens(row.original.localInputTokens, row.original.localOutputTokens)}
        />
      ),
    },
  ];
}

function Carregando() {
  return (
    <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
      <SkeletonStack widths={["30%", "70%", "50%"]} />
    </div>
  );
}

function descricaoDoVazio(dados: AiUsageDto | null): string {
  if (dados?.cmsaasAvailable === false) {
    return "O valor faturado não pôde ser lido do CMSaaS e esta instalação também não registrou execuções no período.";
  }
  return "Nenhuma chamada foi faturada pelo CMSaaS e nenhuma execução foi registrada por esta instalação no período.";
}

function TabelaDeConsumo({
  recorte,
  dados,
  loading,
  erro,
}: {
  recorte: AiUsageGroupBy;
  dados: AiUsageDto | null;
  loading: boolean;
  erro: string | null;
}) {
  if (loading) return <Carregando />;
  if (erro) return <InlineError message={erro} variant="banner" />;
  if (!dados || dados.rows.length === 0) {
    return (
      <EmptyState title="Nenhum consumo de IA neste ciclo" description={descricaoDoVazio(dados)} />
    );
  }
  const rotulo = RECORTES.find((r) => r.value === recorte)?.label.toLowerCase() ?? recorte;
  return (
    <DataTable
      columns={colunasDoRecorte(recorte)}
      data={dados.rows}
      getRowId={(row, index) => row.key ?? `sem-chave-${index}`}
      pageSize={20}
      caption={`Consumo de IA do ciclo, ${rotulo}`}
    />
  );
}

function legendaDoOrcamento(card: AiBillingCardDto | null): string {
  if (!card || card.budget.usedPercent === null) return "sem orçamento definido";
  // O acumulado do orçamento é `ai_runs.cost_usd` — custo estimado pelo catálogo do worker,
  // SEM markup, e por mês-calendário, não pelo ciclo de fatura (10 a 10). Chamar isso de
  // "consumido" ao lado dos indicadores de ciclo faturado convidaria a ler como proporção da
  // fatura, que é a leitura errada mais fácil de fazer nesta tela.
  return `${formatPercentFromPoints(card.budget.usedPercent, 1)} do teto, por custo estimado do mês`;
}

/** O absoluto que falta ao "% do teto" da legenda: quanto foi gasto, em dólar, no mês. */
function escalaDoOrcamento(card: AiBillingCardDto | null): string | undefined {
  if (!card) return undefined;
  return `${formatUsd(card.budget.currentMonthUsageUsd)} usados`;
}

/**
 * A legenda diz contra QUAL período a variação foi medida. Sem isso, "▼ 12%" ao lado de um total
 * de ciclo não diz se a comparação é com o ciclo anterior, com o mês, ou com o começo do ciclo —
 * e a Fase 1 já registrou que este é o cartão onde as bases se parecem demais entre si.
 */
function legendaDoFaturado(dados: AiUsageDto | null): string {
  const base = "o que a plataforma cobra no ciclo, já com markup";
  const anterior = dados?.billedTrend;
  if (!anterior?.previousCycleEnd || anterior.deltaPct === undefined) return base;
  return `${base} · ante ${formatEventDateShort(anterior.previousCycleStart ?? "")} → ${formatEventDateShort(anterior.previousCycleEnd)}`;
}

function periodoDoCiclo(dados: AiUsageDto | null): string {
  if (!dados?.cycleStart || !dados.cycleEnd) return AUSENTE;
  return `${formatEventDateShort(dados.cycleStart)} → ${formatEventDateShort(dados.cycleEnd)}`;
}

function legendaDoCiclo(dados: AiUsageDto | null): string {
  if (!dados) return "sem ciclo conhecido";
  const origem = LEGENDA_DO_CICLO[dados.cycleSource];
  if (!dados.cycleEnd) return origem;
  return `até ${formatEventDate(dados.cycleEnd)} · ${origem}`;
}

function IndicadoresDoCiclo({
  dados,
  card,
  loading,
}: {
  dados: AiUsageDto | null;
  card: AiBillingCardDto | null;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["40%", "60%"]} />
      </div>
    );
  }
  return (
    <KpiRow columns={4}>
      {/*
        doc 21 Fase 2 — a variação sai do ciclo ANTERIOR já fechado, que é a única base legítima
        aqui: mesma fonte (o CMSaaS, que fatura), mesma unidade (dólar com markup) e períodos
        consecutivos. O orçamento continua fora dessa conta pelo motivo que o comentário abaixo
        já registrava, e as execuções locais também — a Fase 1 mediu uma instalação real com 68
        chamadas faturadas e 0 execuções locais no mesmo recorte: são universos distintos, e
        divergir é o estado normal.

        Sobe em vermelho porque este cartão é dinheiro a pagar; a direção vem do servidor.
      */}
      <KpiCard
        label="Valor faturado no ciclo"
        value={formatUsd(dados?.totalBilledCostUsd ?? null)}
        caption={legendaDoFaturado(dados)}
        delta={deltaDeContagem(dados?.billedTrend)}
        sparklinePoints={serieOuNada(dados?.billedTrend?.sparkline)}
      />
      <KpiCard
        label="Chamadas faturadas"
        value={contagem(dados?.totalBilledCalls ?? null)}
        caption={`${formatCount(dados?.totalLocalRuns ?? 0)} execuções registradas por esta instalação`}
      />
      <KpiCard label="Ciclo" value={periodoDoCiclo(dados)} caption={legendaDoCiclo(dados)} />
      {/*
        doc 21 Fase 1: a legenda deste cartão diz "56,3% do teto" — percentual sem o absoluto
        que o torna acionável. O consumido em dólar já vem no mesmo DTO
        (`budget.currentMonthUsageUsd`) e passa a ancorar o teto na `scale`.

        Os outros três cartões ficam sem `scale` DE PROPÓSITO. "Valor faturado no ciclo" tem um
        denominador tentador — o orçamento — e ele seria errado: o acumulado do orçamento é
        custo estimado por mês-calendário e sem markup, enquanto o faturado é o ciclo 10 a 10 já
        com markup. É a mesma leitura equivocada contra a qual `legendaDoOrcamento` já avisa, e
        pô-la na escala, colada ao número, a tornaria mais fácil ainda de fazer. "Chamadas
        faturadas" tampouco: execuções locais são o que ESTA instalação registrou, não o
        universo de onde saíram as chamadas que a plataforma faturou — as duas contagens podem
        divergir nos dois sentidos, e "12 de 8" é o resultado disso. E "Ciclo" é um período.
      */}
      {/*
        A variação deste cartão é do CONSUMO, não do teto — é de consumo que ele fala, como a
        legenda diz. A base vem apurada do mesmo jeito que o número comparado (soma de `ai_runs`
        do mês, dos dois lados), e NÃO do ciclo faturado: aquele é 10 a 10 e já com markup, e
        misturá-los é a leitura equivocada contra a qual `legendaDoOrcamento` avisa.
      */}
      <KpiCard
        label="Orçamento mensal"
        value={formatUsd(card?.budget.monthlyBudgetUsd ?? null)}
        scale={escalaDoOrcamento(card)}
        caption={legendaDoOrcamento(card)}
        delta={deltaDeContagem(card?.budget.usageTrend)}
      />
    </KpiRow>
  );
}

export function AdminAiUsagePage() {
  const [recorte, setRecorte] = useState<AiUsageGroupBy>("user");
  const [orcamentoAberto, setOrcamentoAberto] = useState(false);

  const card = useAsyncData(() => getAiCard(), []);
  const consumo = useAsyncData(() => getAiUsage(recorte), [recorte]);

  const erroDoCard = card.error
    ? mensagemDeCarregamento(card.error, "o ciclo de faturamento")
    : null;
  const erroDoConsumo = consumo.error
    ? mensagemDeCarregamento(consumo.error, "o consumo de IA")
    : null;

  const dados = consumo.data;
  const tabela = (
    <TabelaDeConsumo
      recorte={recorte}
      dados={dados}
      loading={consumo.loading}
      erro={erroDoConsumo}
    />
  );

  return (
    <AdminLayout
      active="ia-consumo"
      title="Consumo de IA"
      description="Quanto esta instalação consumiu de IA no ciclo, e por quem."
      actions={
        <Button variant="secondary" onClick={() => setOrcamentoAberto(true)}>
          Editar orçamento
        </Button>
      }
    >
      {erroDoCard ? <InlineError message={erroDoCard} variant="banner" /> : null}

      {/*
        O aviso do CMSaaS fica ACIMA dos indicadores, não ao lado da tabela: quando o faturado
        não pôde ser lido, o primeiro indicador mostra travessão, e sem esta linha o travessão
        pareceria "não gastou nada" em vez de "não deu para saber".
      */}
      {dados?.cmsaasAvailable === false && dados.cmsaasError ? (
        <InlineError message={dados.cmsaasError} variant="banner" />
      ) : null}

      {/*
        Execução registrada aqui é execução que NÃO passou pela plataforma — o `ai-proxy` do
        CMSaaS não grava em `ai_runs`, então as duas populações não se cruzam hoje. Enquanto
        forem maiores que zero, o valor faturado ao lado não cobre o uso do período.
      */}
      {dados?.cmsaasAvailable && dados.totalLocalRuns > 0 ? (
        <SectionCard density="compacta" bodyClassName="flex flex-wrap items-center gap-2.5">
          <Badge variant="warning">Consumo fora da fatura</Badge>
          <span className="font-sans text-[12px] text-text">
            {formatCount(dados.totalLocalRuns)}{" "}
            {dados.totalLocalRuns === 1 ? "execução registrada" : "execuções registradas"} neste
            período {dados.totalLocalRuns === 1 ? "não passou" : "não passaram"} pela plataforma e,
            portanto, {dados.totalLocalRuns === 1 ? "não está" : "não estão"} no valor faturado. A
            cobrança do ciclo cobre apenas o que foi roteado pelo CMSaaS.
          </span>
        </SectionCard>
      ) : null}

      <SectionCard
        title="Ciclo atual"
        description="O período que a fatura da plataforma cobre — as execuções registradas abaixo usam exatamente a mesma janela."
        density="compacta"
      >
        <IndicadoresDoCiclo
          dados={dados}
          card={card.data}
          loading={card.loading || consumo.loading}
        />
      </SectionCard>

      <Tabs
        ariaLabel="Recorte do consumo de IA"
        value={recorte}
        onValueChange={(valor) => setRecorte(valor as AiUsageGroupBy)}
        items={RECORTES.map((r) => ({
          value: r.value,
          label: r.label,
          icon: r.icon,
          content: tabela,
        }))}
      />

      {dados && dados.notes.length > 0 ? (
        <SectionCard
          title="O que estes números cobrem"
          density="compacta"
          bodyClassName="flex flex-col gap-1.5"
        >
          {dados.notes.map((nota) => (
            <p key={nota} className="font-sans text-[12px] text-text-muted">
              {nota}
            </p>
          ))}
        </SectionCard>
      ) : null}

      <DialogDeOrcamento
        open={orcamentoAberto}
        onOpenChange={setOrcamentoAberto}
        onSalvo={() => {
          setOrcamentoAberto(false);
          card.refetch();
        }}
      />
    </AdminLayout>
  );
}

/**
 * O orçamento continua editável — é a única escrita que sobra nesta tela, e ela não tem nada a
 * ver com credencial: é o teto que a organização define para o próprio gasto. Fica num diálogo
 * porque é ação pontual, não um campo que se olha toda vez que se abre a tela.
 */
function DialogDeOrcamento({
  open,
  onOpenChange,
  onSalvo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSalvo: () => void;
}) {
  const [valor, setValor] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const settings = useAsyncData(() => getOrgAiSettings(), [open]);
  const valorAtual = valor ?? (settings.data ? String(settings.data.monthlyBudgetUsd) : "");

  async function salvar() {
    const parsed = Number(valorAtual.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setErro("Informe um valor em dólares maior ou igual a zero.");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await updateOrgAiSettings({ monthlyBudgetUsd: parsed });
      setValor(null);
      onSalvo();
    } catch (err) {
      setErro(mensagemDeAcao(err, "salvar o orçamento mensal"));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Orçamento mensal de IA"
      description="Teto de gasto que esta organização define para si. O consumo continua sendo faturado pela plataforma."
    >
      <div className="flex flex-col gap-3">
        <Field
          label="Orçamento mensal (US$)"
          htmlFor="orcamento-mensal-ia"
          help="Use ponto ou vírgula para os centavos."
        >
          <Input
            id="orcamento-mensal-ia"
            inputMode="decimal"
            value={valorAtual}
            onChange={(event) => setValor(event.target.value)}
          />
        </Field>
        {erro ? <InlineError message={erro} /> : null}
        <div className="flex gap-2">
          <Button onClick={() => void salvar()} disabled={salvando || settings.loading}>
            {salvando ? "Salvando…" : "Salvar orçamento"}
          </Button>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
