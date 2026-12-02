/*
 * Os "locais" de teste: o visitante escolhe de 1 a 3, e o teste roda em cada um.
 *
 *  - Cloudflare: o ponto de presença mais próximo do visitante (anycast, não dá para escolher o lugar).
 *  - M-Lab: servidores públicos do Measurement Lab. O local é escolhido por estado do Brasil
 *    (código ISO 3166-2, como "BR-SP") ou por país ("US"); o serviço de localização da M-Lab
 *    devolve o servidor mais próximo do centro dessa região.
 */

export type Selecao = { tipo: "cloudflare" } | { tipo: "mlab"; codigo: string };

export const MAX_LOCAIS = 3;

export const UFS: ReadonlyArray<readonly [string, string]> = [
  ["BR-AC", "Acre"], ["BR-AL", "Alagoas"], ["BR-AP", "Amapá"], ["BR-AM", "Amazonas"], ["BR-BA", "Bahia"],
  ["BR-CE", "Ceará"], ["BR-DF", "Distrito Federal"], ["BR-ES", "Espírito Santo"], ["BR-GO", "Goiás"],
  ["BR-MA", "Maranhão"], ["BR-MT", "Mato Grosso"], ["BR-MS", "Mato Grosso do Sul"], ["BR-MG", "Minas Gerais"],
  ["BR-PA", "Pará"], ["BR-PB", "Paraíba"], ["BR-PR", "Paraná"], ["BR-PE", "Pernambuco"], ["BR-PI", "Piauí"],
  ["BR-RJ", "Rio de Janeiro"], ["BR-RN", "Rio Grande do Norte"], ["BR-RS", "Rio Grande do Sul"],
  ["BR-RO", "Rondônia"], ["BR-RR", "Roraima"], ["BR-SC", "Santa Catarina"], ["BR-SP", "São Paulo"],
  ["BR-SE", "Sergipe"], ["BR-TO", "Tocantins"],
];

export const PAISES: ReadonlyArray<readonly [string, string]> = [
  ["US", "Estados Unidos"], ["AR", "Argentina"], ["CL", "Chile"], ["UY", "Uruguai"], ["CO", "Colômbia"],
  ["PT", "Portugal"], ["ES", "Espanha"], ["GB", "Reino Unido"], ["FR", "França"], ["DE", "Alemanha"],
  ["NL", "Países Baixos"], ["IT", "Itália"], ["ZA", "África do Sul"], ["IN", "Índia"], ["SG", "Singapura"],
  ["JP", "Japão"], ["AU", "Austrália"],
];

const NOMES = new Map<string, string>([...UFS, ...PAISES]);

export function codigoValido(codigo: string): boolean {
  return NOMES.has(codigo);
}

export function nomeDoCodigo(codigo: string): string {
  return NOMES.get(codigo) ?? codigo;
}

/** "BR-SP" -> "M-Lab · São Paulo (SP)"; "US" -> "M-Lab · Estados Unidos". */
export function rotulo(s: Selecao): string {
  if (s.tipo === "cloudflare") return "Cloudflare · ponto mais próximo";
  return /^[A-Z]{2}-[A-Z]{2}$/.test(s.codigo)
    ? `M-Lab · ${nomeDoCodigo(s.codigo)} (${s.codigo.slice(3)})`
    : `M-Lab · ${nomeDoCodigo(s.codigo)}`;
}

/** Chave estável do local (para o histórico e os filtros). */
export function idDoLocal(s: Selecao): string {
  return s.tipo === "cloudflare" ? "cloudflare" : `mlab:${s.codigo}`;
}

export function selecaoDoId(id: string): Selecao | null {
  if (id === "cloudflare") return { tipo: "cloudflare" };
  if (id.startsWith("mlab:") && codigoValido(id.slice(5))) return { tipo: "mlab", codigo: id.slice(5) };
  return null;
}

/**
 * Confere a escolha do visitante. Devolve o texto do problema, ou null se está certa.
 * A Cloudflare só entra uma vez (sempre cairia no mesmo ponto) e a M-Lab não repete região.
 */
export function validarSelecao(sel: Selecao[]): string | null {
  if (sel.length < 1) return "Escolha pelo menos 1 local.";
  if (sel.length > MAX_LOCAIS) return `Escolha no máximo ${MAX_LOCAIS} locais.`;
  const vistos = new Set<string>();
  for (const s of sel) {
    if (s.tipo === "mlab" && !codigoValido(s.codigo)) return "Local desconhecido.";
    const id = idDoLocal(s);
    if (vistos.has(id)) return s.tipo === "cloudflare" ? "A Cloudflare só pode entrar uma vez." : "Não repita o mesmo local.";
    vistos.add(id);
  }
  return null;
}

export function quantosMlab(sel: Selecao[]): number {
  return sel.filter((s) => s.tipo === "mlab").length;
}
