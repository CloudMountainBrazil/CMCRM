export {
  chatViaGateway,
  chatComFerramentasViaGateway,
  gerarTextoViaGateway,
  transcreverViaGateway,
  gerarEmbeddingsViaGateway,
  GatewayIndisponivelError,
} from "./gateway.js";
export type {
  NaturezaDaChamada,
  GatewayOptions,
  Atribuicao,
  ResultadoDoGateway,
  ChatResultado,
  ChatMensagem,
  ChatFerramenta,
  ChatToolCall,
  ChatComFerramentasResultado,
  TextoResultado,
  TranscricaoResultado,
  EmbeddingResultado,
} from "./gateway.js";
