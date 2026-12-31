import { createPool } from "db";

/**
 * A varredura de automações é global (todas as organizações) e os arquivos rodam em paralelo no
 * mesmo banco: quem semeia ou varre `automation_runs` pega esta trava no `beforeAll`, senão um
 * arquivo consome o `pendente` que o outro acabou de semear e vai conferir.
 * Devolve a função que solta a trava.
 */
export async function travarFilaDeAutomacao(): Promise<() => Promise<void>> {
  const pool = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
  const cliente = await pool.connect();
  await cliente.query("select pg_advisory_lock(hashtext('teste:automation_runs'))");
  return async () => {
    await cliente.query("select pg_advisory_unlock(hashtext('teste:automation_runs'))");
    cliente.release();
    await pool.end();
  };
}
