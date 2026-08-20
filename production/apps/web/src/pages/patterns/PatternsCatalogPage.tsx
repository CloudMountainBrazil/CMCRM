import {
  Button,
  DistributionPieChart,
  EmptyState,
  KpiCard,
  KpiRow,
  PageHeader,
  SectionCard,
} from "design-system";
import { formatCurrencyBRL } from "../../shared/currency.js";
import {
  formatCompactNumber,
  formatCount,
  formatFileSize,
  formatPercentFromPoints,
  formatPercentFromRatio,
  formatScore,
  formatScoreInline,
} from "../../shared/number.js";
import { formatEventDateTime, formatRelativeDays } from "../../shared/datetime.js";

/**
 * **Catálogo dos padrões de composição** — Fase 0 do doc 19 (Reinventário), critério de aceite
 * "catálogo dos padrões navegável".
 *
 * Por que uma ROTA do app e não uma story do Storybook: o Storybook do design system roda com
 * a sua própria configuração de Tailwind, num processo separado. A pergunta que esta fase
 * precisa responder — *as classes do pacote continuam sendo geradas depois que o `@source`
 * cruzado saiu de `apps/web/src/index.css`?* — só tem resposta dentro do build real deste app.
 * Um catálogo que vive aqui é medível por `getComputedStyle` no navegador real, com login
 * real, pela suíte e2e; um catálogo no Storybook provaria o Storybook.
 *
 * `PieChart` está presente de propósito: foi o componente que sumiu da tela quando o Tailwind
 * deixou de escanear o pacote (doc 12 Fase 10), porque é o que tem as classes mais
 * genuinamente exclusivas do pacote (`aspect-square`, `max-w-[260px]`, seletores
 * `[&_.recharts-*]`). Se a promoção do pacote tivesse quebrado a geração de CSS, é aqui que
 * apareceria primeiro.
 */
