declare const __VERSAO__: string | undefined;

/** Vem do package.json pelo `define` do Vite; fora do Vite (testes em Node) fica "dev". */
export const VERSAO: string = typeof __VERSAO__ === "string" ? __VERSAO__ : "dev";
export const NOME = "SpeedPing";
