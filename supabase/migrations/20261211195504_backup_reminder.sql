-- Stage 4: «Завантажити копію даних». The date of the last downloaded backup is kept in the owner's
-- settings, so the weekly reminder is the same on the phone and on the computer.
alter table public.app_settings add column last_backup_at timestamptz;

comment on column public.app_settings.last_backup_at is
  'When the owner last downloaded a backup (ZIP from Settings → Резервна копія); null — never.';

-- the app writes it right after the download (the row itself is the owner's by RLS)
grant update (last_backup_at) on public.app_settings to authenticated;