export function PatternsCatalogPage() {
  const score = formatScore(48);

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8" data-testid="patterns-catalog">
      <PageHeader
        eyebrow="Fundação de interface"
        title="Catálogo de padrões"
        subtitle="Os padrões de composição do CMCRM, renderizados pelo build real desta aplicação."
        actions={
          <Button variant="secondary" onClick={() => window.print()}>
            Imprimir
          </Button>
        }
      />

      <SectionCard
        title="Cabeçalho de página"
        description="Ordem fixa: contexto, título, linha de contexto e ações à direita. Não aceita conteúdo livre."
      >
        <div className="rounded-ds border border-dashed border-border px-4 py-3.5">
          <PageHeader
            eyebrow="Empresa"
            title="CloudMountain Tecnologia"
            subtitle="12 oportunidades abertas · atualizada há 2 dias"
            actions={
              <>
                <Button variant="secondary">Exportar</Button>
                <Button>Nova oportunidade</Button>
              </>
            }
          />
        </div>
      </SectionCard>

      <SectionCard
        title="Faixa de KPI"
        description="Anatomia única e obrigatória: rótulo, valor (com escala explícita quando o número não se explica), variação e legenda — sempre nessa ordem."
      >
        <KpiRow columns={4}>
          <KpiCard
            label="Receita do mês"
            value={formatCurrencyBRL(540_000)}
            delta={{ text: "▲ 12%", trend: "positivo" }}
            caption="contra o mesmo mês do ano passado"
          />
          <KpiCard
            label="Saúde da carteira"
            value={score.value}
            scale={score.scale}
            delta={{ text: "▼ 4 pts", trend: "negativo" }}
            caption="média das contas estratégicas"
          />
          <KpiCard
            label="Tempo médio de resposta"
            value="3,2 h"
            delta={{ text: "▼ 18%", trend: "positivo" }}
            caption="menor é melhor — a queda é uma melhora"
          />
          <KpiCard
            label="Oportunidades abertas"
            value={formatCount(1284)}
            sparklinePoints={[12, 18, 15, 22, 26, 24, 31]}
          />
        </KpiRow>
      </SectionCard>

      <SectionCard
        title="Cartão de bloco"
        description="A superfície que 116 lugares repetiam à mão, com duas densidades declaradas."
        bodyClassName="grid gap-2.5 sm:grid-cols-2"
      >
        <SectionCard
          title="Densidade confortável"
          description="Padrão. Para conteúdo de leitura."
          headingLevel={3}
          footer={
            <Button variant="ghost" className="h-7 px-2.5 text-xs">
              Ver todas
            </Button>
          }
        >
          <p className="font-sans text-[13px] text-text-soft">
            Corpo do cartão com padding <code className="font-mono text-[12px]">px-4 py-3.5</code>.
          </p>
        </SectionCard>
        <SectionCard
          title="Densidade compacta"
          description="Para painel denso e faixa de KPI."
          headingLevel={3}
          density="compacta"
        >
          <p className="font-sans text-[13px] text-text-soft">
            Corpo do cartão com padding <code className="font-mono text-[12px]">px-3 py-2.5</code>.
          </p>
        </SectionCard>
      </SectionCard>

      <SectionCard
        title="Estado vazio"
        description="Sempre com ação. Uma frase solta informa o usuário e o deixa parado; a ação é o que o tira do lugar."
        bodyClassName="grid gap-2.5 sm:grid-cols-2"
      >
        <EmptyState
          title="Nenhuma meta pessoal ainda"
          description="Defina uma meta para acompanhar o seu progresso no mês."
          action={<Button>Criar meta</Button>}
        />
        <EmptyState
          title="Nenhum resultado para os filtros aplicados"
          description="Ajuste os filtros ou limpe-os para ver todos os registros."
          action={<Button variant="secondary">Limpar filtros</Button>}
        />
      </SectionCard>

      <SectionCard
        title="Formatadores"
        description="Uma implementação por tipo de número. Percentual diz a unidade no nome porque trocar fração por pontos percentuais dá um resultado 100× errado que parece plausível."
      >
        <dl className="grid gap-x-6 gap-y-2 font-sans text-[13px] sm:grid-cols-2">
          <FormatRow term="Moeda" value={formatCurrencyBRL(540_000)} />
          <FormatRow term="Moeda (abaixo de mil)" value={formatCurrencyBRL(0)} />
          <FormatRow term="Percentual de fração (0,523)" value={formatPercentFromRatio(0.523)} />
          <FormatRow term="Percentual de pontos (52,4)" value={formatPercentFromPoints(52.4)} />
          <FormatRow term="Contagem" value={formatCount(1_284_930)} />
          <FormatRow term="Número abreviado" value={formatCompactNumber(1_284_930)} />
          <FormatRow term="Score com escala" value={formatScoreInline(48)} />
          <FormatRow term="Tamanho de arquivo" value={formatFileSize(2_411_724)} />
          <FormatRow
            term="Data e hora do evento"
            value={formatEventDateTime("2026-08-19T14:30:00Z")}
          />
          <FormatRow term="Tempo relativo" value={formatRelativeDays("2026-08-17T10:00:00Z")} />
        </dl>
      </SectionCard>

      <SectionCard
        title="Gráfico de distribuição"
        description="Presente no catálogo como prova viva: é o componente cujas classes exclusivas somem se o Tailwind deixar de escanear o pacote."
      >
        <DistributionPieChart
          slices={[
            { key: "indicacao", label: "Indicação", value: 320_000 },
            { key: "inbound", label: "Inbound", value: 180_000 },
            { key: "outbound", label: "Outbound", value: 96_000 },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Escala de espaçamento"
        description="Os números que este catálogo usa. Declarados uma vez em foundations/layout.ts do design system."
      >
        <dl className="grid gap-x-6 gap-y-2 font-sans text-[13px] sm:grid-cols-2">
          <FormatRow term="Moldura da página" value="px-4 py-6 · lg:px-6 lg:py-8" />
          <FormatRow term="Entre blocos" value="gap-3.5 (14px)" />
          <FormatRow term="Dentro de um bloco" value="gap-2 (8px)" />
          <FormatRow term="Cartão, confortável" value="px-4 py-3.5" />
          <FormatRow term="Cartão, compacto" value="px-3 py-2.5" />
          <FormatRow term="Entre cartões de KPI" value="gap-2.5 (10px)" />
        </dl>
      </SectionCard>
    </div>
  );
}

function FormatRow({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-1">
      <dt className="text-text-soft">{term}</dt>
      <dd className="font-mono text-[12.5px] font-medium text-text tabular-nums">{value}</dd>
    </div>
  );
}
