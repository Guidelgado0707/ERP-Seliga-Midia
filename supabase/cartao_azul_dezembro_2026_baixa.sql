-- Baixa da fatura do cartão azul (Itaú) de dezembro/2026: pago em 09/12/2026.
-- Marca como pago as 15 linhas "Cartão azul%" com vencimento 10/12/2026 (JC 11 + Seliga 4 = R$ 15.264,62).
-- Lembrete: o débito "ITAU UNIBANCO HOLDING S.A." no banco deve ser IGNORADO na Conciliação (não registrar).
-- Idempotente: só mexe no que ainda está pendente.
begin;

update contas_pagar
set status = 'pago',
    data_pagamento = '2026-12-09'
where descricao like 'Cartão azul%'
  and data_vencimento = '2026-12-10'
  and status = 'pendente';

commit;

-- conferência: JC 8490.54 (11 itens) | Seliga 6774.08 (4 itens) | total 15264.62, tudo pago
select origem, status, count(*) as itens, sum(valor) as total
from contas_pagar
where descricao like 'Cartão azul%' and data_vencimento = '2026-12-10'
group by origem, status
order by origem;
