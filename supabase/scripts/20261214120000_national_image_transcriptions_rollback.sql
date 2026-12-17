-- Rollback for 20261214120000_national_image_transcriptions.sql.
-- Removes only the transcription cache. It holds no offer, image or audit data, so nothing else is affected:
-- scans keep working and simply read images again (the cache degrades to empty when the table is absent).

begin;

drop table if exists public.national_image_transcriptions;

commit;
