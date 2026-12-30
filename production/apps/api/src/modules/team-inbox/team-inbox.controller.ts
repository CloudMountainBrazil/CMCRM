import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { ChangeTeamMembers, CreateTeamGroup, FindLetters, SendLetter } from "./team-inbox.dto.js";
import { TeamInboxService } from "./team-inbox.service.js";

/** Texto e busca vão sempre no corpo (R11-07): nada de conversa na URL. */
@ApiTags("team-inbox")
@ApiBearerAuth()
@Controller("team-inbox")
@UseGuards(JwtAuthGuard)
export class TeamInboxController {
  constructor(@Inject(TeamInboxService) private readonly inbox: TeamInboxService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  overview(@TenantCtx() context: TenantContext) {
    return this.inbox.overview(context);
  }

  @Post("find")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  find(@TenantCtx() context: TenantContext, @Body() dto: FindLetters) {
    return this.inbox.find(context, dto);
  }

  @Post("send")
  @UseGuards(BusinessWriteGuard)
  send(@TenantCtx() context: TenantContext, @Body() dto: SendLetter) {
    return this.inbox.send(context, dto);
  }

  @Post("groups")
  @UseGuards(BusinessWriteGuard)
  createGroup(@TenantCtx() context: TenantContext, @Body() dto: CreateTeamGroup) {
    return this.inbox.createGroup(context, dto);
  }

  @Post("groups/:id/members")
  @HttpCode(204)
  @UseGuards(BusinessWriteGuard)
  changeMembers(
    @TenantCtx() context: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ChangeTeamMembers,
  ) {
    return this.inbox.changeMembers(context, id, dto);
  }
}
