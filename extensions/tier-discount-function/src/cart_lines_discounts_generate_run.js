// @ts-check
// Codiux Discounts — cart lines target
// One Discount Function, two discounts created from it in Admin:
//   1) Automatic discount  -> mode: "automatic"  (tiered + Consultant / Team Leader)
//   2) Code discount       -> mode: "combined"   (product % + free shipping, see delivery file)
//
// Merchant configuration (written by the discount settings card into the
// $app:function-configuration JSON metafield; the same JSON also feeds
// the input query variables eligibleProductTags / eligibleCollectionIds /
// customerGroupTags):
//   eligibilityMode: "all" | "products" | "collections" | "tag"
//   eligibleProductIds / eligibleCollectionIds / eligibleProductTag(s)
//   tierCountingMode: "cart" | "per_product"
//     cart        -> count ALL eligible items in the cart (mix-and-match)
//     per_product -> count each product separately (variants of the same
//                    product add up); each product earns its own tier
//   tiers: [{minQty, percent}] — thresholds and percentages configurable
//   groupDiscounts: [{tag, percent, message}] — Consultant / Team Leader
//   combined: {discountType: "percentage"|"fixed_amount", percent,
//              amount, freeShipping, message}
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
//   - Tiered (cart mode): count ALL eligible items in the cart
//     (mix-and-match), find the best tier reached, apply that % to
//     every eligible line.
//   - Tiered (per_product mode): count each product's quantity
//     separately (all variants/lines of the same product add up),
//     find that product's tier, apply it to that product's lines only.
//     Different products can be on different tiers in the same cart.
//   - Combined: apply combined.percent to every eligible line.
//   - Missing config metafield (discount created in Admin UI) -> fall back
//     to the starter defaults below instead of silently doing nothing.
//     A discount whose classes include SHIPPING is treated as the
//     combined code discount; anything else as the automatic discount.
//   - Bad data -> that rule is skipped, never throw. A crashing function
//     can disturb checkout, so degrade to { operations: [] }.

