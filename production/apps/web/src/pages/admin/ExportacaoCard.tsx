import { useCallback, useEffect, useState } from "react";
import { Button, SectionCard } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { formatDecimalBR } from "../../shared/number.js";
import { useConfirmacao } from "../../shared/useConfirmacao.js";
import {
  baixarExportacao,
  cancelarExportacao,
  pedirExportacao,
  ultimaExportacao,
  type ExportacaoDto,
} from "../../api/privacy.js";

const INTERVALO_MS = 3_000;

function mensagem(erro: unknown, padrao: string): string {
  return erro instanceof ApiError ? erro.message : padrao;
}

function tamanho(bytes: number | null): string {
  if (bytes === null) return "";
  return bytes < 1_048_576
    ? `${formatDecimalBR(bytes / 1024, 0)} KB`
    : `${formatDecimalBR(bytes / 1_048_576, 1)} MB`;
}

function descrever(e: ExportacaoDto): string {
  const quem = e.pedidoPor ? ` por ${e.pedidoPor}` : "";
  const pedido = `Pedida${quem} em ${formatEventTimestamp(e.pedidoEm)}.`;
  switch (e.status) {
    case "preparando":
      return `Preparando o arquivo. ${pedido} Pode sair desta tela: avisamos no sino quando ficar pronto.`;
    case "pronto": {
      const ate = e.disponivelAte ? ` até ${formatEventTimestamp(e.disponivelAte)}` : "";
      return `Arquivo pronto (${e.registros ?? 0} registros, ${tamanho(e.tamanhoBytes)}), disponível${ate}. ${pedido}`;
    }
    case "falhou":
      return `A exportação não terminou. ${pedido} Peça de novo.`;
    case "cancelado":
      return `Exportação cancelada. ${pedido}`;
    default:
      return `O arquivo anterior não está mais disponível. ${pedido}`;
  }
}

/** Exportação dos dados da organização: pedir, acompanhar, cancelar e baixar. */
export function ExportacaoCard() {
  const [atual, setAtual] = useState<ExportacaoDto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { pedir, dialogo } = useConfirmacao();

  const consultar = useCallback(async () => {
    try {
      setAtual((await ultimaExportacao()).exportacao);
    } catch (e) {
      setErro(mensagem(e, "Não foi possível consultar a exportação."));
    }
  }, []);

  useEffect(() => {
    let vivo = true;
    ultimaExportacao()
      .then((r) => {
        if (vivo) setAtual(r.exportacao);
      })
      .catch((e: unknown) => {
        if (vivo) setErro(mensagem(e, "Não foi possível consultar a exportação."));
      });
    return () => {
      vivo = false;
    };
  }, []);

  const preparando = atual?.status === "preparando";
  useEffect(() => {
    if (!preparando) return;
    const timer = setInterval(() => void consultar(), INTERVALO_MS);
    return () => clearInterval(timer);
  }, [preparando, consultar]);

  async function executar(acao: () => Promise<void>, padrao: string) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (e) {
      setErro(mensagem(e, padrao));
      await consultar();
    } finally {
      setOcupado(false);
    }
  }

  async function baixar(id: string) {
    const { blob, fileName } = await baixarExportacao(id);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <SectionCard bodyClassName="flex flex-col gap-3">
      <p className="max-w-2xl font-sans type-aux text-text-soft">
        Gera um arquivo com todos os dados desta organização, inclusive dados pessoais de usuários,
        contatos e leads (nomes, e-mails, telefones e mensagens). Ele traz a contagem de registros e
        um código para conferir que não foi alterado. Senhas e chaves de acesso ficam de fora.
        Pedido, término e download ficam registrados na trilha.
      </p>
      {atual ? (
        <p className="max-w-2xl font-sans type-aux text-text" data-testid="situacao-da-exportacao">
          {descrever(atual)}
        </p>
      ) : null}
      {erro ? <InlineError message={erro} /> : null}
      <div className="flex flex-wrap gap-2">
        {atual?.status === "pronto" ? (
          <Button
            type="button"
            disabled={ocupado}
            onClick={() =>
              void executar(() => baixar(atual.id), "Não foi possível baixar o arquivo.")
            }
          >
            Baixar arquivo
          </Button>
        ) : null}
        {preparando ? (
          <Button
            type="button"
            variant="secondary"
            disabled={ocupado}
            onClick={() =>
              void executar(async () => {
                setAtual((await cancelarExportacao(atual.id)).exportacao);
              }, "Não foi possível cancelar.")
            }
          >
            Cancelar exportação
          </Button>
        ) : (
          <Button
            type="button"
            variant={atual?.status === "pronto" ? "secondary" : "primary"}
            disabled={ocupado}
            onClick={() =>
              pedir({
                titulo: "Exportar dados da organização",
                texto:
                  "O arquivo leva dados pessoais de usuários, contatos e leads, com mensagens. Fora do sistema, ele fica sob a sua guarda. O pedido é registrado na trilha.",
                rotulo: "Preparar arquivo",
                acao: () =>
                  executar(async () => {
                    setAtual((await pedirExportacao()).exportacao);
                  }, "Não foi possível pedir a exportação."),
              })
            }
          >
            Exportar dados da organização
          </Button>
        )}
      </div>
      {dialogo}
    </SectionCard>
  );
}
