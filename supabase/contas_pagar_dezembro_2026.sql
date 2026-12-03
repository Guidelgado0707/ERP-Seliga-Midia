-- CONTAS A PAGAR — Dezembro/2026. Itens visíveis na planilha = R$ 29.170,85
-- (o TOTAL da planilha é R$ 69.170,85: faltam R$ 40.000 que não apareciam no print, entram depois).
--   Seliga Mídia: 10 linhas = R$ 26.670,85
--   Projeto JC:   salário Jammli (2 metades de R$ 1.250) = R$ 2.500
-- Vencimentos: Simples e INSS+CIM 20/12 | Aluguel 26/12 | salários em 15/12 e 30/12 | demais 30/12.
-- Tudo PENDENTE (inclusive o telefone e a 1ª metade da Jammli, já pagos): a baixa é pela Conciliação do
-- banco, pra não duplicar. Idempotente: não duplica mesma descrição + vencimento + operação.
begin;

insert into categorias (nome, tipo, tipo_custo)
select 'Impostos', 'pagar', 'variavel' where not exists (select 1 from categorias where nome = 'Impostos');
insert into categorias (nome, tipo, tipo_custo)
select 'Salários e Pró-labore', 'pagar', 'fixo' where not exists (select 1 from categorias where nome = 'Salários e Pró-labore');
insert into categorias (nome, tipo, tipo_custo)
select 'Salários', 'pagar', 'fixo' where not exists (select 1 from categorias where nome = 'Salários');

insert into contas_pagar (descricao, valor, data_vencimento, status, origem, categoria_id)
select v.descricao, v.valor, v.vencimento::date, 'pendente', v.origem,
       (select id from categorias where nome = v.categoria order by created_at limit 1)
from (values
  ('Aluguel',                         1253.87,  '2026-12-26', 'seliga_midia', null::text),
  ('Energia',                         161.21,   '2026-12-30', 'seliga_midia', null),
  ('Telefone fixo, móvel e internet', 108.77,   '2026-12-30', 'seliga_midia', null),
  ('Contador',                        425.00,   '2026-12-30', 'seliga_midia', null),
  ('Salário Pedro - 1ª metade',       1250.00,  '2026-12-15', 'seliga_midia', 'Salários e Pró-labore'),
  ('Salário Pedro - 2ª metade',       1250.00,  '2026-12-30', 'seliga_midia', 'Salários e Pró-labore'),
  ('Passagem Pedrão',                 163.40,   '2026-12-30', 'seliga_midia', null),
  ('Cartão C6',                       4123.67,  '2026-12-30', 'seliga_midia', null),
  ('Simples Nacional',                17400.00, '2026-12-20', 'seliga_midia', 'Impostos'),
  ('INSS + CIM',                      534.93,   '2026-12-20', 'seliga_midia', 'Impostos'),
  ('Salário Jammli (JC) - 1ª metade', 1250.00,  '2026-12-15', 'projeto_jc',   'Salários'),
  ('Salário Jammli (JC) - 2ª metade', 1250.00,  '2026-12-30', 'projeto_jc',   'Salários')
) as v(descricao, valor, vencimento, origem, categoria)
where not exists (
  select 1 from contas_pagar c
  where c.descricao = v.descricao and c.data_vencimento = v.vencimento::date and c.origem = v.origem
);

commit;

-- conferência: totais por operação e o que JÁ foi pago em dezembro (pra juntar sem duplicar)
select 'TOTAL ' || origem as bloco, count(*)::text || ' itens' as descricao, sum(valor) as valor,
       null::text as status, null::date as pagamento
from contas_pagar
where data_vencimento between '2026-12-01' and '2026-12-31'
  and descricao in ('Aluguel','Energia','Telefone fixo, móvel e internet','Contador','Salário Pedro - 1ª metade',
                    'Salário Pedro - 2ª metade','Passagem Pedrão','Cartão C6','Simples Nacional','INSS + CIM',
                    'Salário Jammli (JC) - 1ª metade','Salário Jammli (JC) - 2ª metade')
group by origem
union all
select 'já pago em dezembro (' || origem || ')', descricao, valor, status, data_pagamento
from contas_pagar
where status = 'pago' and data_pagamento between '2026-12-01' and '2026-12-31';
