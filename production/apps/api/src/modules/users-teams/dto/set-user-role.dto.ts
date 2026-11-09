import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";

/**
 * CMCRM-001: promove/rebaixa `users.role` entre `org_admin` e `member` (CHECK da migration
 * 0003). Não é o mesmo conceito de `permissionProfileId` (`UpdateUserAssignmentDto`) — role é
 * a fronteira binária que `OrgAdminGuard` enforce, perfil é o recorte fino de capacidades.
 */
export class SetUserRoleDto {
  @ApiProperty({ enum: ["org_admin", "member"] })
  @IsIn(["org_admin", "member"])
  role!: "org_admin" | "member";
}
