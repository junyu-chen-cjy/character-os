SELECT customer, SUM(CASE WHEN kind = 'refund' THEN -(units * cents) ELSE units * cents END) AS net_cents FROM sales WHERE kind <> 'void' GROUP BY customer ORDER BY customer ASC;
