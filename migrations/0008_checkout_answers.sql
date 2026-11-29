-- C-17: answers to the questions asked on the buy page (and on the invoice request form).
-- All additive and nullable: orders made before this migration, and every order of a product the question
-- does not apply to (dates and venue are asked for packages and licences only), keep NULL.
--   contact_name       the contact person (the licence and download links go to the order's customer_email)
--   how_heard          the chosen option: google | social | school | email | other
--   how_heard_other    what the buyer typed when they chose "other"
--   performance_dates  date or dates of the performances, as typed
--   performance_venue  venue of the performances, as typed
-- orders.performance_details stays: it holds dates and venue as one text for older readers.
ALTER TABLE orders ADD COLUMN contact_name TEXT;
ALTER TABLE orders ADD COLUMN how_heard TEXT;
ALTER TABLE orders ADD COLUMN how_heard_other TEXT;
ALTER TABLE orders ADD COLUMN performance_dates TEXT;
ALTER TABLE orders ADD COLUMN performance_venue TEXT;
