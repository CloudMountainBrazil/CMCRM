import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DbModule } from "./db/db.module.js";
import { HealthModule } from "./modules/health/health.module.js";
import { IdentityModule } from "./modules/identity/identity.module.js";

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, IdentityModule, HealthModule],
})
export class AppModule {}
