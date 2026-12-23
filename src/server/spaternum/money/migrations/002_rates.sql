-- Money: which ECB rate an entry gets (planning/specs/money/01-server_spec.md, "ECB rates").
-- The rate is set by a row trigger, so every push gets it in the same transaction without touching sync.py.
-- The trigger writes only the three server-owned columns (eur_rate, rate_on, eur_cents); never updated_at.

-- Finding the rate by currency and day (the primary key starts with the day)
CREATE INDEX money_rates_currency_day_idx ON money_rates (currency, day);

-- The rate an entry in p_currency on p_day gets, or no row (it waits).
-- The last cached rate on or before the day, used only if it is final (it is that day's own rate, or the ECB has
-- published some later day since, so nothing newer can come for that date) and at most 7 days older than the day
-- (weekends and holidays are 4-5 days; a currency the ECB stopped quoting doesn't get a years-old rate).
-- Only a rate of at least 0.0001 counts: then 10 billion in cents still fits a bigint (parse() refuses smaller).
CREATE FUNCTION money_rate_for(p_currency text, p_day date)
RETURNS TABLE (rate numeric, day date)
LANGUAGE sql STABLE AS $$
    SELECT r.rate, r.day
    FROM money_rates r
    WHERE r.currency = p_currency
      AND r.day <= p_day
      AND r.day >= p_day - 7
      AND r.rate >= 0.0001  -- never divide by zero or overflow bigint, whatever got into the table
      AND (r.day = p_day OR EXISTS (SELECT 1 FROM money_rates later WHERE later.day > p_day))
    ORDER BY r.day DESC
    LIMIT 1
$$;

-- The euro value of an amount: round(amount_cents / rate), half away from zero (numeric round()).
-- The dividend gets 30 decimals so the quotient is exact well past the rounding digit.
CREATE FUNCTION money_eur_cents(p_amount_cents bigint, p_rate numeric)
RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
    SELECT round(p_amount_cents::numeric(50, 30) / p_rate)::bigint
$$;

CREATE FUNCTION money_entries_rate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    found_rate numeric;
    found_day date;
BEGIN
    -- 1. Euros: rate 1 at once
    IF NEW.currency = 'EUR' THEN
        NEW.eur_rate := 1;
        NEW.rate_on := NEW.occurred_on;
        NEW.eur_cents := NEW.amount_cents;
        RETURN NEW;
    END IF;
    -- Server code that writes the euro value itself (SQL by hand; later a manual rate) is kept as written.
    -- A push never does: sync.py leaves the server-owned columns out, so they arrive here unchanged.
    IF (TG_OP = 'INSERT' AND NEW.eur_rate IS NOT NULL)
       OR (TG_OP = 'UPDATE' AND (NEW.eur_rate, NEW.rate_on, NEW.eur_cents)
                                IS DISTINCT FROM (OLD.eur_rate, OLD.rate_on, OLD.eur_cents)) THEN
        RETURN NEW;
    END IF;
    -- 2. Nothing the rate depends on changed and it has one: keep it, so old totals don't move
    IF TG_OP = 'UPDATE' AND OLD.eur_rate IS NOT NULL
       AND NEW.currency = OLD.currency AND NEW.occurred_on = OLD.occurred_on
       AND NEW.amount_cents = OLD.amount_cents THEN
        NEW.eur_rate := OLD.eur_rate;
        NEW.rate_on := OLD.rate_on;
        NEW.eur_cents := OLD.eur_cents;
        RETURN NEW;
    END IF;
    -- 3-4. Look it up; no usable rate = waiting (all three NULL)
    SELECT f.rate, f.day INTO found_rate, found_day FROM money_rate_for(NEW.currency, NEW.occurred_on) f;
    IF found_rate IS NULL THEN
        NEW.eur_rate := NULL;
        NEW.rate_on := NULL;
        NEW.eur_cents := NULL;
    ELSE
        NEW.eur_rate := found_rate;
        NEW.rate_on := found_day;
        NEW.eur_cents := money_eur_cents(NEW.amount_cents, found_rate);
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER money_entries_rate BEFORE INSERT OR UPDATE ON money_entries
    FOR EACH ROW EXECUTE FUNCTION money_entries_rate();

-- Euro entries saved before this trigger existed get their rate now (and sync, since seq moves)
UPDATE money_entries SET seq = nextval('money_entries_seq') WHERE currency = 'EUR' AND eur_rate IS NULL;
