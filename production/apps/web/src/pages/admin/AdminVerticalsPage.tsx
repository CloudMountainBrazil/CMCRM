import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../../api/client.js";
import {
  createVertical,
  getVerticalUsage,
  linkVerticalText,
  listUnlinkedVerticalTexts,
  listVerticals,
  removeVertical,
  updateVertical,
  type SubverticalDto,
  type UnlinkedVerticalTextDto,
  type VerticalChanges,
  type VerticalDto,
} from "../../api/verticals.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { chaveDoNome } from "../../shared/vertical.js";
import { AdminLayout } from "./AdminLayout.js";
import { Button, Dialog, Input, SkeletonStack } from "./ui.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

interface Alvo {
  verticalId: string;
  subverticalId?: string;
  nome: string;
}

/** Cartão com título em letra normal. */
function Cartao({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-3.5 shadow-sm">
      <div>
        <h2 className="text-sm font-bold text-text">{titulo}</h2>
        {descricao ? <p className="mt-0.5 type-aux text-text-soft">{descricao}</p> : null}
      </div>
      {children}
    </section>
  );
}

function NovoItem({
  rotulo,
  desabilitado,
  dica,
  onAdd,
}: {
  rotulo: string;
  desabilitado: boolean;
  dica?: string;
  onAdd: (nome: string, recusa: (mensagem: string) => void) => Promise<boolean>;
}) {
  const [nome, setNome] = useState("");
  const [recusa, setRecusa] = useState<string | null>(null);
  async function enviar(event: FormEvent) {
    event.preventDefault();
    if (!nome.trim()) return;
    setRecusa(null);
    if (await onAdd(nome.trim(), setRecusa)) setNome("");
  }
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void enviar(event)}>
      <label className="flex min-w-0 flex-1 flex-col gap-1 type-aux text-text-soft">
        {rotulo}
        <Input
          maxLength={120}
          value={nome}
          disabled={desabilitado}
          onChange={(event) => {
            setNome(event.target.value);
            setRecusa(null);
          }}
          className="w-full min-w-0"
        />
      </label>
      <Button type="submit" disabled={desabilitado || !nome.trim()} title={dica}>
        Adicionar
      </Button>
      {recusa ? <InlineError message={recusa} className="basis-full" /> : null}
    </form>
  );
}

interface AcoesDaLinha {
  desabilitado: boolean;
  onRename: (nome: string) => Promise<boolean>;
  onToggle: () => void;
  onRemove: () => void;
}

function Renomear({
  atual,
  desabilitado,
  onRename,
  onClose,
}: {
  atual: string;
  desabilitado: boolean;
  onRename: AcoesDaLinha["onRename"];
  onClose: () => void;
}) {
  const [nome, setNome] = useState(atual);
  async function salvar(event: FormEvent) {
    event.preventDefault();
    const novo = nome.trim();
    if (!novo) return;
    if (novo === atual || (await onRename(novo))) onClose();
  }
  return (
    <form className="flex min-w-0 flex-1 flex-wrap gap-2" onSubmit={(event) => void salvar(event)}>
      <Input
        autoFocus
        aria-label={`Novo nome de ${atual}`}
        maxLength={120}
        value={nome}
        onChange={(event) => setNome(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && onClose()}
        className="min-w-0 flex-1"
      />
      <Button type="submit" disabled={desabilitado || !nome.trim()}>
        Salvar
      </Button>
      <Button variant="secondary" onClick={onClose}>
        Cancelar
      </Button>
    </form>
  );
}

function Acoes({
  item,
  desabilitado,
  onStartRename,
  onToggle,
  onRemove,
}: Omit<AcoesDaLinha, "onRename"> & { item: SubverticalDto; onStartRename: () => void }) {
  const cor = item.isActive ? "bg-success-bg text-success" : "bg-inactive-bg text-inactive";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={`rounded-full px-2.5 py-0.5 type-caption font-semibold ${cor}`}>
        {item.isActive ? "Ativa" : "Desativada"}
      </span>
      <Button variant="secondary" disabled={desabilitado} onClick={onStartRename}>
        Renomear
      </Button>
      <Button variant="secondary" disabled={desabilitado} onClick={onToggle}>
        {item.isActive ? "Desativar" : "Reativar"}
      </Button>
      <Button
        variant="danger"
        aria-label={`Excluir ${item.name}`}
        title={item.used ? "Já foi usada: desative em vez de excluir" : "Excluir"}
        disabled={desabilitado || item.used}
        onClick={onRemove}
      >
        ×
      </Button>
    </div>
  );
}

