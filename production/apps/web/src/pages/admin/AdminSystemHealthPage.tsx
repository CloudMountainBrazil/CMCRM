import { useEffect, useState } from "react";
import { Badge, LineChart, SectionCard, SkeletonStack, type LineChartDatum } from "./ui.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  getHardwareHistory,
  type PontoDeHardwareDto,
  type ServicoDeHardwareDto,
} from "../../api/system-health.js";
import { AdminLayout } from "./AdminLayout.js";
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
 */

const ATUALIZACAO_MS = 60_000;

function percentual(usado: number | null, total: number | null): number | null {
  if (usado === null || total === null || total <= 0) return null;
  return Math.min(100, Math.round((usado / total) * 100));
}

function corDaFaixa(pct: number | null): "success" | "warning" | "danger" | "inactive" {
  if (pct === null) return "inactive";
  if (pct >= 90) return "danger";
  if (pct >= 70) return "warning";
  return "success";
}

const HORA_MINUTO = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

function serieParaLinha(
  pontos: PontoDeHardwareDto[],
  chave: "cpu" | "memoria",
  valor: (p: PontoDeHardwareDto) => number | null,
): LineChartDatum[] {
  return pontos.map((p) => ({
    category: HORA_MINUTO.format(new Date(p.medido_em)),
    [chave]: valor(p) ?? 0,
  }));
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

export function AdminSystemHealthPage() {
  const [pontos, setPontos] = useState<PontoDeHardwareDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [metricaAberta, setMetricaAberta] = useState<MetricaDeHardware | null>(null);

  useEffect(() => {
    let cancelled = false;

    const carregar = () => {
      getHardwareHistory()
        .then((r) => {
          if (!cancelled) setPontos(r.pontos);
        })
        .catch((e: unknown) => {
          if (!cancelled) setErro(mensagemDeCarregamento(e, "a saúde do sistema"));
        });
    };

    carregar();
    const id = setInterval(carregar, ATUALIZACAO_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (pontos === null && !erro) {
    return (
      <AdminLayout active="saude-do-sistema" title="Saúde do Sistema" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const ultimo = pontos && pontos.length > 0 ? (pontos[pontos.length - 1] ?? null) : null;
  const pctCpu = ultimo ? ultimo.cpu_load_percent : null;
  const pctMemoria = ultimo ? percentual(ultimo.memory_used_mb, ultimo.total_memory_mb) : null;
  const pctDisco = ultimo ? percentual(ultimo.disk_used_mb, ultimo.disk_total_mb) : null;
  const servicos = ultimo?.servicos ?? [];

  const serieCpu = pontos ? serieParaLinha(pontos, "cpu", (p) => p.cpu_load_percent) : [];
  const serieMemoria = pontos
    ? serieParaLinha(pontos, "memoria", (p) => percentual(p.memory_used_mb, p.total_memory_mb))
    : [];

  return (
    <AdminLayout
      active="saude-do-sistema"
      title="Saúde do Sistema"
      publishTitle
      description="CPU, memória, disco e serviços desta instalação. Clique num cartão para ver o histórico com filtro de período."
    >
      {erro ? <InlineError message={erro} variant="banner" /> : null}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
        <CartaoDeLinha
          titulo="CPU"
          chave="cpu"
          pct={pctCpu}
          serie={serieCpu}
          rotulo="CPU %"
          aoClicar={() => setMetricaAberta("cpu")}
        />
        <CartaoDeLinha
          titulo="Memória"
          chave="memoria"
          pct={pctMemoria}
          serie={serieMemoria}
          rotulo="Memória %"
          aoClicar={() => setMetricaAberta("memoria")}
        />
        <CartaoDeDisco pct={pctDisco} ultimo={ultimo} aoClicar={() => setMetricaAberta("disco")} />
        <CartaoDeServicos servicos={servicos} />
      </div>

      {metricaAberta && (
        <HistoricoDeMetricaModal metrica={metricaAberta} aoFechar={() => setMetricaAberta(null)} />
      )}
    </AdminLayout>
  );
}

function CartaoDeLinha({
  titulo,
  chave,
  pct,
  serie,
  rotulo,
  aoClicar,
}: {
  titulo: string;
  chave: string;
  pct: number | null;
  serie: LineChartDatum[];
  rotulo: string;
  aoClicar: () => void;
}) {
  return (
    <button type="button" onClick={aoClicar} className="text-left">
      <SectionCard
        title={titulo}
        density="compacta"
        actions={
          <Badge variant={corDaFaixa(pct)}>{pct === null ? "—" : `${Math.round(pct)}%`}</Badge>
        }
      >
        {serie.length === 0 ? (
          <p className="py-6 text-center text-xs text-text-soft">Sem leitura ainda.</p>
        ) : (
          <LineChart
            data={serie}
            series={[{ key: chave, label: rotulo }]}
            formatValue={(v) => `${Math.round(v)}%`}
            className="max-h-32"
            animate={false}
          />
        )}
      </SectionCard>
    </button>
  );
}

function corDaBarraDeDisco(pct: number | null): string {
  if (pct === null) return "bg-inactive";
  if (pct >= 90) return "bg-danger";
  if (pct >= 70) return "bg-warning";
  return "bg-success";
}

function CartaoDeDisco({
  pct,
  ultimo,
  aoClicar,
}: {
  pct: number | null;
  ultimo: PontoDeHardwareDto | null;
  aoClicar: () => void;
}) {
  const legenda =
    ultimo?.disk_used_mb != null && ultimo?.disk_total_mb != null
      ? `${(ultimo.disk_used_mb / 1024).toFixed(1)} GB / ${(ultimo.disk_total_mb / 1024).toFixed(1)} GB`
      : "Sem leitura de disco.";
  return (
    <button type="button" onClick={aoClicar} className="text-left">
      <SectionCard
        title="Disco"
        density="compacta"
        actions={<Badge variant={corDaFaixa(pct)}>{pct === null ? "—" : `${pct}%`}</Badge>}
      >
        <div className="flex h-32 flex-col justify-center gap-2">
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-200">
            <div
              className={`h-full rounded-full ${corDaBarraDeDisco(pct)}`}
              style={{ width: `${pct ?? 0}%` }}
            />
          </div>
          <p className="font-mono text-[11px] text-text-soft">{legenda}</p>
        </div>
      </SectionCard>
    </button>
  );
}

function CartaoDeServicos({ servicos }: { servicos: ServicoDeHardwareDto[] }) {
  return (
    <SectionCard
      title="Serviços"
      density="compacta"
      actions={
        <Badge variant="inactive">
          {servicos.filter((s) => s.status === "operational").length}/{servicos.length || "—"}
        </Badge>
      }
    >
      {servicos.length === 0 ? (
        <p className="py-6 text-center text-xs text-text-soft">Nenhum serviço monitorado.</p>
      ) : (
        <ul className="flex h-32 flex-col justify-center gap-1.5 overflow-y-auto">
          {servicos.map((s) => (
            <li key={s.key} className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-text">{s.label}</span>
              <Badge variant={CORES_DO_SERVICO[s.status]}>{ROTULO_DO_SERVICO[s.status]}</Badge>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
