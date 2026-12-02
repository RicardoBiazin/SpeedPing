/** Tipos do que uma execução do teste produz. É também o formato guardado no histórico e no JSON exportado. */

export interface Rede {
  ip: string | null;
  asn: string | null;
  provedor: string | null;
  cidade: string | null;
  regiao: string | null;
  pais: string | null;
}

export interface ServidorUsado {
  /** Texto pronto para a tela: "São Paulo (GRU)" ou "Florianopolis, BR". */
  nome: string;
  /** Nome técnico da máquina (M-Lab) ou do ponto de presença (Cloudflare). */
  maquina: string | null;
}

export interface ResultadoLocal {
  /** "cloudflare" ou "mlab:BR-SP". */
  id: string;
  rotulo: string;
  servidor: ServidorUsado | null;
  downloadMbps: number | null;
  uploadMbps: number | null;
  pingMs: number | null;
  jitterMs: number | null;
  /** Retransmissão TCP (%), um sinal indireto de perda no caminho até esse servidor. */
  retransmissaoPct: number | null;
  /** Bytes baixados + enviados nesse local (o gasto real de dados). */
  bytes: number;
  erro: string | null;
}

export interface ResultadoPerda {
  enviados: number;
  recebidos: number;
  perdaPct: number | null;
  /** Pacotes que chegaram, mas depois do limite aceitável (200 ms). */
  atrasadosPct: number | null;
  rttMs: number | null;
  jitterMs: number | null;
}

export interface Execucao {
  id: string;
  /** ISO 8601. */
  quando: string;
  versao: string;
  duracaoS: number;
  rede: Rede | null;
  perda: ResultadoPerda | null;
  /** Por que a perda não foi medida (TURN não configurado, falha de conexão...). */
  perdaMotivo: string | null;
  locais: ResultadoLocal[];
}
