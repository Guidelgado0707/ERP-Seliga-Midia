-- GAC nacional: era UMA cobrança só de R$ 15.000 (a "15/09"), repetida na planilha até ser paga em 01/12.
-- Rodar DEPOIS de contas_receber_dezembro_2026.sql.
--   1) Se o PIX de 01/12 já foi registrado como avulso pela Conciliação, junta na linha "GAC nacional" de
--      dezembro (herda a referência do banco e apaga o avulso). Se ainda não foi, a linha de dezembro fica
--      pendente pra você dar a baixa em Banco C6 > Conciliação.
--   2) Apaga as repetições antigas da mesma cobrança (setembro a novembro) que estão pendentes.
-- Tudo numa transação: se algo não bater, não altera nada.
do $$
declare
  v_dez uuid; v_av uuid; v_n int;
  v_ref text; v_data date; v_em timestamptz;
begin
  select id into strict v_dez from contas_receber
   where origem = 'seliga_midia' and descricao = 'GAC nacional' and valor = 15000
     and status = 'pendente' and banco_referencia is null and data_vencimento = '2026-12-30';

  select count(*) into v_n from contas_receber
   where status = 'recebido' and valor = 15000 and banco_referencia is not null
     and data_recebimento between '2026-12-01' and '2026-12-03';
  if v_n > 1 then
    raise exception 'Há % recebimentos de R$ 15.000 entre 01/12 e 03/12; conferir antes de juntar', v_n;
  end if;

  if v_n = 1 then
    select id, banco_referencia, data_recebimento, recebido_em into v_av, v_ref, v_data, v_em
      from contas_receber
     where status = 'recebido' and valor = 15000 and banco_referencia is not null
       and data_recebimento between '2026-12-01' and '2026-12-03';
    delete from contas_receber where id = v_av;
    update contas_receber
       set status = 'recebido', data_recebimento = v_data, recebido_em = v_em, banco_referencia = v_ref
     where id = v_dez;
  end if;

  delete from contas_receber
   where origem = 'seliga_midia' and descricao ilike 'GAC%' and valor = 15000
     and status = 'pendente' and banco_referencia is null
     and data_vencimento >= '2026-09-01' and data_vencimento < '2026-12-01';
end $$;

-- conferência: deve sobrar só a linha de dezembro (recebida, ou pendente se o PIX ainda não foi conciliado)
select descricao, cliente, valor, status, data_vencimento, data_recebimento, banco_referencia is not null as conciliado
from contas_receber
where descricao ilike '%gac%' or cliente ilike '%gac%'
   or (valor = 15000 and data_recebimento between '2026-12-01' and '2026-12-03')
order by data_vencimento;
