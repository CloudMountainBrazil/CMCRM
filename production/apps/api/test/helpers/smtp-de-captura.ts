import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { getCACertificates, setDefaultCACertificates, TLSSocket } from "node:tls";

/** Certificado descartável de 127.0.0.1, aceito só pelo processo do teste. A verificação fica ligada. */
export function certificadoDeTeste(): { key: string; cert: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "smtp-tls-"));
  try {
    const key = path.join(dir, "k.pem");
    const cert = path.join(dir, "c.pem");
    execFileSync(
      "/usr/bin/openssl",
      [
        ...[
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=localhost",
        ],
        ...["-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );
    const par = { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
    setDefaultCACertificates([...getCACertificates("default"), par.cert]);
    return par;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface Capturado {
  para: string[];
  corpo: string;
}

/**
 * SMTP de captura em processo (protocolo real com STARTTLS, nada sai da máquina). Aceita qualquer
 * credencial. `semProtecao` imita o servidor que não oferece STARTTLS.
 * Os specs trocam `resolvePublicHost` para poder apontar o produto para 127.0.0.1.
 */
export class SmtpDeCaptura {
  readonly mensagens: Capturado[] = [];
  atrasoDoDataMs = 0;
  porta = 0;
  semProtecao = false;
  /** Comandos recebidos em claro: a senha nunca pode aparecer aqui. */
  readonly emClaro: string[] = [];
  private servidor?: Server;
  private par?: { key: string; cert: string };

  async ligar(): Promise<void> {
    this.par = certificadoDeTeste();
    this.servidor = createServer((socket) => this.atender(socket, false));
    await new Promise<void>((pronto) => this.servidor!.listen(0, "127.0.0.1", pronto));
    this.porta = (this.servidor.address() as { port: number }).port;
  }

  async desligar(): Promise<void> {
    await new Promise<void>((pronto) => this.servidor?.close(() => pronto()));
  }

  private atender(socket: Socket, cifrado: boolean): void {
    let resto = "";
    let dados: string | null = null;
    let para: string[] = [];
    const diga = (linha: string) => socket.write(`${linha}\r\n`);
    socket.on("error", () => undefined);
    if (!cifrado) diga("220 captura");
    const receber = (pedaco: Buffer) => {
      resto += pedaco.toString("utf8");
      let fim = resto.indexOf("\r\n");
      while (fim >= 0) {
        const linha = resto.slice(0, fim);
        resto = resto.slice(fim + 2);
        fim = resto.indexOf("\r\n");
        if (dados !== null) {
          if (linha !== ".") {
            dados += `${linha}\n`;
            continue;
          }
          this.mensagens.push({ para, corpo: decodificar(dados) });
          dados = null;
          para = [];
          setTimeout(() => diga("250 ok"), this.atrasoDoDataMs);
          continue;
        }
        const verbo = linha.slice(0, 4).toUpperCase();
        if (!cifrado) this.emClaro.push(verbo);
        if (verbo === "STAR" && !this.semProtecao) {
          diga("220 pode cifrar");
          socket.off("data", receber);
          this.atender(new TLSSocket(socket, { isServer: true, ...this.par! }), true);
          return;
        }
        if (verbo === "STAR") diga("502 sem STARTTLS");
        else if (verbo === "EHLO")
          diga(
            cifrado || this.semProtecao
              ? "250-captura\r\n250 AUTH PLAIN"
              : "250-captura\r\n250-STARTTLS\r\n250 AUTH PLAIN",
          );
        else if (verbo === "AUTH") diga("235 ok");
        else if (verbo === "RCPT") {
          para.push(linha.slice(linha.indexOf("<") + 1, linha.lastIndexOf(">")));
          diga("250 ok");
        } else if (verbo === "DATA") {
          dados = "";
          diga("354 pode mandar");
        } else if (verbo === "QUIT") {
          diga("221 tchau");
          socket.end();
        } else diga("250 ok");
      }
    };
    socket.on("data", receber);
  }
}

/** Desfaz o quoted-printable o bastante para ler o texto e o link. */
function decodificar(bruto: string): string {
  const bytes = bruto
    .replace(/=\n/g, "")
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(bytes, "latin1").toString("utf8");
}
