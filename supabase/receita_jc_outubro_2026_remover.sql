-- Projeto JC: remove a "Receita Projeto JC - outubro" (R$ 54.000, pendente, venc. 30/10) lançada por
-- receita_jc_outubro_2026.sql. O pagamento real de R$ 56.000 foi lançado à mão como "Serviço mensal"
-- (recebido em 25/11), então a de R$ 54.000 ficou aberta e vencida, duplicando a receita do JC.
-- Só apaga se achar exatamente essa linha, ainda pendente e sem conciliação com o banco.
-- NÃO rodar receita_jc_outubro_2026.sql de novo depois disso (ele recriaria a linha).
delete from contas_receber
where origem = 'projeto_jc'
  and descricao = 'Receita Projeto JC - outubro'
  and valor = 54000.00
  and status = 'pendente'
  and banco_referencia is null
  and data_vencimento = '2026-10-30';

-- conferência: sobra só o "Serviço mensal" de R$ 56.000 recebido
select descricao, valor, status, data_vencimento, data_recebimento
from contas_receber
where origem = 'projeto_jc'
  and (data_vencimento between '2026-10-01' and '2026-11-30' or data_recebimento between '2026-10-01' and '2026-11-30')
order by data_vencimento;