function Linha({
  item,
  resumo,
  selecionado,
  primeiro,
  ultimo,
  onSelect,
  onMove,
  ...acoes
}: AcoesDaLinha & {
  item: SubverticalDto;
  resumo: string;
  selecionado?: boolean;
  primeiro: boolean;
  ultimo: boolean;
  /** Só a vertical: escolher mostra as subverticais dela. */
  onSelect?: () => void;
  onMove: (passo: -1 | 1) => void;
}) {
  const [renomeando, setRenomeando] = useState(false);
  const texto = (
    <>
      <span className="block break-words text-xs font-semibold text-text">{item.name}</span>
      <span className="block type-caption text-text-muted">{resumo}</span>
    </>
  );
  return (
    <li
      className={`flex flex-wrap items-center gap-2 border-t border-border px-2 py-2 ${selecionado ? "bg-mist" : ""}`}
    >
      <div className="flex gap-2">
        <Button
          variant="secondary"
          aria-label={`Subir ${item.name}`}
          disabled={acoes.desabilitado || primeiro}
          onClick={() => onMove(-1)}
        >
          ↑
        </Button>
        <Button
          variant="secondary"
          aria-label={`Descer ${item.name}`}
          disabled={acoes.desabilitado || ultimo}
          onClick={() => onMove(1)}
        >
          ↓
        </Button>
      </div>
      {renomeando ? (
        <Renomear
          atual={item.name}
          desabilitado={acoes.desabilitado}
          onRename={acoes.onRename}
          onClose={() => setRenomeando(false)}
        />
      ) : (
        <>
          {onSelect ? (
            <button
              type="button"
              aria-pressed={selecionado}
              onClick={onSelect}
              className="min-w-0 flex-1 basis-full rounded text-left sm:basis-32 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              {texto}
            </button>
          ) : (
            <div className="min-w-0 flex-1 basis-full sm:basis-32">{texto}</div>
          )}
          <Acoes item={item} {...acoes} onStartRename={() => setRenomeando(true)} />
        </>
      )}
    </li>
  );
}

const oportunidades = (n: number) => `${n} ${n === 1 ? "oportunidade" : "oportunidades"}`;

function resumoDoItem(item: SubverticalDto | VerticalDto, n: number): string {
  const usadas = item.used || n > 0 ? oportunidades(n) : "nunca usada";
  if (!("subverticals" in item)) return usadas;
  const subs = item.subverticals.length;
  return `${usadas} · ${subs} ${subs === 1 ? "subvertical" : "subverticais"}`;
}

