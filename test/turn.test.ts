import { test } from "node:test";
import assert from "node:assert/strict";
import {
  gerarCredencial, LIMITE_DIA, LIMITE_IP_HORA, limparUrls, VALIDADE_S, type Contador, type Pedido,
} from "../src/turn/nucleo.ts";

const ENV = { CF_TURN_KEY_ID: "abcdef1234567890abcdef", CF_TURN_API_TOKEN: "token-secreto" };
const SITE = "https://speedping.biazin.com.br";
const pedido = (p: Partial<Pedido> = {}): Pedido => ({ metodo: "POST", origem: SITE, origemDoSite: SITE, ...p });

function cloudflare(corpo: unknown, status = 201) {
  const chamadas: Array<{ url: string; init: RequestInit }> = [];
  const f = (async (url: string, init: RequestInit) => {
    chamadas.push({ url, init });
    return new Response(JSON.stringify(corpo), { status });
  }) as unknown as typeof fetch;
  return { f, chamadas };
}

const BOA = {
  iceServers: {
    urls: ["stun:stun.cloudflare.com:3478", "turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp",
      "turns:turn.cloudflare.com:443?transport=tcp"],
    username: "u", credential: "c",
  },
};

test("sem as variáveis: 503 (a tela mostra 'perda indisponível')", async () => {
  const { f, chamadas } = cloudflare(BOA);
  for (const env of [{}, { CF_TURN_KEY_ID: ENV.CF_TURN_KEY_ID }, { CF_TURN_API_TOKEN: "x" }, { CF_TURN_KEY_ID: "  ", CF_TURN_API_TOKEN: " " }]) {
    const r = await gerarCredencial(env, pedido(), f);
    assert.equal(r.status, 503);
  }
  assert.equal(chamadas.length, 0, "nem chama a Cloudflare");
});

test("só POST, e só do próprio site", async () => {
  const { f, chamadas } = cloudflare(BOA);
  assert.equal((await gerarCredencial(ENV, pedido({ metodo: "GET" }), f)).status, 405);
  assert.equal((await gerarCredencial(ENV, pedido({ origem: null }), f)).status, 403, "sem Origin");
  assert.equal((await gerarCredencial(ENV, pedido({ origem: "https://outro.site" }), f)).status, 403);
  assert.equal((await gerarCredencial(ENV, pedido({ origem: "http://localhost:8888", origemDoSite: "http://localhost:8888" }), f)).status, 200);
  assert.equal((await gerarCredencial(ENV, pedido({ origem: "http://localhost:8888", origemDoSite: SITE }), f)).status, 403,
    "localhost só vale quando o site também é localhost");
  assert.equal(chamadas.length, 1);
});

test("sucesso: chama a Cloudflare com o token e a validade curta, e tira as URLs da porta 53", async () => {
  const { f, chamadas } = cloudflare(BOA);
  const r = await gerarCredencial(ENV, pedido(), f);
  assert.equal(r.status, 200);
  assert.equal(chamadas[0].url, `https://rtc.live.cloudflare.com/v1/turn/keys/${ENV.CF_TURN_KEY_ID}/credentials/generate`);
  assert.equal(chamadas[0].init.method, "POST");
  assert.equal((chamadas[0].init.headers as Record<string, string>).Authorization, "Bearer token-secreto");
  assert.deepEqual(JSON.parse(chamadas[0].init.body as string), { ttl: VALIDADE_S });
  assert.ok(VALIDADE_S <= 600, "credencial de vida curta");
  const ice = (r.corpo as { iceServers: Array<{ urls: string[]; username: string; credential: string }> }).iceServers;
  assert.equal(ice.length, 1);
  assert.deepEqual(ice[0].urls, ["stun:stun.cloudflare.com:3478", "turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"]);
  assert.equal(ice[0].username, "u");
  assert.ok(!JSON.stringify(r.corpo).includes("token-secreto"), "o token da API nunca vai para o navegador");
});

test("aceita a lista de iceServers (formato em array) também", async () => {
  const { f } = cloudflare({ iceServers: [BOA.iceServers] });
  const r = await gerarCredencial(ENV, pedido(), f);
  assert.equal(r.status, 200);
});

test("falhas da Cloudflare viram 502, sem vazar o token", async () => {
  for (const [corpo, status] of [[{}, 401], [{ iceServers: [] }, 201], [{ iceServers: { urls: ["turn:x:53"], username: "u", credential: "c" } }, 201], ["lixo", 201]] as const) {
    const { f } = cloudflare(corpo, status);
    const r = await gerarCredencial(ENV, pedido(), f);
    assert.equal(r.status, 502, JSON.stringify(corpo));
    assert.ok(!JSON.stringify(r.corpo).includes("token-secreto"));
  }
  const cai = (async () => { throw new Error("rede"); }) as unknown as typeof fetch;
  assert.equal((await gerarCredencial(ENV, pedido(), cai)).status, 502);
});

test("ID da chave com formato estranho não vai para a URL", async () => {
  const { f, chamadas } = cloudflare(BOA);
  const r = await gerarCredencial({ ...ENV, CF_TURN_KEY_ID: "../../x?y=1" }, pedido(), f);
  assert.equal(r.status, 503);
  assert.equal(chamadas.length, 0);
});

