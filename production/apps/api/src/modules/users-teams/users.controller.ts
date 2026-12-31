import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { GrantSessionBlockGuard } from "../cmiam-contingency/grant-session-block.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { ManagedModeBlockGuard } from "../cmiam-integration/managed-mode-block.guard.js";
import { UsersListAdminGuard } from "./users-list-admin.guard.js";
import { DeactivateUserDto } from "./dto/deactivate-user.dto.js";
import { InviteUserDto } from "./dto/invite-user.dto.js";
import { RedefinirSenhaDto } from "./dto/redefinir-senha.dto.js";
import { RemoveUserDto } from "./dto/remove-user.dto.js";
import { SetUserRoleDto } from "./dto/set-user-role.dto.js";
import { UpdateMyProfileDto } from "./dto/update-my-profile.dto.js";
import { UpdateUserAssignmentDto } from "./dto/update-user-assignment.dto.js";
import { UsersTeamsService } from "./users-teams.service.js";
import { TenantExportJobService } from "../privacy/tenant-export-job.service.js";
import { RecuperacaoService } from "../auth/recuperacao.service.js";

@ApiTags("users-teams")
@Controller("users")
export class UsersController {
  constructor(
    @Inject(UsersTeamsService) private readonly usersTeams: UsersTeamsService,
    @Inject(RecuperacaoService) private readonly recuperacao: RecuperacaoService,
    @Inject(TenantExportJobService) private readonly exportacoes: TenantExportJobService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard, UsersListAdminGuard)
  @ApiBearerAuth()
  @ApiQuery({
    name: "includeInactive",
    required: false,
    description:
      "true devolve também desativados e removidos, com projeção administrativa completa " +
      "(e-mail, role, perfil) — só org_admin (CMCRM-019). Padrão false: qualquer autenticado, " +
      "projeção mínima (id, nome) para listas de atribuição.",
  })
  @ApiQuery({
    name: "assignable",
    required: false,
    description:
      "true devolve só usuários ATIVOS (sem convite pendente), mesma projeção mínima — " +
      "seletores de dono (AUD-CMCRM-004). Ignorado quando includeInactive=true.",
  })
  @ApiQuery({
    name: "eligibleOwner",
    required: false,
    description:
      "true devolve só ATIVOS com perfil comercial (administrador, executivo ou gestor comercial) — " +
      "seletor de dono de oportunidade (CRM-VIDEO5/D9). Ignorado quando includeInactive=true.",
  })
  @ApiOperation({ summary: "Lista usuários reais da organização do tenant autenticado" })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @Query("includeInactive") includeInactive?: string,
    @Query("assignable") assignable?: string,
    @Query("eligibleOwner") eligibleOwner?: string,
  ) {
    return this.usersTeams.listUsers(tenantContext, {
      includeInactive: includeInactive === "true",
      assignable: assignable === "true",
      eligibleOwner: eligibleOwner === "true",
    });
  }

  @Patch("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Atualiza o PRÓPRIO perfil (telefone/cargo, usados na assinatura de e-mail) — qualquer usuário autenticado edita a si mesmo, sem exigir org_admin.",
  })
  updateMyProfile(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: UpdateMyProfileDto,
  ) {
    return this.usersTeams.updateMyProfile(tenantContext, viewerEmail, dto);
  }

  @Post("invite")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Convida um usuário real: cria a linha em `users` com senha temporária e troca obrigatória no primeiro acesso. A senha volta no RETORNO — não há entrega por e-mail neste produto (ver `redefinirSenha`). Restrito a org_admin — 403 real caso contrário.",
  })
  invite(@TenantCtx() tenantContext: TenantContext, @Body() dto: InviteUserDto) {
    return this.usersTeams.inviteUser(tenantContext, dto);
  }

  @Patch(":id/assignment")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Atribui equipe/perfil de acesso reais a um usuário existente. Restrito a org_admin.",
  })
  updateAssignment(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateUserAssignmentDto,
  ) {
    return this.usersTeams.updateUserAssignment(tenantContext, id, dto);
  }

  // CMCRM-001: até aqui não existia caminho pela UI (nem endpoint) para promover alguém a
  // Administrador da Organização ou rebaixar um existente. Restrito a org_admin; rebaixar o
  // último org_admin ativo é recusado por `assertNotLastOrgAdmin` (mesma regra de desativação).
  @Post(":id/role")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Promove um usuário a Administrador da Organização ou rebaixa um Administrador a membro. Recusa rebaixar o ÚLTIMO org_admin ativo. Restrito a org_admin.",
  })
  setRole(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: SetUserRoleDto,
  ) {
    return this.usersTeams.setUserRole(tenantContext, id, dto);
  }

  // Fase 9 do doc 14 (D32): designa o e-mail mestre da organização — quem é responsável por
  // gerenciar aquela instalação. Alvo precisa já ser org_admin ativo (400 caso contrário);
  // atômico (desliga o mestre anterior, liga o novo). Restrito a org_admin, como toda ação
  // desta categoria.
  @Post(":id/master")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Designa este usuário como o e-mail mestre da organização (precisa já ser org_admin ativo). Restrito a org_admin.",
  })
  setMasterEmail(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.usersTeams.setMasterEmail(tenantContext, id);
  }

  @Post(":id/deactivate")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Desativa um usuário: derruba as sessões abertas, bloqueia o token já emitido, opcionalmente reatribui a carteira. Reversível — a senha continua sendo a mesma quando ele voltar. Restrito a org_admin.",
  })
  deactivate(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: DeactivateUserDto,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.usersTeams.deactivateUser(tenantContext, id, dto, viewerEmail);
  }

  // CRM-L14 (20b): sem `ManagedModeBlockGuard` — a recusa por vínculo ao CMIaM é feita pelo serviço,
  // conta a conta; a conta LOCAL desativada volta mesmo no modo gerido.
  @Post(":id/reactivate")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Reativa um usuário desativado. Restrito a org_admin.",
  })
  reactivate(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.usersTeams.reactivateUser(tenantContext, id);
  }

  @Get(":id/remove-preview")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "O que a remoção do usuário não vai alcançar. Restrito a org_admin." })
  previaDaRemocao(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.usersTeams.previaDaRemocao(tenantContext, id);
  }

  // POST (e não DELETE) de propósito: remover carrega um corpo — para quem vai a carteira —
  // e não é uma exclusão de linha, e sim uma transição de estado com anonimização.
  @Post(":id/remove")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Remove um usuário em definitivo: apaga a credencial (senha e histórico de reuso) e anonimiza os dados pessoais, preservando o histórico de quem fez o quê. Irreversível. Restrito a org_admin.",
  })
  async remove(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: RemoveUserDto,
    @ViewerEmail() viewerEmail: string,
  ) {
    const feito = await this.usersTeams.removeUser(tenantContext, id, dto, viewerEmail);
    // R5-04: a exportação pronta ou em preparo ainda teria o dado eliminado.
    await this.exportacoes.descartarAposEsquecimento(tenantContext);
    return feito;
  }

  /**
   * F4 do doc 17 — a recuperação de senha deste produto.
   *
   * Não é auto-serviço, e o motivo está em `UsersTeamsService.redefinirSenha`: o CMCRM não tem
   * remetente de e-mail de sistema (toda saída usa a caixa pessoal de um usuário), então um
   * "esqueci minha senha" por link só teria finais ruins. Quem perdeu a senha fala com quem
   * administra, e sai daqui uma temporária com troca obrigatória — o mesmo caminho do convite.
   *
   * Revisado 19/09/2026 (ordem do dono, instalação de demonstração): `senhaNova` no corpo é
   * OPCIONAL. Sem ela, o comportamento é o de sempre — sorteia a temporária e devolve no
   * retorno. Informada, é ela quem entra em vigor; não volta no retorno (quem a escreveu já a
   * conhece) e passa pela mesma política da organização. Nos dois casos, troca obrigatória no
   * primeiro acesso e sessões derrubadas — o corpo não muda a alçada, só a origem da senha.
   */
  @Post(":id/enviar-convite")
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Envia por e-mail o link de primeiro acesso a quem ainda não entrou",
  })
  enviarConvite(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.recuperacao.convidar(tenantContext, id);
  }

  @Post(":id/redefinir-senha")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Redefine a senha do usuário e derruba as sessões dele, com troca obrigatória no primeiro acesso. Sem corpo, sorteia uma temporária e a devolve no retorno. Com `senhaNova`, usa a senha informada (validada pela política da organização) e NÃO a devolve. Restrito a org_admin.",
  })
  redefinirSenha(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: RedefinirSenhaDto,
  ) {
    return this.usersTeams.redefinirSenha(tenantContext, id, dto.senhaNova);
  }
}
