-- VÍDEOS — Novembro/2026: 22 vídeos, todos gravados e editados.
--   Jeep 1 | KIA 1 | Bajaj 2 | Shopping 2 | Omoda 3 | CF moto 3 | Hyundai 2 | Nissan 3 | Autonunes 2 | GAC 3
-- Sem data individual na lista, então todos entram em 25/11/2026 (conta pro mês de novembro; dá pra
-- ajustar a data de cada um na tela de Vídeos). Nome: "<Cliente> - vídeo N".
-- O nome do cliente reaproveita a grafia que já existe nos meses anteriores (pra o filtro por cliente
-- agrupar certo); se o cliente ainda não existe, usa o nome da lista.
-- Idempotente: não duplica se rodar de novo.
insert into videos (nome, cliente, status, gravado, data)
select v.base || ' - vídeo ' || n,
       coalesce(
         (select x.cliente from videos x where x.cliente ilike v.padrao and x.data < '2026-11-01' order by x.data desc limit 1),
         v.base
       ),
       'editado', true, '2026-11-25'
from (values
  ('Jeep',      'Jeep%',      1),
  ('KIA',       'Kia%',       1),
  ('Bajaj',     'Bajaj%',     2),
  ('Shopping',  'Shopping%',  2),
  ('Omoda',     'Omoda%',     3),
  ('CF moto',   '%CF moto%',  3),
  ('Hyundai',   'Hyundai%',   2),
  ('Nissan',    'Nissan%',    3),
  ('Autonunes', 'Autonu%',    2),
  ('GAC',       'GAC%',       3)
) as v(base, padrao, qtd)
cross join lateral generate_series(1, v.qtd) as n
where not exists (
  select 1 from videos y
  where y.data between '2026-11-01' and '2026-11-30'
    and y.nome = v.base || ' - vídeo ' || n
);

-- conferência: 22 vídeos em novembro, todos gravados e editados
select cliente, count(*) as videos, bool_and(gravado) as todos_gravados, bool_and(status = 'editado') as todos_editados
from videos
where data between '2026-11-01' and '2026-11-30'
group by cliente
order by cliente;
