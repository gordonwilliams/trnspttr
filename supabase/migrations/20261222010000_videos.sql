-- Short video sightings alongside photos.

alter table public.sightings
  add column if not exists media_type text not null default 'photo'
  check (media_type in ('photo', 'video'));

update storage.buckets
set file_size_limit = 52428800,
    allowed_mime_types = array[
      'image/jpeg', 'image/png', 'image/webp',
      'video/mp4', 'video/webm', 'video/quicktime'
    ]
where id = 'sighting-photos';

notify pgrst, 'reload schema';
