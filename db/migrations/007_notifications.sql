-- P2.7：通知去重。
-- 一封邮件只发一次：同一个用户 + 同一类通知 + 同一个引用（计划 id / 周次）唯一。
create table if not exists notifications (
  id integer primary key autoincrement,
  user_id integer not null,
  kind text not null,
  ref text not null,
  sent_at text not null,
  unique(user_id, kind, ref)
);
