import { createServer, type Server } from "node:net";

/** clamd de teste: responde o INSTREAM com o veredito pedido. Aponta CLAMAV_HOST/PORT para si. */
export async function clamdFalso(resposta: () => string = () => "stream: OK"): Promise<Server> {
  const server = createServer((socket) => {
    let recebido = Buffer.alloc(0);
    socket.on("data", (parte) => {
      recebido = Buffer.concat([recebido, parte]);
      // o bloco de tamanho zero encerra o INSTREAM
      if (recebido.length > 10 && recebido.subarray(-4).equals(Buffer.alloc(4)))
        socket.end(`${resposta()}\0`);
    });
    socket.on("error", () => undefined);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const endereco = server.address();
  if (!endereco || typeof endereco === "string") throw new Error("clamd falso sem porta");
  process.env.CLAMAV_HOST = "127.0.0.1";
  process.env.CLAMAV_PORT = String(endereco.port);
  return server;
}
