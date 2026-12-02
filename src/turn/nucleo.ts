/*
 * Lógica da função /api/turn (pura, sem depender do runtime do Netlify, para testar em Node).
 *
 * Gera uma credencial TURN de vida curta na Cloudflare Realtime para o teste de perda de pacotes.
 * A chave da Cloudflare fica só no servidor (variáveis do Netlify); o navegador recebe apenas a
 * credencial temporária. Só responde a POST vindo do próprio site (o navegador sempre manda
 * Origin em POST), e o portão anti-robô fica na frente (sem o cookie dele nem chega aqui).
 */

export const VALIDADE_S = 60;
/** Teto global por dia (UTC): o TURN da Cloudflare cobra por GB depois da franquia de 1.000 GB/mês. */
export const LIMITE_DIA = 2000;
/** Credenciais por IP por hora. Cada teste usa 1; 10 por hora cobre quem repete o teste à vontade. */
export const LIMITE_IP_HORA = 10;

export interface AmbienteTurn {
  CF_TURN_KEY_ID?: string;
  CF_TURN_API_TOKEN?: string;
}

export interface Pedido {
  metodo: string;
  origem: string | null;
  /** Origem do próprio site (ex.: https://speedping.biazin.com.br). */
  origemDoSite: string;
  /** IP de quem pediu (só entra no limite por hora, como hash). */
  ip?: string | null;
  agora?: Date;
}

/** Contador persistente (Netlify Blobs na produção). Leitura e gravação não são atômicas: o teto é aproximado. */
export interface Contador {
  ler(chave: string): Promise<number>;
  gravar(chave: string, valor: number): Promise<void>;
}

export type Recusa = "limite-diario" | "limite-ip";

export async function hashCurto(texto: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
  return Array.from(h.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Confere o teto do dia e o do IP e, passando, soma 1 nos dois. Devolve a recusa, ou null se pode emitir.
 * Se o contador falhar, recusa (falha fechada): sem contar, o teto não vale nada.
 */
export async function consumirLimites(c: Contador, p: Pedido, segredo: string): Promise<Recusa | "contador" | null> {
  const t = p.agora ?? new Date();
  const dia = t.toISOString().slice(0, 10);
  const hora = t.toISOString().slice(0, 13);
  const chaveDia = `dia:${dia}`;
  const chaveIp = p.ip ? `ip:${await hashCurto(`${p.ip}|${segredo}`)}:${hora}` : null;
  try {
    const [usadosDia, usadosIp] = await Promise.all([c.ler(chaveDia), chaveIp ? c.ler(chaveIp) : Promise.resolve(0)]);
    if (usadosDia >= LIMITE_DIA) return "limite-diario";
    if (usadosIp >= LIMITE_IP_HORA) return "limite-ip";
    await c.gravar(chaveDia, usadosDia + 1);
    if (chaveIp) await c.gravar(chaveIp, usadosIp + 1);
    return null;
  } catch {
    return "contador";
  }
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

export async function gerarCredencial(
  env: AmbienteTurn, p: Pedido, buscar: typeof fetch = fetch, contador?: Contador,
): Promise<RespostaTurn> {
  if (p.metodo !== "POST") return { status: 405, corpo: { erro: "Use POST." } };
  if (!origemPermitida(p)) return { status: 403, corpo: { erro: "Origem inválida." } };
  const id = env.CF_TURN_KEY_ID?.trim();
  const token = env.CF_TURN_API_TOKEN?.trim();
  if (!id || !token) return { status: 503, corpo: { erro: "Servidor TURN não configurado." } };
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return { status: 503, corpo: { erro: "CF_TURN_KEY_ID inválido." } };

  if (contador) {
    const recusa = await consumirLimites(contador, p, token);
    if (recusa === "limite-ip") return { status: 429, corpo: { erro: "Muitos pedidos deste endereço. Tente em 1 hora.", motivo: "limite-ip" } };
    if (recusa === "limite-diario") return { status: 503, corpo: { erro: "Limite diário atingido.", motivo: "limite-diario" } };
    if (recusa === "contador") return { status: 503, corpo: { erro: "Contador indisponível.", motivo: "contador" } };
  }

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
