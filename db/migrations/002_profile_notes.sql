-- P1：档案事实需要记录"与哪条冲突"和"替代了谁"，否则无法向用户解释为什么有两条不同的值。
alter table profile_facts add column note text;
alter table profile_facts add column supersedes_id integer;
