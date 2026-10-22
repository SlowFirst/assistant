-- P2：建议卡片与采纳埋点。
-- advice 表在 001 里建好了骨架，这里补上用户归属、周次和状态时间。
alter table advice add column user_id integer not null default 1;
alter table advice add column week_key text;
alter table advice add column acted_at text;
alter table advice add column context text;

create index idx_advice_user on advice(user_id, generated_at desc);
create index idx_advice_week on advice(user_id, kind, week_key);
