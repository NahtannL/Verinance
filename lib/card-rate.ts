import type { Tx } from "./db.ts";
import { resolveReward, type RewardTerms } from "./model.ts";
import { fail } from "./validate.ts";
export async function cardRate(
  tx: Tx,
  owner: string,
  supplier: string,
  card: string,
  total: number,
) {
  const [rule] = await tx<
    RewardTerms[]
  >`SELECT r.rate AS "merchantRate",f.default_rate AS "defaultRate",
    f.threshold_cents::float8 AS "thresholdCents",f.threshold_rate AS "thresholdRate" FROM suppliers s
    JOIN finances f ON f.id=${card} AND f.owner=s.owner AND f.kind='card'
    LEFT JOIN rewards r ON r.owner=s.owner AND r.supplier=s.id AND r.card=f.id WHERE s.owner=${owner} AND s.id=${supplier}`;
  if (!rule) fail("Choose a supplier and credit card in this workspace.");
  return resolveReward(rule, total).rate;
}
