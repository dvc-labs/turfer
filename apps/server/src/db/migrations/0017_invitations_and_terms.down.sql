-- The app of before knows no invitations, no terms on an account, and no
-- lapse of unconfirmed accounts.
--
-- Going back drops every recorded agreement to the terms and every
-- invitation, and bringing 0017 back up returns neither. So the way back
-- stops while any is there, as 0014 does for an earned reward: a repair goes
-- forward, with a new migration (Beslissingen 2027-01-01, on the security
-- architecture of CodeRabbit on turfer#114).
do $$
begin
  if exists (select 1 from auth."user" where "termsVersion" is not null) or exists (select 1 from auth.invitation) then
    raise exception '0017 holds agreements to the terms or invitations; repair forward with a new migration';
  end if;
end
$$;
drop index auth.user_unconfirmed_created_idx;
alter table auth."user" drop constraint user_terms_check;
alter table auth."user" drop column "termsAcceptedAt";
alter table auth."user" drop column "termsVersion";
drop table auth.invitation;
