-- C-14: the musical a buyer chose for a perusal script (its content slug, e.g. "the-talent-show").
-- Set once when the order is created (or rebuilt from the session's metadata); nothing
-- updates it afterwards, so a replayed or retried webhook cannot change it. Additive and
-- nullable: older orders, and every non-perusal order, keep NULL.
ALTER TABLE orders ADD COLUMN perusal_musical TEXT;