test("limparUrls", () => {
  assert.deepEqual(limparUrls("turn:a:3478"), ["turn:a:3478"]);
  assert.deepEqual(limparUrls(["turn:a:53", "turn:a:53?transport=udp", "turn:a:5349"]), ["turn:a:5349"]);
  assert.deepEqual(limparUrls(null), []);
});

function contadorEmMemoria(inicial: Record<string, number> = {}) {
  const m = new Map(Object.entries(inicial));
  const c: Contador = {
    ler: async (k) => m.get(k) ?? 0,
    gravar: async (k, v) => void m.set(k, v),
  };
  return { c, m };
}

const IP = "200.1.2.3";
const AGORA = new Date("2026-12-02T15:30:00Z");

test("validade da credencial é curta (60 s)", () => {
  assert.equal(VALIDADE_S, 60);
});

test("limites: cada credencial soma 1 no dia e 1 no IP, e o IP vai só como hash", async () => {
  const { f } = cloudflare(BOA);
  const { c, m } = contadorEmMemoria();
  const r = await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, c);
  assert.equal(r.status, 200);
  const chaves = [...m.keys()];
  assert.equal(m.get("dia:2026-12-02"), 1);
  const ipChave = chaves.find((k) => k.startsWith("ip:"))!;
  assert.match(ipChave, /^ip:[0-9a-f]{16}:2026-12-02T15$/);
  assert.ok(!chaves.join().includes(IP), "o IP em claro não é guardado");
  assert.equal(m.get(ipChave), 1);
});

test("teto diário: no limite recusa com 503 e não chama a Cloudflare", async () => {
  const { f, chamadas } = cloudflare(BOA);
  const { c } = contadorEmMemoria({ "dia:2026-12-02": LIMITE_DIA });
  const r = await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, c);
  assert.equal(r.status, 503);
  assert.equal((r.corpo as { motivo: string }).motivo, "limite-diario");
  assert.equal(chamadas.length, 0);
  // Um abaixo do teto ainda passa, e então fecha.
  const { c: c2 } = contadorEmMemoria({ "dia:2026-12-02": LIMITE_DIA - 1 });
  assert.equal((await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, c2)).status, 200);
  assert.equal((await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, c2)).status, 503);
});

test("o teto diário zera no dia seguinte", async () => {
  const { f } = cloudflare(BOA);
  const { c } = contadorEmMemoria({ "dia:2026-12-02": LIMITE_DIA });
  const r = await gerarCredencial(ENV, pedido({ ip: IP, agora: new Date("2026-12-03T00:00:01Z") }), f, c);
  assert.equal(r.status, 200);
});

test("limite por IP: 10 por hora, 429, outro IP e a hora seguinte passam", async () => {
  const { f } = cloudflare(BOA);
  const { c } = contadorEmMemoria();
  for (let i = 0; i < LIMITE_IP_HORA; i++) assert.equal((await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, c)).status, 200, `#${i + 1}`);
  const r = await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, c);
  assert.equal(r.status, 429);
  assert.equal((r.corpo as { motivo: string }).motivo, "limite-ip");
  assert.equal((await gerarCredencial(ENV, pedido({ ip: "200.9.9.9", agora: AGORA }), f, c)).status, 200, "outro IP");
  assert.equal((await gerarCredencial(ENV, pedido({ ip: IP, agora: new Date("2026-12-02T16:00:00Z") }), f, c)).status, 200, "hora seguinte");
});

test("recusa por limite não gasta o contador do IP nem do dia", async () => {
  const { f } = cloudflare(BOA);
  const { c, m } = contadorEmMemoria({ "dia:2026-12-02": LIMITE_DIA });
  await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, c);
  assert.equal(m.get("dia:2026-12-02"), LIMITE_DIA);
  assert.equal([...m.keys()].filter((k) => k.startsWith("ip:")).length, 0);
});

test("sem IP, vale só o teto diário", async () => {
  const { f } = cloudflare(BOA);
  const { c, m } = contadorEmMemoria();
  assert.equal((await gerarCredencial(ENV, pedido({ ip: null, agora: AGORA }), f, c)).status, 200);
  assert.deepEqual([...m.keys()], ["dia:2026-12-02"]);
});

test("contador quebrado: falha fechada (503), sem emitir credencial", async () => {
  const { f, chamadas } = cloudflare(BOA);
  const quebrado: Contador = { ler: async () => { throw new Error("blobs fora"); }, gravar: async () => {} };
  const r = await gerarCredencial(ENV, pedido({ ip: IP, agora: AGORA }), f, quebrado);
  assert.equal(r.status, 503);
  assert.equal((r.corpo as { motivo: string }).motivo, "contador");
  assert.equal(chamadas.length, 0);
});

test("o contador só entra depois das checagens de método, origem e variáveis", async () => {
  const { f } = cloudflare(BOA);
  const { c, m } = contadorEmMemoria();
  await gerarCredencial(ENV, pedido({ metodo: "GET" }), f, c);
  await gerarCredencial(ENV, pedido({ origem: "https://outro.site" }), f, c);
  await gerarCredencial({}, pedido(), f, c);
  assert.equal(m.size, 0);
});
