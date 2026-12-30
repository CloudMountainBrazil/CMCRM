import {
  previaDoEsquecimento,
  previaDoExpurgo,
  type ItemDaPreviaDto,
  type PreviaDoEsquecimentoDto,
  type PreviaDoExpurgoDto,
} from "../../api/privacy.js";
import { InlineError } from "../../shared/InlineError.js";
import { AcaoSemVolta } from "./AcaoSemVolta.js";

export function Grupo({ titulo, itens }: { titulo: string; itens: ItemDaPreviaDto[] }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="font-mono text-xs font-bold text-text">{titulo}</h3>
      <ul className="flex list-disc flex-col gap-0.5 pl-4 type-aux text-text">
        {itens.map((i) => (
          <li key={i.item}>
            {i.item}
            {i.quantidade === null ? "" : `: ${i.quantidade}`}
            {i.motivo ? <span className="block text-text-muted">{i.motivo}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function EsquecimentoDialog({
  pedidoId,
  executar,
  onFechar,
}: {
  pedidoId: string;
  executar: (senha?: string) => Promise<unknown>;
  onFechar: () => void;
}) {
  return (
    <AcaoSemVolta<PreviaDoEsquecimentoDto>
      titulo="Executar esquecimento"
      rotulo="Eliminar e anonimizar (irreversível)"
      carregar={() => previaDoEsquecimento(pedidoId)}
      podeExecutar={(p) => !p.recusa}
      executar={executar}
      onFechar={onFechar}
      resumo={(p) => (
        <>
          {p.recusa ? <InlineError message={p.recusa} /> : null}
          <p className="type-body text-text">
            <strong>{p.titular}</strong>
            {p.contato ? <span className="block type-aux text-text-muted">{p.contato}</span> : null}
          </p>
          <Grupo titulo="Será eliminado" itens={p.elimina} />
          <Grupo titulo="Será anonimizado" itens={p.anonimiza} />
          <Grupo titulo="Fica guardado, e por quê" itens={p.guarda} />
          {p.podeFicar?.length ? (
            <Grupo
              titulo="Pode continuar aparecendo"
              itens={p.podeFicar.map((item) => ({ item, quantidade: null }))}
            />
          ) : null}
        </>
      )}
    />
  );
}

export function ExpurgoDialog({
  executar,
  onFechar,
}: {
  executar: (senha?: string) => Promise<unknown>;
  onFechar: () => void;
}) {
  return (
    <AcaoSemVolta<PreviaDoExpurgoDto>
      titulo="Executar expurgo agora"
      rotulo="Apagar (irreversível)"
      carregar={previaDoExpurgo}
      podeExecutar={(p) => p.total > 0}
      executar={executar}
      onFechar={onFechar}
      resumo={(p) => (
        <>
          {p.tipos.length === 0 ? (
            <p className="type-aux text-text">Nenhum prazo está ligado: nada seria apagado.</p>
          ) : (
            <Grupo
              titulo={p.total === 0 ? "Nada está fora do prazo" : "Será apagado em definitivo"}
              itens={p.tipos.map((t) => ({
                item: `${t.rotulo}, com mais de ${t.prazoDias} dias`,
                quantidade: t.quantidade,
              }))}
            />
          )}
          <Grupo
            titulo="Fica guardado, e por quê"
            itens={[
              {
                item: "Trilha de auditoria",
                quantidade: null,
                motivo: "Não se apaga. Ela registra que o expurgo foi feito, por quem e quanto.",
              },
              {
                item: "O que está dentro do prazo e os tipos desligados",
                quantidade: null,
                motivo: "O expurgo só alcança os prazos ligados.",
              },
            ]}
          />
        </>
      )}
    />
  );
}
