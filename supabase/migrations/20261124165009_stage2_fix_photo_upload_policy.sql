-- Fix: the upload policy compared the folder with public.objects.name instead of the file path.
-- Inside the subquery the bare column `name` resolved to the object's name (public.objects has a
-- `name` column), so every upload was rejected. The file path is now referenced explicitly as
-- storage.objects.name. Nothing else changes: owner folder + own object id are still required.

drop policy "object photos: owner upload to own object" on storage.objects;

create policy "object photos: owner upload to own object" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'object-photos'
    and (storage.foldername(objects.name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.objects o
      where o.id::text = (storage.foldername(objects.name))[2]
        and o.owner_id = (select auth.uid())
    )
  );
