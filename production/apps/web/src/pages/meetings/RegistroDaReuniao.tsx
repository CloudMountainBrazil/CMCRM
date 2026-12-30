import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../api/client.js";
import { downloadDocument } from "../../api/documents.js";
import {
  analyzeMeeting,
  confirmMeetingActions,
  getMeetingRecord,
  saveMeetingRecord,
  uploadMeetingFile,
  type MeetingFileDto,
  type MeetingRecordDto,
  type MeetingSituation,
  type MeetingSuggestionDto,
} from "../../api/meeting-record.js";
import { useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { BotaoArquivo } from "../../shared/BotaoArquivo.js";
import { Selecao } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { useOwnerUsers } from "../../shared/useOwnerUsers.js";
import { dateOnlyToIsoBusinessNoon } from "../tasks/format.js";
import {
  AcoesDaReuniao,
  CAMPO,
  ROTULO,
  SEM_RESPONSAVEL,
  escolhaInicial,
} from "./AcoesDaReuniao.js";
import { SITUACAO } from "./format.js";
import { guardarRascunho, rascunhoDa, type Escolha } from "./rascunho.js";
import { Badge, Button, SectionCard, SkeletonStack, type BadgeVariant } from "./ui.js";

const erroDe = (e: unknown, padrao: string) => (e instanceof ApiError ? e.message : padrao);

const LEITURA: Record<string, [BadgeVariant, string]> = {
  processado: ["success", "Lido"],
  processando: ["warning", "Verificando e lendo"],
  infectado: ["danger", "Bloqueado pelo antivírus"],
  falha: ["danger", "Não lido"],
};

function Arquivos({ files }: { files: MeetingFileDto[] }) {
  const [falha, setFalha] = useState<{ id: string; texto: string } | null>(null);
  const baixar = (id: string) =>
    void downloadDocument(id).then(
      () => setFalha(null),
      (e: unknown) => setFalha({ id, texto: erroDe(e, "Falha ao baixar.") }),
    );
  if (files.length === 0) {
    return <p className="font-sans type-aux text-text-muted">Nenhum arquivo anexado.</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-border">
      {files.map((f) => {
        const [tom, rotulo] = LEITURA[f.status] ?? LEITURA.falha!;
        return (
          <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <span className="min-w-0 break-all font-sans type-aux text-text">{f.fileName}</span>
            <Badge variant={tom}>{rotulo}</Badge>
            {/* Só o que o antivírus aprovou; a API confere de novo ao entregar. */}
            {f.scanVerdict === "clean" && f.status !== "infectado" ? (
              <Button variant="ghost" onClick={() => baixar(f.id)}>
                Baixar
              </Button>
            ) : null}
            {falha?.id === f.id ? (
              <span className="w-full">
                <InlineError message={falha.texto} />
              </span>
            ) : null}
            {f.note && f.status !== "infectado" ? (
              <span className="w-full font-sans text-xs text-text-muted">{f.note}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Registro salvo no servidor, com nova consulta enquanto um arquivo está sendo lido. */
function useRegistro(meetingId: string) {
  const [record, setRecord] = useState<MeetingRecordDto | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    getMeetingRecord(meetingId)
      .then((r) => vivo && setRecord(r))
      .catch((e) => vivo && setErro(erroDe(e, "Não foi possível abrir o registro da reunião.")));
    return () => {
      vivo = false;
    };
  }, [meetingId]);

  const lendo = record?.files.some((f) => f.status === "processando") ?? false;
  useEffect(() => {
    if (!lendo) return;
    const timer = setInterval(() => {
      getMeetingRecord(meetingId)
        .then(setRecord)
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(timer);
  }, [lendo, meetingId]);

  return { record, setRecord, erro, setErro };
}

/** R4-3-005: situação, resultado, ata, arquivos e ações na própria reunião. */
export function RegistroDaReuniao({
  meetingId,
  podeEditar,
  onSalvo,
}: {
  meetingId: string;
  podeEditar: boolean;
  onSalvo: () => void;
}) {
  const rascunho = rascunhoDa(meetingId);
  const { record, setRecord, erro, setErro } = useRegistro(meetingId);
  const [form, setForm] = useState(rascunho.registro);
  const [escolhas, setEscolhas] = useState(rascunho.escolhas);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const custo = useCustoDeIa(podeEditar ? "acoes-reuniao" : null);
  const { users } = useOwnerUsers(podeEditar);

  if (!record) {
    return erro ? <InlineError message={erro} /> : <SkeletonStack widths={["40%", "90%", "70%"]} />;
  }

  const salvo = {
    situation: record.situation,
    outcome: record.outcome,
    notesText: record.notesText,
  };
  const valor = form ?? salvo;
  const alterado = JSON.stringify(valor) !== JSON.stringify(salvo);
  const versao = record.updatedAt;

  function mudar(parte: Partial<typeof salvo>) {
    const novo = { ...valor, ...parte };
    guardarRascunho(meetingId, { registro: novo });
    setForm(novo);
    setAviso(null);
  }

  function escolher(s: MeetingSuggestionDto, parte: Partial<Escolha>) {
    const novo = { ...escolhas, [s.id]: { ...(escolhas[s.id] ?? escolhaInicial(s)), ...parte } };
    guardarRascunho(meetingId, { escolhas: novo });
    setEscolhas(novo);
  }

  async function executar(
    acao: string,
    fazer: () => Promise<MeetingRecordDto>,
    falha: string,
    depois?: () => void,
  ) {
    setOcupado(acao);
    setErro(null);
    setAviso(null);
    try {
      setRecord(await fazer());
      depois?.();
    } catch (e) {
      setErro(erroDe(e, falha));
    } finally {
      setOcupado(null);
    }
  }

  const salvar = () =>
    executar(
      "salvar",
      () => saveMeetingRecord(meetingId, { ...valor, expectedUpdatedAt: versao }),
      "Não foi possível salvar.",
      () => {
        guardarRascunho(meetingId, { registro: null });
        setForm(null);
        setAviso("Registro salvo.");
        onSalvo();
      },
    );

  const enviarArquivo = () => {
    const file = arquivoRef.current?.files?.[0];
    if (!file) return;
    void executar(
      "arquivo",
      () => uploadMeetingFile(meetingId, file),
      "Não foi possível anexar o arquivo.",
    ).finally(() => {
      if (arquivoRef.current) arquivoRef.current.value = "";
    });
  };

  const criar = (marcadas: MeetingSuggestionDto[]) =>
    void executar(
      "criar",
      () =>
        confirmMeetingActions(
          meetingId,
          marcadas.map((s) => {
            const e = escolhas[s.id]!;
            return {
              suggestionId: s.id,
              title: e.titulo.trim() || s.titulo,
              assigneeUserId: e.responsavel === SEM_RESPONSAVEL ? undefined : e.responsavel,
              dueAt: dateOnlyToIsoBusinessNoon(e.prazo),
            };
          }),
        ),
      "Não foi possível criar as tarefas.",
      () => {
        guardarRascunho(meetingId, { escolhas: {} });
        setEscolhas({});
      },
    );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SectionCard title="Registro da reunião">
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-[12rem_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="situacao" className={ROTULO}>
                Situação
              </label>
              <div className="formulario">
                <Selecao
                  id="situacao"
                  value={valor.situation}
                  disabled={!podeEditar}
                  onValueChange={(v) => mudar({ situation: v as MeetingSituation })}
                  options={Object.entries(SITUACAO).map(([value, label]) => ({ value, label }))}
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="resultado" className={ROTULO}>
                Resultado
              </label>
              <textarea
                id="resultado"
                rows={2}
                maxLength={5000}
                disabled={!podeEditar}
                value={valor.outcome}
                onChange={(e) => mudar({ outcome: e.target.value })}
                className={CAMPO}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="ata" className={ROTULO}>
              Texto ou ata
            </label>
            <textarea
              id="ata"
              rows={9}
              disabled={!podeEditar}
              value={valor.notesText}
              onChange={(e) => mudar({ notesText: e.target.value })}
              className={CAMPO}
            />
          </div>
          {podeEditar ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={!alterado || ocupado !== null} onClick={() => void salvar()}>
                {ocupado === "salvar" ? "Salvando…" : "Salvar sem IA"}
              </Button>
              <span role="status" className="font-sans type-aux text-text-muted">
                {alterado ? "Há alterações não salvas." : aviso}
              </span>
            </div>
          ) : null}
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <span className={ROTULO}>Arquivos da reunião</span>
            <Arquivos files={record.files} />
            {podeEditar ? (
              <BotaoArquivo
                inputRef={arquivoRef}
                aria-label="Ata ou arquivo da reunião"
                accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.md,.png,.jpg,.jpeg,.webp"
                disabled={ocupado !== null}
                onChange={enviarArquivo}
              />
            ) : null}
          </div>
        </div>
      </SectionCard>

      {erro ? <InlineError message={erro} /> : null}

      <AcoesDaReuniao
        record={record}
        escolhas={escolhas}
        usuarios={users}
        podeEditar={podeEditar}
        alterado={alterado}
        custo={custo}
        ocupado={ocupado}
        onEscolher={escolher}
        onAnalisar={() =>
          void executar("analisar", () => analyzeMeeting(meetingId), "Não foi possível analisar.")
        }
        onCriar={criar}
      />
    </div>
  );
}
