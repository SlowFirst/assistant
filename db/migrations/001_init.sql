-- P0：会话与消息是必须的；其余表先建结构，避免 P1/P2 再改表。
create table conversations (
  id         integer primary key autoincrement,
  title      text not null default '新对话',
  channel    text not null default 'web',
  created_at text not null,
  updated_at text not null
);
create index idx_conversations_updated on conversations(updated_at desc);

create table messages (
  id              integer primary key autoincrement,
  conversation_id integer not null references conversations(id) on delete cascade,
  role            text not null check (role in ('system', 'user', 'assistant')),
  content         text not null,
  meta            text,
  created_at      text not null
);
create index idx_messages_conversation on messages(conversation_id, id);

-- 结构化认知（P1 起使用）：每条事实带证据与置信度
create table profile_facts (
  id         integer primary key autoincrement,
  domain     text not null,
  key        text not null,
  value      text not null,
  confidence real not null default 0.5,
  source     text not null default 'chat',
  evidence   text,
  status     text not null default 'active',
  valid_from text not null,
  valid_to   text,
  updated_at text not null
);
create index idx_profile_domain on profile_facts(domain, status);

-- 事件流（P2 起使用，也是未来云同步的增量源）
create table events (
  id         integer primary key autoincrement,
  ts         text not null,
  kind       text not null,
  payload    text not null,
  dedupe_key text
);
create unique index idx_events_dedupe on events(dedupe_key) where dedupe_key is not null;

-- 建议与反馈（P2 起使用）
create table advice (
  id            integer primary key autoincrement,
  kind          text not null,
  generated_at  text not null,
  payload       text not null,
  status        text not null default 'shown',
  feedback      text,
  feedback_note text
);

create table settings (
  key        text primary key,
  value      text not null,
  updated_at text not null
);
