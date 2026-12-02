import { test } from "node:test";
import assert from "node:assert/strict";
import { ATRASO_ACEITAVEL_MS, buscarServidoresIce, calcularPerda } from "../src/medicao/perda.ts";

test("calcularPerda: nada perdido", () => {
  const atrasos = new Map<number, number>();
  for (let i = 0; i < 200; i++) atrasos.set(i, 20);
  const r = calcularPerda(200, atrasos);
  assert.equal(r.perdaPct, 0);
  assert.equal(r.recebidos, 200);
  assert.equal(r.atrasadosPct, 0);
  assert.equal(r.rttMs, 20);
  assert.equal(r.jitterMs, 0);
});

test("calcularPerda: 10 de 200 perdidos = 5%", () => {
  const atrasos = new Map<number, number>();
  for (let i = 0; i < 190; i++) atrasos.set(i, 30);
  const r = calcularPerda(200, atrasos);
  assert.equal(r.perdaPct, 5);
  assert.equal(r.enviados, 200);
  assert.equal(r.recebidos, 190);
});

test("calcularPerda: pacote lento chegou, mas conta como atrasado (não como perdido)", () => {
  const atrasos = new Map<number, number>([[0, 20], [1, 21], [2, ATRASO_ACEITAVEL_MS + 50], [3, ATRASO_ACEITAVEL_MS]]);
  const r = calcularPerda(4, atrasos);
  assert.equal(r.perdaPct, 0);
  assert.equal(r.atrasadosPct, 25, "só o acima de 200 ms");
});

test("calcularPerda: jitter usa a ordem de envio, não a de chegada", () => {
  // Inserido fora de ordem: 2, 0, 1. Por sequência: 10, 20, 10 -> jitter 10.
  const atrasos = new Map<number, number>([[2, 10], [0, 10], [1, 20]]);
  assert.equal(calcularPerda(3, atrasos).jitterMs, 10, "(|20-10| + |10-20|) / 2 = 10 com a ordem de envio");
});

test("calcularPerda: tudo perdido e nada enviado", () => {
  const r = calcularPerda(100, new Map());
  assert.equal(r.perdaPct, 100);
  assert.equal(r.rttMs, null);
  assert.equal(r.jitterMs, null);
  assert.equal(calcularPerda(0, new Map()).perdaPct, null);
});

test("calcularPerda: mais recebidos que enviados não dá perda negativa", () => {
  const atrasos = new Map<number, number>([[0, 1], [1, 1], [2, 1]]);
  assert.equal(calcularPerda(2, atrasos).perdaPct, 0);
});

function fingir(status: number, corpo: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(corpo), { status })) as unknown as typeof fetch;
}

test("buscarServidoresIce: 503 = site sem TURN (null), sucesso devolve a lista", async () => {
  assert.equal(await buscarServidoresIce(undefined, fingir(503, { erro: "x" })), null);
  const ok = await buscarServidoresIce(undefined, fingir(200, { iceServers: [{ urls: ["turn:a:3478"], username: "u", credential: "c" }] }));
  assert.equal(ok?.length, 1);
  const unico = await buscarServidoresIce(undefined, fingir(200, { iceServers: { urls: ["turn:a:3478"], username: "u", credential: "c" } }));
  assert.equal(unico?.length, 1);
  assert.equal(await buscarServidoresIce(undefined, fingir(200, { iceServers: [] })), null);
  await assert.rejects(buscarServidoresIce(undefined, fingir(403, {})), /403/);
});

test("buscarServidoresIce pede por POST e sem cache", async () => {
  let init: RequestInit | undefined;
  let url = "";
  const f = (async (u: string, i: RequestInit) => { url = u; init = i; return new Response("{}", { status: 503 }); }) as unknown as typeof fetch;
  await buscarServidoresIce(undefined, f);
  assert.equal(url, "/api/turn");
  assert.equal(init?.method, "POST");
  assert.equal(init?.cache, "no-store");
});

test("buscarServidoresIce: 429 e os 503 com motivo viram erros com mensagem clara", async () => {
  await assert.rejects(buscarServidoresIce(undefined, fingir(429, { motivo: "limite-ip" })), /1 hora/);
  await assert.rejects(buscarServidoresIce(undefined, fingir(503, { motivo: "limite-diario" })), /limite diário/);
  await assert.rejects(buscarServidoresIce(undefined, fingir(503, { motivo: "contador" })), /indisponível/);
  assert.equal(await buscarServidoresIce(undefined, fingir(503, { erro: "Servidor TURN não configurado." })), null);
});
