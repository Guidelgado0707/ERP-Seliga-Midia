-- Cartão C6 dezembro/2026: o pagamento de 01/12 (R$ 3.951,70, avulso "PGTO FAT CARTAO C6" da Conciliação)
-- é a fatura de dezembro — a de novembro já estava paga em 04/11. A conta "Cartão C6" pendente de R$ 4.123,67
-- (valor repetido da planilha) duplicaria a despesa. Junta numa linha só: paga em 01/12, valor real,
-- com a referência do banco. "select ... strict" aborta sem mexer em nada se não achar exatamente 1 de cada.
do $$
declare v_av uuid; v_dez uuid; v_ref text; v_data date; v_em timestamptz;
begin
  select id, banco_referencia, data_pagamento, pago_em into strict v_av, v_ref, v_data, v_em
    from contas_pagar
   where origem = 'seliga_midia' and status = 'pago' and valor = 3951.70
     and descricao like 'PGTO FAT CARTAO C6%' and data_pagamento = '2026-12-01' and banco_referencia is not null;

  select id into strict v_dez from contas_pagar
   where origem = 'seliga_midia' and status = 'pendente' and descricao = 'Cartão C6'
     and valor = 4123.67 and data_vencimento = '2026-12-30';

  delete from contas_pagar where id = v_av;

  update contas_pagar
     set valor = 3951.70, status = 'pago', data_pagamento = v_data, pago_em = v_em, banco_referencia = v_ref,
         observacoes = 'Pago em 01/12 (R$ 3.951,70). Planilha previa R$ 4.123,67.'
   where id = v_dez;
end $$;

-- conferência: dezembro deve ter 1 só linha de Cartão C6, paga, R$ 3.951,70
select descricao, valor, status, data_vencimento, data_pagamento, banco_referencia is not null as conciliado
from contas_pagar
where (descricao ilike '%cartão c6%' or descricao ilike '%FAT CARTAO C6%')
  and data_vencimento between '2026-12-01' and '2026-12-31';
