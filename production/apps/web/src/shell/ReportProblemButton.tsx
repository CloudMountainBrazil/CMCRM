import { useState, type FormEvent } from "react";
import { Button, Textarea } from "./ui.js";
import { InlineError } from "../shared/InlineError.js";
import { ApiError } from "../api/client.js";
import { reportProblem } from "../api/report-problem.js";
import { Acoes, Campo, FormDialog } from "../shared/Formulario.js";

/**
 * B4b — front do "Reportar problema" (consome `POST /report-problem`, B4a já pronto e provado).
 * Monta no lugar reservado por `JobsFooter` (`reportIssueSlot`, Tarefa B3): o rodapé só
 * posiciona o elemento recebido, sem saber o que é — ver `AppShellLayout`.
 *
 * O navegador NUNCA toca a chave da instalação no CMSaaS: este componente só fala com o
 * backend do próprio CMCRM (`reportProblem`, `api/report-problem.ts`), que é quem encaminha.
 */
export function ReportProblemButton() {
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationCode, setConfirmationCode] = useState<string | null>(null);
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setDescription("");
      setError(null);
      setConfirmationCode(null);
      setScreenshot(null);
      setCaptureError(null);
    }
  }

  async function handleCapture() {
    setCaptureError(null);
    setCapturing(true);
    try {
      setScreenshot(await captureScreenshot());
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : "não foi possível capturar a tela");
    } finally {
      setCapturing(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!description.trim()) {
      setError("descreva o problema antes de enviar");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await reportProblem({
        description,
        // Sem parâmetros nem âncora: ali vão busca, token e dado de pessoa.
        pageUrl: `${window.location.origin}${window.location.pathname}`,
        screenshot: screenshot ?? undefined,
      });
      setConfirmationCode(result.confirmationCode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "não foi possível enviar o relato");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          className="type-aux -my-1 py-1 text-text-muted underline-offset-2 hover:underline"
        >
          Reportar problema
        </button>
      }
      title="Reportar problema"
      description={
        confirmationCode
          ? undefined
          : "Conte o que aconteceu. O relato vai para o suporte, com o endereço da página, sem parâmetros."
      }
      open={open}
      onOpenChange={handleOpenChange}
    >
      {confirmationCode ? (
        // Defeito 2 (revisão a11y): o formulário vira confirmação sem aviso para quem usa
        // leitor de tela — `role="status"` anuncia a troca (mesmo padrão de `ShellNotices.tsx`,
        // só que aqui é sucesso pontual, não aviso persistente), e o foco vai para o próprio
        // bloco (`tabIndex={-1}` + `ref` que foca ao montar) porque o código de confirmação é
        // o dado que a pessoa precisa anotar — sem mover o foco, ele passa despercebido.
        <div
          role="status"
          tabIndex={-1}
          ref={(el) => el?.focus()}
          className="flex flex-col gap-3 outline-none"
        >
          <p className="type-aux text-text">Relato enviado. Guarde o código para acompanhar:</p>
          <p className="font-mono text-xs font-semibold text-text">{confirmationCode}</p>
          <Button type="button" onClick={() => handleOpenChange(false)}>
            Fechar
          </Button>
        </div>
      ) : (
        <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit}>
          <Campo label="O que aconteceu?" htmlFor="report-problem-description">
            <Textarea
              id="report-problem-description"
              rows={4}
              maxLength={5000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Campo>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={handleCapture} disabled={capturing}>
              {capturing
                ? "Capturando…"
                : screenshot
                  ? "Capturar de novo"
                  : "Anexar captura de tela"}
            </Button>
            {screenshot ? (
              <span className="type-aux text-text-muted">{screenshot.name}</span>
            ) : null}
          </div>
          <p className="type-aux text-text-muted">
            A imagem vai como está: antes de enviar, confira se ela não mostra dado que não deve
            sair.
          </p>
          {captureError ? <InlineError message={captureError} /> : null}
          {error ? <InlineError message={error} /> : null}
          <Acoes rotulo="Enviar relato" rotuloEnviando="Enviando…" enviando={submitting} />
        </form>
      )}
    </FormDialog>
  );
}

/**
 * Captura de tela SEM dependência nova — a fase pede "nenhuma dependência nova", e um pacote
 * como `html2canvas` seria exatamente isso. O caminho nativo é a Screen Capture API
 * (`getDisplayMedia`, já suportada por todo navegador moderno): a pessoa escolhe a aba/janela/
 * tela a compartilhar, um único quadro do vídeo é desenhado num `<canvas>` e convertido para
 * PNG — não existe forma nativa de pular esse diálogo de escolha do navegador. A captura para
 * a própria stream assim que o quadro sai, para não deixar compartilhamento de tela pendurado.
 */
async function captureScreenshot(): Promise<File> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("este navegador não suporta captura de tela");
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    await video.play();
    await new Promise<void>((resolve) => {
      if (video.videoWidth > 0) {
        resolve();
        return;
      }
      video.addEventListener("loadedmetadata", () => resolve(), { once: true });
    });

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("não foi possível desenhar a captura");
    ctx.drawImage(video, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("não foi possível gerar a imagem da captura");
    return new File([blob], "captura-de-tela.png", { type: "image/png" });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
