import { useEffect, useMemo, useState } from "react";
import { Dialog, LineChart, type LineChartDatum } from "design-system";
import {
  getHardwareHistory,
  type GranularidadeDeHardware,
  type PontoDeHardwareDto,
} from "../../api/system-health.js";

// F11 (01/09/2026) - popup de histórico de uma métrica de hardware (CPU/Memória/Disco) desta
// instalação. Mesmo programa já implantado no Presales e no CMSaaS (fleet-manager PR #79).
//
// Sem "Serviços": não tem endpoint de histórico filtrável por período ainda (a mesma lacuna
// registrada nos outros dois produtos). Sem granularidade "minuto" de propósito: a amostragem
// deste processo é 1/minuto, mas o histórico bruto só é retido por 7 dias - "minuto" só faz
// sentido dentro dessa janela, e é isso que o seletor já restringe.

export type MetricaDeHardware = "cpu" | "memoria" | "disco";

const TITULO: Record<MetricaDeHardware, string> = {
  cpu: "CPU",
  memoria: "Memória",
  disco: "Disco",
};
const UM_DIA_MS = 24 * 60 * 60 * 1000;

interface Atalho {
  chave: string;
  rotulo: string;
  granularidade: GranularidadeDeHardware;
  from: () => Date;
}

const ATALHOS: Atalho[] = [
  {
    chave: "12h",
    rotulo: "Últimas 12h",
    granularidade: "minute",
    from: () => new Date(Date.now() - 12 * 60 * 60 * 1000),
  },
  {
    chave: "7d",
    rotulo: "7 dias",
    granularidade: "hour",
    from: () => new Date(Date.now() - 7 * UM_DIA_MS),
  },
  {
    chave: "30d",
    rotulo: "30 dias",
    granularidade: "hour",
    from: () => new Date(Date.now() - 30 * UM_DIA_MS),
  },
  {
    chave: "mes",
    rotulo: "Este mês",
    granularidade: "day",
    from: () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  },
  {
    chave: "ano",
    rotulo: "Este ano",
    granularidade: "day",
    from: () => new Date(new Date().getFullYear(), 0, 1),
  },
];

function paraInputDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function inicioDoDia(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function granularidadesPermitidas(from: Date, to: Date): GranularidadeDeHardware[] {
  const dias = (to.getTime() - from.getTime()) / UM_DIA_MS;
  if (dias <= 2) return ["minute", "hour", "day"];
  if (dias <= 60) return ["hour", "day"];
  return ["day"];
}

const HORA_MINUTO = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
const DIA_MES = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit" });
const DIA_MES_HORA = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const ROTULO_DA_GRANULARIDADE: Record<GranularidadeDeHardware, string> = {
  minute: "Por minuto",
  hour: "Por hora",
  day: "Por dia",
};

function percentual(usado: number | null, total: number | null): number | null {
  if (usado === null || total === null || total <= 0) return null;
  return Math.min(100, Math.round((usado / total) * 100));
}

export function HistoricoDeMetricaModal({
  metrica,
  aoFechar,
}: {
  metrica: MetricaDeHardware;
  aoFechar: () => void;
}) {
  const [atalho, setAtalho] = useState("12h");
  const [fromCustom, setFromCustom] = useState("");
  const [toCustom, setToCustom] = useState("");
  const [granularidade, setGranularidade] = useState<GranularidadeDeHardware>("minute");
  const [resultado, setResultado] = useState<{
    chave: string;
    pontos: PontoDeHardwareDto[];
  } | null>(null);
  const [erro, setErro] = useState("");

  const { from, to } = useMemo(() => {
    if (fromCustom && toCustom) {
      return {
        from: inicioDoDia(new Date(fromCustom)),
        to: new Date(new Date(toCustom).getTime() + UM_DIA_MS),
      };
    }
    const preset = ATALHOS.find((a) => a.chave === atalho) ?? ATALHOS[0]!;
    return { from: preset.from(), to: new Date() };
  }, [atalho, fromCustom, toCustom]);

  const permitidas = useMemo(() => granularidadesPermitidas(from, to), [from, to]);
  // Deriva a granularidade efetiva no render em vez de corrigir `granularidade` via efeito: evita
  // setState síncrono dentro de um efeito (react-hooks/set-state-in-effect) e mantém a escolha do
  // usuário intacta caso o período volte a permitir a granularidade original.
  const granularidadeEfetiva = permitidas.includes(granularidade)
    ? granularidade
    : permitidas[permitidas.length - 1]!;
  const chaveDaConsulta = `${from.toISOString()}|${to.toISOString()}|${granularidadeEfetiva}`;

  useEffect(() => {
    let cancelled = false;
    getHardwareHistory({ from, to, granularity: granularidadeEfetiva })
      .then((r) => {
        if (!cancelled) setResultado({ chave: chaveDaConsulta, pontos: r.pontos });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setErro(e instanceof Error ? e.message : "Não foi possível carregar o histórico.");
      });
    return () => {
      cancelled = true;
    };
  }, [from, to, granularidadeEfetiva, chaveDaConsulta]);

  // Enquanto a consulta em voo não é desta combinação de período/granularidade, trata como
  // "carregando" (em vez de zerar o estado sincronamente no efeito acima).
  const pontos = resultado?.chave === chaveDaConsulta ? resultado.pontos : null;

  const escolherAtalho = (chave: string) => {
    setAtalho(chave);
    setFromCustom("");
    setToCustom("");
  };

  const rotuloDoEixo = (d: Date) =>
    granularidadeEfetiva === "day"
      ? DIA_MES.format(d)
      : granularidadeEfetiva === "hour"
        ? DIA_MES_HORA.format(d)
        : HORA_MINUTO.format(d);

  const chaveDaSerie = metrica === "cpu" ? "cpu" : "memoria";
  const serie: LineChartDatum[] = (pontos ?? []).map((p) => ({
    category: rotuloDoEixo(new Date(p.medido_em)),
    [chaveDaSerie]:
      (metrica === "cpu" ? p.cpu_load_percent : percentual(p.memory_used_mb, p.total_memory_mb)) ??
      0,
  }));
  const serieDisco: LineChartDatum[] = (pontos ?? []).map((p) => ({
    category: rotuloDoEixo(new Date(p.medido_em)),
    disco: percentual(p.disk_used_mb, p.disk_total_mb) ?? 0,
  }));

  return (
    <Dialog
      title={TITULO[metrica]}
      open
      onOpenChange={(open) => !open && aoFechar()}
      className="max-w-3xl"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {ATALHOS.map((a) => (
            <button
              key={a.chave}
              type="button"
              onClick={() => escolherAtalho(a.chave)}
              className={
                atalho === a.chave && !fromCustom
                  ? "rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-accent-contrast"
                  : "rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-semibold text-text-soft hover:border-accent"
              }
            >
              {a.rotulo}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <input
            type="date"
            value={fromCustom}
            max={paraInputDate(new Date())}
            onChange={(e) => setFromCustom(e.target.value)}
            className="rounded-md border border-border bg-surface px-1.5 py-1 text-xs"
          />
          <span className="text-xs text-text-muted">até</span>
          <input
            type="date"
            value={toCustom}
            max={paraInputDate(new Date())}
            onChange={(e) => setToCustom(e.target.value)}
            className="rounded-md border border-border bg-surface px-1.5 py-1 text-xs"
          />
        </div>

        <select
          value={granularidadeEfetiva}
          onChange={(e) => setGranularidade(e.target.value as GranularidadeDeHardware)}
          className="rounded-md border border-border bg-surface px-1.5 py-1 text-xs font-semibold"
        >
          {permitidas.map((g) => (
            <option key={g} value={g}>
              {ROTULO_DA_GRANULARIDADE[g]}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-4">
        <ConteudoDoGrafico
          erro={erro}
          pontos={pontos}
          metrica={metrica}
          serie={serie}
          serieDisco={serieDisco}
          chaveDaSerie={chaveDaSerie}
        />
      </div>
    </Dialog>
  );
}

function ConteudoDoGrafico({
  erro,
  pontos,
  metrica,
  serie,
  serieDisco,
  chaveDaSerie,
}: {
  erro: string;
  pontos: PontoDeHardwareDto[] | null;
  metrica: MetricaDeHardware;
  serie: LineChartDatum[];
  serieDisco: LineChartDatum[];
  chaveDaSerie: string;
}) {
  if (erro) return <p className="text-xs text-danger">{erro}</p>;
  if (!pontos)
    return (
      <div className="flex h-72 items-center justify-center text-xs text-text-muted">
        Carregando...
      </div>
    );
  if (pontos.length === 0) {
    return (
      <div className="flex h-72 items-center justify-center text-xs text-text-muted">
        Nenhuma leitura neste período.
      </div>
    );
  }
  if (metrica === "disco") {
    return (
      <LineChart
        data={serieDisco}
        series={[{ key: "disco", label: "Disco %" }]}
        formatValue={(v) => `${Math.round(v)}%`}
        animate={false}
      />
    );
  }
  return (
    <LineChart
      data={serie}
      series={[{ key: chaveDaSerie, label: metrica === "cpu" ? "CPU %" : "Memória %" }]}
      formatValue={(v) => `${Math.round(v)}%`}
      animate={false}
    />
  );
}
