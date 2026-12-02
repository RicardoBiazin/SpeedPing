/** Tela "Teste": escolha dos 1 a 3 locais, execução com ponteiro e os cartões de resultado. */

import { aceitarPolitica, aceitouPolitica, LIMITE_DIA, podeTestar, registrarUso, restantesHoje, usadosHoje } from "../cota.ts";
import type { Armazenamento } from "../armazenamento.ts";
import { nomeDoArquivo, paraCsv, paraJson } from "../exportar.ts";
import {
  fmtBytes, fmtMbps, fmtMs, fmtPct, nivelJitter, nivelPerda, nivelPing, type Nivel,
} from "../formato.ts";
import {
  idDoLocal, MAX_LOCAIS, PAISES, quantosMlab, rotulo, selecaoDoId, UFS, validarSelecao, type Selecao,
} from "../locais.ts";
import { executar, type Evento } from "../medicao/orquestrador.ts";
import type { Execucao, Rede, ResultadoLocal, ResultadoPerda } from "../tipos.ts";
import { VERSAO } from "../versao.ts";
import { baixarArquivo, h, limpar } from "./dom.ts";
import { criarVelocimetro } from "./velocimetro.ts";

export interface ContextoTeste {
  st: Armazenamento;
  /** Chamado quando um teste termina, para o histórico guardar. */
  aoConcluir(e: Execucao): void;
}

interface Prefs {
  slots: string[];
  duracaoS: number;
  fluxos: number;
  perda: boolean;
}

const CHAVE_PREFS = "speedping:prefs:v1";
const PADRAO: Prefs = { slots: ["cloudflare", "", ""], duracaoS: 10, fluxos: 6, perda: true };

function lerPrefs(st: Armazenamento): Prefs {
  try {
    const j = JSON.parse(st.getItem(CHAVE_PREFS) ?? "null") as Partial<Prefs> | null;
    if (!j) return { ...PADRAO };
    const slots = Array.isArray(j.slots) ? j.slots.slice(0, MAX_LOCAIS).map((s) => (typeof s === "string" ? s : "")) : PADRAO.slots;
    while (slots.length < MAX_LOCAIS) slots.push("");
    if (!slots[0]) slots[0] = "cloudflare";
    return {
      slots,
      duracaoS: [5, 10, 15].includes(Number(j.duracaoS)) ? Number(j.duracaoS) : PADRAO.duracaoS,
      fluxos: Number.isInteger(j.fluxos) && j.fluxos! >= 1 && j.fluxos! <= 8 ? j.fluxos! : PADRAO.fluxos,
      perda: j.perda !== false,
    };
  } catch {
    return { ...PADRAO };
  }
}

const TEXTO_NIVEL: Record<Nivel, string> = { ok: "bom", atencao: "atenção", ruim: "ruim" };

function metrica(nome: string, chave: string, valor: string, unidade: string, bruto: number | null, nivel: Nivel | null = null) {
  return h("div", { class: `metrica${nivel ? ` nivel-${nivel}` : ""}`, "data-metrica": chave, "data-valor": bruto == null ? "" : String(bruto) },
    h("span", { class: "metrica-nome" }, nome),
    h("span", { class: "metrica-valor" }, valor, bruto == null ? null : h("small", null, ` ${unidade}`)),
    nivel ? h("span", { class: "metrica-nivel" }, TEXTO_NIVEL[nivel]) : null,
  );
}

