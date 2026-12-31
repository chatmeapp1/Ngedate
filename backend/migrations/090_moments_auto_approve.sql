-- Momen berfoto tidak lagi menunggu persetujuan admin: yang masih menunggu langsung tampil
UPDATE moments SET status = 'approved' WHERE status = 'pending';
