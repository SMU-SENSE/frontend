-- Category symbols must be shared by every guardian session and paired AAC device.
-- Legacy categories use the client-side default icon until edited by a guardian.
ALTER TABLE board_categories ADD COLUMN icon TEXT;
