/*
 * Fumaça do SpeedPing num Chrome/Edge headless de verdade (CDP).
 *
 *   node scripts/fumaca.mjs                          contra o `vite preview` (http://localhost:4181), com a CSP do netlify.toml
 *   node scripts/fumaca.mjs --url=https://...        contra o site publicado (passa pelo portão anti-robô)
 *   node scripts/fumaca.mjs --so-pagina              só carrega a página (sem rodar o teste)
 *   node scripts/fumaca.mjs --locais=cloudflare,mlab:BR-SC,mlab:BR-SP   locais do teste (de 1 a 3)
 *   node scripts/fumaca.mjs --perda-local --url=http://localhost:5173/  (com `npm run dev`) mede a perda de pacotes
 *                                                    de verdade por WebRTC com candidatos locais, sem TURN
 *
 * Roda um teste COMPLETO na rede real (usa dados e, nos locais M-Lab, conta no limite de 40 por dia),
 * em modo rápido (5 s por fase). Confere: versão na tela, rede identificada, download/upload/ping
 * maiores que zero em cada local, histórico, exportação CSV, layout sem rolagem horizontal em 390 px
 * e nenhuma violação de CSP no console.
 */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { get } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
const URL_APP = (arg("url") ?? "http://localhost:4181").replace(/\/?$/, "/");
const SO_PAGINA = process.argv.includes("--so-pagina");
const PERDA_LOCAL = process.argv.includes("--perda-local");
const CAPTURAS = arg("capturas"); // pasta para salvar capturas de tela (inspeção visual)
const LOCAIS = (arg("locais") ?? "cloudflare,mlab:BR-SC,mlab:BR-SP").split(",").filter(Boolean);
const versao = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const chrome = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find((c) => existsSync(c));
if (!chrome) {
  console.log("Nenhum Chrome/Edge encontrado; defina CHROME=caminho.");
  process.exit(2);
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const falhas = [];
const ok = (cond, msg) => {
  console.log(`${cond ? "ok    " : "FALHOU"} ${msg}`);
  if (!cond) falhas.push(msg);
};

const perfil = join(tmpdir(), "speedping-fumaca-perfil");
const downloads = mkdtempSync(join(tmpdir(), "speedping-fumaca-"));
rmSync(perfil, { recursive: true, force: true });
// Porta sorteada: outra instância do Chrome na mesma porta faz a fumaça falar com o navegador errado.
const porta = 9400 + Math.floor(Math.random() * 500);
const nav = spawn(chrome, ["--headless=new", `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`, "--no-first-run",
  "--no-default-browser-check", "--disable-component-update", "--window-size=1280,900",
  // Sem isso o Chrome esconde o IP local atrás de nomes mDNS e o loopback WebRTC sem TURN não fecha.
  "--disable-features=WebRtcHideLocalIpsWithMdns", "about:blank"], { stdio: "ignore" });
let alvo;
for (let i = 0; i < 50 && !alvo; i++) {
  try {
    alvo = (await (await fetch(`http://127.0.0.1:${porta}/json`)).json()).find((t) => t.type === "page");
  } catch { /* abrindo */ }
  await espera(200);
}
if (!alvo) throw new Error("não conectou ao navegador");
const ws = new WebSocket(alvo.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pend = new Map();
const erros = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) {
    const p = pend.get(m.id);
    pend.delete(m.id);
    m.error ? p.no(new Error(m.error.message)) : p.ok(m.result);
  } else if (m.method === "Runtime.exceptionThrown") {
    erros.push("exceção: " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
  } else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") {
    erros.push("log: " + m.params.entry.text + (m.params.entry.url ? ` (${m.params.entry.url})` : ""));
  }
});
const cdp = (method, params = {}, ms = 30000) => new Promise((res, no) => {
  const id = ++seq;
  const t = setTimeout(() => {
    pend.delete(id);
    no(new Error(`${method}: sem resposta`));
  }, ms);
  pend.set(id, { ok: (v) => (clearTimeout(t), res(v)), no: (e) => (clearTimeout(t), no(e)) });
  ws.send(JSON.stringify({ id, method, params }));
});
const avaliar = async (expr) => {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, 120000);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const aguardar = async (expr, ms = 30000) => {
  for (const fim = Date.now() + ms; Date.now() < fim; await espera(250)) {
    try {
      if (await avaliar(expr)) return true;
    } catch { /* página trocando */ }
  }
  return false;
};
const capturar = async (nome) => {
  if (!CAPTURAS) return;
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(CAPTURAS, { recursive: true });
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(join(CAPTURAS, nome + ".png"), Buffer.from(data, "base64"));
};
const clicar = (seletor) => avaliar(`document.querySelector(${JSON.stringify(seletor)}).click()`);
const definir = (id, valor) => avaliar(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(valor)}; e.dispatchEvent(new Event('change')); return e.value; })()`);

/** Espera um download novo terminar e devolve o caminho. */
async function baixado(antes) {
  for (let i = 0; i < 100; i++) {
    const novos = readdirSync(downloads).filter((f) => !antes.includes(f) && !f.endsWith(".crdownload") && !f.endsWith(".tmp"));
    if (novos.length) return join(downloads, novos[0]);
    await espera(200);
  }
  return null;
}

try {
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Log.enable");
  await cdp("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });

  if (arg("url") && /^https:/.test(URL_APP)) {
    // Site publicado: sem o cookie do portão, robô leva a página do desafio e arquivo leva 403.
    // O fetch do Node sempre manda sec-fetch-mode: cors; para simular uma navegação, https.get.
    const html = await new Promise((res, no) => {
      get(URL_APP, { headers: { accept: "text/html", "sec-fetch-mode": "navigate" } }, (r) => {
        let corpo = "";
        r.setEncoding("utf8");
        r.on("data", (d) => (corpo += d));
        r.on("end", () => res(corpo));
      }).on("error", no);
    });
    ok(/Verificando que você não é um robô/.test(html), "portão anti-robô na entrada");
    const js = await fetch(new URL("assets/", URL_APP), { headers: { "sec-fetch-mode": "cors" } });
    ok(js.status === 403, `arquivo sem passe recusado (${js.status})`);
    const sobre = await fetch(new URL("sobre/", URL_APP), { headers: { "user-agent": "Googlebot/2.1" } });
    ok(sobre.status === 200 && !/noindex/.test(sobre.headers.get("x-robots-tag") ?? ""), "/sobre/ indexável sem passe");
    const priv = await fetch(new URL("privacidade/", URL_APP), { headers: { "user-agent": "Googlebot/2.1" } });
    ok(priv.status === 200, "/privacidade/ pública sem passe");
    const turn = await fetch(new URL("api/turn", URL_APP), { method: "POST", headers: { origin: new URL(URL_APP).origin } });
    ok(turn.status === 403, `/api/turn sem passe recusado (${turn.status})`);
  }

  await cdp("Page.navigate", { url: URL_APP });
  // O portão (se houver) resolve a prova de trabalho e recarrega sozinho.
  ok(await aguardar("!!document.getElementById('versao')?.textContent", 60000), "app carregou (portão resolvido, se houver)");
  ok(await avaliar("document.getElementById('versao').textContent") === `v${versao}`, `versão v${versao} na tela`);

  if (PERDA_LOCAL) {
    // Só o canal WebRTC: dois pares na mesma página, candidatos locais, sem TURN. Prova o encanamento
    // (abre o canal, numera, mede atraso e fecha a conta). A perda esperada, em loopback, é 0%.
    const r = await avaliar(`(async () => {
      const m = await import('/src/medicao/perda.ts');
      return await m.medirPerda({ iceServers: [], politica: 'all', duracaoMs: 3000, pacotesPorSegundo: 20 });
    })()`);
    console.log("       " + JSON.stringify(r));
    ok(r.enviados === 60, `enviou 60 pacotes (${r.enviados})`);
    ok(r.recebidos >= 58, `recebeu quase todos em loopback (${r.recebidos})`);
    ok(r.perdaPct != null && r.perdaPct <= 5, `perda em loopback ${r.perdaPct}%`);
    ok(r.rttMs != null && r.rttMs < 50, `latência de loopback ${r.rttMs} ms`);
  } else if (!SO_PAGINA) {
    ok(await avaliar("document.querySelectorAll('#local-1 option').length > 20"), "lista de locais carregada");
    // Locais, modo rápido, 4 conexões, aceite da M-Lab.
    for (let i = 0; i < 3; i++) await definir(`local-${i + 1}`, LOCAIS[i] ?? "");
    await definir("duracao", "5");
    await definir("fluxos", "4");
    await avaliar(`(() => { const a = document.getElementById('aceite-mlab'); a.checked = true; a.dispatchEvent(new Event('change')); })()`);
    ok(!(await avaliar("document.getElementById('iniciar').disabled")), "botão Iniciar habilitado");
    await capturar("teste-inicial");
    const t0 = Date.now();
    await clicar("#iniciar");
    ok(await aguardar("document.getElementById('resultado').dataset.estado === 'rodando'", 10000), "teste começou");
    ok(await aguardar("!document.getElementById('cancelar').hidden", 5000), "botão Cancelar aparece");
    ok(await aguardar("document.getElementById('resultado').dataset.estado === 'pronto'", 240000), "teste terminou");
    console.log(`       (levou ${Math.round((Date.now() - t0) / 1000)} s)`);

    const cartoes = await avaliar(`[...document.querySelectorAll('#resultado article[data-local-id]')].map(c => ({
      id: c.dataset.localId, titulo: c.querySelector('h3')?.textContent,
      servidor: c.querySelector('.servidor')?.textContent,
      erro: c.querySelector('.erro')?.textContent ?? null,
      m: Object.fromEntries([...c.querySelectorAll('[data-metrica]')].map(x => [x.dataset.metrica, x.dataset.valor === '' ? null : Number(x.dataset.valor)])) }))`);
    ok(cartoes.length === LOCAIS.length, `${LOCAIS.length} cartão(ões) de local (${cartoes.length})`);
    for (const c of cartoes) {
      console.log(`       ${c.titulo} | ${c.servidor} | ${JSON.stringify(c.m)}${c.erro ? " | ERRO: " + c.erro : ""}`);
      ok(!c.erro, `${c.id}: sem erro`);
      ok(c.m.download > 0, `${c.id}: download > 0 (${c.m.download} Mbps)`);
      ok(c.m.upload > 0, `${c.id}: upload > 0 (${c.m.upload} Mbps)`);
      ok(c.m.ping > 0 && c.m.ping < 2000, `${c.id}: ping plausível (${c.m.ping} ms)`);
      ok(c.m.jitter != null && c.m.jitter >= 0, `${c.id}: jitter medido (${c.m.jitter} ms)`);
      ok(!!c.servidor, `${c.id}: servidor identificado`);
    }
    await capturar("teste-resultado");
    const rede = await avaliar("document.querySelector('[data-rede]')?.textContent ?? ''");
    console.log(`       rede: ${rede}`);
    ok(/\d+\.\d+\.\d+\.\d+|:/.test(rede), "IP público identificado");
    const perda = await avaliar(`(() => { const p = document.querySelector('.cartao-perda'); return p ? { estado: p.dataset.estado, texto: p.textContent } : null; })()`);
    console.log(`       perda: ${perda?.estado} | ${perda?.texto?.slice(0, 160)}`);
    ok(!!perda && ["pronto", "indisponivel"].includes(perda.estado), "cartão de perda de pacotes presente");

    // Histórico
    const guardado = await avaliar("JSON.parse(localStorage.getItem('speedping:historico:v1') || '[]').length");
    ok(guardado === 1, `histórico guardou 1 teste (${guardado})`);
    await clicar("#aba-historico");
    ok(await aguardar("document.querySelectorAll('#tabela-historico tbody tr[data-exec]').length === " + LOCAIS.length, 5000),
      `tabela com ${LOCAIS.length} linha(s)`);
    await capturar("historico");
    const cota = await avaliar("JSON.parse(localStorage.getItem('speedping:mlab-cota:v1') || '{}').n");
    ok(cota === LOCAIS.filter((l) => l.startsWith("mlab:")).length, `cota M-Lab contou os locais usados (${cota})`);

    // Exportação
    const antes = readdirSync(downloads);
    await clicar("#exportar-csv");
    const csv = await baixado(antes);
    ok(!!csv, `CSV baixado (${csv ? csv.split(/[\\/]/).pop() : "nada"})`);
    if (csv) {
      const bruto = readFileSync(csv);
      ok(bruto[0] === 0xef && bruto[1] === 0xbb && bruto[2] === 0xbf, "CSV começa com BOM UTF-8");
      const linhas = bruto.toString("utf8").replace(/^\uFEFF/, "").trim().split("\r\n");
      ok(linhas.length === 1 + LOCAIS.length, `CSV com cabeçalho + ${LOCAIS.length} linha(s) (${linhas.length})`);
    }
    const antes2 = readdirSync(downloads);
    await clicar("#exportar-json");
    const js = await baixado(antes2);
    ok(!!js && JSON.parse(readFileSync(js, "utf8")).execucoes.length === 1, "JSON baixado com 1 execução");

    // Layout no celular: sem rolagem horizontal em nenhuma aba.
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const aba of ["teste", "historico", "ajuda"]) {
      await clicar(`#aba-${aba}`);
      await espera(300);
      const [sw, iw] = await avaliar("[document.documentElement.scrollWidth, window.innerWidth]");
      ok(sw <= iw + 1, `celular 390 px, aba ${aba}: sem rolagem horizontal (${sw} <= ${iw})`);
      await capturar(`celular-${aba}`);
    }
  }

  // O `vite preview` não roda as Functions do Netlify: o 404 de /api/turn é esperado (a tela mostra
  // "perda indisponível"). O 503 vale enquanto o site não tem CF_TURN_KEY_ID/CF_TURN_API_TOKEN.
  const emPreview = /^http:\/\/localhost:4181\//.test(URL_APP);
  for (let i = erros.length - 1; i >= 0; i--) if (/\/api\/turn/.test(erros[i]) && ((emPreview && /404/.test(erros[i])) || /503/.test(erros[i]))) erros.splice(i, 1);
  // O beacon do Cloudflare Web Analytics só aceita o domínio de produção (CORS): em localhost o erro é esperado.
  if (!URL_APP.startsWith("https://speedping.biazin.com.br/")) for (let i = erros.length - 1; i >= 0; i--) if (erros[i].includes("cloudflareinsights.com/cdn-cgi/rum")) erros.splice(i, 1);
  const csp = erros.filter((e) => /Content Security Policy|Refused|Permissions policy/.test(e));
  ok(csp.length === 0, `sem violação de CSP/permissão${csp.length ? ": " + csp.join(" | ") : ""}`);
  const outros = erros.filter((e) => !csp.includes(e));
  ok(outros.length === 0, `sem erro de console${outros.length ? ": " + outros.join(" | ") : ""}`);
} catch (e) {
  ok(false, "roteiro: " + e.message);
  if (erros.length) console.log("Erros do navegador:", erros);
} finally {
  ws.close();
  // No Windows, kill() só derruba o processo pai; o Chrome deixa filhos rodando.
  if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(nav.pid), "/T", "/F"], { stdio: "ignore" });
  else nav.kill();
  rmSync(downloads, { recursive: true, force: true });
}
console.log(falhas.length ? `\n${falhas.length} FALHA(S)` : "\nFUMAÇA OK");
process.exit(falhas.length ? 1 : 0);
