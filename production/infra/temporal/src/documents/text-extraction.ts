import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Leitura local de arquivo (PDF, Word, Excel, imagem e texto). O parse e o OCR rodam em
 * `reader.py`, num processo separado, sem rede e com teto de memória: nada sai da máquina e um
 * arquivo hostil não derruba o worker. O formato é decidido pelo conteúdo.
 *
 * Chamar somente depois do veredito limpo do antivírus.
 */
export interface ExtractedPage {
  page: number;
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface ExtractedDocument {
  fullText: string;
  pages: ExtractedPage[];
  numPages: number;
  /** Aviso para quem lê (leitura parcial, OCR, áreas ocultas). Nunca contém conteúdo do arquivo. */
  note: string | null;
}

const REFUSALS = {
  password: "Arquivo protegido por senha. Envie uma cópia sem senha.",
  unsafe: "Arquivo com macro, controle ativo ou estrutura não permitida. Envie uma cópia simples.",
  limit: "Arquivo acima dos limites de leitura (páginas, células, imagem ou compactação).",
  timeout: "A leitura passou do tempo permitido. Envie uma versão menor.",
  invalid: "Arquivo danificado ou incompatível. Envie uma cópia legível.",
  unsupported: "Não há leitor para este formato. O arquivo continua anexado, sem texto.",
  empty: "Nenhum texto reconhecido no arquivo.",
} as const;

const NOTES: Record<string, string> = {
  hidden: "Trechos ocultos não entram na leitura.",
  formula: "Fórmulas não são recalculadas: confira os resultados gravados na planilha.",
  partial: "Leitura parcial: confira no original o que ficou de fora.",
  blank: "Há páginas ou imagens sem texto reconhecido.",
  embedded: "Objetos incorporados não foram lidos.",
  low_confidence:
    "Leitura com baixa confiança: o texto pode estar errado. Confira no arquivo original antes de usar qualquer informação.",
};

/** Recusa definitiva: repetir a leitura do mesmo arquivo dá o mesmo resultado. */
export class DocumentRefused extends Error {
  constructor(readonly code: keyof typeof REFUSALS) {
    super(REFUSALS[code]);
    this.name = "DocumentRefused";
  }
}

const helper = fileURLToPath(new URL("./reader.py", import.meta.url));
const MAX_OUTPUT = 12 * 1024 * 1024;
const MAX_RUNNING = 2;
let running = 0;
const waiting: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (running < MAX_RUNNING) {
    running++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

function runReader(data: Buffer, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Sem shell, sem nome vindo do cliente e sem os segredos do ambiente do worker.
    const child = spawn("/usr/bin/python3", ["-I", "-B", helper], {
      env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C.UTF-8", OMP_THREAD_LIMIT: "1" },
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let failure: Error | undefined;
    function kill(error: Error): void {
      failure ??= error;
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
    const timer = setTimeout(() => kill(new DocumentRefused("timeout")), timeoutMs);
    child.once("error", () => {
      clearTimeout(timer);
      reject(new Error("Leitor local indisponível."));
    });
    child.stdout.on("data", (piece: Buffer) => {
      size += piece.length;
      if (size > MAX_OUTPUT) kill(new DocumentRefused("limit"));
      else chunks.push(piece);
    });
    child.stdin.on("error", () => undefined);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) reject(failure);
      // Morto pelo teto de CPU ou de memória do próprio leitor: é o arquivo, não o serviço.
      else if (signal) reject(new DocumentRefused("limit"));
      else if (code !== 0) reject(new Error("Leitor local indisponível."));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(data);
  });
}

type Answer = {
  error?: string;
  numPages: number;
  pages: Array<{ page: number; text: string; ocr: boolean }>;
  flags: string[];
};

export async function extractDocumentText(
  data: Buffer,
  { timeoutMs = 240_000 }: { timeoutMs?: number } = {},
): Promise<ExtractedDocument> {
  await acquire();
  let answer: Answer;
  try {
    answer = JSON.parse((await runReader(data, timeoutMs)).toString("utf8")) as Answer;
  } finally {
    release();
  }
  if (answer.error) {
    if (answer.error in REFUSALS) throw new DocumentRefused(answer.error as keyof typeof REFUSALS);
    throw new Error("Leitor local indisponível.");
  }

  const pages: ExtractedPage[] = [];
  let fullText = "";
  for (const part of answer.pages) {
    if (fullText) fullText += "\n\n";
    const startOffset = fullText.length;
    fullText += part.text;
    pages.push({ page: part.page, text: part.text, startOffset, endOffset: fullText.length });
  }
  if (!fullText) throw new DocumentRefused("empty");

  const notes = answer.flags.map((flag) => NOTES[flag]).filter(Boolean);
  const recognized = answer.pages.filter((part) => part.ocr).length;
  if (recognized) {
    notes.unshift(
      `Texto reconhecido em imagem (${recognized} ${recognized === 1 ? "página" : "páginas"}): confira valores, datas e CNPJ.`,
    );
  }
  return { fullText, pages, numPages: answer.numPages, note: notes.join(" ") || null };
}
