import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Button, Dialog, Field, Input, Select } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { listPeople, type PersonListItemDto } from "../../api/people.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { createDataSubjectRequest } from "../../api/privacy.js";
import { Acoes } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

const O_QUE_FAZ = {
  esquecimento:
    "Elimina as conversas e tira nome, contatos e dados pessoais do cadastro. Não tem volta e pede nova confirmação. A trilha e os negócios ficam, sem identificar a pessoa.",
  acesso:
    "Reúne o que o sistema guarda sobre a pessoa num arquivo legível, que você confere e entrega. Prazo de 15 dias.",
  portabilidade:
    "Reúne os dados da pessoa num arquivo para levar a outro fornecedor. Você confere e entrega. Prazo de 15 dias.",
};

/**
 * Fase 1 do doc 14 — registrar o pedido do titular (art. 18 da LGPD) pela interface. Sem esta
 * tela o endpoint existiria e ninguém conseguiria usá-lo, que é exatamente o tipo de meia
 * entrega que o §1.2 princípio 5 do plano proíbe.
 *
 * O pedido é só REGISTRADO aqui — a execução (irreversível) é um segundo clique explícito na
 * lista, para que registrar e apagar nunca sejam o mesmo gesto.
 */
export function RegisterDataSubjectRequestDialog({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const criar = useChaveDeCriacao(open);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PersonListItemDto[]>([]);
  const [selectedPersonId, setSelectedPersonId] = useState("");
  const [titular, setTitular] = useState<"pessoa" | "usuario">("pessoa");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [todos, setTodos] = useState<UserDto[]>([]);
  const [kind, setKind] = useState<"acesso" | "esquecimento" | "portabilidade" | "">("");
  const [notes, setNotes] = useState("");
  const [usuarios, setUsuarios] = useState<UserDto[]>([]);
  const [responsavel, setResponsavel] = useState("");
  const [searching, setSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    listUsers({ assignable: true })
      .then(setUsuarios)
      .catch((err) => setError(mensagemDeCarregamento(err, "os usuários")));
    // Titular pode ser quem já saiu da empresa: a lista aqui é a completa.
    listUsers({ includeInactive: true })
      .then(setTodos)
      .catch((err) => setError(mensagemDeCarregamento(err, "os usuários")));
  }, [open]);

  const deUsuario = titular === "usuario";
  const subjectId = deUsuario ? selectedUserId : selectedPersonId;
  const semEsquecimento = deUsuario && kind === "esquecimento";

  async function handleSearch() {
    setSearching(true);
    setError(null);
    try {
      // Arquivada continua sendo titular: só esta busca a traz, e marcada.
      const found = await listPeople(query.trim() || undefined, undefined, true);
      setResults(found);
      setSelectedPersonId(found[0]?.id ?? "");
      if (found.length === 0) setError("Nenhuma pessoa encontrada com esse termo.");
    } catch (err) {
      setError(mensagemDeCarregamento(err, "o pedido"));
    } finally {
      setSearching(false);
    }
  }

  async function handleSubmit() {
    if (!kind) return;
    setSubmitting(true);
    setError(null);
    try {
      await criar((chave) =>
        createDataSubjectRequest(
          {
            kind,
            subjectType: titular,
            subjectId,
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            ...(responsavel ? { responsibleUserId: responsavel } : {}),
          },
          chave,
        ),
      );
      setOpen(false);
      setQuery("");
      setResults([]);
      setSelectedPersonId("");
      setSelectedUserId("");
      setTitular("pessoa");
      setNotes("");
      setResponsavel("");
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível registrar o pedido.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Registrar pedido de titular
        </Button>
      }
      title="Registrar pedido de titular"
      description="Registra o pedido com data, autor e titular. Nada muda nos dados agora; o atendimento é feito depois, na lista."
      tamanho="longo"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <div className="formulario-grade">
        <Field label="Tipo de pedido" htmlFor="dsr-kind" largura="curto">
          <Select
            id="dsr-kind"
            value={kind}
            placeholder="Escolha o tipo"
            onValueChange={(value) => setKind(value as typeof kind)}
            options={[
              { value: "esquecimento", label: "Esquecimento (anonimizar)" },
              { value: "acesso", label: "Acesso aos dados" },
              { value: "portabilidade", label: "Portabilidade" },
            ]}
          />
        </Field>
        <Field label="Quem é o titular" htmlFor="dsr-titular" largura="curto">
          <Select
            id="dsr-titular"
            value={titular}
            onValueChange={(value) => setTitular(value as typeof titular)}
            options={[
              { value: "pessoa", label: "Contato (pessoa)" },
              { value: "usuario", label: "Usuário da empresa" },
            ]}
          />
        </Field>
        {deUsuario ? (
          <Field label="Usuário" htmlFor="dsr-user" largura="metade">
            <Select
              id="dsr-user"
              value={selectedUserId}
              placeholder="Escolha o usuário"
              onValueChange={setSelectedUserId}
              options={todos.map((u) => ({ value: u.id, label: `${u.name} (${u.email})` }))}
            />
          </Field>
        ) : (
          <>
            <Field
              label="Buscar pessoa"
              htmlFor="dsr-query"
              largura={results.length > 0 ? "curto" : "tres"}
              help="Nome ou parte do nome do titular."
            >
              <div className="flex gap-2">
                <Input
                  id="dsr-query"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={searching}
                  onClick={handleSearch}
                >
                  {searching ? "Buscando…" : "Buscar"}
                </Button>
              </div>
            </Field>
            {results.length > 0 ? (
              <Field label="Titular" htmlFor="dsr-person" largura="metade">
                <Select
                  id="dsr-person"
                  value={selectedPersonId}
                  onValueChange={setSelectedPersonId}
                  options={results.map((person) => ({
                    value: person.id,
                    label: person.archivedAt ? `${person.name} (arquivada)` : person.name,
                  }))}
                />
              </Field>
            ) : null}
          </>
        )}
        {kind ? (
          <p className="col-span-full type-aux text-text-soft">
            {semEsquecimento
              ? "A eliminação de um usuário é feita na tela de Usuários. Aqui, escolha acesso ou portabilidade."
              : O_QUE_FAZ[kind]}
          </p>
        ) : null}
        <Field label="Responsável (opcional)" htmlFor="dsr-responsavel" largura="metade">
          <Select
            id="dsr-responsavel"
            value={responsavel}
            placeholder="Escolha quem atende"
            onValueChange={setResponsavel}
            options={usuarios.map((u) => ({ value: u.id, label: u.name }))}
          />
        </Field>
        <Field label="Observações (opcional)" htmlFor="dsr-notes" largura="inteiro">
          <Input id="dsr-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Acoes
          rotulo="Registrar pedido"
          rotuloEnviando="Registrando…"
          enviando={submitting}
          desabilitado={!subjectId || !kind || semEsquecimento}
          onConfirmar={handleSubmit}
        />
      </div>
    </Dialog>
  );
}
