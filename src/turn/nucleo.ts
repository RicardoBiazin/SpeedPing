/*
 * Lógica da função /api/turn (pura, sem depender do runtime do Netlify, para testar em Node).
 *
 * Gera uma credencial TURN de vida curta na Cloudflare Realtime para o teste de perda de pacotes.
 * A chave da Cloudflare fica só no servidor (variáveis do Netlify); o navegador recebe apenas a
 * credencial temporária. Só responde a POST vindo do próprio site (o navegador sempre manda
 * Origin em POST), e o portão anti-robô fica na frente (sem o cookie dele nem chega aqui).
 */

export const VALIDADE_S = 300;

export interface AmbienteTurn {
  CF_TURN_KEY_ID?: string;
  CF_TURN_API_TOKEN?: string;
}

export interface Pedido {
  metodo: string;
  origem: string | null;
  /** Origem do próprio site (ex.: https://speedping.biazin.com.br). */
  origemDoSite: string;
}

export interface RespostaTurn {
  status: number;
  corpo: unknown;
}

function origemPermitida(p: Pedido): boolean {
  if (!p.origem) return false;
  if (p.origem === p.origemDoSite) return true;
  // Desenvolvimento local (netlify dev / vite preview).
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(p.origem) && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(p.origemDoSite);
}

/** O Chrome avisa e ignora as URLs TURN na porta 53; sem elas a lista fica limpa. */
export function limparUrls(urls: unknown): string[] {
  const lista = Array.isArray(urls) ? urls : typeof urls === "string" ? [urls] : [];
  return lista.filter((u): u is string => typeof u === "string" && !/:53(\?|$)/.test(u));
}

export async function gerarCredencial(env: AmbienteTurn, p: Pedido, buscar: typeof fetch = fetch): Promise<RespostaTurn> {
  if (p.metodo !== "POST") return { status: 405, corpo: { erro: "Use POST." } };
  if (!origemPermitida(p)) return { status: 403, corpo: { erro: "Origem inválida." } };
  const id = env.CF_TURN_KEY_ID?.trim();
  const token = env.CF_TURN_API_TOKEN?.trim();
  if (!id || !token) return { status: 503, corpo: { erro: "Servidor TURN não configurado." } };
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return { status: 503, corpo: { erro: "CF_TURN_KEY_ID inválido." } };

  let r: Response;
  try {
    r = await buscar(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: VALIDADE_S }),
    });
  } catch {
    return { status: 502, corpo: { erro: "Não foi possível falar com a Cloudflare." } };
  }
  if (!r.ok) return { status: 502, corpo: { erro: `A Cloudflare respondeu ${r.status}.` } };
  let j: any;
  try {
    j = await r.json();
  } catch {
    return { status: 502, corpo: { erro: "Resposta inválida da Cloudflare." } };
  }
  const bruto = Array.isArray(j?.iceServers) ? j.iceServers : j?.iceServers ? [j.iceServers] : [];
  const iceServers = bruto
    .map((s: any) => ({ urls: limparUrls(s?.urls), username: s?.username, credential: s?.credential }))
    .filter((s: { urls: string[]; username: unknown; credential: unknown }) =>
      s.urls.length > 0 && typeof s.username === "string" && typeof s.credential === "string");
  if (iceServers.length === 0) return { status: 502, corpo: { erro: "A Cloudflare não devolveu servidores TURN." } };
  return { status: 200, corpo: { iceServers } };
}
