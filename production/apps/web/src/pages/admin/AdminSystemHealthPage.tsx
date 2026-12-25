import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Cpu, HardDrive, MemoryStick, ServerCog } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { Badge, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatGb } from "../../shared/number.js";
import { versaoNoAr } from "../../shared/versaoNoAr.js";
import {
  getHardwareHistory,
  type PontoDeHardwareDto,
  type ServicoDeHardwareDto,
} from "../../api/system-health.js";
import { AdminLayout } from "./AdminLayout.js";
import { AvisoCanalInterno } from "./AvisoCanalInterno.js";
import { HistoricoDeMetricaModal, type MetricaDeHardware } from "./HistoricoDeMetricaModal.js";

/**
 * `/app/admin/system-health` (F11, 01/09/2026) — CPU/memória/disco/serviços DESTE processo.
 * Mesmo programa já implantado no Presales e no CMSaaS (fleet-manager PR #79): amostragem de 1
 * minuto (Temporal Schedule `cmcrm-hardware-sample`), retida 7 dias em resolução bruta, depois
 * agregada por hora (`cmcrm-hardware-rollup`).
 *
 * Os 4 cartões mostram as últimas 12h por padrão, atualizando a cada 60s (mesma cadência da
 * amostragem — perguntar mais rápido não muda o dado). Clicar em CPU/Memória/Disco abre o popup
 * de histórico com atalhos de período e granularidade. Serviços fica sem popup por ora: usa a
 * MESMA leitura do card compacto (não tem endpoint dedicado de histórico filtrável ainda).
 *
 * Anatomia 1:1 com `AdminHardwareLocal.tsx` do Presales (feedback do dono 12/10, "veja a
 * diferenca entre a tela dentro de administracao do presales e do cmcrm"): grade de 12
 * colunas com os 4 cartões `h-full`, área sem ponto por amostra, disco em barra segmentada.
 * O cartão é construído aqui direto (não com `SectionCard` de `ui.tsx`) porque `SectionCard`
 * não tem `h-full`/hover e o `aspect-[2/1]` do `LineChart` de `ui.tsx` é o que fazia os 4
 * cartões saírem com alturas diferentes na Fase 2.
 */

const ATUALIZACAO_MS = 60_000;
const TOTAL_DE_SEGMENTOS = 30;

function percentual(usado: number | null, total: number | null): number | null {
  if (usado === null || total === null || total <= 0) return null;
  return Math.min(100, Math.round((usado / total) * 100));
}

type FaixaDeUso = "success" | "warning" | "danger" | "inactive";

function corDaFaixa(pct: number | null): FaixaDeUso {
  if (pct === null) return "inactive";
  if (pct >= 90) return "danger";
  if (pct >= 70) return "warning";
  return "success";
}

// Mesma faixa de `corDaFaixa`, em utilitário de texto/fundo — o valor do cabeçalho do PreSales
// é número colorido, não selo, então não reaproveita `badgeToneClasses` de `ui.tsx`.
const CLASSE_DE_TEXTO: Record<FaixaDeUso, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  inactive: "text-inactive",
};
const CLASSE_DE_FUNDO: Record<FaixaDeUso, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

const HORA_MINUTO = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

function rotuloDoEixo(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : HORA_MINUTO.format(d);
}

function rotuloDoEixoY(v: number): string {
  return `${v}%`;
}

/**
 * CMCRM-F4-R2-002: fora do componente pra não somar à complexidade cognitiva dele (achado do
 * lint, `sonarjs/cognitive-complexity`) -- só interpreta o que o catch do `useEffect` já tinha
 * inline antes desta correção.
 */
function interpretarErroDeCarregamento(e: unknown): { mensagem: string; semAcesso: boolean } {
  return {
    mensagem: mensagemDeCarregamento(e, "a saúde do sistema"),
    semAcesso: e instanceof ApiError && e.status === 403,
  };
}

/**
 * CMCRM-F4-R2-002: os dois estados que substituem a tela inteira (ainda carregando, ou sem
 * acesso) saem do corpo do componente -- fora dele também não somam à complexidade cognitiva
 * dele (achado do lint). `semAcesso` só fica `true` junto com `erro` preenchido (mesmo
 * `catch`), por isso não precisa conferir os dois.
 */
