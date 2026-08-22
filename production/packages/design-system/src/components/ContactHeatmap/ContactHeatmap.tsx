import { cx } from "../../utils/cx";

/*
 * Mapa de contato (doc 21 Fase 3) — grade dia x hora de quando o contato responde.
 *
 * --- Por que não é um gráfico de biblioteca --------------------------------------------------
 * São 168 retângulos com uma cor cada. Não há eixo contínuo, escala numérica, interpolação nem
 * animação de série: `recharts` (a engine do resto do pacote) não tem heatmap, e o
 * `heat-map-middle` da biblioteca de referência traz `reaviz` junto — uma SEGUNDA engine de
 * gráfico convivendo com a primeira, por um componente que é uma tabela colorida. Isto é uma
 * `<table>` de verdade, com `<th scope>` nos dois eixos, e ganha de brinde a leitura por leitor
 * de tela que um `<svg>` de biblioteca não daria sem trabalho extra.
 *
 * --- A escala ------------------------------------------------------------------------------
 * `--heat-1..5` (tokens.css) é uma rampa SEQUENCIAL de um matiz só: a cor escurece (tema claro)
 * ou clareia (tema escuro) com a magnitude, e é por isso que ela responde "quanto?" sem
 * legenda. `SERIES_COLOR_ORDER`/`--chart-1..6` responde "qual série?" e não serve aqui — num
 * arco-íris o leitor não sabe qual cor vale mais.
 *
 * Zero é `--heat-empty`, FORA da rampa, porque nenhuma resposta às 4h de domingo não é "pouco
 * contato", é ausência de contato — e pintá-lo com o primeiro degrau faz a madrugada inteira
 * parecer morna.
 *
 * O degrau é linear sobre o MAIOR valor da grade, não sobre um limite fixo: o mapa é lido em
 * relação a si mesmo ("a terça de manhã é a hora mais quente DESTA base"), e um teto absoluto
 * deixaria o mapa de uma equipe pequena inteiro no degrau 1. Quando todas as células cheias têm
 * o mesmo valor não existe "mais" nem "menos": a legenda colapsa para um degrau único em vez de
 * desenhar uma rampa que insinua variação onde não há.
 */

export interface ContactHeatmapCell {
  /** 0 = domingo … 6 = sábado. */
  weekday: number;
  /** 0 … 23. */
  hour: number;
  count: number;
}