function TextoAntigo({
  texto,
  verticals,
  desabilitado,
  onLink,
}: {
  texto: UnlinkedVerticalTextDto;
  verticals: VerticalDto[];
  desabilitado: boolean;
  onLink: (verticalId: string) => void;
}) {
  const ativas = verticals.filter((v) => v.isActive);
  const igual = ativas.find((v) => chaveDoNome(v.name) === chaveDoNome(texto.text));
  const [escolha, setEscolha] = useState<string | null>(null);
  const valor = escolha ?? igual?.id ?? "";
  return (
    <li className="grid grid-cols-1 items-center gap-2 border-t border-border py-2 sm:grid-cols-[1fr_auto_minmax(12rem,1fr)_auto]">
      <span className="break-words text-xs font-semibold text-text">
        {texto.text}{" "}
        {igual ? (
          <span className="whitespace-nowrap rounded-full bg-success-bg px-2 py-0.5 type-caption text-success">
            nome igual
          </span>
        ) : null}
      </span>
      <span className="type-aux text-text-soft sm:pr-6">{oportunidades(texto.count)}</span>
      <select
        aria-label={`Vertical para o texto ${texto.text}`}
        value={valor}
        disabled={desabilitado}
        onChange={(event) => setEscolha(event.target.value)}
        className="h-[34px] w-full min-w-0 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
      >
        <option value="">Escolha, se for o caso</option>
        {ativas.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
      <Button
        variant="secondary"
        className="justify-center"
        disabled={desabilitado || !valor}
        onClick={() => onLink(valor)}
      >
        Ligar
      </Button>
    </li>
  );
}

interface Escrita {
  desabilitado: boolean;
  dica?: string;
  /** Uma escrita por vez, recusa do servidor na tela e releitura no fim. */
  gravar: (fn: () => Promise<unknown>, recusa?: (mensagem: string) => void) => Promise<boolean>;
  excluir: (alvo: Alvo) => void;
}

/** Só regrava quem mudou de posição (cada gravação vai para a trilha e para o CMPCP). */
async function reordenar(
  itens: SubverticalDto[],
  indice: number,
  passo: -1 | 1,
  verticalId?: string,
) {
  const ordem = [...itens];
  const [item] = ordem.splice(indice, 1);
  ordem.splice(indice + passo, 0, item!);
  for (const [posicao, atual] of ordem.entries()) {
    if (atual.sortOrder === posicao) continue;
    const mudanca: VerticalChanges = { sortOrder: posicao };
    if (verticalId) await updateVertical(mudanca, verticalId, atual.id);
    else await updateVertical(mudanca, atual.id);
  }
}

function Lista({
  itens,
  mae,
  uso,
  escrita,
  selecionadaId,
  onSelect,
}: {
  itens: SubverticalDto[];
  /** Presente quando a lista é de subverticais. */
  mae?: VerticalDto;
  uso: Record<string, number>;
  escrita: Escrita;
  selecionadaId?: string;
  onSelect?: (id: string) => void;
}) {
  const { pedir, dialogo } = useConfirmacao();
  return (
    <ul>
      {itens.map((item, indice) => {
        const ids: [string, string?] = mae ? [mae.id, item.id] : [item.id];
        return (
          <Linha
            key={item.id}
            item={item}
            resumo={resumoDoItem(item, uso[item.id] ?? 0)}
            selecionado={item.id === selecionadaId}
            primeiro={indice === 0}
            ultimo={indice === itens.length - 1}
            desabilitado={escrita.desabilitado}
            onSelect={onSelect ? () => onSelect(item.id) : undefined}
            onMove={(passo) => void escrita.gravar(() => reordenar(itens, indice, passo, mae?.id))}
            onRename={(name) => escrita.gravar(() => updateVertical({ name }, ...ids))}
            onToggle={() =>
              pedir({
                titulo: `${item.isActive ? "Desativar" : "Reativar"} "${item.name}"`,
                texto: item.isActive
                  ? "Deixa de ser oferecida em novas oportunidades. As que já usam continuam com ela."
                  : "Volta a ser oferecida nas oportunidades.",
                rotulo: item.isActive ? "Desativar" : "Reativar",
                acao: () =>
                  escrita.gravar(() => updateVertical({ isActive: !item.isActive }, ...ids)),
              })
            }
            onRemove={() =>
              escrita.excluir({ verticalId: ids[0], subverticalId: ids[1], nome: item.name })
            }
          />
        );
      })}
      {dialogo}
    </ul>
  );
}

interface Dados {
  verticals: VerticalDto[];
  uso: Record<string, number>;
  textos: UnlinkedVerticalTextDto[];
}

async function carregar(): Promise<Dados> {
  const [verticals, uso, textos] = await Promise.all([
    listVerticals(),
    getVerticalUsage(),
    listUnlinkedVerticalTexts(),
  ]);
  return { verticals, uso, textos };
}

function Cadastro({ dados, escrita }: { dados: Dados; escrita: Escrita }) {
  const criar = useChaveDeCriacao();
  const { verticals, uso, textos } = dados;
  const [selecionadaId, setSelecionadaId] = useState<string | null>(null);
  const selecionada = verticals.find((v) => v.id === selecionadaId) ?? verticals[0];
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Cartao titulo="Verticais">
          <NovoItem
            rotulo="Nova vertical"
            desabilitado={escrita.desabilitado}
            dica={escrita.dica}
            onAdd={(nome, recusa) =>
              escrita.gravar(() => criar((chave) => createVertical(nome, undefined, chave)), recusa)
            }
          />
          {verticals.length === 0 ? (
            <p className="type-aux text-text-muted">
              Nenhuma vertical cadastrada. Sem ao menos uma ativa, nada é enviado ao CMPCP.
            </p>
          ) : (
            <Lista
              itens={verticals}
              uso={uso}
              escrita={escrita}
              selecionadaId={selecionada?.id}
              onSelect={setSelecionadaId}
            />
          )}
        </Cartao>
        {selecionada ? (
          <Cartao titulo={`Subverticais de ${selecionada.name}`}>
            <NovoItem
              key={selecionada.id}
              rotulo="Nova subvertical"
              desabilitado={escrita.desabilitado}
              dica={escrita.dica}
              onAdd={(nome, recusa) =>
                escrita.gravar(
                  () => criar((chave) => createVertical(nome, selecionada.id, chave)),
                  recusa,
                )
              }
            />
            {selecionada.subverticals.length === 0 ? (
              <p className="type-aux text-text-muted">Nenhuma subvertical nesta vertical.</p>
            ) : (
              <Lista
                itens={selecionada.subverticals}
                mae={selecionada}
                uso={uso}
                escrita={escrita}
              />
            )}
          </Cartao>
        ) : null}
      </div>
      <Cartao
        titulo="Textos antigos sem ligação"
        descricao="Escritos em oportunidades antes do cadastro. Nome igual já vem selecionado; o resto fica “Sem vertical” até alguém escolher."
      >
        {textos.length === 0 ? (
          <p className="type-aux text-text-muted">Nenhum texto antigo sem ligação.</p>
        ) : (
          <ul>
            {textos.map((texto) => (
              <TextoAntigo
                key={texto.text}
                texto={texto}
                verticals={verticals}
                desabilitado={escrita.desabilitado}
                onLink={(verticalId) =>
                  void escrita.gravar(() => linkVerticalText(texto.text, verticalId))
                }
              />
            ))}
          </ul>
        )}
      </Cartao>
    </>
  );
}

