-- P2.8：目标追踪。
-- 每月问一次体重变化，只存方向不存具体数字——
-- 数字会让人每天称，方向足够判断"计划有没有用"。
create table if not exists weigh_ins (
  id integer primary key autoincrement,
  user_id integer not null,
  change text not null,        -- down / same / up / skip
  created_at text not null
);

create index if not exists idx_weigh_ins_user on weigh_ins(user_id, created_at);
