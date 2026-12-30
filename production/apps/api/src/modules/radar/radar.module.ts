import { Module } from "@nestjs/common";
import { DocumentsModule } from "../documents/documents.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { ValueTrailModule } from "../value-trail/value-trail.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { BidsController } from "./bids.controller.js";
import { FONTES } from "./fonte.js";
import { NoticeFiles } from "./notice-files.js";
import { ParesService } from "./pares.service.js";
import { FontePncp } from "./pncp.js";
import { RadarTelaService } from "./radar-tela.service.js";
import { RadarController } from "./radar.controller.js";
import { RadarJob } from "./radar.job.js";
import { RadarService } from "./radar.service.js";

import { SupplierController } from "./supplier-inlet.js";
import { SupplierService } from "./supplier.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, LeadsModule, DocumentsModule, ValueTrailModule],
  controllers: [RadarController, BidsController, SupplierController],
  // Fonte nova (L8E): implementar `Fonte` e incluir nesta lista.
  providers: [
    RadarService,
    RadarJob,
    RadarTelaService,
    ParesService,
    NoticeFiles,
    { provide: FONTES, useFactory: () => [new FontePncp()] },
    SupplierService,
  ],
})
export class RadarModule {}
