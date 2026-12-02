import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VERSAO } from "../src/versao.ts";

const raiz = (p: string) => new URL(`../${p}`, import.meta.url);
const pacote = JSON.parse(readFileSync(raiz("package.json"), "utf8"));

test("a versão do package.json tem o formato x.y.z", () => {
  assert.match(pacote.version, /^\d+\.\d+\.\d+$/);
});

test("package-lock.json tem a mesma versão", () => {
  const lock = JSON.parse(readFileSync(raiz("package-lock.json"), "utf8"));
  assert.equal(lock.version, pacote.version);
  assert.equal(lock.packages[""].version, pacote.version);
});

test("o vite injeta a versão do package.json (fora do Vite, 'dev')", () => {
  assert.equal(VERSAO, "dev");
  const cfg = readFileSync(raiz("vite.config.ts"), "utf8");
  assert.match(cfg, /__VERSAO__: JSON\.stringify\(pacote\.version\)/);
});

test("a landing e a privacidade citam a versão atual", () => {
  const sobre = readFileSync(raiz("public/sobre/index.html"), "utf8");
  assert.ok(sobre.includes(`"softwareVersion": "${pacote.version}"`), "softwareVersion da /sobre/ desatualizada");
});

test("o README cita a versão atual", () => {
  const readme = readFileSync(raiz("README.md"), "utf8");
  assert.ok(readme.includes(pacote.version), "README sem a versão");
});
