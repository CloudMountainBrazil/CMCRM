import { PartialType, OmitType } from "@nestjs/swagger";
import { ConfirmStakeholderDto } from "./confirm-stakeholder.dto.js";

/** Edição de um stakeholder já confirmado — `personId` é imutável (remover e confirmar outro). */
export class UpdateStakeholderDto extends PartialType(
  OmitType(ConfirmStakeholderDto, ["personId"] as const),
) {}
