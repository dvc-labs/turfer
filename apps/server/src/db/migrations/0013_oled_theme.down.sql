-- The older list has no black theme: an account that chose it goes back to
-- the dark theme.
update app.profile set theme = 'dark' where theme = 'oled';
alter table app.profile drop constraint profile_theme_check;
alter table app.profile add constraint profile_theme_check
  check (theme in ('system', 'light', 'dark'));
