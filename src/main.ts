import "./estilo.css";
import { armazenamentoDoNavegador } from "./armazenamento.ts";
import { adicionar as guardar } from "./historico.ts";
import { criarTelaAjuda } from "./ui/ajuda.ts";
import { h } from "./ui/dom.ts";
import { criarTelaHistorico } from "./ui/historico.ts";
import { criarTelaTeste } from "./ui/teste.ts";
import { NOME, VERSAO } from "./versao.ts";

const { st, disponivel } = armazenamentoDoNavegador();

const historico = criarTelaHistorico(st, disponivel);
const teste = criarTelaTeste({
  st,
  aoConcluir: (e) => {
    guardar(st, e);
    historico.atualizar();
  },
});
const ajuda = criarTelaAjuda();

const ABAS = [
  { id: "teste", nome: "Teste", el: teste },
  { id: "historico", nome: "Histórico", el: historico.el },
  { id: "ajuda", nome: "Como funciona", el: ajuda },
] as const;

const botoes = ABAS.map((a) => h("button", { type: "button", role: "tab", id: `aba-${a.id}`, "aria-controls": a.id, onclick: () => abrir(a.id) }, a.nome));

function abrir(id: string, atualizarHash = true) {
  const alvo = ABAS.find((a) => a.id === id) ?? ABAS[0];
  ABAS.forEach((a, i) => {
    a.el.hidden = a !== alvo;
    botoes[i].setAttribute("aria-selected", String(a === alvo));
    botoes[i].classList.toggle("ativa", a === alvo);
  });
  if (alvo.id === "historico") historico.atualizar();
  if (atualizarHash) history.replaceState(null, "", `#${alvo.id}`);
}

ABAS.forEach((a) => a.el.setAttribute("id", a.id));

document.getElementById("app")!.append(
  h("header", { class: "topo" },
    h("div", { class: "marca" },
      h("img", { src: "/favicon.svg", alt: "", width: 36, height: 36 }),
      h("div", null, h("h1", null, NOME), h("p", { class: "lema" }, "Velocidade, ping, jitter e perda de pacotes"))),
    h("span", { class: "versao", id: "versao", title: "Versão do SpeedPing" }, `v${VERSAO}`),
  ),
  h("nav", { class: "abas", role: "tablist", "aria-label": "Seções" }, ...botoes),
  h("main", null, teste, historico.el, ajuda),
  h("footer", { class: "rodape" },
    h("span", null, `${NOME} ${VERSAO} · código aberto (MIT) · `),
    h("a", { href: "https://github.com/RicardoBiazin/SpeedPing", target: "_blank", rel: "noopener" }, "GitHub"),
    h("span", null, " · "),
    h("a", { href: "/privacidade/", target: "_blank", rel: "noopener" }, "Privacidade"),
  ),
);

abrir(location.hash.replace("#", ""), false);
window.addEventListener("hashchange", () => abrir(location.hash.replace("#", ""), false));
