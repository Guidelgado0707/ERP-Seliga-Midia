-- CONTAS A PAGAR — Dezembro/2026 (Seliga Mídia), despesas variáveis: 4 itens = R$ 665,53.
-- Já pagos segundo a planilha, mas entram PENDENTES pra a baixa sair pela Conciliação (se foi pago por
-- fora do C6, é só marcar como pago em A Pagar). Passagem EUA é a parcela 8/10 (a planilha repetia 7/10, que já foi paga em novembro).
-- Idempotente.
begin;

insert into contas_pagar (descricao, valor, data_vencimento, status, origem)
select v.descricao, v.valor, '2026-12-30', 'pendente', 'seliga_midia'
from (values
  ('Verificado Instagram',                          55.00),
  ('Espaço Google',                                 40.00),
  ('Capcut (Deko)',                                 40.90),
  ('Passagem EUA volta (eu e Deko) - parcela 8/10', 529.63)
) as v(descricao, valor)
where not exists (
  select 1 from contas_pagar c
  where c.descricao = v.descricao and c.data_vencimento = '2026-12-30' and c.origem = 'seliga_midia'
);

commit;

-- conferência: 4 linhas de dezembro, e o estado das mesmas despesas em novembro
select descricao, valor, status, data_vencimento, data_pagamento
from contas_pagar
where origem = 'seliga_midia'
  and data_vencimento between '2026-11-01' and '2026-12-31'
  and (descricao in ('Verificado Instagram', 'Espaço Google', 'Capcut (Deko)') or descricao like 'Passagem EUA%')
order by data_vencimento, descricao;