export function cartaoLocal(r: ResultadoLocal | null, nome: string, estado: "espera" | "rodando" | "pronto"): HTMLElement {
  const alertas: string[] = [];
  if (r && nivelJitter(r.jitterMs) && nivelJitter(r.jitterMs) !== "ok") {
    alertas.push("Jitter acima de 30 ms: a conexão oscila e pode atrapalhar jogos online e videochamadas.");
  }
  if (r && r.retransmissaoPct != null && r.retransmissaoPct > 5) {
    alertas.push("Muitas retransmissões TCP com a linha cheia: o caminho até esse servidor perde pacotes sob carga (comum em Wi-Fi ruim ou rede congestionada).");
  }
  return h("article", { class: `cartao estado-${estado}`, "data-local-id": r?.id ?? "", "data-estado": estado },
    h("header", null,
      h("h3", null, r?.rotulo ?? nome),
      estado === "rodando" ? h("span", { class: "selo" }, "testando…") : estado === "espera" ? h("span", { class: "selo selo-quieto" }, "aguardando") : null,
    ),
    r?.servidor ? h("p", { class: "servidor" }, "Servidor: ", h("strong", null, r.servidor.nome), r.servidor.maquina ? h("span", { class: "maquina" }, ` · ${r.servidor.maquina}`) : null) : null,
    h("div", { class: "metricas" },
      metrica("Download", "download", fmtMbps(r?.downloadMbps), "Mbps", r?.downloadMbps ?? null),
      metrica("Upload", "upload", fmtMbps(r?.uploadMbps), "Mbps", r?.uploadMbps ?? null),
      metrica("Ping", "ping", fmtMs(r?.pingMs), "ms", r?.pingMs ?? null, nivelPing(r?.pingMs)),
      metrica("Jitter", "jitter", fmtMs(r?.jitterMs), "ms", r?.jitterMs ?? null, nivelJitter(r?.jitterMs)),
    ),
    r?.retransmissaoPct != null ? h("p", { class: "nota" }, `Retransmissão TCP sob carga: ${fmtPct(r.retransmissaoPct)} (com a linha cheia, 1 a 3% é normal)`) : null,
    r && r.bytes > 0 ? h("p", { class: "nota" }, `Dados usados neste local: ${fmtBytes(r.bytes)}`) : null,
    ...alertas.map((a) => h("p", { class: "alerta" }, a)),
    r?.erro ? h("p", { class: "erro" }, r.erro) : null,
  );
}

export function cartaoPerda(p: ResultadoPerda | null, motivo: string | null, rodando: boolean): HTMLElement {
  const nivel = nivelPerda(p?.perdaPct);
  return h("article", { class: `cartao cartao-perda${rodando ? " estado-rodando" : ""}`, "data-estado": rodando ? "rodando" : p ? "pronto" : "indisponivel" },
    h("header", null, h("h3", null, "Perda de pacotes (UDP)"), rodando ? h("span", { class: "selo" }, "testando…") : null),
    h("div", { class: "metricas" },
      metrica("Perda", "perda", fmtPct(p?.perdaPct), "", p?.perdaPct ?? null, nivel),
      metrica("Atrasados (>200 ms)", "atrasados", fmtPct(p?.atrasadosPct), "", p?.atrasadosPct ?? null),
      metrica("Latência UDP", "rtt-udp", fmtMs(p?.rttMs), "ms", p?.rttMs ?? null),
      metrica("Jitter UDP", "jitter-udp", fmtMs(p?.jitterMs), "ms", p?.jitterMs ?? null, nivelJitter(p?.jitterMs)),
    ),
    p ? h("p", { class: "nota" }, `${p.recebidos} de ${p.enviados} pacotes chegaram, pelo caminho até a borda da Cloudflare mais próxima.`) : null,
    p && nivel && nivel !== "ok" ? h("p", { class: "alerta" }, "Qualquer perda de pacotes causa travamentos em vídeos, jogos e chamadas. Teste com cabo de rede para descartar o Wi-Fi.") : null,
    !p && motivo ? h("p", { class: "nota" }, `Não medida: ${motivo}`) : null,
  );
}

export function caixaRede(r: Rede | null): HTMLElement {
  if (!r) return h("p", { class: "nota" }, "Não foi possível identificar sua rede (IP e provedor).");
  const local = [r.cidade, r.regiao, r.pais].filter(Boolean).join(" · ");
  return h("dl", { class: "rede", "data-rede": "1" },
    h("div", null, h("dt", null, "IP público"), h("dd", null, r.ip ?? "—")),
    h("div", null, h("dt", null, "Provedor"), h("dd", null, r.provedor ?? "—", r.asn ? h("small", null, ` ${r.asn}`) : null)),
    h("div", null, h("dt", null, "Localização aproximada"), h("dd", null, local || "—")),
  );
}

