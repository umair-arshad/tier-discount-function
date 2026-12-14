// @ts-check
// Codiux Discounts — delivery target (free shipping for the combined code only)
// The automatic tiered / group discount must return no shipping discount,
// so this file returns [] unless mode === "combined" and freeShipping is true.
//
// Missing config metafield (discount created in Admin UI): a discount whose
// classes include SHIPPING is treated as the combined code discount and
// gets free shipping, matching the cart-lines fallback.

function isOurConfigShape(cfg) {
  if (!cfg || typeof cfg !== "object") return false;
  // Ignore the template settings UI shape ({cartLinePercentage, ...});
  // only our config shape counts, everything else uses the fallback.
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
      if (isOurConfigShape(mf.jsonValue)) return mf.jsonValue;
      if (typeof mf.value === "string" && mf.value) {
        const parsed = JSON.parse(mf.value);
        if (isOurConfigShape(parsed)) return parsed;
      }
    }
  } catch {
    // fall through to the class-based fallback
  }
  const classes = input?.discount?.discountClasses || [];
  if (classes.includes("SHIPPING")) {
    return { mode: "combined", combined: { percent: 10, freeShipping: true } };
  }
  return null;
}

export function cartDeliveryOptionsDiscountsGenerateRun(input) {
  const config = parseConfig(input);
  if (!config || config.mode !== "combined") return { operations: [] };
  if (config.combined?.freeShipping !== true) return { operations: [] };

  const groups = Array.isArray(input?.cart?.deliveryGroups) ? input.cart.deliveryGroups : [];
  const targets = [];
  for (const g of groups) {
    for (const opt of g.deliveryOptions || []) {
      if (opt?.handle) targets.push({ deliveryOption: { handle: opt.handle } });
    }
  }
  if (targets.length === 0) return { operations: [] };

  return {
    operations: [
      {
        deliveryDiscountsAdd: {
          candidates: [
            {
              message: "Free shipping",
              targets,
              value: { percentage: { value: 100 } },
            },
          ],
          // If the CLI-generated enums are available, use
          // DeliveryDiscountSelectionStrategy.All instead of "ALL".
          selectionStrategy: "ALL",
        },
      },
    ],
  };
}
