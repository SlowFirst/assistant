-- B+：单用户实例，但按多用户建模（以后开注册不用改表）
create table users (
  id           integer primary key autoincrement,
  name         text not null,
  token_hash   text not null default '',
  created_at   text not null,
  last_seen_at text
);

-- 已有数据默认归到 1 号用户（就是你自己）
alter table conversations  add column user_id integer not null default 1;
alter table profile_facts  add column user_id integer not null default 1;

create index idx_conversations_user on conversations(user_id, updated_at desc);
create index idx_profile_user on profile_facts(user_id, domain, status);

-- 占位用户：token_hash 为空时表示"还没设置访问令牌"，服务会拒绝所有 API 请求
insert into users (id, name, token_hash, created_at) values (1, '我', '', '2026-10-22T00:00:00.000Z');
