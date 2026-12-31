-- The app of before knows no invitations, no terms on an account, and no
-- lapse of unconfirmed accounts.
drop index auth.user_unconfirmed_created_idx;
alter table auth."user" drop constraint user_terms_check;
alter table auth."user" drop column "termsAcceptedAt";
alter table auth."user" drop column "termsVersion";
drop table auth.invitation;
