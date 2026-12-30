import { connect } from "node:net";

export type ScanVerdict = "clean" | "infected" | "error";

export interface ScanResult {
  verdict: ScanVerdict;
  signature?: string;
  raw?: string;
}

const CHUNK_SIZE = 64 * 1024;
const RESPONSE_TIMEOUT_MS = 60_000;

/**
 * Scan REAL via `clamd`, protocolo INSTREAM por TCP — substitui, a partir de 23/09/2026, o
 * `docker cp` + `docker exec clamdscan` num container (`clamav-docker-scan.ts`, removido).
 *
 * Achado da instalação de 19/09/2026 (nunca processou um documento): aquele mecanismo exigia
 * dar ao worker o CLI do Docker E o socket `/var/run/docker.sock` do host — quem controla
 * aquele socket controla o host inteiro, privilégio alto demais para varrer um PDF. `clamd` já
 * escuta TCP por padrão (`TCPSocket 3310`, imagem oficial `clamav/clamav`, ver serviço
 * `clamav` em `infra/dedicated/docker-compose.install.yml`) — o worker fala com ele como
 * qualquer outro serviço de rede da instalação (mesmo padrão de `postgres`/`temporal`), sem
 * tocar no Docker do host nem precisar do CLI instalado no container do worker.
 */
export function scanWithClamav(host: string, port: number, data: Buffer): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const responseChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      settle(() =>
        reject(new Error(`clamd (${host}:${port}) não respondeu em ${RESPONSE_TIMEOUT_MS}ms`)),
      );
    }, RESPONSE_TIMEOUT_MS);

    function settle(fn: () => void): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn();
    }

    socket.on("error", (err) => settle(() => reject(err)));

    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
        const chunk = data.subarray(offset, offset + CHUNK_SIZE);
        const sizeHeader = Buffer.alloc(4);
        sizeHeader.writeUInt32BE(chunk.length, 0);
        socket.write(sizeHeader);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4)); // chunk de tamanho zero encerra o INSTREAM
    });

    socket.on("data", (buf) => responseChunks.push(buf));

    socket.on("end", () => {
      settle(() => {
        const raw = Buffer.concat(responseChunks).toString("utf8").replaceAll("\u0000", "").trim();
        // eslint-disable-next-line sonarjs/super-linear-regex -- resposta curta e fixa de um serviço de rede confiável (clamd), não entrada externa.
        const match = /:\s*(.+?)\s+FOUND$/.exec(raw);
        if (match) {
          resolve({ verdict: "infected", signature: match[1], raw });
        } else if (/\bOK$/.test(raw)) {
          resolve({ verdict: "clean", raw });
        } else {
          resolve({ verdict: "error", raw });
        }
      });
    });
  });
}
