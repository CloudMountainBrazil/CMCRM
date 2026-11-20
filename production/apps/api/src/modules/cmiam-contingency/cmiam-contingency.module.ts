import { Inject, Module, type OnModuleInit } from "@nestjs/common";
import { CmiamContingencyService } from "./contingency.service.js";
import { ContingencyGrants } from "./contingency-grants.js";
import { CMIAM_CONTINGENCY_GATE } from "./contingency-gate.js";
import { ContingenciaPelaLigacao } from "./contingency-gate-ligacao.js";
import { ContingencyLimitKey } from "./contingency-limit-key.js";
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
 * `CMIAM_CONTINGENCY_GATE` é o ponto de ligação com a C-1: `ContingenciaPelaLigacao` lê
 * `iam_link_state` e `iam_refusal_ledger` (migration 0128); `ContingenciaFechada` (nunca abre) fica
 * só para teste. O sondador e o feed que MANTÊM esse estado vivem em `CmiamLinkModule`, que precisa
 * do `AuthModule` e por isso não pode morar aqui (`AuthModule` importa este módulo). `VerifierConcurrency` é UMA instância por processo (o teto de 2 é do
 * processo, não da requisição).
 */
@Module({
  providers: [
    // C-1: o gate lê o estado REAL da ligação (`iam_link_state`) e o livro de recusas.
    { provide: CMIAM_CONTINGENCY_GATE, useClass: ContingenciaPelaLigacao },
    { provide: CMIAM_CONTINGENCY_OPTIONS, useFactory: () => lerOpcoesDoAmbiente() },
    { provide: ContingencyPeppers, useFactory: () => new ContingencyPeppers() },
    { provide: ContingencyLimitKey, useFactory: () => new ContingencyLimitKey() },
    { provide: VerifierConcurrency, useFactory: () => new VerifierConcurrency(2, 10) },
    ContingencyLimits,
    ContingencyGrants,
    CmiamContingencyService,
  ],
  exports: [
    CMIAM_CONTINGENCY_GATE,
    CMIAM_CONTINGENCY_OPTIONS,
    ContingencyPeppers,
    ContingencyLimitKey,
    ContingencyLimits,
    ContingencyGrants,
    CmiamContingencyService,
  ],
})
export class CmiamContingencyModule implements OnModuleInit {
  constructor(@Inject(ContingencyLimitKey) private readonly chaveDoLimite: ContingencyLimitKey) {}

  /** Falha fechada no boot: instalação ligada ao CMIaM sem a chave do limite não sobe. */
  onModuleInit(): void {
    this.chaveDoLimite.validarNoBoot();
  }
}
