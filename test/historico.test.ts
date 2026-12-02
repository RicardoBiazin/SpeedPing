import { test } from "node:test";
import assert from "node:assert/strict";
import { memoria, protegido, armazenamentoDoNavegador, type Armazenamento } from "../src/armazenamento.ts";
import {
  aceitarPolitica, aceitouPolitica, diaLocal, LIMITE_DIA, podeTestar, registrarUso, restantesHoje, usadosHoje,
} from "../src/cota.ts";
import {
  adicionar, CHAVE_HISTORICO, filtrar, ler, limpar, locaisPresentes, MAX_EXECUCOES, remover,
} from "../src/historico.ts";
import type { Execucao } from "../src/tipos.ts";

function exec(id: string, quando: string, locais: string[] = ["cloudflare"]): Execucao {
  return {
    id, quando, versao: "0.1.0", duracaoS: 30, rede: null, perda: null, perdaMotivo: null,
    locais: locais.map((l) => ({
      id: l, rotulo: l, servidor: null, downloadMbps: 100, uploadMbps: 50, pingMs: 10, jitterMs: 1,
      retransmissaoPct: null, bytes: 1, erro: null,
    })),
  };
}

test("adicionar guarda a mais recente primeiro e ler devolve igual", () => {
  const st = memoria();
  adicionar(st, exec("a", "2026-12-01T10:00:00Z"));
  adicionar(st, exec("b", "2026-12-02T10:00:00Z"));
  assert.deepEqual(ler(st).map((e) => e.id), ["b", "a"]);
});

test("o mesmo id não duplica", () => {
  const st = memoria();
  adicionar(st, exec("a", "2026-12-01T10:00:00Z"));
  adicionar(st, exec("a", "2026-12-01T10:00:00Z"));
  assert.equal(ler(st).length, 1);
});

test("limite de 500: as mais antigas saem", () => {
  const st = memoria();
  for (let i = 0; i < MAX_EXECUCOES + 5; i++) adicionar(st, exec(`e${i}`, new Date(2026, 0, 1, 0, i).toISOString()));
  const lista = ler(st);
  assert.equal(lista.length, MAX_EXECUCOES);
  assert.equal(lista[0].id, `e${MAX_EXECUCOES + 4}`, "a mais nova fica");
  assert.ok(!lista.some((e) => e.id === "e0"), "a mais velha saiu");
});

test("remover e limpar", () => {
  const st = memoria();
  adicionar(st, exec("a", "2026-12-01T10:00:00Z"));
  adicionar(st, exec("b", "2026-12-02T10:00:00Z"));
  assert.deepEqual(remover(st, "a").map((e) => e.id), ["b"]);
  limpar(st);
  assert.deepEqual(ler(st), []);
});

test("dados corrompidos viram lista vazia ou ignoram só os itens ruins", () => {
  const st = memoria();
  st.setItem(CHAVE_HISTORICO, "{não é json");
  assert.deepEqual(ler(st), []);
  st.setItem(CHAVE_HISTORICO, '{"x":1}');
  assert.deepEqual(ler(st), []);
  st.setItem(CHAVE_HISTORICO, JSON.stringify([exec("ok", "2026-12-01T10:00:00Z"), { id: 5 }, null, { id: "x", quando: "lixo", locais: [] }]));
  assert.deepEqual(ler(st).map((e) => e.id), ["ok"]);
});

test("armazenamento que lança erro não derruba o app", () => {
  const quebrado: Armazenamento = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
    removeItem() { throw new Error("SecurityError"); },
  };
  const st = protegido(quebrado);
  assert.equal(st.getItem("x"), null);
  assert.doesNotThrow(() => st.setItem("x", "1"));
  assert.doesNotThrow(() => st.removeItem("x"));
  assert.deepEqual(adicionar(st, exec("a", "2026-12-01T10:00:00Z")).map((e) => e.id), ["a"], "não grava, mas não quebra");
  assert.deepEqual(ler(st), []);
});

test("sem localStorage (Node): cai para a memória temporária", () => {
  const { st, disponivel } = armazenamentoDoNavegador();
  assert.equal(disponivel, false);
  st.setItem("k", "v");
  assert.equal(st.getItem("k"), "v");
});

test("filtros por período e por local", () => {
  const agora = Date.parse("2026-12-10T12:00:00Z");
  const lista = [
    exec("hoje", "2026-12-10T10:00:00Z", ["cloudflare", "mlab:BR-SP"]),
    exec("5dias", "2026-12-05T10:00:00Z", ["cloudflare"]),
    exec("40dias", "2026-11-01T10:00:00Z", ["mlab:BR-SC"]),
  ];
  assert.deepEqual(filtrar(lista, { agora }).map((e) => e.id), ["hoje", "5dias", "40dias"]);
  assert.deepEqual(filtrar(lista, { agora, dias: 1 }).map((e) => e.id), ["hoje"]);
  assert.deepEqual(filtrar(lista, { agora, dias: 7 }).map((e) => e.id), ["hoje", "5dias"]);
  assert.deepEqual(filtrar(lista, { agora, localId: "mlab:BR-SP" }).map((e) => e.id), ["hoje"]);
  assert.deepEqual(filtrar(lista, { agora, dias: 30, localId: "cloudflare" }).map((e) => e.id), ["hoje", "5dias"]);
  assert.deepEqual(locaisPresentes(lista).map((l) => l.id), ["cloudflare", "mlab:BR-SP", "mlab:BR-SC"]);
});

test("cota diária da M-Lab: 40 por dia, zera no dia seguinte", () => {
  const st = memoria();
  const dia1 = new Date(2026, 11, 2, 10, 0);
  const dia2 = new Date(2026, 11, 3, 0, 5);
  assert.equal(LIMITE_DIA, 40);
  assert.equal(usadosHoje(st, dia1), 0);
  registrarUso(st, 38, dia1);
  assert.equal(restantesHoje(st, dia1), 2);
  assert.equal(podeTestar(st, 2, dia1), true);
  assert.equal(podeTestar(st, 3, dia1), false);
  registrarUso(st, 2, dia1);
  assert.equal(podeTestar(st, 1, dia1), false);
  assert.equal(usadosHoje(st, dia2), 0, "outro dia, conta nova");
  assert.equal(diaLocal(dia1), "2026-12-02");
  st.setItem("speedping:mlab-cota:v1", "lixo");
  assert.equal(usadosHoje(st, dia1), 0, "contagem corrompida vira zero");
});

test("aceite da política da M-Lab fica guardado", () => {
  const st = memoria();
  assert.equal(aceitouPolitica(st), false);
  aceitarPolitica(st);
  assert.equal(aceitouPolitica(st), true);
});
