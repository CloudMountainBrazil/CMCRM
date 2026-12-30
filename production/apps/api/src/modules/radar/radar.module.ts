import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { FonteBa } from "./estaduais/ba.js";
import { FonteEs } from "./estaduais/es.js";
import { FontePb } from "./estaduais/pb.js";
import { FontePe } from "./estaduais/pe.js";
import { FonteRj } from "./estaduais/rj.js";
import { FonteRs } from "./estaduais/rs.js";
import { FONTES } from "./fonte.js";
import { FontePncp } from "./pncp.js";
import { RadarController } from "./radar.controller.js";
import { RadarJob } from "./radar.job.js";
import { RadarService } from "./radar.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, LeadsModule],
  controllers: [RadarController],
  // Fonte nova (L8E): implementar `Fonte` e incluir nesta lista.
  providers: [
    RadarService,
    RadarJob,
    {
      provide: FONTES,
      useFactory: () => [
        new FontePncp(),
        new FontePe(),
        new FontePb(),
        new FonteRs(),
        new FonteBa(),
        new FonteRj(),
        new FonteEs(),
      ],
    },
  ],
})
export class RadarModule {}
