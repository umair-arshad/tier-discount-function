import { describe, test, expect } from "vitest";
import { cartLinesDiscountsGenerateRun } from "../src/cart_lines_discounts_generate_run.js";
import { cartDeliveryOptionsDiscountsGenerateRun } from "../src/cart_delivery_options_discounts_generate_run.js";

const AUTOMATIC_CONFIG = {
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

function line({ id, qty = 1, price = "100.0", eligible = true, metaobject = null, tags = null, inCollection = false, productId = null }) {
  const productTags = tags ?? (eligible ? ["tiered-eligible"] : []);
  const queriedTags = [...new Set(["tiered-eligible", ...productTags])];
  return {
    id,
    quantity: qty,
    cost: { amountPerQuantity: { amount: price } },
    merchandise: {
      __typename: "ProductVariant",
      id: `gid://shopify/ProductVariant/${id}`,
      product: {
        id: `gid://shopify/Product/${productId ?? id}`,
        hasTags: queriedTags.map((tag) => ({ tag, hasTag: productTags.includes(tag) })),
        inAnyCollection: inCollection,
        discountMetafield: metaobject
          ? {
              jsonValue: {
                amount: metaobject.amount ?? null,
                code: metaobject.code ?? null,
                minimum_amount: metaobject.minimum_amount ?? null,
                type: metaobject.type ?? null,
              },
              value: JSON.stringify(metaobject),
            }
          : null,
      },
    },
  };
}

function input({ lines, config = AUTOMATIC_CONFIG, classes = ["PRODUCT"], customerTags = [] }) {
  const queriedCustomerTags = [
    ...new Set([
      "consultant",
      "team-leader",
      ...(config?.customerGroupTags ?? []),
      ...(config?.groupDiscounts ?? []).map((g) => g.tag),
      ...customerTags,
    ]),
  ];
  return {
    cart: {
      lines,
      buyerIdentity: {
        customer: {
          hasTags: queriedCustomerTags.map((tag) => ({
            tag,
            hasTag: customerTags.includes(tag),
          })),
        },
      },
    },
    discount: {
      discountClasses: classes,
      metafield: config ? { jsonValue: config, value: JSON.stringify(config) } : null,
    },
  };
}

function candidates(result) {
  return result.operations[0]?.productDiscountsAdd?.candidates ?? [];
}

describe("cart lines — existing behaviour unchanged", () => {
  test("1 eligible item -> tier 15%", () => {
    const result = cartLinesDiscountsGenerateRun(input({ lines: [line({ id: "1" })] }));
    expect(candidates(result)).toEqual([
      {
        message: "Buy 1+, save 15%",
        targets: [{ cartLine: { id: "1" } }],
        value: { percentage: { value: 15 } },
      },
    ]);
  });

  test("consultant -> group 20% beats tier", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1" })], customerTags: ["consultant"] })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 20 } });
  });

  test("missing config metafield -> starter defaults apply", () => {
    const result = cartLinesDiscountsGenerateRun(input({ lines: [line({ id: "1" })], config: null }));
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 15 } });
  });

  test("template settings-UI config shape -> starter defaults apply", () => {
    const templateConfig = {
      cartLinePercentage: 20,
      orderPercentage: 0,
      deliveryPercentage: 0,
      collectionIds: [],
    };
    const result = cartLinesDiscountsGenerateRun(input({ lines: [line({ id: "1" })], config: templateConfig }));
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 15 } });
  });

  test("ineligible product -> no discount", () => {
    const result = cartLinesDiscountsGenerateRun(input({ lines: [line({ id: "1", eligible: false })] }));
    expect(result).toEqual({ operations: [] });
  });

  test("settings-UI automatic config with custom tiers is honoured", () => {
    // Exact shape the discount-settings UI writes on save.
    const uiConfig = {
      mode: "automatic",
      eligibleProductIds: [],
      eligibleProductTag: "tiered-eligible",
      tiers: [
        { minQty: 1, percent: 10 },
        { minQty: 2, percent: 20 },
        { minQty: 3, percent: 30 },
      ],
      groupDiscounts: [
        { tag: "consultant", percent: 22, message: "Consultant pricing — 22% off" },
        { tag: "team-leader", percent: 28, message: "Team Leader pricing — 28% off" },
      ],
    };
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", qty: 3 })], config: uiConfig })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 30 } });
    expect(candidates(result)[0].message).toBe("Buy 3+, save 30%");
  });

  test("settings-UI combined config applies to all products when tag is blank", () => {
    const uiConfig = {
      mode: "combined",
      eligibleProductIds: [],
      eligibleProductTag: "",
      combined: { percent: 12, freeShipping: true, message: "Save 12% + free shipping" },
    };
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", eligible: false })],
        config: uiConfig,
        classes: ["PRODUCT", "SHIPPING"],
      })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 12 } });
    expect(candidates(result)[0].message).toBe("Save 12% + free shipping");
  });
});

