-- Koreksi satu kali: hadiah tugas mingguan yang sempat dibayar koin diganti diamond dengan jumlah sama
-- (koin yang sudah terpakai tidak ditarik melebihi saldo koin saat ini).
DO $$
DECLARE
  r RECORD;
  have BIGINT;
  take BIGINT;
  nb BIGINT;
BEGIN
  FOR r IN SELECT id, user_id, amount FROM ledger WHERE reason = 'weekly_task' AND currency = 'coin' AND amount > 0 ORDER BY id LOOP
    SELECT coins INTO have FROM users WHERE id = r.user_id FOR UPDATE;
    take := LEAST(COALESCE(have, 0), r.amount);
    IF take > 0 THEN
      UPDATE users SET coins = coins - take WHERE id = r.user_id RETURNING coins INTO nb;
      INSERT INTO ledger (user_id, currency, amount, balance_after, reason, note)
        VALUES (r.user_id, 'coin', -take, nb, 'weekly_task_fix', 'Koreksi: hadiah mingguan dibayar diamond');
    END IF;
    UPDATE users SET diamonds = diamonds + r.amount WHERE id = r.user_id RETURNING diamonds INTO nb;
    INSERT INTO ledger (user_id, currency, amount, balance_after, reason, note)
      VALUES (r.user_id, 'diamond', r.amount, nb, 'task_reward', 'Hadiah tugas mingguan');
    UPDATE ledger SET reason = 'weekly_task_old' WHERE id = r.id;
  END LOOP;
END $$;
