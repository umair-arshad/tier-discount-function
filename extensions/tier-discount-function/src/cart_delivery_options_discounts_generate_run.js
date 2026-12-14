// @ts-check
// Codiux Discounts — delivery target (free shipping for the combined code only)
// The automatic tiered / group discount must return no shipping discount,
// so this file returns [] unless mode === "combined" and freeShipping is true.

function parseConfig(input) {
  try {
    const mf = input?.discount?.metafield;
    if (!mf) return null;
    if (mf.jsonValue && typeof mf.jsonValue === "object") return mf.jsonValue;
    if (typeof mf.value === "string" && mf.value) return JSON.parse(mf.value);
    return null;
  } catch {
    return null;
  }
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