const DEFAULT_AUTOMATIC_CONFIG = {
  mode: "automatic",
  tierCountingMode: "cart",
  eligibilityMode: "tag",
  eligibleProductIds: [],
  eligibleCollectionIds: [],
  eligibleProductTag: "tiered-eligible",
  eligibleProductTags: ["tiered-eligible"],
  customerGroupTags: ["consultant", "team-leader"],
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
  eligibilityMode: "all",
  eligibleProductIds: [],
  eligibleCollectionIds: [],
  eligibleProductTag: "",
  eligibleProductTags: [],
  customerGroupTags: ["consultant", "team-leader"],
  combined: {
    discountType: "percentage",
    percent: 10,
    amount: 0,
    freeShipping: true,
    message: "Save 10% + free shipping",
  },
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

const ELIGIBILITY_MODES = ["all", "products", "collections", "tag"];

function normalizeConfig(cfg) {
  const config = { ...cfg };
  const ids = Array.isArray(config.eligibleProductIds) ? config.eligibleProductIds : [];
  const collections = Array.isArray(config.eligibleCollectionIds)
    ? config.eligibleCollectionIds
    : [];
  config.eligibleProductIds = ids;
  config.eligibleCollectionIds = collections;

  const tags = Array.isArray(config.eligibleProductTags)
    ? config.eligibleProductTags.filter((t) => typeof t === "string" && t.trim())
    : [];
  if (tags.length === 0 && typeof config.eligibleProductTag === "string" && config.eligibleProductTag.trim()) {
    tags.push(config.eligibleProductTag.trim());
  }
  config.eligibleProductTags = tags;
  config.eligibleProductTag = tags[0] || "";

  if (!ELIGIBILITY_MODES.includes(config.eligibilityMode)) {
    // Infer from older config shapes: explicit lists win over tag,
    // tag wins over all-products.
    config.eligibilityMode =
      ids.length > 0 ? "products" : collections.length > 0 ? "collections" : tags.length > 0 ? "tag" : "all";
  }
  config.tierCountingMode = config.tierCountingMode === "per_product" ? "per_product" : "cart";
  return config;
}

function parseConfig(input) {
  try {
    const mf = input?.discount?.metafield;
    if (mf) {
      // 2026-07 API: jsonValue is already parsed. Older templates: value is a JSON string.
      if (isOurConfigShape(mf.jsonValue)) return normalizeConfig(mf.jsonValue);
      if (typeof mf.value === "string" && mf.value) {
        const parsed = JSON.parse(mf.value);
        if (isOurConfigShape(parsed)) return normalizeConfig(parsed);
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
  switch (config.eligibilityMode) {
    case "products":
      return (config.eligibleProductIds || []).includes(product.id);
    case "collections":
      // Resolved by the input query from the eligibleCollectionIds variable.
      return product.inAnyCollection === true;
    case "tag": {
      const wanted = new Set(config.eligibleProductTags || []);
      if (wanted.size === 0) return false;
      const tags = product.hasTags || [];
      return tags.some((t) => t.hasTag && wanted.has(t.tag));
    }
    case "all":
    default:
      return true;
  }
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

function getTierPercent(totalQty, config, perProduct = false) {
  // Thresholds and percentages are merchant-configurable. Clean the
  // ladder, keep the best percent per threshold, then apply the highest
  // threshold the counted quantity has reached.
  const byThreshold = new Map();
  for (const t of Array.isArray(config.tiers) ? config.tiers : []) {
    const minQty = Math.floor(Number(t?.minQty));
    const percent = cleanPercent(t?.percent);
    if (!Number.isFinite(minQty) || minQty < 1 || percent === null) continue;
    if (!byThreshold.has(minQty) || percent > byThreshold.get(minQty)) {
      byThreshold.set(minQty, percent);
    }
  }
  const tiers = [...byThreshold.entries()]
    .map(([minQty, percent]) => ({ minQty, percent }))
    .sort((a, b) => b.minQty - a.minQty); // highest threshold first
  const hit = tiers.find((t) => totalQty >= t.minQty);
  if (!hit) return null;
  return {
    percent: hit.percent,
    minQty: hit.minQty,
    message: perProduct
      ? `Buy ${hit.minQty}+ of this product, save ${hit.percent}%`
      : `Buy ${hit.minQty}+, save ${hit.percent}%`,
  };
}

function getPerProductTierCandidates(eligible, config) {
  // Count quantity per product (variants/lines of the same product add
  // up), then group lines by the tier percent their product earned so
  // each percent becomes one candidate.
  const qtyByProduct = new Map();
  for (const line of eligible) {
    const productId = line?.merchandise?.product?.id;
    if (!productId) continue;
    qtyByProduct.set(productId, (qtyByProduct.get(productId) || 0) + (Number(line.quantity) || 0));
  }
  const linesByTier = new Map();
  for (const line of eligible) {
    const productId = line?.merchandise?.product?.id;
    if (!productId) continue;
    const tier = getTierPercent(qtyByProduct.get(productId) || 0, config, true);
    if (!tier) continue;
    const key = `${tier.minQty}:${tier.percent}`;
    if (!linesByTier.has(key)) linesByTier.set(key, { tier, lines: [] });
    linesByTier.get(key).lines.push(line);
  }
  return [...linesByTier.values()]
    .sort((a, b) => a.tier.minQty - b.tier.minQty)
    .map(({ tier, lines }) => ({
      message: tier.message,
      targets: lines.map((line) => ({ cartLine: { id: line.id } })),
      value: { percentage: { value: tier.percent } },
    }));
}

export function cartLinesDiscountsGenerateRun(input) {
  const config = parseConfig(input);
  const lines = Array.isArray(input?.cart?.lines) ? input.cart.lines : [];
  if (lines.length === 0) return { operations: [] };

  const candidates = [];

  if (config.mode === "combined") {
    const eligible = lines.filter((line) => isEligible(line, config));
    if (eligible.length === 0) return { operations: [] };
    const targets = eligible.map((line) => ({ cartLine: { id: line.id } }));
    const type = String(config.combined?.discountType || "percentage").trim().toLowerCase();
    if (type === "fixed_amount" || type === "fixed" || type === "amount") {
      const amount = cleanAmount(config.combined?.amount);
      if (amount === null) return { operations: [] };
      candidates.push({
        message: config.combined?.message || `Save ${amount} per item + free shipping`,
        targets,
        value: { fixedAmount: { amount, appliesToEachItem: true } },
      });
    } else {
      const percent = cleanPercent(config.combined?.percent);
      if (percent === null) return { operations: [] };
      candidates.push({
        message: config.combined?.message || `Save ${percent}% + free shipping`,
        targets,
        value: { percentage: { value: percent } },
      });
    }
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
      const group = getGroupPercent(input, config);
      if (group) {
        candidates.push({
          message: group.message,
          targets: eligible.map((line) => ({ cartLine: { id: line.id } })),
          value: { percentage: { value: group.percent } },
        });
      } else if (config.tierCountingMode === "per_product") {
        candidates.push(...getPerProductTierCandidates(eligible, config));
      } else {
        const totalQty = eligible.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
        const result = getTierPercent(totalQty, config);
        if (result) {
          candidates.push({
            message: result.message,
            targets: eligible.map((line) => ({ cartLine: { id: line.id } })),
            value: { percentage: { value: result.percent } },
          });
        }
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
