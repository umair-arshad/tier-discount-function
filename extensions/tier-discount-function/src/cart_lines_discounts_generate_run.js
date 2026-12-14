// @ts-check
// Codiux Discounts — cart lines target
// One Discount Function, two discounts created from it in Admin:
//   1) Automatic discount  -> mode: "automatic"  (tiered + Consultant / Team Leader)
//   2) Code discount       -> mode: "combined"   (product % + free shipping, see delivery file)
//
// Rules, in priority order:
//   - Group discount wins over tiered. Never stack them.
//   - Tiered: count ALL eligible items in the cart (mix-and-match),
//     find the best tier reached, apply that % to every eligible line.
//   - Combined: apply combined.percent to every eligible line.
//   - Bad / missing config -> no discount, never throw. A crashing
//     function can disturb checkout, so degrade to { operations: [] }.

function parseConfig(input) {
  try {
    const mf = input?.discount?.metafield;
    if (!mf) return null;
    // 2026-07 API: jsonValue is already parsed. Older templates: value is a JSON string.
    if (mf.jsonValue && typeof mf.jsonValue === "object") return mf.jsonValue;
    if (typeof mf.value === "string" && mf.value) return JSON.parse(mf.value);
    return null;
  } catch {
    return null;
  }
}

function cleanPercent(p) {
  const n = Number(p);
  if (!Number.isFinite(n) || n <= 0 || n > 90) return null;
  return n;
}

function isEligible(line, config) {
  const product = line?.merchandise?.product;
  if (!product) return false;
  // 1) Explicit product list wins if present
  if (Array.isArray(config.eligibleProductIds) && config.eligibleProductIds.length > 0) {
    return config.eligibleProductIds.includes(product.id);
  }
  // 2) Else product tag, if configured
  if (config.eligibleProductTag) {
    const tags = product.hasTags || [];
    return tags.some((t) => t.tag === config.eligibleProductTag && t.hasTag);
  }
  // 3) Empty list + no tag = all products eligible
  return true;
}

function getGroupPercent(input, config) {
  const groups = Array.isArray(config.groupDiscounts) ? config.groupDiscounts : [];
  if (groups.length === 0) return null;
  const customerTags = input?.cart?.buyerIdentity?.customer?.hasTags || [];
  const held = new Set(customerTags.filter((t) => t.hasTag).map((t) => t.tag));
  let best = null;
  for (const g of groups) {
    if (!g?.tag || !held.has(g.tag)) continue;
    const percent = cleanPercent(g.percent);
    if (percent === null) continue;
    if (!best || percent > best.percent) best = { percent, message: g.message || `Exclusive pricing — ${percent}% off` };
  }
  return best;
}

function getTierPercent(totalQty, config) {
  const tiers = (Array.isArray(config.tiers) ? config.tiers : [])
    .map((t) => ({ minQty: Number(t?.minQty), percent: cleanPercent(t?.percent) }))
    .filter((t) => Number.isFinite(t.minQty) && t.minQty >= 1 && t.percent !== null)
    .sort((a, b) => b.minQty - a.minQty); // highest threshold first
  const hit = tiers.find((t) => totalQty >= t.minQty);
  if (!hit) return null;
  return { percent: hit.percent, message: `Buy ${hit.minQty}+, save ${hit.percent}%` };
}

export function cartLinesDiscountsGenerateRun(input) {
  const config = parseConfig(input);
  if (!config || typeof config !== "object") return { operations: [] };

  const lines = Array.isArray(input?.cart?.lines) ? input.cart.lines : [];
  const eligible = lines.filter((line) => isEligible(line, config));
  if (eligible.length === 0) return { operations: [] };

  let result = null;

  if (config.mode === "combined") {
    const percent = cleanPercent(config.combined?.percent);
    if (percent === null) return { operations: [] };
    result = { percent, message: config.combined?.message || `Save ${percent}%` };
  } else {
    // Automatic mode: group first, tiered second
    result = getGroupPercent(input, config);
    if (!result) {
      const totalQty = eligible.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
      result = getTierPercent(totalQty, config);
    }
  }

  if (!result) return { operations: [] };

  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates: [
            {
              message: result.message,
              targets: eligible.map((line) => ({ cartLine: { id: line.id } })),
              value: { percentage: { value: result.percent } },
            },
          ],
          // ALL = apply this one candidate to all its targets.
          // If you switch to the CLI-generated enums, use
          // ProductDiscountSelectionStrategy.All instead of "ALL".
          selectionStrategy: "ALL",
        },
      },
    ],
  };
}
