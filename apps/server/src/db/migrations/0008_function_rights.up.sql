-- Postgres lets everyone (PUBLIC) run a new function. 0001 meant to take that
-- away, but a default that names a schema cannot take away a right that
-- Postgres gives everywhere, so every function in app could be run by any
-- role that reaches the schema. The backup role reaches every schema: through
-- app.redeem_referral, which runs as its owner, it could write.
--
-- Now nobody runs a function in app without a grant of its own. The grants to
-- turfer_app from 0001 and 0006 stay. Trigger functions need no grant: the
-- trigger runs them.
revoke execute on all functions in schema app from public;

-- For every function turfer_migrate creates from now on, in any schema: it
-- starts without a right for everyone. An extension installed later creates
-- its functions as turfer_migrate too, and then needs grants of its own.
alter default privileges revoke execute on functions from public;
