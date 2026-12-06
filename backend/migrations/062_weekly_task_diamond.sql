-- Hadiah tugas mingguan dibayar dalam DIAMOND (bukan koin)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'host_weekly_tasks' AND column_name = 'reward_coin') THEN
    ALTER TABLE host_weekly_tasks RENAME COLUMN reward_coin TO reward_diamond;
  END IF;
END $$;
