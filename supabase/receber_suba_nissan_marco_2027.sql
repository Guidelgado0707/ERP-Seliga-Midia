-- A receber em 04/03/2027: SUBA, referente à ação da Nissan — R$ 17.000,00 (Seliga Mídia, pendente).
-- ATENÇÃO ao lançar a receita de março/2027: NÃO apagar essa linha (os scripts mensais apagam as pendentes
-- do mês antes de reinserir — excluir a da SUBA desse delete). Idempotente.
begin;

insert into categorias (nome, tipo, tipo_custo)
select 'Girando na Alta', 'receber', null
where not exists (select 1 from categorias where nome = 'Girando na Alta');

insert into contas_receber (descricao, cliente, valor, data_vencimento, status, origem, categoria_id, observacoes)
select 'Ação Nissan (SUBA)', 'SUBA', 17000.00, '2027-03-04', 'pendente', 'seliga_midia',
       (select id from categorias where nome = 'Girando na Alta' order by created_at limit 1),
       'Agendado em 04/12/2026: pagamento da SUBA referente à ação da Nissan.'
where not exists (
  select 1 from contas_receber
  where cliente = 'SUBA' and valor = 17000.00 and data_vencimento = '2027-03-04'
);

commit;

-- conferência: 1 linha, R$ 17.000, pendente, 04/03/2027
select descricao, cliente, valor, status, data_vencimento, origem
from contas_receber
where cliente = 'SUBA' and data_vencimento = '2027-03-04';