describe("cart lines — per-product Discount metaobject", () => {
  test("metaobject 30% beats tier 15% for its line", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", metaobject: { amount: "30", type: "percentage" } })] })
    );
    expect(candidates(result)).toEqual([
      {
        message: "Save 30%",
        targets: [{ cartLine: { id: "1" } }],
        value: { percentage: { value: 30 } },
      },
    ]);
  });

  test("metaobject code field becomes the message", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", metaobject: { amount: "30", type: "percentage", code: "VIP30" } })] })
    );
    expect(candidates(result)[0].message).toBe("VIP30");
  });

  test("fixed_amount applies per item", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", qty: 3, metaobject: { amount: "5", type: "fixed_amount" } })] })
    );
    expect(candidates(result)[0].value).toEqual({
      fixedAmount: { amount: 5, appliesToEachItem: true },
    });
  });

  test("minimum_amount met per line -> metaobject applies", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", qty: 2, price: "100.0", metaobject: { amount: "30", type: "percentage", minimum_amount: "150" } })],
      })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 30 } });
  });

  test("minimum_amount not met -> falls back to tier", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", qty: 1, price: "100.0", metaobject: { amount: "30", type: "percentage", minimum_amount: "150" } })],
      })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 15 } });
  });

  test("bad metaobject amount -> falls back, never throws", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", metaobject: { amount: "abc", type: "percentage" } })] })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 15 } });
  });

  test("metaobject line + plain line -> two candidates, no double discount", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [
          line({ id: "1", metaobject: { amount: "30", type: "percentage" } }),
          line({ id: "2" }),
        ],
      })
    );
    const list = candidates(result);
    expect(list).toHaveLength(2);
    expect(list[0].targets).toEqual([{ cartLine: { id: "1" } }]);
    expect(list[0].value).toEqual({ percentage: { value: 30 } });
    expect(list[1].targets).toEqual([{ cartLine: { id: "2" } }]);
    expect(list[1].value).toEqual({ percentage: { value: 15 } });
  });

  test("metaobject applies even without the tiered-eligible tag", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", eligible: false, metaobject: { amount: "30", type: "percentage" } })] })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 30 } });
  });
});

