/**
 * F3 do CMIaM, C-2a — o teto do scrypt de 128 MiB (doc 02 §6): 2 cálculos simultâneos por processo,
 * fila de 10; acima disso, 429. A fila é DO PRODUTO (a do CMIaM é um semáforo sem espera). Quem é
 * recusado não gasta memória: `VerifierBusyError` sai antes de qualquer cálculo.
 *
 * Só o cálculo real passa por aqui. O caminho negativo (sem verificador, conta recusada, pepper
 * desconhecido) nunca entra na fila — é o que impede identificador falso de ocupar a capacidade
 * reservada aos logins de verdade.
 */
export class VerifierBusyError extends Error {
  constructor() {
    super("verificador ocupado");
    this.name = "VerifierBusyError";
  }
}

export class VerifierConcurrency {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly maxRunning = 2,
    private readonly maxQueue = 10,
  ) {}

  /** Só para teste e medição. */
  get state(): { running: number; queued: number } {
    return { running: this.running, queued: this.waiting.length };
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.maxRunning) {
      if (this.waiting.length >= this.maxQueue) throw new VerifierBusyError();
      // A vaga é TRANSFERIDA pelo `release` (sem decremento e incremento), então a fila nunca
      // passa o teto de `maxRunning` por uma corrida entre dois liberadores.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running += 1;
    }
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }
}
