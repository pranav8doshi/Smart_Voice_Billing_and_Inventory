-- Keep archives internal. Only the verification status belongs in the Data API.
drop function public.export_shop_archive();
drop function private.export_shop_archive();
notify pgrst,'reload schema';
