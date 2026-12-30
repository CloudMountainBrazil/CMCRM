import { createServer, type Server, type Socket } from "node:net";

export interface Capturado {
  para: string[];
  corpo: string;
}

/**
 * SMTP de captura em processo (protocolo real, nada sai da máquina). Aceita qualquer credencial.
 * Os specs trocam `resolvePublicHost` para poder apontar o produto para 127.0.0.1.
 */
export class SmtpDeCaptura {
  readonly mensagens: Capturado[] = [];
  atrasoDoDataMs = 0;
  porta = 0;
  private servidor?: Server;

  async ligar(): Promise<void> {
    this.servidor = createServer((socket) => this.atender(socket));
    await new Promise<void>((pronto) => this.servidor!.listen(0, "127.0.0.1", pronto));
    this.porta = (this.servidor.address() as { port: number }).port;
  }

  async desligar(): Promise<void> {
    await new Promise<void>((pronto) => this.servidor?.close(() => pronto()));
  }

  private atender(socket: Socket): void {
    let resto = "";
    let dados: string | null = null;
    let para: string[] = [];
    const diga = (linha: string) => socket.write(`${linha}\r\n`);
    socket.on("error", () => undefined);
    diga("220 captura");
    socket.on("data", (pedaco) => {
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
        if (verbo === "EHLO") diga("250-captura\r\n250 AUTH PLAIN");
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
    });
  }
}

/** Desfaz o quoted-printable o bastante para ler o texto e o link. */
function decodificar(bruto: string): string {
  const bytes = bruto
    .replace(/=\n/g, "")
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(bytes, "latin1").toString("utf8");
}