/**
 * 0174 — cadastro de verticais e subverticais. A rota é só do administrador (`GuardaAdmin`,
 * `verticais: ORG_ADMIN`) e o servidor repete a guarda em cada escrita.
 */
export function AdminVerticalsPage() {
  const licenca = useEscritaBloqueada();
  const { data, error, refetch } = useAsyncData(carregar, []);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aExcluir, setAExcluir] = useState<Alvo | null>(null);

  async function gravar(
    fn: () => Promise<unknown>,
    recusa?: (mensagem: string) => void,
  ): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    try {
      await fn();
      return true;
    } catch (err) {
      const texto = err instanceof ApiError ? err.message : "Não foi possível salvar.";
      (recusa ?? setErro)(texto.charAt(0).toUpperCase() + texto.slice(1));
      return false;
    } finally {
      setOcupado(false);
      refetch();
    }
  }

  const escrita: Escrita = {
    desabilitado: ocupado || licenca.desabilitado,
    dica: licenca.dica,
    gravar,
    excluir: setAExcluir,
  };

  function confirmarExclusao() {
    if (!aExcluir) return;
    const { verticalId, subverticalId } = aExcluir;
    setAExcluir(null);
    void gravar(() => removeVertical(verticalId, subverticalId));
  }

  return (
    <AdminLayout
      active="verticais"
      title="Verticais e subverticais"
      publishTitle
      description="Lista usada nos campos Vertical e Subvertical da oportunidade."
    >
      {erro ? <InlineError message={erro} variant="banner" /> : null}
      {data ? (
        <Cadastro dados={data} escrita={escrita} />
      ) : error ? (
        <div className="flex flex-col items-start gap-2">
          <InlineError variant="banner" message={mensagemDeCarregamento(error, "as verticais")} />
          <Button variant="secondary" onClick={refetch}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        <SkeletonStack />
      )}
      <Dialog
        title="Confirmar exclusão"
        open={aExcluir !== null}
        onOpenChange={(open) => !open && setAExcluir(null)}
      >
        <p className="type-aux text-text-soft">Excluir "{aExcluir?.nome}"? Ela nunca foi usada.</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setAExcluir(null)}>
            Cancelar
          </Button>
          <Button variant="danger" onClick={confirmarExclusao}>
            Excluir
          </Button>
        </div>
      </Dialog>
    </AdminLayout>
  );
}
