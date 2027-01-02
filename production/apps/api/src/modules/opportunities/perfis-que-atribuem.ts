/** A regra mora em `packages/db` (`perfis-de-dono.ts`): a API e o worker decidem igual. */
export {
  PERFIS_COMERCIAIS_QUE_ATRIBUEM,
  PERFIS_COMERCIAIS_DONOS_DE_ADMIN,
  PERFIS_COMERCIAIS_QUE_TROCAM_DONO,
  perfilComercialPodeAtribuir,
  perfilComercialPodeSerDono,
  perfilComercialPodeTrocarDono,
  perfilComercialUsaFilaDeDono,
} from "db";
