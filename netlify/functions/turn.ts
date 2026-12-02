/*
 * /api/turn: credencial TURN de vida curta (Cloudflare Realtime) para o teste de perda de pacotes.
 * A lógica está em src/turn/nucleo.ts (testada em Node); aqui só a ponte com o Netlify.
 */

import { gerarCredencial } from "../../src/turn/nucleo.ts";

declare const Netlify: { env: { get(nome: string): string | undefined } };

export const config = { path: "/api/turn" };

export default async function turn(req: Request): Promise<Response> {
  const r = await gerarCredencial(
    { CF_TURN_KEY_ID: Netlify.env.get("CF_TURN_KEY_ID"), CF_TURN_API_TOKEN: Netlify.env.get("CF_TURN_API_TOKEN") },
    { metodo: req.method, origem: req.headers.get("origin"), origemDoSite: new URL(req.url).origin },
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
