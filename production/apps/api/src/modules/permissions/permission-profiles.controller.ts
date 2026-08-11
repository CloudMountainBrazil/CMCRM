import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { PermissionProfilesService } from "./permission-profiles.service.js";

@ApiTags("permissions")
@Controller("permission-profiles")
export class PermissionProfilesController {
  constructor(
    @Inject(PermissionProfilesService)
    private readonly permissionProfiles: PermissionProfilesService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Os 4 perfis de acesso do doc 01 §13.3-13.6 (catálogo global, leitura para qualquer membro autenticado)",
  })
  list() {
    return this.permissionProfiles.list();
  }
}
