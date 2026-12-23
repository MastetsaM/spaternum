-- Money: the smallest rate the lookup uses goes from 0.0001 to 0.001 (fix round 2026-12-23, rates.MIN_RATE).
-- 10 billion in cents / 0.001 = 10^15, under JavaScript's 2^53, so eur_cents stays an exact number on the devices.
CREATE OR REPLACE FUNCTION money_rate_for(p_currency text, p_day date)
RETURNS TABLE (rate numeric, day date)
LANGUAGE sql STABLE AS $$
    SELECT r.rate, r.day
    FROM money_rates r
    WHERE r.currency = p_currency
      AND r.day <= p_day
      AND r.day >= p_day - 7
      AND r.rate >= 0.001  -- never divide by zero or go past 2^53, whatever got into the table
      AND (r.day = p_day OR EXISTS (SELECT 1 FROM money_rates later WHERE later.day > p_day))
    ORDER BY r.day DESC
    LIMIT 1
$$;