export interface ContactHeatmapProps {
  /** Só as células com contagem; as ausentes são desenhadas como zero. */
  cells: ContactHeatmapCell[];
  /** Fuso IANA em que dia e hora foram apurados — vai no rodapé, para o número ser lido certo. */
  timezone?: string;
  className?: string;
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;
const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;
const HORAS = Array.from({ length: 24 }, (_, h) => h);
/** Cinco é o que o olho separa com confiança numa rampa de matiz único (ver tokens.css). */
const DEGRAUS = 5;

/** `0` é o degrau reservado ao zero — nunca sai de um `count > 0`. */
function degrauDe(count: number, maior: number): number {
  if (count <= 0) return 0;
  if (maior <= 0) return 0;
  return Math.max(1, Math.min(DEGRAUS, Math.ceil((count / maior) * DEGRAUS)));
}

function corDoDegrau(degrau: number): string {
  return degrau === 0 ? "var(--heat-empty)" : `var(--heat-${degrau})`;
}

function rotuloDaHora(hour: number): string {
  return `${String(hour).padStart(2, "0")}h`;
}

export function ContactHeatmap({ cells, timezone, className }: ContactHeatmapProps) {
  const porCelula = new Map<string, number>();
  for (const cell of cells) {
    if (cell.count <= 0) continue;
    const chave = `${cell.weekday}-${cell.hour}`;
    porCelula.set(chave, (porCelula.get(chave) ?? 0) + cell.count);
  }

  const valores = [...porCelula.values()];
  const maior = valores.length > 0 ? Math.max(...valores) : 0;
  const menor = valores.length > 0 ? Math.min(...valores) : 0;
  const total = valores.reduce((soma, v) => soma + v, 0);
  /* Todas as células cheias com o mesmo valor: existe magnitude, não existe variação. */
  const escalaDeUmValorSo = valores.length > 0 && maior === menor;

  return (
    /*
     * O teto de largura vive AQUI, no wrapper, e não só na `<table>`: com ele apenas na tabela,
     * a 1920px a grade parava em 64rem e o rodapé continuava ocupando os 100% do card — a
     * legenda ia parar na borda direita da tela, a meio metro do que ela explica. Medido na
     * captura de 1920; em 1280 os dois já coincidiam e o defeito não aparecia.
     */
    <div className={cx("flex max-w-[64rem] flex-col gap-2.5", className)}>
      <div className="overflow-x-auto">
        {/*
         * `max-w`: sem teto, a 1920px as 24 colunas esticam e cada célula vira uma tira
         * larga e baixa — a grade deixa de parecer uma grade. 64rem mantém a célula perto
         * do quadrado na tela larga; `min-w` continua mandando na estreita, e é o que faz
         * o container rolar em vez de espremer 24 colunas em 390px.
         */}
        <table className="w-full min-w-[42rem] table-fixed border-separate border-spacing-[2px]">
          <caption className="sr-only">
            Respostas recebidas por dia da semana e hora do dia
            {timezone ? `, no fuso ${timezone}` : ""}
          </caption>
          <thead>
            <tr>
              {/* Canto vazio: a coluna dos dias não rotula nada nesta linha. */}
              <th className="w-11 p-0" />
              {HORAS.map((hour) => (
                <th
                  key={hour}
                  scope="col"
                  className="p-0 pb-1 text-center font-mono text-[10px] font-medium tabular-nums text-text-muted"
                >
                  {/* Uma etiqueta a cada três horas: 24 números seguidos viram uma faixa cinza
                      ilegível, e a coluna continua nomeada para o leitor de tela pelo scope. */}
                  <span aria-hidden={hour % 3 !== 0}>{hour % 3 === 0 ? hour : ""}</span>
                  <span className="sr-only">{rotuloDaHora(hour)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DIAS.map((dia, weekday) => (
              <tr key={dia}>
                <th
                  scope="row"
                  className="p-0 pr-1.5 text-right font-sans text-[11px] font-medium text-text-muted"
                >
                  {DIAS_CURTOS[weekday]}
                </th>
                {HORAS.map((hour) => {
                  const count = porCelula.get(`${weekday}-${hour}`) ?? 0;
                  const degrau = degrauDe(count, maior);
                  return (
                    <td
                      key={hour}
                      data-testid="contact-heatmap-cell"
                      data-degrau={degrau}
                      data-count={count}
                      className="h-6 rounded-[3px] border border-border/60 p-0"
                      style={{ backgroundColor: corDoDegrau(degrau) }}
                      /* `title` para o mouse e texto real para o leitor de tela: a cor sozinha
                         não é informação acessível, e a contagem exata não cabe na célula. */
                      title={`${dia}, ${rotuloDaHora(hour)} — ${count} ${count === 1 ? "resposta" : "respostas"}`}
                    >
                      <span className="sr-only">
                        {dia}, {rotuloDaHora(hour)}: {count}{" "}
                        {count === 1 ? "resposta" : "respostas"}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <p className="font-sans text-[11px] text-text-muted">
          {total === 0 ? (
            "Nenhuma resposta recebida ainda — a grade se preenche conforme os contatos respondem."
          ) : (
            <>
              {total} {total === 1 ? "resposta recebida" : "respostas recebidas"}
              {timezone ? (
                <>
                  {" "}
                  · horários em <span className="font-mono">{timezone}</span>
                </>
              ) : null}
            </>
          )}
        </p>

        {total > 0 ? (
          <div className="flex items-center gap-1.5" data-testid="contact-heatmap-legend">
            {escalaDeUmValorSo ? (
              /* Um degrau só: a rampa inteira insinuaria uma variação que a base não tem. */
              <>
                <span className="font-sans text-[11px] text-text-muted">
                  Todas as horas com {maior}
                </span>
                <span
                  data-testid="contact-heatmap-legend-step"
                  className="h-3 w-5 rounded-[3px] border border-border/60"
                  style={{ backgroundColor: corDoDegrau(DEGRAUS) }}
                />
              </>
            ) : (
              <>
                <span className="font-sans text-[11px] text-text-muted">menos</span>
                {Array.from({ length: DEGRAUS }, (_, i) => i + 1).map((degrau) => (
                  <span
                    key={degrau}
                    data-testid="contact-heatmap-legend-step"
                    className="h-3 w-5 rounded-[3px] border border-border/60"
                    style={{ backgroundColor: corDoDegrau(degrau) }}
                  />
                ))}
                <span className="font-sans text-[11px] text-text-muted">
                  mais <span className="font-mono tabular-nums">({maior})</span>
                </span>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

ContactHeatmap.displayName = "ContactHeatmap";
