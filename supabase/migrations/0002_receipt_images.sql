-- Attach the original receipt image to bills via a private Storage bucket.
-- Apply after 0001_init.sql.

alter table public.bills add column if not exists receipt_path text;

-- Private bucket: objects only accessible through owner-checked signed URLs.
insert into storage.buckets (id, name, public)
values ('receipt-images', 'receipt-images', false)
on conflict (id) do nothing;

-- Storage access: the server always uses SUPABASE_SERVICE_ROLE_KEY for
-- uploads, signed URLs and deletes (it verifies bill ownership against the
-- bills table itself), so the storage bucket needs no user-facing RLS
-- policies. The bucket is private; without a signed URL nothing is readable.