describe("cart lines — merchant-configurable requirement behaviours", () => {
  test("custom thresholds: below first threshold -> no tier discount", () => {
    const config = {
      ...AUTOMATIC_CONFIG,
      tiers: [
        { minQty: 2, percent: 10 },
        { minQty: 4, percent: 30 },
      ],
    };
    const result = cartLinesDiscountsGenerateRun(input({ lines: [line({ id: "1", qty: 1 })], config }));
    expect(result).toEqual({ operations: [] });
  });

  test("custom thresholds: highest reached threshold wins", () => {
    const config = {
      ...AUTOMATIC_CONFIG,
      tiers: [
        { minQty: 2, percent: 10 },
        { minQty: 4, percent: 30 },
      ],
    };
    const result = cartLinesDiscountsGenerateRun(input({ lines: [line({ id: "1", qty: 4 })], config }));
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 30 } });
    expect(candidates(result)[0].message).toBe("Buy 4+, save 30%");
  });

  test("duplicate thresholds keep the best percent", () => {
    const config = {
      ...AUTOMATIC_CONFIG,
      tiers: [
        { minQty: 2, percent: 10 },
        { minQty: 2, percent: 18 },
      ],
    };
    const result = cartLinesDiscountsGenerateRun(input({ lines: [line({ id: "1", qty: 2 })], config }));
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 18 } });
  });

  test("eligibility mode products: only selected products qualify", () => {
    const config = {
      ...AUTOMATIC_CONFIG,
      eligibilityMode: "products",
      eligibleProductIds: ["gid://shopify/Product/1"],
      eligibleProductTag: "",
      eligibleProductTags: [],
    };
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", eligible: false }), line({ id: "2", eligible: false })], config })
    );
    expect(candidates(result)[0].targets).toEqual([{ cartLine: { id: "1" } }]);
  });

  test("eligibility mode collections: inAnyCollection decides", () => {
    const config = {
      ...AUTOMATIC_CONFIG,
      eligibilityMode: "collections",
      eligibleCollectionIds: ["gid://shopify/Collection/9"],
      eligibleProductTag: "",
      eligibleProductTags: [],
    };
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [
          line({ id: "1", eligible: false, inCollection: true }),
          line({ id: "2", eligible: false, inCollection: false }),
        ],
        config,
      })
    );
    expect(candidates(result)[0].targets).toEqual([{ cartLine: { id: "1" } }]);
  });

  test("eligibility mode tag: custom product tag is honoured", () => {
    const config = {
      ...AUTOMATIC_CONFIG,
      eligibilityMode: "tag",
      eligibleProductTag: "promo-2026",
      eligibleProductTags: ["promo-2026"],
    };
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", tags: ["promo-2026"] }), line({ id: "2", tags: ["tiered-eligible"] })],
        config,
      })
    );
    expect(candidates(result)[0].targets).toEqual([{ cartLine: { id: "1" } }]);
  });

  test("custom group tag: signed-in customer gets exclusive pricing", () => {
    const config = {
      ...AUTOMATIC_CONFIG,
      customerGroupTags: ["vip-consultant", "team-leader"],
      groupDiscounts: [
        { tag: "vip-consultant", percent: 22, message: "Consultant pricing — 22% off" },
        { tag: "team-leader", percent: 25, message: "Team Leader pricing — 25% off" },
      ],
    };
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1" })], config, customerTags: ["vip-consultant"] })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 22 } });
  });

  test("combined fixed amount applies per item on eligible products only", () => {
    const config = {
      mode: "combined",
      eligibilityMode: "products",
      eligibleProductIds: ["gid://shopify/Product/1"],
      eligibleCollectionIds: [],
      eligibleProductTag: "",
      eligibleProductTags: [],
      customerGroupTags: ["consultant", "team-leader"],
      combined: {
        discountType: "fixed_amount",
        percent: 10,
        amount: 7,
        freeShipping: true,
        message: "Save 7 per item + free shipping",
      },
    };
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", qty: 2, eligible: false }), line({ id: "2", eligible: false })],
        config,
        classes: ["PRODUCT", "SHIPPING"],
      })
    );
    expect(candidates(result)[0].targets).toEqual([{ cartLine: { id: "1" } }]);
    expect(candidates(result)[0].value).toEqual({
      fixedAmount: { amount: 7, appliesToEachItem: true },
    });
  });

  test("settings-UI v2 automatic config is honoured end to end", () => {
    // Exact shape the rebuilt settings card writes on save.
    const uiConfig = {
      eligibilityMode: "collections",
      eligibleProductIds: [],
      eligibleCollectionIds: ["gid://shopify/Collection/9"],
      eligibleProductTag: "",
      eligibleProductTags: [],
      customerGroupTags: ["consultant", "team-leader"],
      mode: "automatic",
      tiers: [
        { minQty: 1, percent: 12 },
        { minQty: 3, percent: 24 },
      ],
      groupDiscounts: [
        { tag: "consultant", percent: 21, message: "Consultant pricing — 21% off" },
        { tag: "team-leader", percent: 26, message: "Team Leader pricing — 26% off" },
      ],
    };
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", qty: 3, eligible: false, inCollection: true })],
        config: uiConfig,
        customerTags: ["team-leader"],
      })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 26 } });
  });
});

