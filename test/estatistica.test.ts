import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aquecimentoMs, arredondar, jitter, mbps, mbpsEstavel, mbpsRecente, media, mediana, percentual,
} from "../src/medicao/estatistica.ts";

test("mediana e média", () => {
  assert.equal(mediana([]), null);
  assert.equal(mediana([5]), 5);
  assert.equal(mediana([9, 1, 5]), 5);
  assert.equal(mediana([1, 2, 3, 10]), 2.5);
  assert.equal(media([2, 4, 6]), 4);
  assert.equal(media([]), null);
});

test("jitter é a média da diferença absoluta entre amostras consecutivas", () => {
  assert.equal(jitter([]), null);
  assert.equal(jitter([10]), null);
  assert.equal(jitter([10, 10, 10]), 0);
  // |20-10| + |15-20| + |15-15| = 15, sobre 3 diferenças
  assert.equal(jitter([10, 20, 15, 15]), 5);
});

test("mbps: bytes e milissegundos", () => {
  assert.equal(mbps(12_500_000, 1000), 100);
  assert.equal(mbps(0, 1000), 0);
  assert.equal(mbps(1000, 0), 0);
  assert.equal(mbps(-5, 1000), 0);
});

test("mbpsEstavel descarta o aquecimento", () => {
  // 0-2 s: lento (2 MB). 2-10 s: 100 MB/s constante.
  const amostras = [{ t: 0, bytes: 0 }, { t: 2000, bytes: 2_000_000 }, { t: 6000, bytes: 402_000_000 }, { t: 10_000, bytes: 802_000_000 }];
  const v = mbpsEstavel(amostras, 2000)!;
  assert.ok(Math.abs(v - 800) < 0.001, `esperado 800 Mbps, veio ${v}`);
  // Sem descartar, a média inteira seria menor.
  assert.ok(mbpsEstavel(amostras, 0)! < v);
});

test("mbpsEstavel: teste curto demais volta para a média inteira", () => {
  const amostras = [{ t: 0, bytes: 0 }, { t: 400, bytes: 5_000_000 }, { t: 800, bytes: 10_000_000 }];
  // O aquecimento (2 s) passa do fim: usa tudo.
  assert.equal(mbpsEstavel(amostras, 2000), mbps(10_000_000, 800));
  assert.equal(mbpsEstavel([], 1000), null);
  assert.equal(mbpsEstavel([{ t: 0, bytes: 0 }], 1000), null);
});

test("mbpsEstavel aceita amostras fora de ordem", () => {
  const a = [{ t: 4000, bytes: 4_000_000 }, { t: 0, bytes: 0 }, { t: 2000, bytes: 1_000_000 }];
  // Ordenado: 0, 2000, 4000. Aquecimento de 1 s: começa na amostra de 2 s (1 MB) e vai até 4 s (4 MB).
  assert.equal(mbpsEstavel(a, 1000), mbps(3_000_000, 2000));
});

test("mbpsRecente olha só a janela final", () => {
  const a = [{ t: 0, bytes: 0 }, { t: 1000, bytes: 1_000_000 }, { t: 2000, bytes: 11_000_000 }];
  assert.equal(mbpsRecente(a, 900), mbps(10_000_000, 1000));
  assert.equal(mbpsRecente([{ t: 0, bytes: 0 }]), 0);
});

test("aquecimento: 25% da duração, entre 0,8 e 2,5 s", () => {
  assert.equal(aquecimentoMs(5000), 1250);
  assert.equal(aquecimentoMs(10_000), 2500);
  assert.equal(aquecimentoMs(15_000), 2500);
  assert.equal(aquecimentoMs(1000), 800);
});

test("arredondar e percentual", () => {
  assert.equal(arredondar(1.2345, 1), 1.2);
  assert.equal(arredondar(null), null);
  assert.equal(arredondar(NaN), null);
  assert.equal(percentual(1, 200), 0.5);
  assert.equal(percentual(0, 200), 0);
  assert.equal(percentual(1, 0), null);
});
