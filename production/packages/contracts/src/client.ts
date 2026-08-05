import createClient from "openapi-fetch";
import type { paths } from "./generated/api.js";

export function createCmcrmApiClient(baseUrl: string, accessToken?: string) {
  return createClient<paths>({
    baseUrl,
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
  });
}
