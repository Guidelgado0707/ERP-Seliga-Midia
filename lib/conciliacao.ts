// Regras que mantêm Banco (Conciliação), Contas a Pagar/Receber, Projeto JC e Sócios em
// sincronia. A ideia: UM pagamento real = UMA conta. Sem isto, dar baixa na mão numa tela e
// registrar o mesmo Pix na outra criava duas contas e o saldo descontava duas vezes.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { C6Transaction } from "./c6bank";

export type Tabela = "contas_pagar" | "contas_receber";

// match aproximado: até 6% de diferença (o imposto retido na nota chega a uns 5,2%, caso da
// Autoline) e até 15 dias de distância
export const TOLERANCIA_APROX = 0.06;
export const JANELA_DIAS = 15;

export function diffDias(a: string, b: string) {
  const da = new Date(a.slice(0, 10) + "T00:00:00Z").getTime();
  const db = new Date(b.slice(0, 10) + "T00:00:00Z").getTime();
  return Math.round((da - db) / 86400000);
}

export function somarDias(data: string, n: number) {
  const d = new Date(data.slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Momento real do lançamento, pro saldo do Painel (que soma só o que aconteceu DEPOIS do
 * último ajuste de saldo). O C6 devolve o horário de Brasília com "Z" no fim, como se fosse
 * UTC — conferido com o horário embutido no end_to_end_id dos Pix (sempre 3h a mais).
 */
export function momentoTx(tx: Pick<C6Transaction, "created_at" | "entry_date">): string {
  const m = tx.created_at?.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/);
  const local = m ? m[1] : tx.entry_date ? `${tx.entry_date.slice(0, 10)}T12:00:00` : null;
  return local ? new Date(`${local}-03:00`).toISOString() : new Date().toISOString();
}

export type ContaCandidata = {
  id: string;
  valor: number;
  data_vencimento: string;
  /** data da baixa, quando a conta já foi marcada como paga/recebida na mão */
  data_baixa?: string | null;
  descricao?: string;
  fornecedor?: string | null;
  cliente?: string | null;
};

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/** Quantas palavras do lançamento (ex: "ANDRE ... FEITOZA") aparecem no nome/descrição da conta. */
function nomesEmComum(c: ContaCandidata, textoTx: string) {
  const palavras = (s: string) => new Set(semAcento(s).split(/[^a-z0-9]+/).filter((p) => p.length >= 4));
  const daConta = palavras(`${c.descricao ?? ""} ${c.fornecedor ?? ""} ${c.cliente ?? ""}`);
  return [...palavras(textoTx)].filter((p) => daConta.has(p)).length;
}

function distancia(c: ContaCandidata, dataTx: string) {
  const v = Math.abs(diffDias(c.data_vencimento, dataTx));
  return c.data_baixa ? Math.min(v, Math.abs(diffDias(c.data_baixa, dataTx))) : v;
}

/**
 * Contas que podem ser o lançamento do banco: em aberto E as já baixadas na mão (sem vínculo
 * com o banco). Valor igual tem prioridade; sem nenhum igual, tenta valor próximo.
 */
export function acharCandidatos<T extends ContaCandidata>(
  pool: T[],
  valorTx: number,
  dataTx: string,
  textoTx = "",
): { contas: T[]; aproximado: boolean } {
  // empate de valor (ex: pró-labore igual pra dois sócios): primeiro quem tem o nome, depois a data
  const melhor = (a: T, b: T) =>
    nomesEmComum(b, textoTx) - nomesEmComum(a, textoTx) || distancia(a, dataTx) - distancia(b, dataTx);
  const iguais = pool.filter(
    (c) =>
      Math.abs(Number(c.valor) - valorTx) < 0.01 &&
      (!c.data_baixa || distancia(c, dataTx) <= JANELA_DIAS),
  );
  if (iguais.length > 0) return { contas: iguais.sort(melhor), aproximado: false };
  const proximos = pool.filter((c) => {
    const v = Number(c.valor);
    return v > 0 && Math.abs(v - valorTx) / v <= TOLERANCIA_APROX && distancia(c, dataTx) <= JANELA_DIAS;
  });
  return { contas: proximos.sort(melhor), aproximado: true };
}

type LancamentoBanco = {
  id: string;
  descricao: string;
  nome: string | null;
  valor: number;
  data: string;
  momento: string | null;
  categoria_id: string | null;
  banco_referencia: string;
};

const COLS = {
  contas_pagar: { nome: "fornecedor", data: "data_pagamento", em: "pago_em", status: "pago" },
  contas_receber: { nome: "cliente", data: "data_recebimento", em: "recebido_em", status: "recebido" },
} as const;

/** Lançamentos criados pelo "+ Registrar" da Conciliação que podem ser esta mesma conta. */
async function lancamentosDoBanco(
  supabase: SupabaseClient,
  tabela: Tabela,
  alvo: { valor: number; origem: string; de: string; ate: string; tolerancia: number },
): Promise<LancamentoBanco[]> {
  const c = COLS[tabela];
  const { data, error } = await supabase
    .from(tabela)
    .select(`id, descricao, ${c.nome}, valor, data_vencimento, ${c.data}, ${c.em}, categoria_id, banco_referencia`)
    .eq("origem", alvo.origem)
    .eq("status", c.status)
    .not("banco_referencia", "is", null)
    .gte("valor", Math.round(alvo.valor * (1 - alvo.tolerancia) * 100) / 100)
    .lte("valor", Math.round(alvo.valor * (1 + alvo.tolerancia) * 100) / 100)
    .gte(c.data, alvo.de)
    .lte(c.data, alvo.ate);
  if (error) throw new Error(error.message);
  let linhas = (data ?? []) as unknown as Record<string, any>[];
  // o "+ Registrar" grava vencimento = data da baixa; conta de verdade conciliada
  // normalmente tem vencimento próprio, então fica de fora
  linhas = linhas.filter((r) => r.data_vencimento === r[c.data]);
  if (tabela === "contas_pagar" && linhas.length > 0) {
    // já é a conta de um pró-labore: não pode ser juntada com outra
    const { data: pl, error: plErr } = await supabase
      .from("pro_labore")
      .select("conta_pagar_id")
      .in("conta_pagar_id", linhas.map((r) => r.id));
    if (plErr) throw new Error(plErr.message);
    const usados = new Set((pl ?? []).map((r: any) => r.conta_pagar_id));
    linhas = linhas.filter((r) => !usados.has(r.id));
  }
  return linhas.map((r) => ({
    id: r.id,
    descricao: r.descricao,
    nome: r[c.nome],
    valor: Number(r.valor),
    data: r[c.data],
    momento: r[c.em],
    categoria_id: r.categoria_id,
    banco_referencia: r.banco_referencia,
  }));
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (s: string) => s.slice(0, 10).split("-").reverse().join("/");

type Perguntar = (msg: string) => boolean;

/**
 * Dá baixa numa conta (Marcar pago / Marcar recebido). Se o mesmo valor já foi registrado
 * pelo Banco, pergunta se é o mesmo pagamento; se for, a conta herda o vínculo com o
 * extrato e o registro avulso sai. Lança erro se algo falhar.
 */
export async function darBaixa(
  supabase: SupabaseClient,
  tabela: Tabela,
  contaId: string,
  perguntar: Perguntar,
  agora = new Date(),
): Promise<"baixada" | "juntada"> {
  const c = COLS[tabela];
  const hoje = agora.toISOString().slice(0, 10);
  const { data: conta, error } = await supabase
    .from(tabela)
    .select("id, descricao, valor, data_vencimento, origem, categoria_id")
    .eq("id", contaId)
    .single();
  if (error || !conta) throw new Error(error?.message ?? "Conta não encontrada");

  const venc = conta.data_vencimento as string;
  const valor = Number(conta.valor);
  const achados = await lancamentosDoBanco(supabase, tabela, {
    valor,
    origem: conta.origem,
    de: somarDias(venc < hoje ? venc : hoje, -JANELA_DIAS),
    ate: somarDias(venc > hoje ? venc : hoje, JANELA_DIAS),
    tolerancia: TOLERANCIA_APROX,
  });
  const ordenados = achados
    .filter((a) => a.id !== contaId)
    .sort(
      (a, b) =>
        Number(Math.abs(a.valor - valor) >= 0.01) - Number(Math.abs(b.valor - valor) >= 0.01) ||
        Math.abs(diffDias(a.data, venc)) - Math.abs(diffDias(b.data, venc)),
    )
    .slice(0, 3);

  for (const a of ordenados) {
    const mesmo = perguntar(
      `O Banco já registrou "${a.descricao}" de ${brl(a.valor)} em ${dataBR(a.data)}.\n\n` +
        `É o mesmo pagamento de "${conta.descricao}" (${brl(valor)})?\n\n` +
        `OK = é o mesmo: junto os dois numa conta só.\nCancelar = é outro pagamento.`,
    );
    if (mesmo) {
      await juntar(supabase, tabela, { id: contaId, valor, categoria_id: conta.categoria_id }, a);
      return "juntada";
    }
  }

  const { error: upErr } = await supabase
    .from(tabela)
    .update({ status: c.status, [c.data]: hoje, [c.em]: agora.toISOString() })
    .eq("id", contaId);
  if (upErr) throw new Error(upErr.message);
  return "baixada";
}

async function juntar(
  supabase: SupabaseClient,
  tabela: Tabela,
  conta: { id: string; valor: number; categoria_id: string | null },
  avulso: LancamentoBanco,
) {
  const c = COLS[tabela];
  const devolverRef = () =>
    supabase.from(tabela).update({ banco_referencia: avulso.banco_referencia }).eq("id", avulso.id);

  // banco_referencia é UNIQUE: solta do avulso antes de passar pra conta
  const solta = await supabase.from(tabela).update({ banco_referencia: null }).eq("id", avulso.id);
  if (solta.error) throw new Error(solta.error.message);

  const passa = await supabase
    .from(tabela)
    .update({
      status: c.status,
      valor: avulso.valor,
      [c.data]: avulso.data,
      [c.em]: avulso.momento,
      categoria_id: conta.categoria_id ?? avulso.categoria_id,
      banco_referencia: avulso.banco_referencia,
    })
    .eq("id", conta.id);
  if (passa.error) {
    await devolverRef();
    throw new Error(passa.error.message);
  }

  const apaga = await supabase.from(tabela).delete().eq("id", avulso.id);
  if (apaga.error) {
    // não deu pra tirar o avulso (ex: preso a uma nota fiscal): volta tudo como estava
    await supabase
      .from(tabela)
      .update({
        status: "pendente",
        valor: conta.valor,
        [c.data]: null,
        [c.em]: null,
        categoria_id: conta.categoria_id,
        banco_referencia: null,
      })
      .eq("id", conta.id);
    await devolverRef();
    throw new Error(apaga.error.message);
  }
}

/** Volta a conta pra pendente e solta o vínculo, pra o lançamento reaparecer na Conciliação. */
export async function desfazerBaixa(supabase: SupabaseClient, tabela: Tabela, contaId: string) {
  const c = COLS[tabela];
  const { error } = await supabase
    .from(tabela)
    .update({ status: "pendente", [c.data]: null, [c.em]: null, banco_referencia: null })
    .eq("id", contaId);
  if (error) throw new Error(error.message);
}

/**
 * Pró-labore pago cujo Pix já foi registrado pelo Banco: usa essa conta em vez de criar outra.
 * Devolve o id da conta aproveitada, ou null se é pra criar uma nova.
 */
export async function aproveitarPixDoSocio(
  supabase: SupabaseClient,
  alvo: { socio: string; valor: number; data: string; descricao: string; categoria_id: string | null },
  perguntar: Perguntar,
): Promise<string | null> {
  const primeiroNome = semAcento(alvo.socio).split(" ")[0];
  if (!primeiroNome) return null;
  const achados = await lancamentosDoBanco(supabase, "contas_pagar", {
    valor: alvo.valor,
    origem: "seliga_midia",
    de: somarDias(alvo.data, -JANELA_DIAS),
    ate: somarDias(alvo.data, JANELA_DIAS),
    tolerancia: 0,
  });
  const doSocio = achados
    .filter((a) => {
      const nome = a.nome || a.descricao.replace(/^pix enviado para\s+/i, "");
      return semAcento(nome).split(" ")[0] === primeiroNome;
    })
    .sort((a, b) => Math.abs(diffDias(a.data, alvo.data)) - Math.abs(diffDias(b.data, alvo.data)));

  for (const a of doSocio.slice(0, 3)) {
    const mesmo = perguntar(
      `O Banco já registrou "${a.descricao}" de ${brl(a.valor)} em ${dataBR(a.data)}.\n\n` +
        `É este pró-labore de ${alvo.socio}?\n\n` +
        `OK = é o mesmo: uso esse registro, sem criar outro.\nCancelar = é outro pagamento.`,
    );
    if (!mesmo) continue;
    const { error } = await supabase
      .from("contas_pagar")
      .update({ descricao: alvo.descricao, categoria_id: alvo.categoria_id ?? a.categoria_id })
      .eq("id", a.id);
    if (error) throw new Error(error.message);
    return a.id;
  }
  return null;
}
