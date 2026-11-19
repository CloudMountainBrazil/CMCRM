import { Module } from "@nestjs/common";
import { CmiamContingencyService } from "./contingency.service.js";
import { CMIAM_CONTINGENCY_GATE, ContingenciaFechada } from "./contingency-gate.js";
import { ContingencyLimits } from "./contingency-limits.js";
import { CMIAM_CONTINGENCY_OPTIONS, lerOpcoesDoAmbiente } from "./contingency-options.js";
import { ContingencyPeppers } from "./contingency-peppers.js";
import { VerifierConcurrency } from "./verifier-concurrency.js";

/**
 * F3 do CMIaM, C-2a — o verificador de contingência: login de contingência pelo formulário local,
 * limites no Postgres, pepper em arquivo e a concorrência do scrypt (2 simultâneos, fila 10).
 *
 * NÃO importa `AuthModule` (é o contrário: `AuthModule` importa este, para `AuthService.login` e
 * `refresh` consultarem o verificador) nem `CmiamIntegrationModule` (R17 grava o material pelo mesmo
 * `ContingencyPeppers` exportado aqui). `KYSELY_DB` vem do `DbModule` global.
 *
 * `CMIAM_CONTINGENCY_GATE` é o ponto de ligação com a C-1: o padrão (`ContingenciaFechada`) nunca
 * abre o verificador; a C-1 troca o provider por uma classe que lê `iam_link_state` e
 * `iam_refusal_ledger`. `VerifierConcurrency` é UMA instância por processo (o teto de 2 é do
 * processo, não da requisição).
 */
@Module({
  providers: [
    { provide: CMIAM_CONTINGENCY_GATE, useClass: ContingenciaFechada },
    { provide: CMIAM_CONTINGENCY_OPTIONS, useFactory: () => lerOpcoesDoAmbiente() },
    { provide: ContingencyPeppers, useFactory: () => new ContingencyPeppers() },
    { provide: VerifierConcurrency, useFactory: () => new VerifierConcurrency(2, 10) },
    ContingencyLimits,
    CmiamContingencyService,
  ],
  exports: [
    CMIAM_CONTINGENCY_GATE,
    CMIAM_CONTINGENCY_OPTIONS,
    ContingencyPeppers,
    CmiamContingencyService,
  ],
})
export class CmiamContingencyModule {}
