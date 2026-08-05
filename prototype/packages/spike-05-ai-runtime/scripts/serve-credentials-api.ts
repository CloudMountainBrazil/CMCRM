import "dotenv/config";
import express from "express";
import { createCredentialsRouter } from "../src/credentials/api.js";

const app = express();
app.use(createCredentialsRouter());

const port = Number(process.env.CREDENTIALS_API_PORT) || 4055;
app.listen(port, "127.0.0.1", () => {
  console.log(`[credentials-api] painel de controle de API Keys (BYO) ouvindo em http://127.0.0.1:${port}`);
});