describe("cart lines — per-product tier counting (Umair ladder 1=10%, 3=15%, 4=20%)", () => {
  const LADDER = [
    { minQty: 1, percent: 10 },
    { minQty: 3, percent: 15 },
    { minQty: 4, percent: 20 },
  ];
  const cartConfig = { ...AUTOMATIC_CONFIG, tierCountingMode: "cart", tiers: LADDER };
  const perProductConfig = { ...AUTOMATIC_CONFIG, tierCountingMode: "per_product", tiers: LADDER };

  test("cart mode: 3 different eligible products -> 15% on all", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1" }), line({ id: "2" }), line({ id: "3" })], config: cartConfig })
    );
    expect(candidates(result)).toEqual([
      {
        message: "Buy 3+, save 15%",
        targets: [{ cartLine: { id: "1" } }, { cartLine: { id: "2" } }, { cartLine: { id: "3" } }],
        value: { percentage: { value: 15 } },
      },
    ]);
  });

  test("per-product: 3 different products -> 10% each (each product count is 1)", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1" }), line({ id: "2" }), line({ id: "3" })], config: perProductConfig })
    );
    expect(candidates(result)).toEqual([
      {
        message: "Buy 1+ of this product, save 10%",
        targets: [{ cartLine: { id: "1" } }, { cartLine: { id: "2" } }, { cartLine: { id: "3" } }],
        value: { percentage: { value: 10 } },
      },
    ]);
  });

  test("per-product: 3 of the same product -> 15%", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", qty: 3 })], config: perProductConfig })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 15 } });
    expect(candidates(result)[0].message).toBe("Buy 3+ of this product, save 15%");
  });

  test("per-product: 4 of the same product -> 20%", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", qty: 4 })], config: perProductConfig })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 20 } });
  });

  test("per-product: variants of the same product add up (2 + 1 -> 15%)", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [
          line({ id: "1", qty: 2, productId: "A" }),
          line({ id: "2", qty: 1, productId: "A" }),
        ],
        config: perProductConfig,
      })
    );
    expect(candidates(result)).toEqual([
      {
        message: "Buy 3+ of this product, save 15%",
        targets: [{ cartLine: { id: "1" } }, { cartLine: { id: "2" } }],
        value: { percentage: { value: 15 } },
      },
    ]);
  });

  test("per-product: different products on different tiers in one cart", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", qty: 4 }), line({ id: "2", qty: 1 })],
        config: perProductConfig,
      })
    );
    const list = candidates(result);
    expect(list).toHaveLength(2);
    expect(list[0].targets).toEqual([{ cartLine: { id: "2" } }]);
    expect(list[0].value).toEqual({ percentage: { value: 10 } });
    expect(list[1].targets).toEqual([{ cartLine: { id: "1" } }]);
    expect(list[1].value).toEqual({ percentage: { value: 20 } });
  });

  test("per-product: ineligible product does not lift another product's tier", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [line({ id: "1", qty: 2 }), line({ id: "2", qty: 5, eligible: false })],
        config: perProductConfig,
      })
    );
    expect(candidates(result)).toEqual([
      {
        message: "Buy 1+ of this product, save 10%",
        targets: [{ cartLine: { id: "1" } }],
        value: { percentage: { value: 10 } },
      },
    ]);
  });

  test("per-product: per-product JSON line stays out of the count", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({
        lines: [
          line({ id: "1", qty: 2 }),
          line({ id: "2", qty: 2, metaobject: { amount: "30", type: "percentage" } }),
        ],
        config: perProductConfig,
      })
    );
    const list = candidates(result);
    expect(list[0].value).toEqual({ percentage: { value: 30 } });
    expect(list[1].targets).toEqual([{ cartLine: { id: "1" } }]);
    expect(list[1].value).toEqual({ percentage: { value: 10 } });
  });

  test("per-product: group pricing still wins over tiers", () => {
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", qty: 4 })], config: perProductConfig, customerTags: ["consultant"] })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 20 } });
    expect(candidates(result)[0].message).toBe("Consultant pricing — 20% off");
  });

  test("missing tierCountingMode -> cart mode (existing behaviour)", () => {
    const config = { ...AUTOMATIC_CONFIG, tiers: LADDER };
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1" }), line({ id: "2" }), line({ id: "3" })], config })
    );
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 15 } });
    expect(candidates(result)[0].message).toBe("Buy 3+, save 15%");
  });

  test("settings-UI per-product config is honoured end to end", () => {
    const uiConfig = {
      eligibilityMode: "tag",
      eligibleProductIds: [],
      eligibleCollectionIds: [],
      eligibleProductTag: "tiered-eligible",
      eligibleProductTags: ["tiered-eligible"],
      customerGroupTags: ["consultant", "team-leader"],
      mode: "automatic",
      tierCountingMode: "per_product",
      tiers: LADDER,
      groupDiscounts: [
        { tag: "consultant", percent: 20, message: "Consultant pricing — 20% off" },
        { tag: "team-leader", percent: 25, message: "Team Leader pricing — 25% off" },
      ],
    };
    const result = cartLinesDiscountsGenerateRun(
      input({ lines: [line({ id: "1", qty: 3 }), line({ id: "2", qty: 1 })], config: uiConfig })
    );
    const list = candidates(result);
    expect(list).toHaveLength(2);
    expect(list.find((c) => c.targets[0].cartLine.id === "1").value).toEqual({ percentage: { value: 15 } });
    expect(list.find((c) => c.targets[0].cartLine.id === "2").value).toEqual({ percentage: { value: 10 } });
  });
});

describe("delivery — free shipping", () => {
  const deliveryInput = (discount) => ({
    cart: { deliveryGroups: [{ id: "g1", deliveryOptions: [{ handle: "standard", title: "Standard" }] }] },
    discount,
  });

  test("combined config -> free shipping", () => {
    const result = cartDeliveryOptionsDiscountsGenerateRun(
      deliveryInput({
        discountClasses: ["PRODUCT", "SHIPPING"],
        metafield: { jsonValue: { mode: "combined", combined: { percent: 10, freeShipping: true } }, value: "" },
      })
    );
    expect(result.operations[0].deliveryDiscountsAdd.candidates[0].value).toEqual({
      percentage: { value: 100 },
    });
  });

  test("no config but SHIPPING class -> free shipping fallback", () => {
    const result = cartDeliveryOptionsDiscountsGenerateRun(
      deliveryInput({ discountClasses: ["PRODUCT", "SHIPPING"], metafield: null })
    );
    expect(result.operations).toHaveLength(1);
  });

  test("automatic discount -> no shipping discount", () => {
    const result = cartDeliveryOptionsDiscountsGenerateRun(
      deliveryInput({ discountClasses: ["PRODUCT"], metafield: null })
    );
    expect(result).toEqual({ operations: [] });
  });
});