export function criarTelaTeste(ctx: ContextoTeste): HTMLElement {
  const prefs = lerPrefs(ctx.st);
  const salvarPrefs = () => ctx.st.setItem(CHAVE_PREFS, JSON.stringify(prefs));

  // ---- locais
  const selects: HTMLSelectElement[] = [];
  for (let i = 0; i < MAX_LOCAIS; i++) {
    const s = h("select", { id: `local-${i + 1}`, "aria-label": `Local ${i + 1}` });
    if (i > 0) s.append(h("option", { value: "" }, "— nenhum —"));
    s.append(
      h("option", { value: "cloudflare" }, "Cloudflare · mais próximo"),
      h("optgroup", { label: "M-Lab · estados do Brasil" }, ...UFS.map(([c, n]) => h("option", { value: `mlab:${c}` }, `${n} (${c.slice(3)})`))),
      h("optgroup", { label: "M-Lab · outros países" }, ...PAISES.map(([c, n]) => h("option", { value: `mlab:${c}` }, n))),
    );
    s.value = prefs.slots[i] ?? "";
    if (s.value !== (prefs.slots[i] ?? "")) s.value = i === 0 ? "cloudflare" : "";
    selects.push(s);
  }
  const duracao = h("select", { id: "duracao", "aria-label": "Duração por fase" },
    h("option", { value: "5" }, "Rápido · 5 s por fase"), h("option", { value: "10" }, "Normal · 10 s por fase"), h("option", { value: "15" }, "Longo · 15 s por fase"));
  duracao.value = String(prefs.duracaoS);
  const fluxos = h("select", { id: "fluxos", "aria-label": "Conexões simultâneas" },
    ...[1, 2, 4, 6, 8].map((n) => h("option", { value: String(n) }, n === 1 ? "1 conexão" : `${n} conexões`)));
  fluxos.value = String(prefs.fluxos);
  const perda = h("input", { type: "checkbox", id: "medir-perda", checked: prefs.perda });

  const aviso = h("p", { class: "erro", role: "alert", hidden: true });
  const estimativa = h("p", { class: "nota" });
  const aceite = h("input", { type: "checkbox", id: "aceite-mlab", checked: aceitouPolitica(ctx.st) });
  const cota = h("span", { class: "nota" });
  const blocoMlab = h("div", { class: "caixa-mlab", hidden: true },
    h("p", null, h("strong", null, "Sobre os servidores da M-Lab. "),
      "O Measurement Lab publica, em um banco de dados aberto, os resultados dos testes feitos nos servidores dele, ",
      h("strong", null, "inclusive o seu endereço IP"), ". Também pede no máximo 40 testes por dia por pessoa."),
    h("label", { class: "linha" }, aceite, h("span", null, "Entendi e aceito. ", h("a", { href: "/privacidade/", target: "_blank", rel: "noopener" }, "Política de privacidade"))),
    h("p", { class: "nota" }, cota),
  );
  const iniciar = h("button", { type: "button", class: "primario", id: "iniciar" }, "Iniciar teste");
  const cancelar = h("button", { type: "button", id: "cancelar", hidden: true }, "Cancelar");

  function selecoes(): Selecao[] {
    return selects.map((s) => selecaoDoId(s.value)).filter((s): s is Selecao => s != null);
  }

  function atualizar() {
    const sel = selecoes();
    const problema = validarSelecao(sel);
    aviso.hidden = !problema;
    aviso.textContent = problema ?? "";
    const m = quantosMlab(sel);
    blocoMlab.hidden = m === 0;
    cota.textContent = `Hoje: ${usadosHoje(ctx.st)} de ${LIMITE_DIA} testes da M-Lab usados neste navegador.`;
    const dur = Number(duracao.value);
    const mb = Math.round(dur * 2 * 12.5 * sel.length);
    estimativa.textContent = `Cada local baixa e envia dados por ${dur} s cada. Estimativa de consumo: cerca de ${mb} MB para cada 100 Mbps de velocidade da sua conexão.`;
    iniciar.disabled = emAndamento || !!problema;
    prefs.slots = selects.map((s) => s.value);
    prefs.duracaoS = dur;
    prefs.fluxos = Number(fluxos.value);
    prefs.perda = perda.checked;
    salvarPrefs();
  }
  for (const el of [...selects, duracao, fluxos, perda]) el.addEventListener("change", atualizar);
  aceite.addEventListener("change", () => { if (aceite.checked) aceitarPolitica(ctx.st); });

  // ---- execução
  const velocimetro = criarVelocimetro();
  const etapa = h("p", { class: "etapa", "aria-live": "polite" }, "");
  const barra = h("div", { class: "barra-preenchida" });
  const painel = h("section", { class: "painel-andamento", hidden: true, "data-estado": "parado" },
    velocimetro.el, etapa, h("div", { class: "barra" }, barra),
    h("p", { class: "nota" }, "Mantenha esta aba aberta e à vista: o navegador reduz a velocidade de abas em segundo plano."));
  const resultado = h("section", { class: "resultado", id: "resultado", "data-estado": "vazio", hidden: true });
  let emAndamento = false;
  let controle: AbortController | null = null;
  let ultima: Execucao | null = null;

  function desenharResultado(rede: Rede | null, redeCarregada: boolean, perdaRes: ResultadoPerda | null, motivo: string | null,
    perdaRodando: boolean, mostrarPerda: boolean, locais: Array<{ nome: string; res: ResultadoLocal | null; estado: "espera" | "rodando" | "pronto" }>) {
    limpar(resultado);
    resultado.hidden = false;
    if (redeCarregada) resultado.append(caixaRede(rede));
    if (mostrarPerda) resultado.append(cartaoPerda(perdaRes, motivo, perdaRodando));
    resultado.append(h("div", { class: "cartoes" }, ...locais.map((l) => cartaoLocal(l.res, l.nome, l.estado))));
  }

  async function rodar() {
    const sel = selecoes();
    const problema = validarSelecao(sel);
    if (problema) return;
    const m = quantosMlab(sel);
    if (m > 0) {
      if (!aceite.checked) {
        aviso.hidden = false;
        aviso.textContent = "Para usar servidores da M-Lab, marque o aceite acima.";
        return;
      }
      if (!podeTestar(ctx.st, m)) {
        aviso.hidden = false;
        aviso.textContent = `Limite diário da M-Lab: restam ${restantesHoje(ctx.st)} de ${LIMITE_DIA} testes hoje. Tire um local da M-Lab ou volte amanhã.`;
        return;
      }
      registrarUso(ctx.st, m);
    }
    emAndamento = true;
    controle = new AbortController();
    iniciar.disabled = true;
    cancelar.hidden = false;
    painel.hidden = false;
    painel.dataset.estado = "rodando";
    velocimetro.el.hidden = false;
    ultima = null;
    exportarAtual.hidden = true;
    for (const el of [...selects, duracao, fluxos, perda]) el.disabled = true;

    let rede: Rede | null = null;
    let redeCarregada = false;
    let perdaRes: ResultadoPerda | null = null;
    let motivo: string | null = null;
    let perdaRodando = false;
    const locais = sel.map((s) => ({ nome: rotulo(s), res: null as ResultadoLocal | null, estado: "espera" as "espera" | "rodando" | "pronto" }));
    let idxAtual = -1;
    let faseAtual = "";
    const redesenhar = () => desenharResultado(rede, redeCarregada, perdaRes, motivo, perdaRodando, perda.checked, locais);
    resultado.dataset.estado = "rodando";
    redesenhar();
    velocimetro.zerar("");

    const aoEvento = (ev: Evento) => {
      switch (ev.tipo) {
        case "etapa":
          etapa.textContent = ev.texto;
          barra.style.width = "0%";
          faseAtual = ev.fase;
          perdaRodando = ev.fase === "perda";
          if (ev.localIdx != null) {
            idxAtual = ev.localIdx;
            for (let i = 0; i < locais.length; i++) if (locais[i].estado !== "pronto") locais[i].estado = i === idxAtual ? "rodando" : "espera";
          }
          if (ev.fase === "download") velocimetro.zerar("Download");
          else if (ev.fase === "upload") velocimetro.zerar("Upload");
          else velocimetro.zerar(ev.fase === "ping" ? "Ping" : ev.fase === "perda" ? "Perda de pacotes" : "");
          redesenhar();
          break;
        case "velocidade":
          if (ev.localIdx === idxAtual && ev.fase === faseAtual) {
            velocimetro.definir(ev.mbps, ev.fase === "download" ? "Download" : "Upload");
            barra.style.width = `${Math.round(ev.fracao * 100)}%`;
          }
          break;
        case "perda":
          barra.style.width = `${Math.round(ev.fracao * 100)}%`;
          break;
        case "rede":
          rede = ev.rede;
          redeCarregada = true;
          redesenhar();
          break;
        case "local":
          locais[ev.localIdx].res = ev.resultado;
          redesenhar();
          break;
      }
    };

    try {
      const exec = await executar(
        { locais: sel, duracaoS: Number(duracao.value), fluxos: Number(fluxos.value), medirPerda: perda.checked, versao: VERSAO },
        aoEvento, controle.signal,
      );
      ultima = exec;
      rede = exec.rede;
      redeCarregada = true;
      perdaRes = exec.perda;
      motivo = exec.perdaMotivo;
      perdaRodando = false;
      exec.locais.forEach((r, i) => { locais[i].res = r; locais[i].estado = "pronto"; });
      resultado.dataset.estado = "pronto";
      redesenhar();
      etapa.textContent = `Pronto em ${exec.duracaoS} s. Resultado guardado no histórico deste navegador.`;
      barra.style.width = "100%";
      velocimetro.el.hidden = true;
      exportarAtual.hidden = false;
      ctx.aoConcluir(exec);
    } catch (e) {
      const cancelou = e instanceof DOMException && e.name === "AbortError";
      resultado.dataset.estado = cancelou ? "cancelado" : "erro";
      etapa.textContent = cancelou ? "Teste cancelado." : `O teste falhou: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      emAndamento = false;
      controle = null;
      cancelar.hidden = true;
      painel.dataset.estado = "parado";
      for (const el of [...selects, duracao, fluxos, perda]) el.disabled = false;
      atualizar();
    }
  }

  iniciar.addEventListener("click", () => void rodar());
  cancelar.addEventListener("click", () => controle?.abort());

  const exportarAtual = h("div", { class: "acoes", hidden: true },
    h("button", { type: "button", onclick: () => ultima && baixarArquivo(nomeDoArquivo("csv"), paraCsv([ultima]), "text/csv;charset=utf-8") }, "Exportar este teste (CSV)"),
    h("button", { type: "button", onclick: () => ultima && baixarArquivo(nomeDoArquivo("json"), paraJson([ultima]), "application/json") }, "Exportar este teste (JSON)"));

  const tela = h("div", { class: "tela", "data-tela": "teste" },
    h("section", { class: "bloco" },
      h("h2", null, "Locais de teste"),
      h("p", { class: "nota" }, "Escolha de 1 a 3 locais. Os testes rodam um depois do outro."),
      h("div", { class: "slots" }, ...selects.map((s, i) => h("label", { class: "slot" }, h("span", null, `Local ${i + 1}`), s))),
      aviso,
      h("div", { class: "opcoes" },
        h("label", null, h("span", null, "Duração"), duracao),
        h("label", null, h("span", null, "Conexões"), fluxos),
        h("label", { class: "linha" }, perda, h("span", null, "Medir perda de pacotes")),
      ),
      estimativa,
      blocoMlab,
      h("div", { class: "acoes" }, iniciar, cancelar),
    ),
    painel, resultado, exportarAtual,
  );
  atualizar();
  return tela;
}
