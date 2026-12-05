-- P2.9：允许直接记录体重数字。
-- 方向（降了/没变/涨了）仍然可用，但现在也可以填具体体重，
-- 由上次的数字自动判断方向。
alter table weigh_ins add column weight_kg real;
