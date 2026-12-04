-- Issue #34: the state or territory of the school, asked on the buy page and the invoice request form.
-- Additive and nullable: orders made before this migration keep NULL.
--   state  vic | nsw | qld | sa | wa | tas | act | nt | outside  (vic: the buyer email offers the Victoria workshops)
ALTER TABLE orders ADD COLUMN state TEXT;
