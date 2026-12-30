import pg from "pg";
import { hashPassword } from "../dist/modules/auth/password-hash.js";
const c = new pg.Client({ connectionString: process.env.MIGRATOR_DATABASE_URL });
await c.connect();
const q = async (s, p) => (await c.query(s, p)).rows[0];
const hash = await hashPassword(process.env.SENHA);
const org = (
  await q(
    "insert into organizations(name, slug) values ('Organização de teste','foto-4a') returning id",
  )
).id;
await c.query("select set_config('app.current_org_id', $1, false)", [org]);
const user = async (email, nome) =>
  (
    await q(
      "insert into users(organization_id,email,name,role,password_hash) values($1,$2,$3,'org_admin',$4) returning id",
      [org, email, nome, hash],
    )
  ).id;
const admin = await user("admin@foto.test", "Admin Teste");
const gestor = await user("gestor@foto.test", "Gestora Teste");
const team = (
  await q(
    "insert into teams(organization_id,name,manager_user_id) values($1,'Vendas',$2) returning id",
    [org, gestor],
  )
).id;
await c.query("update users set team_id=$1 where id=$2", [team, admin]);
const company = (
  await q(
    "insert into companies(organization_id,name,owner_user_id) values($1,'Indústria Exemplo',$2) returning id",
    [org, admin],
  )
).id;
const pipe = (
  await q(
    "insert into pipelines(organization_id,name,is_default) values($1,'Funil',true) returning id",
    [org],
  )
).id;
const stage = async (o, t, n) =>
  (
    await q(
      "insert into stages(organization_id,pipeline_id,key,name,stage_order,type) values($1,$2,$3,$4,$5,$3) returning id",
      [org, pipe, t, n, o],
    )
  ).id;
const aberta = await stage(1, "aberta", "Proposta");
await stage(2, "ganha", "Ganha");
await stage(3, "perdida", "Perdida");
const opp = (
  await q(
    "insert into opportunities(organization_id,name,company_id,pipeline_id,stage_id,owner_user_id,value,status) values($1,'Renovação de contrato',$2,$3,$4,$5,100000,'aberta') returning id",
    [org, company, pipe, aberta, admin],
  )
).id;
await c.query(
  "insert into opportunity_stage_history(organization_id,opportunity_id,to_stage_id) values($1,$2,$3)",
  [org, opp, aberta],
);
const pessoa = (
  await q(
    "insert into people(organization_id,name,owner_user_id,enrichment_source) values($1,'Ana Exemplo',$2,'brasilapi') returning id",
    [org, admin],
  )
).id;
await c.query(
  "insert into company_people(organization_id,company_id,person_id,link_type,partner_qualification,partner_qualification_source,partner_qualification_at) values($1,$2,$3,'socio','Sócio-Administrador','brasilapi',now())",
  [org, company, pessoa],
);
console.log(JSON.stringify({ opp, pessoa }));
await c.end();
