import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ProductsModule } from "../products/products.module.js";
import { CompanyProductsController } from "./company-products.controller.js";
import { CompanyProductsService } from "./company-products.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, CompaniesModule, ProductsModule],
  controllers: [CompanyProductsController],
  providers: [CompanyProductsService],
  exports: [CompanyProductsService],
})
export class CompanyProductsModule {}
