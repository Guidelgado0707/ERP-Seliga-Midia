-- CONTAS A RECEBER — Dezembro/2026 (Seliga Mídia) — 14 itens = R$ 140.049,98 (bate o TOTAL da planilha).
--   'Seliga Mídia'    → Setta, Caixa
--   'Girando na Alta' → as demais (marcas de carro/moto, inclui Autoline)
-- Tudo PENDENTE, vencimento 2026-12-30. "GAC nacional" aparece como PAGO na planilha, mas entra pendente pra
-- a Conciliação do banco dar a baixa (assim não duplica nem fica sem banco_referencia).
-- Idempotente: antes de inserir, apaga só as receitas de dezembro AINDA pendentes, sem conciliação
-- e que não sejam reembolso.
begin;

insert into categorias (nome, tipo, tipo_custo)
select 'Girando na Alta', 'receber', null
where not exists (select 1 from categorias where nome = 'Girando na Alta');

insert into categorias (nome, tipo, tipo_custo)
select 'Seliga Mídia', 'receber', null
where not exists (select 1 from categorias where nome = 'Seliga Mídia');

delete from contas_receber
where origem = 'seliga_midia'
  and coalesce(reembolso, false) = false
  and status = 'pendente'
  and banco_referencia is null
  and data_vencimento between '2026-12-01' and '2026-12-31';

insert into contas_receber (descricao, cliente, valor, data_vencimento, status, origem, categoria_id)
select v.descricao, v.cliente, v.valor, '2026-12-30', 'pendente', 'seliga_midia',
       (select id from categorias where nome = v.categoria order by created_at limit 1)
from (values
  -- Seliga Mídia
  ('Setta - Parcela 5/6',      'Setta',                 12666.67, 'Seliga Mídia'),
  ('Caixa',                    'Caixa',                 87500.00, 'Seliga Mídia'),
  -- Girando na Alta
  ('GAC nacional',             'GAC nacional',          15000.00, 'Girando na Alta'),
  ('Tokyo motors (CF motos)',  'Tokyo motors',          3683.31,  'Girando na Alta'),
  ('Kia',                      'Kia',                   750.00,   'Girando na Alta'),
  ('BYD',                      'BYD',                   2000.00,  'Girando na Alta'),
  ('Bajaj',                    'Bajaj',                 1800.00,  'Girando na Alta'),
  ('Iofer',                    'Iofer',                 550.00,   'Girando na Alta'),
  ('Shopping do automóvel',    'Shopping do automóvel', 5500.00,  'Girando na Alta'),
  ('Omoda',                    'Omoda',                 1800.00,  'Girando na Alta'),
  ('Geely',                    'Geely',                 2000.00,  'Girando na Alta'),
  ('Leap',                     'Leap',                  2000.00,  'Girando na Alta'),
  ('Via sul - Jeep',           'Via sul',               1800.00,  'Girando na Alta'),
  ('Autoline',                 'Autoline',              3000.00,  'Girando na Alta')
) as v(descricao, cliente, valor, categoria);

commit;

-- conferência: "TOTAL a receber (dez, pendente)" deve dar 14 itens e 140049.98.
-- As outras linhas mostram o que já foi recebido em dezembro (pra não duplicar) e o histórico da GAC.
select 'TOTAL a receber (dez, pendente)' as bloco, count(*)::text || ' itens' as descricao, sum(valor) as valor,
       null::text as status, null::date as vencimento, null::date as recebimento
from contas_receber
where origem = 'seliga_midia' and coalesce(reembolso, false) = false and status = 'pendente'
  and data_vencimento between '2026-12-01' and '2026-12-31'
union all
select 'já recebido em dezembro', descricao, valor, status, data_vencimento, data_recebimento
from contas_receber
where status = 'recebido' and data_recebimento between '2026-12-01' and '2026-12-31'
union all
select 'histórico GAC', descricao, valor, status, data_vencimento, data_recebimento
from contas_receber
where (descricao ilike '%gac%' or cliente ilike '%gac%') and data_vencimento >= '2026-09-01';
