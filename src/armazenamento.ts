/*
 * localStorage com rede de proteção: em janela privada, com dados de site bloqueados ou em
 * pré-visualização, o acesso pode lançar erro ou voltar vazio. Nesses casos o app funciona com
 * uma memória temporária (some ao fechar a aba) em vez de quebrar.
 */

export interface Armazenamento {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export function memoria(): Armazenamento {
  const m = new Map<string, string>();
  return {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

/** Envolve um armazenamento que pode lançar: leitura falha vira null, escrita falha vira no-op. */
export function protegido(base: Armazenamento): Armazenamento {
  return {
    getItem(k) {
      try { return base.getItem(k); } catch { return null; }
    },
    setItem(k, v) {
      try { base.setItem(k, v); } catch { /* cheio ou bloqueado */ }
    },
    removeItem(k) {
      try { base.removeItem(k); } catch { /* bloqueado */ }
    },
  };
}

/** O localStorage do navegador, protegido; sem ele, memória. `disponivel` diz se vai persistir. */
export function armazenamentoDoNavegador(): { st: Armazenamento; disponivel: boolean } {
  try {
    const ls = globalThis.localStorage;
    const teste = "speedping:teste";
    ls.setItem(teste, "1");
    ls.removeItem(teste);
    return { st: protegido(ls), disponivel: true };
  } catch {
    return { st: memoria(), disponivel: false };
  }
}
