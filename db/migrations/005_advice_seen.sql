-- P2.5：定时生成的建议需要"用户看过没有"的状态，用来在页面上提示未读。
alter table advice add column seen_at text;
create index idx_advice_unseen on advice(user_id, seen_at);
