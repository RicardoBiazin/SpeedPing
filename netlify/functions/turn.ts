/*
 * /api/turn: credencial TURN de vida curta (Cloudflare Realtime) para o teste de perda de pacotes.
 * A lógica está em src/turn/nucleo.ts (testada em Node); aqui só a ponte com o Netlify:
 * as variáveis de ambiente e o contador de limites (Netlify Blobs).
 */

import { getStore } from "@netlify/blobs";
import { gerarCredencial, type Contador } from "../../src/turn/nucleo.ts";

declare const Netlify: { env: { get(nome: string): string | undefined } };

export const config = { path: "/api/turn" };

function contador(): Contador {
  const loja = getStore({ name: "speedping-turn", consistency: "strong" });
  return {
    async ler(chave) {
      const v = await loja.get(chave, { type: "json" });
      return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
    },
    async gravar(chave, valor) {
      await loja.setJSON(chave, valor);
    },
  };
}

export default async function turn(req: Request, context: { ip?: string }): Promise<Response> {
  const r = await gerarCredencial(
    { CF_TURN_KEY_ID: Netlify.env.get("CF_TURN_KEY_ID"), CF_TURN_API_TOKEN: Netlify.env.get("CF_TURN_API_TOKEN") },
    {
      metodo: req.method, origem: req.headers.get("origin"), origemDoSite: new URL(req.url).origin,
      ip: context?.ip ?? req.headers.get("x-nf-client-connection-ip"),
    },
    fetch,
    contador(),
  );
  return new Response(JSON.stringify(r.corpo), {
    status: r.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      ...(r.status === 405 ? { Allow: "POST" } : {}),
    },
  });
}
