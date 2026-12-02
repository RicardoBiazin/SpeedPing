import { test } from "node:test";
import assert from "node:assert/strict";
import { gerarCredencial, limparUrls, VALIDADE_S, type Pedido } from "../src/turn/nucleo.ts";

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