function paginaDeCarregamentoOuAcesso(
  pontos: PontoDeHardwareDto[] | null,
  erro: string | null,
  semAcesso: boolean,
): ReactNode | null {
  if (pontos === null && !erro) {
    return (
      <AdminLayout active="saude-do-sistema" title="Saúde do Sistema" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }
  if (semAcesso) {
    return (
      <AdminLayout active="saude-do-sistema" title="Saúde do Sistema" publishTitle>
        <InlineError message={erro ?? ""} variant="banner" />
      </AdminLayout>
    );
  }
  return null;
}

function serieDeArea(
  pontos: PontoDeHardwareDto[],
  valor: (p: PontoDeHardwareDto) => number | null,
): { tempo: string; valor: number }[] {
  return pontos.map((p) => ({ tempo: p.medido_em, valor: valor(p) ?? 0 }));
}

const CORES_DO_SERVICO: Record<
  ServicoDeHardwareDto["status"],
  "success" | "warning" | "danger" | "inactive"
> = {
  operational: "success",
  degraded: "warning",
  down: "danger",
  unknown: "inactive",
};

const ROTULO_DO_SERVICO: Record<ServicoDeHardwareDto["status"], string> = {
  operational: "No ar",
  degraded: "Degradado",
  down: "Fora",
  unknown: "Sem resposta",
};

function corDosServicos(servicos: ServicoDeHardwareDto[]): FaixaDeUso {
  if (servicos.length === 0) return "inactive";
  if (servicos.some((s) => s.status === "down")) return "danger";
  if (servicos.some((s) => s.status !== "operational")) return "warning";
  return "success";
}

export function AdminSystemHealthPage() {
  const [pontos, setPontos] = useState<PontoDeHardwareDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  /**
   * CMCRM-F4-R2-002 (QA F4, reteste R2): quem não tem a capability (403) via o aviso de
   * acesso negado E os 4 cartões embaixo em "Sem leitura ainda" -- a tela tentou mostrar os
   * dois, mas sem a leitura o cartão não diz nada além de confirmar que não carregou, o que
   * já é dito pelo banner. Mesma disciplina de `AdminUsersPage.tsx`/`motivoDaIndisponibilidade`:
   * acesso negado troca a tela inteira pelo aviso, não divide com um esqueleto de dado que
   * nunca vai chegar.
   */
  const [semAcesso, setSemAcesso] = useState(false);
  const [metricaAberta, setMetricaAberta] = useState<MetricaDeHardware | null>(null);

  useEffect(() => {
    let cancelled = false;

    const carregar = () => {
      getHardwareHistory()
        .then((r) => {
          if (!cancelled) setPontos(r.pontos);
        })
        .catch((e: unknown) => {
          if (!cancelled) {
            const { mensagem, semAcesso: negado } = interpretarErroDeCarregamento(e);
            setErro(mensagem);
            setSemAcesso(negado);
          }
        });
    };

    carregar();
    const id = setInterval(carregar, ATUALIZACAO_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const paginaInicial = paginaDeCarregamentoOuAcesso(pontos, erro, semAcesso);
  if (paginaInicial) return paginaInicial;

  const ultimo = pontos && pontos.length > 0 ? (pontos[pontos.length - 1] ?? null) : null;
  const pctCpu = ultimo ? ultimo.cpu_load_percent : null;
  const pctMemoria = ultimo ? percentual(ultimo.memory_used_mb, ultimo.total_memory_mb) : null;
  const pctDisco = ultimo ? percentual(ultimo.disk_used_mb, ultimo.disk_total_mb) : null;
  const servicos = ultimo?.servicos ?? [];

  const serieCpu = pontos ? serieDeArea(pontos, (p) => p.cpu_load_percent) : [];
  const serieMemoria = pontos
    ? serieDeArea(pontos, (p) => percentual(p.memory_used_mb, p.total_memory_mb))
    : [];

  const legendaDeDisco =
    ultimo?.disk_used_mb != null && ultimo?.disk_total_mb != null
      ? `${formatGb(ultimo.disk_used_mb)} GB / ${formatGb(ultimo.disk_total_mb)} GB`
      : "Sem leitura de disco.";

  const versao = versaoNoAr();
  const sufixo = versao ? `, versão ${versao}` : "";
  const descricao = `CPU, memória, disco e serviços desta instalação${sufixo}. Clique num cartão para ver o histórico com filtro de período.`;

  return (
    <AdminLayout
      active="saude-do-sistema"
      title="Saúde do Sistema"
      publishTitle
      description={descricao}
    >
      {erro ? <InlineError message={erro} variant="banner" /> : null}
      <AvisoCanalInterno servicos={servicos} />

      <div className="grid grid-cols-12 gap-3">
        <Cartao
          icone={<Cpu size={13} className="text-text-muted" />}
          titulo="CPU"
          valor={pctCpu === null ? "—" : `${pctCpu}%`}
          corDoValor={corDaFaixa(pctCpu)}
          aoClicar={() => setMetricaAberta("cpu")}
        >
          <GraficoDeArea serie={serieCpu} />
        </Cartao>
        <Cartao
          icone={<MemoryStick size={13} className="text-text-muted" />}
          titulo="Memória"
          valor={pctMemoria === null ? "—" : `${Math.round(pctMemoria)}%`}
          corDoValor={corDaFaixa(pctMemoria)}
          aoClicar={() => setMetricaAberta("memoria")}
        >
          <GraficoDeArea serie={serieMemoria} />
        </Cartao>
        <Cartao
          icone={<HardDrive size={13} className="text-text-muted" />}
          titulo="Disco"
          valor={pctDisco === null ? "—" : `${pctDisco}%`}
          corDoValor={corDaFaixa(pctDisco)}
          aoClicar={() => setMetricaAberta("disco")}
        >
          <BarraDeDisco pct={pctDisco} legenda={legendaDeDisco} />
        </Cartao>
        <Cartao
          icone={<ServerCog size={13} className="text-text-muted" />}
          titulo="Serviços"
          valor={`${servicos.filter((s) => s.status === "operational").length}/${servicos.length || "—"}`}
          corDoValor={corDosServicos(servicos)}
        >
          <ListaDeServicos servicos={servicos} />
        </Cartao>
      </div>

      {metricaAberta && (
        <HistoricoDeMetricaModal metrica={metricaAberta} aoFechar={() => setMetricaAberta(null)} />
      )}
    </AdminLayout>
  );
}

/**
 * Cartão — `col-span-12 sm:col-span-6 xl:col-span-3` + `h-full` direto no elemento clicável
 * (sem `div` de wrapper em volta), para os 4 esticarem igual pela linha do grid. `aoClicar`
 * ausente (caso Serviços) vira `div`, sem foco/hover de botão.
 */
function Cartao({
  icone,
  titulo,
  valor,
  corDoValor,
  aoClicar,
  children,
}: {
  icone: ReactNode;
  titulo: string;
  valor: string;
  corDoValor: FaixaDeUso;
  aoClicar?: () => void;
  children: ReactNode;
}) {
  const classes = `col-span-12 sm:col-span-6 xl:col-span-3 flex h-full flex-col rounded-xl border border-border bg-surface p-4 text-left shadow-sm transition-shadow${
    aoClicar
      ? " hover:border-accent hover:shadow-md cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
      : ""
  }`;
  const conteudo = (
    <>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 type-sub-title text-text">
          {icone}
          {titulo}
        </h3>
        <span
          className={`text-sm font-black font-mono tabular-nums ${CLASSE_DE_TEXTO[corDoValor]}`}
        >
          {valor}
        </span>
      </div>
      {children}
    </>
  );
  if (aoClicar) {
    return (
      <button type="button" onClick={aoClicar} className={classes}>
        {conteudo}
      </button>
    );
  }
  return <div className={classes}>{conteudo}</div>;
}

/** Gráfico de área de CPU/Memória — mesma margem/eixo de 9px do Presales, sem ponto por amostra. */
function GraficoDeArea({ serie }: { serie: { tempo: string; valor: number }[] }) {
  if (serie.length === 0) {
    return (
      <p className="flex h-32 items-center justify-center type-aux text-text-soft">
        Sem leitura ainda. A tela atualiza sozinha a cada minuto.
      </p>
    );
  }
  return (
    <div className="h-32">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={serie} margin={{ top: 6, right: 14, bottom: 0, left: 0 }}>
          <XAxis
            dataKey="tempo"
            tickFormatter={rotuloDoEixo}
            tick={{ fontSize: 9 }}
            minTickGap={30}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={rotuloDoEixoY}
            tick={{ fontSize: 9 }}
            width={36}
            axisLine={false}
            tickLine={false}
          />
          <Area
            type="monotone"
            dataKey="valor"
            stroke="var(--color-accent)"
            fill="var(--color-accent)"
            fillOpacity={0.18}
            isAnimationActive={false}
            connectNulls
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Barra segmentada do disco — mesma anatomia (30 pílulas) do `MedidorSegmentado` do Presales. */
function BarraDeDisco({ pct, legenda }: { pct: number | null; legenda: string }) {
  const faixa = corDaFaixa(pct);
  const acesos = pct === null ? 0 : Math.round((pct / 100) * TOTAL_DE_SEGMENTOS);
  return (
    <div className="flex h-32 flex-col justify-center gap-2.5">
      <div className="flex gap-[3px]">
        {Array.from({ length: TOTAL_DE_SEGMENTOS }).map((_, i) => (
          <span
            key={i}
            className={`h-5 flex-1 rounded-sm ${i < acesos ? CLASSE_DE_FUNDO[faixa] : "bg-neutral-100"}`}
          />
        ))}
      </div>
      <div className="flex items-center justify-between">
        <span className="type-aux text-text-muted">{legenda}</span>
        <span className={`type-meta font-bold ${CLASSE_DE_TEXTO[faixa]}`}>
          {pct === null ? "—" : `${pct}%`}
        </span>
      </div>
    </div>
  );
}

function ListaDeServicos({ servicos }: { servicos: ServicoDeHardwareDto[] }) {
  if (servicos.length === 0) {
    return (
      <p className="flex h-32 items-center justify-center type-aux text-text-soft">
        Nenhum serviço informado ainda. A tela atualiza sozinha a cada minuto.
      </p>
    );
  }
  return (
    <ul className="flex h-32 flex-col justify-center gap-1.5 overflow-y-auto">
      {servicos.map((s) => (
        <li key={s.key} className="flex items-center justify-between gap-2">
          <span className="truncate text-xs text-text">{s.label}</span>
          <div className="flex items-center gap-2">
            {s.latency_ms != null ? (
              <span className="type-meta text-text-muted">{s.latency_ms}ms</span>
            ) : null}
            <Badge variant={CORES_DO_SERVICO[s.status]}>{ROTULO_DO_SERVICO[s.status]}</Badge>
          </div>
        </li>
      ))}
    </ul>
  );
}
