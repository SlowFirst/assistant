-- P2.6：完成回访。
-- 「采纳」只代表打算做，checkin 才是真做完没有。
alter table advice add column checkin text;      -- done / partial / none
alter table advice add column checkin_at text;

create index idx_advice_checkin on advice(user_id, status, checkin);
