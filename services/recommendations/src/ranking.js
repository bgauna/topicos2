export const policyVersion = 'v1';
export const minuteMs = 60_000;
const proximityMs = 43_200 * minuteMs;
const popularityCap = 20n;
const scale = 10_000n;

function points(numerator, denominator) {
  return Number((2n * scale * numerator + denominator) / (2n * denominator));
}

function order(a, b) {
  return (
    b.score - a.score ||
    Date.parse(a.starts_at) - Date.parse(b.starts_at) ||
    (a.id < b.id ? -1 : Number(a.id > b.id))
  );
}

export function rankCandidates({
  evaluatedAt,
  categories,
  history,
  candidates,
}) {
  const instant = Date.parse(evaluatedAt);
  const preferred = new Set(categories);
  const purchases = new Map(
    history.map(({ category, purchases }) => [category, BigInt(purchases)]),
  );
  const historyTotal = [...purchases.values()].reduce(
    (sum, count) => sum + count,
    0n,
  );
  const personalized = preferred.size > 0 || historyTotal > 0n;
  const historyDenominator = historyTotal || 1n;
  const weights = personalized
    ? {
        ...(preferred.size ? { preference: 50n } : {}),
        ...(historyTotal ? { history: 30n } : {}),
        popularity: 10n,
        proximity: 10n,
      }
    : { popularity: 50n, proximity: 50n };
  const activeFactors = Object.entries(weights);
  const weightTotal = activeFactors.reduce(
    (sum, [, weight]) => sum + weight,
    0n,
  );
  const common = historyDenominator * popularityCap * BigInt(proximityMs);
  const items = [];
  for (const event of candidates) {
    const startsAt = Date.parse(event.starts_at);
    if (event.state !== 'PUBLISHED' || !(startsAt > instant)) continue;
    const popularity = BigInt(
      Math.min(event.popularity, Number(popularityCap)),
    );
    const proximity = BigInt(Math.max(0, proximityMs - (startsAt - instant)));
    const numerators = {
      preference: preferred.has(event.category) ? common : 0n,
      history:
        (purchases.get(event.category) ?? 0n) * (common / historyDenominator),
      popularity: popularity * (common / popularityCap),
      proximity: proximity * (common / BigInt(proximityMs)),
    };
    const factors = {};
    const contributions = {};
    let sum = 0n;
    for (const [name, weight] of activeFactors) {
      const value = numerators[name];
      const weighted = value * weight;
      factors[name] = points(value, common);
      contributions[name] = points(weighted, common * weightTotal);
      sum += weighted;
    }
    items.push({
      id: event.id,
      title: event.title,
      category: event.category,
      starts_at: new Date(startsAt).toISOString(),
      score: points(sum, common * weightTotal),
      factors,
      contributions,
    });
  }
  return {
    evaluatedAt,
    policyVersion,
    mode: personalized ? 'PERSONALIZED' : 'COLD_START',
    items: items.sort(order).slice(0, 20),
  };
}
