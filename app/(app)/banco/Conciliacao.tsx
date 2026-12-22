"use client";

import { useState, useCallback } from "react";
import { createClient } from "@/lib/supabaseClient";
import { JANELA_DIAS, acharCandidatos, momentoTx, somarDias } from "@/lib/conciliacao";
import type { C6Transaction } from "@/lib/c6bank";
import { useBancoPinToken } from "./PinGate";

// ---------- helpers ----------

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}
function addDays(dateStr: string, n: number) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
function fmtDate(s?: string) {
  if (!s) return "—";
  const d = s.slice(0, 10);
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}
function fmtBRL(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function txAmount(tx: C6Transaction): number {
  return parseFloat(tx.amount ?? "0") || 0;
}
function txDate(tx: C6Transaction): string {
  return tx.entry_date ?? tx.created_at?.slice(0, 10) ?? "";
}
function txDescription(tx: C6Transaction): string {
  return tx.title ?? tx.description ?? tx.transaction_type ?? "—";
}
function txRef(tx: C6Transaction): string | null {
  return tx.reference ?? tx.local_reference ?? null;
}
// Tenta puxar o nome de quem recebeu/mandou da descrição do Pix, pra já vir
// preenchido no campo Fornecedor/Cliente do avulso (o usuário pode corrigir).
// Ex: "Pix enviado para João Victor..." -> "João Victor...".
function nomeSugerido(descricao: string): string {
  const m = descricao.match(/pix (?:enviado para|recebido de)\s+(.+)/i);
  return m ? m[1].trim() : "";
}
// Lançamento pro João = Projeto JC (acordado com o Guilherme, 2026-09-29) —
// pré-seleciona a operação certa pra não cair na Seliga Mídia por engano.
// Continua editável no select; isso é só o palpite inicial.
function origemSugerida(nome: string): "seliga_midia" | "projeto_jc" {
  return /jo[aã]o/i.test(nome) ? "projeto_jc" : "seliga_midia";
}

// ---------- tipos ----------

type ContaRow = {
  id: string;
  descricao: string;
  fornecedor?: string | null;
  cliente?: string | null;
  valor: number;
  data_vencimento: string;
  observacoes?: string | null;
  // preenchida quando a conta já foi marcada como paga/recebida na mão, mas ainda não está
  // ligada ao extrato — conciliar só cria o vínculo, sem lançar de novo
  data_baixa?: string | null;
};

// aproximado = valor do banco difere um pouco do valor da conta (retenção na fonte, taxa,
// valor estimado que fechou diferente...). Sugerido pra não virar avulso duplicado.
type Candidato = { tipo: "pagar" | "receber"; conta: ContaRow; aproximado?: boolean };

type Sugestao = { tx: C6Transaction; candidatos: Candidato[] };

// ---------- componente ----------

export default function Conciliacao() {
  const supabase = createClient();
  const pinToken = useBancoPinToken();

  const [start, setStart] = useState(daysAgo(30));
  const [end, setEnd] = useState(daysAgo(0));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [buscou, setBuscou] = useState(false);
  const [sugestoes, setSugestoes] = useState<Sugestao[]>([]);
  const [semMatch, setSemMatch] = useState<C6Transaction[]>([]);
  const [jaConciliadosCount, setJaConciliadosCount] = useState(0);
  // lançamentos marcados como "Ignorar" (tabela banco_ignorados) — ficam fora da conciliação
  const [ignoradosTx, setIgnoradosTx] = useState<C6Transaction[]>([]);
  const [verIgnorados, setVerIgnorados] = useState(false);
  const [escolha, setEscolha] = useState<Record<string, string>>({}); // txRef -> contaId
  const [confirmando, setConfirmando] = useState<string | null>(null);
  // guarda TODAS as contas em aberto pra o usuário poder escolher qualquer uma,
  // mesmo que o valor não bata exatamente (às vezes cai com desconto/taxa,
  // ou o sistema sugere errado quando 2 contas tem o mesmo valor)
  const [todasPagar, setTodasPagar] = useState<ContaRow[]>([]);
  const [todasReceber, setTodasReceber] = useState<ContaRow[]>([]);

  // categorias pra classificar lançamento avulso operacional (na seção "sem match")
  const [categoriasPagar, setCategoriasPagar] = useState<{ id: string; nome: string }[]>([]);
  const [categoriasReceber, setCategoriasReceber] = useState<{ id: string; nome: string }[]>([]);
  // qual tx da lista "sem match" tem form aberto + o rascunho dele
  const [avulsoAberto, setAvulsoAberto] = useState<string | null>(null);
  const [avulsoForm, setAvulsoForm] = useState<{
    descricao: string;
    nome: string;
    tipo: "reembolso" | "operacional";
    categoria_id: string;
    origem: "seliga_midia" | "projeto_jc";
    data: string;
  }>({
    descricao: "", nome: "", tipo: "reembolso", categoria_id: "", origem: "seliga_midia", data: "",
  });
  const [registrandoAvulso, setRegistrandoAvulso] = useState(false);

  const buscar = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSugestoes([]);
    setSemMatch([]);
    setBuscou(false);

    try {
      const res = await fetch(`/api/c6bank/extrato?start=${start}&end=${end}`, {
        cache: "no-store",
        headers: { "x-banco-pin-token": pinToken ?? "" },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      const transactions: C6Transaction[] = data.transactions ?? [];

      // referências já conciliadas anteriormente (não sugerir de novo)
      const [pagarRefsRes, receberRefsRes, ignoradosRes] = await Promise.all([
        supabase.from("contas_pagar").select("banco_referencia").not("banco_referencia", "is", null),
        supabase.from("contas_receber").select("banco_referencia").not("banco_referencia", "is", null),
        supabase.from("banco_ignorados").select("banco_referencia"),
      ]);
      const jaConciliados = new Set<string>([
        ...(pagarRefsRes.data ?? []).map((r) => r.banco_referencia as string),
        ...(receberRefsRes.data ?? []).map((r) => r.banco_referencia as string),
      ]);
      // se a tabela ainda não existir (migração não rodada), ignoradosRes.data vem vazio e a tela segue normal
      const refsIgnorados = new Set<string>((ignoradosRes.data ?? []).map((r) => r.banco_referencia as string));

      const comRef = transactions.filter((tx) => txRef(tx) !== null);
      const conciliados = comRef.filter((tx) => jaConciliados.has(txRef(tx)!));
      const ignorados = comRef.filter((tx) => !jaConciliados.has(txRef(tx)!) && refsIgnorados.has(txRef(tx)!));
      const pendentes = comRef.filter((tx) => !jaConciliados.has(txRef(tx)!) && !refsIgnorados.has(txRef(tx)!));
      setJaConciliadosCount(conciliados.length);
      setIgnoradosTx(ignorados);

      // contas candidatas: em aberto + as já baixadas na mão perto do período (sem vínculo com o
      // extrato). Sem estas últimas, o Pix caía em "sem conta" e virava lançamento repetido.
      const baixaDe = somarDias(start, -JANELA_DIAS);
      const baixaAte = somarDias(end, JANELA_DIAS);
      const [pagarRes, receberRes, pagasRes, recebidasRes] = await Promise.all([
        supabase
          .from("contas_pagar")
          .select("id, descricao, fornecedor, valor, data_vencimento, observacoes")
          .in("status", ["pendente", "atrasado"])
          .is("banco_referencia", null),
        supabase
          .from("contas_receber")
          .select("id, descricao, cliente, valor, data_vencimento, observacoes")
          .in("status", ["pendente", "atrasado"])
          .is("banco_referencia", null),
        supabase
          .from("contas_pagar")
          .select("id, descricao, fornecedor, valor, data_vencimento, observacoes, data_baixa:data_pagamento")
          .eq("status", "pago")
          .is("banco_referencia", null)
          .gte("data_pagamento", baixaDe)
          .lte("data_pagamento", baixaAte),
        supabase
          .from("contas_receber")
          .select("id, descricao, cliente, valor, data_vencimento, observacoes, data_baixa:data_recebimento")
          .eq("status", "recebido")
          .is("banco_referencia", null)
          .gte("data_recebimento", baixaDe)
          .lte("data_recebimento", baixaAte),
      ]);
      const erroContas = pagarRes.error ?? receberRes.error ?? pagasRes.error ?? recebidasRes.error;
      if (erroContas) throw new Error(erroContas.message);
      const contasPagar = [...(pagarRes.data ?? []), ...(pagasRes.data ?? [])] as ContaRow[];
      const contasReceber = [...(receberRes.data ?? []), ...(recebidasRes.data ?? [])] as ContaRow[];
      setTodasPagar(contasPagar);
      setTodasReceber(contasReceber);

      // categorias — usadas quando o usuário registra um lançamento avulso operacional
      // (pra classificar direto na DRE). Reembolso não precisa.
      const [catPagarRes, catReceberRes] = await Promise.all([
        supabase.from("categorias").select("id, nome").in("tipo", ["pagar", "ambos"]).order("nome"),
        supabase.from("categorias").select("id, nome").in("tipo", ["receber", "ambos"]).order("nome"),
      ]);
      setCategoriasPagar(catPagarRes.data ?? []);
      setCategoriasReceber(catReceberRes.data ?? []);

      const novasSugestoes: Sugestao[] = [];
      const novoSemMatch: C6Transaction[] = [];

      for (const tx of pendentes) {
        const isOut = tx.operation_type === "OUTGOING";
        const { contas, aproximado } = acharCandidatos(
          isOut ? contasPagar : contasReceber,
          txAmount(tx),
          txDate(tx),
          txDescription(tx),
        );
        if (contas.length === 0) {
          novoSemMatch.push(tx);
        } else {
          novasSugestoes.push({
            tx,
            candidatos: contas.map((c) => ({ tipo: isOut ? "pagar" : "receber", conta: c, aproximado })),
          });
        }
      }

      setSugestoes(novasSugestoes);
      setSemMatch(novoSemMatch);
      setBuscou(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [start, end, supabase, pinToken]);

  // move uma tx da lista de sugestões pra "sem match" quando o usuário
  // diz que a sugestão automática não corresponde à origem real do dinheiro
  // (ex: valor bateu por coincidência com Hyundai mas quem pagou foi outro)
  function rejeitarSugestao(tx: C6Transaction) {
    const ref = txRef(tx);
    setSugestoes((prev) => prev.filter((s) => txRef(s.tx) !== ref));
    setSemMatch((prev) => [...prev, tx]);
  }

  // "Ignorar": o lançamento some da conciliação e não vira conta a pagar/receber.
  // Persiste em banco_ignorados (por referência do extrato) pra não voltar na próxima busca.
  async function ignorarTx(tx: C6Transaction) {
    const ref = txRef(tx);
    if (!ref) return;
    const ok = window.confirm(
      `Ignorar "${txDescription(tx)}" (${fmtBRL(txAmount(tx))})?\n\nEle deixa de aparecer na conciliação e não vira conta a pagar/receber. Dá pra restaurar depois.`,
    );
    if (!ok) return;
    const { error: insErr } = await supabase.from("banco_ignorados").insert({
      banco_referencia: ref,
      descricao: txDescription(tx),
      valor: txAmount(tx),
      data: txDate(tx) || null,
    });
    if (insErr) {
      alert(`Erro ao ignorar: ${insErr.message}`);
      return;
    }
    setSemMatch((prev) => prev.filter((t) => txRef(t) !== ref));
    setIgnoradosTx((prev) => [...prev, tx]);
    if (avulsoAberto === ref) setAvulsoAberto(null);
  }

  // desfaz o "Ignorar" e refaz a busca, pra tx voltar a ser casada/listada normalmente
  async function restaurarTx(tx: C6Transaction) {
    const ref = txRef(tx);
    if (!ref) return;
    const { error: delErr } = await supabase.from("banco_ignorados").delete().eq("banco_referencia", ref);
    if (delErr) {
      alert(`Erro ao restaurar: ${delErr.message}`);
      return;
    }
    await buscar();
  }

  function abrirAvulso(tx: C6Transaction) {
    const ref = txRef(tx);
    if (!ref) return;
    setAvulsoAberto(ref);
    // saídas: default operacional (não tem "reembolso" pra pagar).
    // entradas: default reembolso (caso mais comum de tx sem match).
    const isOut = tx.operation_type === "OUTGOING";
    const nome = nomeSugerido(txDescription(tx));
    setAvulsoForm({
      descricao: txDescription(tx) || "",
      nome,
      tipo: isOut ? "operacional" : "reembolso",
      categoria_id: "",
      origem: origemSugerida(nome),
      data: txDate(tx) || new Date().toISOString().slice(0, 10),
    });
  }

  // Cria uma conta_pagar/receber já como paga/recebida, vinculada à tx do banco
  // (banco_referencia = ref, pra não sugerir de novo). Se for reembolso, marca
  // a flag e DRE/Painel automaticamente ignoram (já filtram por reembolso=false).
  async function registrarAvulso(tx: C6Transaction) {
    const ref = txRef(tx);
    if (!ref) return;
    setRegistrandoAvulso(true);
    try {
      const isOut = tx.operation_type === "OUTGOING";
      const valor = txAmount(tx);
      // Data de competência (vai pra data_vencimento/data_pagamento, o que a DRE
      // e o Painel usam pra decidir o mês) — editável no form, pode ser diferente
      // do dia real da transação (ex: pago em 28/09 mas competência é outubro).
      const data = avulsoForm.data || txDate(tx) || new Date().toISOString().slice(0, 10);
      // hora real do lançamento (não a do clique): o saldo do Painel só soma o que é posterior ao ajuste
      const momento = momentoTx(tx);
      const descricao = (avulsoForm.descricao || txDescription(tx) || "Lançamento avulso").slice(0, 200);
      const nome = avulsoForm.nome.trim() || null;
      const categoria_id = avulsoForm.tipo === "operacional" && avulsoForm.categoria_id ? avulsoForm.categoria_id : null;

      if (isOut) {
        // contas_pagar não tem coluna `reembolso` (só contas_receber tem).
        // Faz sentido: "reembolso" pra saída é raro. Se um dia precisar
        // classificar saída como "não afeta DRE", adiciona a coluna via
        // migration e trata aqui.
        const { error } = await supabase.from("contas_pagar").insert({
          descricao,
          fornecedor: nome,
          valor,
          data_vencimento: data,
          data_pagamento: data,
          pago_em: momento,
          status: "pago",
          origem: avulsoForm.origem,
          categoria_id,
          banco_referencia: ref,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.from("contas_receber").insert({
          descricao,
          cliente: nome || "—", // not null na tabela — "—" quando não deu pra extrair/preencher
          valor,
          data_vencimento: data,
          data_recebimento: data,
          recebido_em: momento,
          status: "recebido",
          origem: avulsoForm.origem,
          categoria_id,
          banco_referencia: ref,
          reembolso: avulsoForm.tipo === "reembolso",
        });
        if (error) throw error;
      }
      // tira da lista de sem match e limpa form
      setSemMatch((prev) => prev.filter((t) => txRef(t) !== ref));
      setAvulsoAberto(null);
      setAvulsoForm({ descricao: "", nome: "", tipo: "reembolso", categoria_id: "", origem: "seliga_midia", data: "" });
    } catch (e) {
      alert(`Erro ao registrar: ${(e as Error).message}`);
    } finally {
      setRegistrandoAvulso(false);
    }
  }

  async function confirmar(tx: C6Transaction, candidato: Candidato) {
    const ref = txRef(tx);
    if (!ref) return;

    // valor do banco diferente do da conta (retenção, taxa, estimado que fechou diferente):
    // o usuário prefere que a conta reflita o valor realmente movimentado (líquido).
    const valorConta = Number(candidato.conta.valor);
    const valorTx = txAmount(tx);
    const diferente = Math.abs(valorConta - valorTx) >= 0.01;
    let ajuste: { valor: number; observacoes: string } | null = null;
    if (diferente) {
      const ok = window.confirm(
        `O banco mostra ${fmtBRL(valorTx)} e a conta "${candidato.conta.descricao}" está em ${fmtBRL(valorConta)}.\n\n` +
          `OK = atualizar a conta pro valor real (${fmtBRL(valorTx)}) e confirmar.\nCancelar = não confirmar agora.`,
      );
      if (!ok) return;
      const nota = `Valor previsto ${fmtBRL(valorConta)}; ${candidato.tipo === "pagar" ? "pago" : "recebido"} ${fmtBRL(valorTx)} (conciliado com o banco)`;
      const anterior = candidato.conta.observacoes?.trim();
      ajuste = { valor: valorTx, observacoes: anterior ? `${anterior} | ${nota}` : nota };
    }

    setConfirmando(ref);

    const tabela = candidato.tipo === "pagar" ? "contas_pagar" : "contas_receber";
    const campoData = candidato.tipo === "pagar" ? "data_pagamento" : "data_recebimento";
    const campoEm = candidato.tipo === "pagar" ? "pago_em" : "recebido_em";
    const statusValor = candidato.tipo === "pagar" ? "pago" : "recebido";
    const dataEntrada = txDate(tx) || new Date().toISOString().slice(0, 10);

    const { data: atualizadas, error: updErr } = await supabase
      .from(tabela)
      .update({
        // já baixada na mão: mantém a data (e o mês na DRE), só liga ao extrato
        ...(candidato.conta.data_baixa ? {} : { status: statusValor, [campoData]: dataEntrada }),
        [campoEm]: momentoTx(tx),
        banco_referencia: ref,
        ...(ajuste ?? {}),
      })
      .eq("id", candidato.conta.id)
      .is("banco_referencia", null) // nunca toma a conta de outro lançamento já conciliado
      .select("id");

    if (updErr) {
      alert(`Falha ao confirmar: ${updErr.message}`);
    } else if ((atualizadas ?? []).length === 0) {
      alert("Esta conta já foi ligada a outro lançamento ou mudou. Clique em Buscar lançamentos de novo.");
    } else {
      // a conta usada sai das outras sugestões, pra não ser confirmada duas vezes
      const id = candidato.conta.id;
      const restantes = sugestoes
        .filter((s) => txRef(s.tx) !== ref)
        .map((s) => ({ ...s, candidatos: s.candidatos.filter((c) => c.conta.id !== id) }));
      setSugestoes(restantes.filter((s) => s.candidatos.length > 0));
      const orfaos = restantes.filter((s) => s.candidatos.length === 0).map((s) => s.tx);
      if (orfaos.length > 0) setSemMatch((prev) => [...prev, ...orfaos]);
      setTodasPagar((prev) => prev.filter((c) => c.id !== id));
      setTodasReceber((prev) => prev.filter((c) => c.id !== id));
      setEscolha((prev) => Object.fromEntries(Object.entries(prev).filter(([, v]) => v !== id)));
    }
    setConfirmando(null);
  }

  return (
    <div className="space-y-6">
      {/* filtro de período */}
      <div className="bg-white border border-line rounded-xl p-4 flex flex-wrap gap-4 items-end">
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted font-medium">Data início</label>
          <input
            type="date"
            value={start}
            max={end}
            onChange={(e) => setStart(e.target.value)}
            className="border border-line rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ledger"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted font-medium">Data fim</label>
          <input
            type="date"
            value={end}
            min={start}
            max={addDays(start, 30)}
            onChange={(e) => setEnd(e.target.value)}
            className="border border-line rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ledger"
          />
        </div>
        <button
          onClick={buscar}
          disabled={loading}
          className="px-5 py-2 rounded-md bg-ledger text-white text-sm font-medium hover:bg-ledger-dark transition-colors disabled:opacity-50"
        >
          {loading ? "Buscando…" : "Buscar lançamentos"}
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">
          <strong>Erro:</strong> <code className="text-xs break-all">{error}</code>
        </div>
      )}

      {buscou && !error && (
        <>
          {/* resumo */}
          <div className="grid grid-cols-3 gap-4">
            <div className="bg-white border border-line rounded-xl p-4">
              <p className="text-xs text-muted uppercase tracking-wide">Sugestões de match</p>
              <p className="text-2xl font-bold text-ledger mt-1">{sugestoes.length}</p>
            </div>
            <div className="bg-white border border-line rounded-xl p-4">
              <p className="text-xs text-muted uppercase tracking-wide">Sem conta correspondente</p>
              <p className="text-2xl font-bold text-amber-600 mt-1">{semMatch.length}</p>
            </div>
            <div className="bg-white border border-line rounded-xl p-4">
              <p className="text-xs text-muted uppercase tracking-wide">Já conciliados antes</p>
              <p className="text-2xl font-bold text-muted mt-1">{jaConciliadosCount}</p>
            </div>
          </div>

          {/* sugestões de match */}
          <div>
            <h2 className="text-sm font-semibold text-ink mb-2">
              Sugestões de conciliação
            </h2>
            {sugestoes.length === 0 ? (
              <div className="bg-white border border-line rounded-xl py-10 text-center text-muted text-sm">
                Nenhuma sugestão pendente neste período.
              </div>
            ) : (
              <div className="bg-white border border-line rounded-xl divide-y divide-line overflow-hidden">
                {sugestoes.map((s) => {
                  const ref = txRef(s.tx)!;
                  const isOut = s.tx.operation_type === "OUTGOING";
                  const escolhidoId = escolha[ref] ?? s.candidatos[0].conta.id;
                  const candidatoEscolhido =
                    s.candidatos.find((c) => c.conta.id === escolhidoId) ?? s.candidatos[0];

                  return (
                    <div key={ref} className="p-4 flex flex-wrap items-center gap-4">
                      {/* lançamento do banco */}
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isOut ? "bg-crimson" : "bg-emerald-500"
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink truncate">
                            {txDescription(s.tx)}
                          </p>
                          <p className="text-xs text-muted">
                            {fmtDate(txDate(s.tx))} · {isOut ? "Saída" : "Entrada"} ·{" "}
                            <span className={isOut ? "text-crimson" : "text-emerald-600"}>
                              {fmtBRL(txAmount(s.tx))}
                            </span>
                          </p>
                        </div>
                      </div>

                      <span className="text-muted text-sm shrink-0">↔</span>

                      {/* candidato(s) na contas a pagar/receber — sempre um select com TODAS
                          as contas em aberto na direção certa, pra permitir trocar quando o
                          match automático foi errado (ex: valor bateu com Hyundai por
                          coincidência mas quem pagou foi outro cliente). */}
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {(() => {
                          const idsCandidatos = new Set(s.candidatos.map((c) => c.conta.id));
                          const outras = (isOut ? todasPagar : todasReceber).filter(
                            (c) => !idsCandidatos.has(c.id),
                          );
                          const contaEscolhidaEhCandidata = idsCandidatos.has(escolhidoId);
                          // contaEscolhida pode estar em `outras` também (o usuário trocou)
                          const contaEscolhida =
                            (contaEscolhidaEhCandidata
                              ? s.candidatos.find((c) => c.conta.id === escolhidoId)?.conta
                              : outras.find((c) => c.id === escolhidoId)) ??
                            candidatoEscolhido.conta;
                          const valorConta = Number(contaEscolhida.valor);
                          const valorTx = txAmount(s.tx);
                          const bate = Math.abs(valorConta - valorTx) < 0.01;
                          return (
                            <div className="min-w-0 flex-1">
                              <select
                                value={escolhidoId}
                                onChange={(e) =>
                                  setEscolha((prev) => ({ ...prev, [ref]: e.target.value }))
                                }
                                className="w-full border border-line rounded-md px-2 py-1.5 text-sm"
                              >
                                <optgroup label={s.candidatos[0].aproximado ? "Sugestão (valor próximo)" : "Sugestão (valor igual)"}>
                                  {s.candidatos.map((c) => (
                                    <option key={c.conta.id} value={c.conta.id}>
                                      {c.conta.descricao} ({c.conta.fornecedor ?? c.conta.cliente ?? "—"}) ·{" "}
                                      venc. {fmtDate(c.conta.data_vencimento)}
                                      {c.conta.data_baixa ? ` · já baixada em ${fmtDate(c.conta.data_baixa)}` : ""}
                                    </option>
                                  ))}
                                </optgroup>
                                {outras.length > 0 && (
                                  <optgroup label="Outras contas">
                                    {outras.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.descricao} ({c.fornecedor ?? c.cliente ?? "—"}) ·{" "}
                                        {fmtBRL(Number(c.valor))} · venc.{" "}
                                        {fmtDate(c.data_vencimento)}
                                        {c.data_baixa ? ` · já baixada em ${fmtDate(c.data_baixa)}` : ""}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                              </select>
                              {contaEscolhida.data_baixa && (
                                <p className="text-[11px] text-muted mt-1">
                                  Já está {isOut ? "paga" : "recebida"} nas contas. Confirmar só liga ao extrato, sem
                                  lançar de novo.
                                </p>
                              )}
                              {!bate && (
                                <p className="text-[11px] text-amber-700 mt-1">
                                  ⚠ valor da conta ({fmtBRL(valorConta)}) diferente do banco (
                                  {fmtBRL(valorTx)}). Ao confirmar, pergunto se atualizo a conta pro valor
                                  realmente {isOut ? "pago" : "recebido"} (ex: retenção na fonte).
                                </p>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => {
                            const cId = escolhidoId;
                            const cAtual =
                              s.candidatos.find((c) => c.conta.id === cId) ??
                              (isOut
                                ? { tipo: "pagar" as const, conta: todasPagar.find((c) => c.id === cId)! }
                                : { tipo: "receber" as const, conta: todasReceber.find((c) => c.id === cId)! });
                            if (!cAtual?.conta) return;
                            confirmar(s.tx, cAtual);
                          }}
                          disabled={confirmando === ref}
                          className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 transition-colors disabled:opacity-50"
                        >
                          {confirmando === ref ? "Confirmando…" : "✓ Confirmar"}
                        </button>
                        <button
                          onClick={() => rejeitarSugestao(s.tx)}
                          disabled={confirmando === ref}
                          title="Nenhuma dessas — trata manualmente"
                          className="px-2.5 py-1.5 rounded-md border border-line text-crimson text-xs font-medium hover:bg-crimson-soft transition-colors disabled:opacity-50"
                        >
                          ✕ Não é essa
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* sem match — só sinaliza */}
          {semMatch.length > 0 && (
            <div>
              <h2 className="text-sm font-semibold text-ink mb-2">
                Sem conta correspondente
              </h2>
              <div className="bg-amber-50 border border-amber-200 rounded-xl divide-y divide-amber-200 overflow-hidden">
                {semMatch.map((tx, i) => {
                  const ref = txRef(tx) ?? String(i);
                  const isOut = tx.operation_type === "OUTGOING";
                  const abertoAqui = avulsoAberto === ref;
                  const catList = isOut ? categoriasPagar : categoriasReceber;
                  return (
                    <div key={ref} className="p-3.5">
                      <div className="flex items-center gap-3">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${isOut ? "bg-crimson" : "bg-emerald-500"}`} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-ink truncate">
                            {txDescription(tx)}
                          </p>
                          <p className="text-xs text-amber-700">
                            {fmtDate(txDate(tx))} · nenhuma conta {isOut ? "a pagar" : "a receber"}{" "}
                            pendente com esse valor
                          </p>
                        </div>
                        <span className={`text-sm font-semibold shrink-0 ${isOut ? "text-crimson" : "text-emerald-600"}`}>
                          {fmtBRL(txAmount(tx))}
                        </span>
                        {!abertoAqui && (
                          <>
                            <button
                              onClick={() => abrirAvulso(tx)}
                              className="px-3 py-1.5 rounded-md bg-ledger text-white text-xs font-medium hover:bg-ledger-dark transition-colors shrink-0"
                            >
                              + Registrar
                            </button>
                            <button
                              onClick={() => ignorarTx(tx)}
                              title="Não conta e não registra — some desta lista"
                              className="px-3 py-1.5 rounded-md border border-line bg-white text-muted text-xs font-medium hover:text-ink hover:bg-paper transition-colors shrink-0"
                            >
                              Ignorar
                            </button>
                          </>
                        )}
                      </div>
                      {abertoAqui && (
                        <div className="mt-3 pt-3 border-t border-amber-200 space-y-2">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
                            <div className="md:col-span-2">
                              <label className="text-[11px] text-muted block mb-1">Descrição</label>
                              <input
                                value={avulsoForm.descricao}
                                onChange={(e) => setAvulsoForm({ ...avulsoForm, descricao: e.target.value })}
                                placeholder={isOut ? "Ex: pagamento avulso Fulano" : "Ex: reembolso viagem SP - Fulano"}
                                className="w-full border border-line rounded-md px-2.5 py-1.5 text-sm bg-white"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] text-muted block mb-1">
                                {isOut ? "Fornecedor" : "Cliente"}
                              </label>
                              <input
                                value={avulsoForm.nome}
                                onChange={(e) => setAvulsoForm({ ...avulsoForm, nome: e.target.value })}
                                placeholder={isOut ? "Pra quem foi" : "Quem pagou"}
                                className="w-full border border-line rounded-md px-2.5 py-1.5 text-sm bg-white"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
                            <div>
                              <label className="text-[11px] text-muted block mb-1">
                                Data ({isOut ? "vencimento/pagamento" : "vencimento/recebimento"})
                              </label>
                              <input
                                type="date"
                                value={avulsoForm.data}
                                onChange={(e) => setAvulsoForm({ ...avulsoForm, data: e.target.value })}
                                className="w-full border border-line rounded-md px-2.5 py-1.5 text-sm bg-white"
                              />
                              {avulsoForm.data && avulsoForm.data !== txDate(tx) && (
                                <p className="text-[11px] text-amber-700 mt-1">
                                  ⚠ diferente do dia da transação ({fmtDate(txDate(tx))}) — é a data que vale pra DRE/Painel.
                                </p>
                              )}
                            </div>
                            <div>
                              <label className="text-[11px] text-muted block mb-1">Operação</label>
                              <select
                                value={avulsoForm.origem}
                                onChange={(e) => setAvulsoForm({ ...avulsoForm, origem: e.target.value as "seliga_midia" | "projeto_jc" })}
                                className="w-full border border-line rounded-md px-2.5 py-1.5 text-sm bg-white"
                              >
                                <option value="seliga_midia">Seliga Mídia</option>
                                <option value="projeto_jc">Projeto JC</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[11px] text-muted block mb-1">Tipo</label>
                              {isOut ? (
                                <input
                                  readOnly
                                  value="Operacional (entra na DRE)"
                                  title="Saídas só entram como operacional — flag 'reembolso' é só de entradas."
                                  className="w-full border border-line rounded-md px-2.5 py-1.5 text-sm bg-gray-50 text-muted"
                                />
                              ) : (
                                <select
                                  value={avulsoForm.tipo}
                                  onChange={(e) => setAvulsoForm({ ...avulsoForm, tipo: e.target.value as "reembolso" | "operacional", categoria_id: "" })}
                                  className="w-full border border-line rounded-md px-2.5 py-1.5 text-sm bg-white"
                                >
                                  <option value="reembolso">Reembolso (não afeta DRE)</option>
                                  <option value="operacional">Operacional (entra na DRE)</option>
                                </select>
                              )}
                            </div>
                          </div>
                          {(isOut || avulsoForm.tipo === "operacional") && (
                            <div>
                              <label className="text-[11px] text-muted block mb-1">Categoria (opcional)</label>
                              <select
                                value={avulsoForm.categoria_id}
                                onChange={(e) => setAvulsoForm({ ...avulsoForm, categoria_id: e.target.value })}
                                className="w-full border border-line rounded-md px-2.5 py-1.5 text-sm bg-white"
                              >
                                <option value="">— sem categoria —</option>
                                {catList.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                              </select>
                            </div>
                          )}
                          <div className="flex gap-2">
                            <button
                              onClick={() => registrarAvulso(tx)}
                              disabled={registrandoAvulso}
                              className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {registrandoAvulso ? "Registrando…" : `✓ Registrar como ${isOut ? "pago" : "recebido"}`}
                            </button>
                            <button
                              onClick={() => { setAvulsoAberto(null); }}
                              className="px-3 py-1.5 rounded-md border border-line text-muted text-xs font-medium hover:bg-white"
                            >
                              Cancelar
                            </button>
                            {avulsoForm.tipo === "reembolso" && (
                              <span className="text-[11px] text-muted self-center ml-2">
                                Marca como reembolso = não conta na DRE nem no Painel
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-muted mt-2">
                Use <strong>Registrar</strong> pra lançar direto (reembolso não afeta DRE; operacional entra na DRE com a categoria escolhida).
                Use <strong>Ignorar</strong> pra tirar da lista sem registrar nada.
              </p>
            </div>
          )}

          {/* lançamentos ignorados — fora da conciliação, mas dá pra restaurar */}
          {ignoradosTx.length > 0 && (
            <div>
              <button
                onClick={() => setVerIgnorados((v) => !v)}
                className="text-xs text-muted hover:text-ink underline underline-offset-2"
              >
                {verIgnorados ? "Esconder" : "Ver"} {ignoradosTx.length}{" "}
                {ignoradosTx.length === 1 ? "lançamento ignorado" : "lançamentos ignorados"}
              </button>
              {verIgnorados && (
                <div className="mt-2 bg-white border border-line rounded-xl divide-y divide-line overflow-hidden">
                  {ignoradosTx.map((tx, i) => {
                    const ref = txRef(tx) ?? String(i);
                    const isOut = tx.operation_type === "OUTGOING";
                    return (
                      <div key={ref} className="p-3 flex items-center gap-3">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${isOut ? "bg-crimson" : "bg-emerald-500"}`} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-ink truncate">{txDescription(tx)}</p>
                          <p className="text-xs text-muted">{fmtDate(txDate(tx))}</p>
                        </div>
                        <span className={`text-sm font-semibold shrink-0 ${isOut ? "text-crimson" : "text-emerald-600"}`}>
                          {fmtBRL(txAmount(tx))}
                        </span>
                        <button
                          onClick={() => restaurarTx(tx)}
                          className="px-3 py-1.5 rounded-md border border-line text-xs font-medium text-ledger-dark hover:bg-paper transition-colors shrink-0"
                        >
                          Restaurar
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {!buscou && !loading && !error && (
        <div className="bg-white border border-line rounded-xl py-20 text-center text-muted text-sm">
          Selecione o período e clique em <strong>Buscar lançamentos</strong> para conciliar
          o extrato com as contas a pagar/receber.
        </div>
      )}
    </div>
  );
}
