-- CARTÃO AZUL (Itaú) dezembro/2026 — fatura fechada em 02/12. Total R$ 15.264,62.
--   JC     = R$ 8.490,54 (Claude, ChatGPT, X, outras ferramentas [Vercel, ElevenLabs, Supabase, já abatido o
--            cancelamento parcial de R$ 44,72], IOF, Uber [inclui Uber One], Hostinger, Z-API, Lauth,
--            Facebook e parcela Nagem)
--   Seliga = R$ 6.774,08: Viagem 1.826,78 + Compras/Equipamentos 1.133,69 + Alimentação 3.336,48
--            + Outros 477,13 (Coris 393,13, Hostinger parcelado 48,60, Amazon 19,90, estacionamento 15,50)
-- Regra a partir de dez/2026: Facebook e Nagem = JC; Coris = Seliga (meses anteriores não mudam).
-- Tudo PENDENTE, vencimento 2026-12-10. Idempotente.
-- Lembrete: o débito da fatura no banco ("ITAU UNIBANCO HOLDING S.A.") deve ser IGNORADO na Conciliação.
begin;

insert into categorias (nome, tipo, tipo_custo) select 'Viagem', 'pagar', 'variavel' where not exists (select 1 from categorias where nome = 'Viagem');
insert into categorias (nome, tipo, tipo_custo) select 'Compras/Equipamentos', 'pagar', 'variavel' where not exists (select 1 from categorias where nome = 'Compras/Equipamentos');
insert into categorias (nome, tipo, tipo_custo) select 'Alimentação', 'pagar', 'variavel' where not exists (select 1 from categorias where nome = 'Alimentação');
insert into categorias (nome, tipo, tipo_custo) select 'Outros', 'pagar', 'variavel' where not exists (select 1 from categorias where nome = 'Outros');

delete from contas_pagar
where descricao like 'Cartão azul%'
  and data_vencimento = '2026-12-10'
  and status = 'pendente'
  and banco_referencia is null;

-- ---------- JC (origem projeto_jc) ----------
insert into contas_pagar (descricao, valor, data_vencimento, status, origem)
values
  ('Cartão azul - Claude (JC)',               2556.91, '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - ChatGPT (JC)',              1844.02, '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - X (JC)',                    181.91,  '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - Outras ferramentas (JC)',   523.44,  '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - IOF internacional (JC)',    181.62,  '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - Uber (JC)',                 1915.03, '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - Hostinger (JC)',            234.75,  '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - Z-API (JC)',                99.99,   '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - Lauth/Vindi parcelas (JC)', 602.45,  '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - Facebook (JC)',             158.62,  '2026-12-10', 'pendente', 'projeto_jc'),
  ('Cartão azul - Nagem parcela (JC)',        191.80,  '2026-12-10', 'pendente', 'projeto_jc');

-- ---------- Seliga (origem seliga_midia), categorizado ----------
insert into contas_pagar (descricao, valor, data_vencimento, status, origem, categoria_id)
values
  ('Cartão azul - Viagem', 1826.78, '2026-12-10', 'pendente', 'seliga_midia',
   (select id from categorias where nome = 'Viagem' order by created_at limit 1)),
  ('Cartão azul - Compras/Equipamentos', 1133.69, '2026-12-10', 'pendente', 'seliga_midia',
   (select id from categorias where nome = 'Compras/Equipamentos' order by created_at limit 1)),
  ('Cartão azul - Alimentação', 3336.48, '2026-12-10', 'pendente', 'seliga_midia',
   (select id from categorias where nome = 'Alimentação' order by created_at limit 1)),
  ('Cartão azul - Outros', 477.13, '2026-12-10', 'pendente', 'seliga_midia',
   (select id from categorias where nome = 'Outros' order by created_at limit 1));

-- conferência: JC 8490.54 (11 itens) | Seliga 6774.08 (4 itens) | total 15264.62
select origem, count(*) as itens, sum(valor) as total
from contas_pagar
where descricao like 'Cartão azul%' and data_vencimento = '2026-12-10'
group by origem
union all
select 'TOTAL', count(*), sum(valor)
from contas_pagar
where descricao like 'Cartão azul%' and data_vencimento = '2026-12-10';

commit;
