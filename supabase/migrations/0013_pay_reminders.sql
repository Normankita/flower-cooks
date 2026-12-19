-- Payment reminders: one polite SMS per customer per cycle (logged in message_log like the other texts, so the unique
-- index (cycle, customer, channel, kind) means it can never go out twice for the same cycle).
alter table message_log drop constraint message_log_kind_check;
alter table message_log add constraint message_log_kind_check
  check (kind in ('wed', 'thu', 'fri', 'test', 'late_ok', 'late_no', 'pay'));
