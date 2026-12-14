// @ts-check
// Codiux Discounts — cart lines target
// One Discount Function, two discounts created from it in Admin:
//   1) Automatic discount  -> mode: "automatic"  (tiered + Consultant / Team Leader)
//   2) Code discount       -> mode: "combined"   (product % + free shipping, see delivery file)
//
// Rules, in priority order:
//   - Per-product discount (JSON in the product metafield $app:discount_config,
//     e.g. {"amount":30,"type":"percentage","code":"TEST30PCT"}) wins for
//     its own line. It never stacks with group/tiered on the same line,
//     and its line does not count toward the tier quantity. Automatic
//     mode only. (A metaobject_reference cannot be traversed in discount
//     function input queries — Metafield has no `reference` field — so
//     the per-product discount lives in a JSON metafield instead.)
//       type "percentage"   -> amount is % off
//       type "fixed_amount" -> amount off EACH item
//       minimum_amount      -> line subtotal (price x qty) must reach it
//       code                -> used as the discount message when set
//   - Group discount wins over tiered. Never stack them.
//   - Tiered: count ALL eligible items in the cart (mix-and-match),
//     find the best tier reached, apply that % to every eligible line.
//   - Combined: apply combined.percent to every eligible line.
//   - Missing config metafield (discount created in Admin UI) -> fall back
//     to the starter defaults below instead of silently doing nothing.
//     A discount whose classes include SHIPPING is treated as the
//     combined code discount; anything else as the automatic discount.
//   - Bad data -> that rule is skipped, never throw. A crashing function
//     can disturb checkout, so degrade to { operations: [] }.

const DEFAULT_AUTOMATIC_CONFIG = {
  mode: "automatic",
  eligibleProductIds: [],
  eligibleProductTag: "tiered-eligible",
  tiers: [
    { minQty: 1, percent: 15 },
    { minQty: 2, percent: 20 },
    { minQty: 3, percent: 25 },
  ],
  groupDiscounts: [
    { tag: "consultant", percent: 20, message: "Consultant pricing — 20% off" },
    { tag: "team-leader", percent: 25, message: "Team Leader pricing — 25% off" },
  ],
};

const DEFAULT_COMBINED_CONFIG = {
  mode: "combined",
  eligibleProductIds: [],
  eligibleProductTag: "",
  combined: { percent: 10, freeShipping: true, message: "Save 10% + free shipping" },
};

function isOurConfigShape(cfg) {
  if (!cfg || typeof cfg !== "object") return false;
  // The template settings UI writes {cartLinePercentage, orderPercentage,
  // deliveryPercentage, collectionIds} — a different shape. Anything that
  // does not look like our config is treated as "no config" so the
  // starter defaults apply instead of silently returning no discount.
  return (
    typeof cfg.mode === "string" ||
    Array.isArray(cfg.tiers) ||
    Array.isArray(cfg.groupDiscounts) ||
    (cfg.combined && typeof cfg.combined === "object")
  );
}

function parseConfig(input) {
  try {
    const mf = input?.discount?.metafield;
    if (mf) {
      // 2026-07 API: jsonValue is already parsed. Older templates: value is a JSON string.
      if (isOurConfigShape(mf.jsonValue)) return mf.jsonValue;
      if (typeof mf.value === "string" && mf.value) {
        const parsed = JSON.parse(mf.value);
        if (isOurConfigShape(parsed)) return parsed;
      }
    }
  } catch {
    // fall through to defaults
  }
  const classes = input?.discount?.discountClasses || [];
  return classes.includes("SHIPPING") ? DEFAULT_COMBINED_CONFIG : DEFAULT_AUTOMATIC_CONFIG;
}

function cleanPercent(p) {
  const n = Number(p);
  if (!Number.isFinite(n) || n <= 0 || n > 90) return null;
  return n;
}

function cleanAmount(a) {
  const n = Number(a);
  if (!Number.isFinite(n) || n <= 0) return null;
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

// Returns a discount candidate for the line's per-product JSON discount
// metafield ($app:discount_config), or null.
function getMetaobjectCandidate(line) {
  try {
    const mf = line?.merchandise?.product?.discountMetafield;
    if (!mf) return null;
    let ref = mf.jsonValue;
    if (!ref || typeof ref !== "object") {
      if (typeof mf.value !== "string" || !mf.value) return null;
      ref = JSON.parse(mf.value);
    }
    if (!ref || typeof ref !== "object") return null;

    const type = String(ref.type || "").trim().toLowerCase();
    const amount = cleanAmount(ref.amount);
    if (amount === null) return null;

    const minimum = Number(ref.minimum_amount ?? ref.minimumAmount);
    if (Number.isFinite(minimum) && minimum > 0) {
      const unitPrice = Number(line?.cost?.amountPerQuantity?.amount);
      const qty = Number(line.quantity) || 0;
      if (!Number.isFinite(unitPrice) || unitPrice * qty < minimum) return null;
    }

    const code = String(ref.code || "").trim();
    const target = { cartLine: { id: line.id } };

    if (type === "percentage" || type === "percent" || type === "%") {
      const percent = cleanPercent(amount);
      if (percent === null) return null;
      return {
        message: code || `Save ${percent}%`,
        targets: [target],
        value: { percentage: { value: percent } },
      };
    }

    if (type === "fixed_amount" || type === "fixed" || type === "amount") {
      return {
        message: code || `Save ${amount} per item`,
        targets: [target],
        value: { fixedAmount: { amount, appliesToEachItem: true } },
      };
    }

    return null; // unknown type -> ignore, fall back to group/tiered
  } catch {
    return null;
  }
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
  const lines = Array.isArray(input?.cart?.lines) ? input.cart.lines : [];
  if (lines.length === 0) return { operations: [] };

  const candidates = [];

  if (config.mode === "combined") {
    const percent = cleanPercent(config.combined?.percent);
    if (percent === null) return { operations: [] };
    const eligible = lines.filter((line) => isEligible(line, config));
    if (eligible.length === 0) return { operations: [] };
    candidates.push({
      message: config.combined?.message || `Save ${percent}%`,
      targets: eligible.map((line) => ({ cartLine: { id: line.id } })),
      value: { percentage: { value: percent } },
    });
  } else {
    // Automatic mode: per-product metaobject first (its own line only),
    // then group, then tiered for the remaining eligible lines.
    const metaLineIds = new Set();
    for (const line of lines) {
      const candidate = getMetaobjectCandidate(line);
      if (candidate) {
        candidates.push(candidate);
        metaLineIds.add(line.id);
      }
    }

    const eligible = lines.filter((line) => !metaLineIds.has(line.id) && isEligible(line, config));
    if (eligible.length > 0) {
      let result = getGroupPercent(input, config);
      if (!result) {
        const totalQty = eligible.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
        result = getTierPercent(totalQty, config);
      }
      if (result) {
        candidates.push({
          message: result.message,
          targets: eligible.map((line) => ({ cartLine: { id: line.id } })),
          value: { percentage: { value: result.percent } },
        });
      }
    }
  }

  if (candidates.length === 0) return { operations: [] };

  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates,
          // ALL = apply every candidate to its targets. Candidates never
          // share a target line, so nothing stacks on the same line.
          selectionStrategy: "ALL",
        },
      },
    ],
  };
}
