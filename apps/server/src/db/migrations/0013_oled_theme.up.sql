-- Dark (OLED) joins the themes an account can keep: a black background, for
-- screens that switch black pixels off.
alter table app.profile drop constraint profile_theme_check;
alter table app.profile add constraint profile_theme_check
  check (theme in ('system', 'light', 'dark', 'oled'));
