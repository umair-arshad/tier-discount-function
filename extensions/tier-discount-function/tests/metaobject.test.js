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

function line({ id, qty = 1, price = "100.0", eligible = true, metaobject = null }) {
  return {
    id,
    quantity: qty,
    cost: { amountPerQuantity: { amount: price } },
    merchandise: {
      __typename: "ProductVariant",
      id: `gid://shopify/ProductVariant/${id}`,
      product: {
        id: `gid://shopify/Product/${id}`,
        hasTags: [{ tag: "tiered-eligible", hasTag: eligible }],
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
  return {
    cart: {
      lines,
      buyerIdentity: {
        customer: {
          hasTags: ["consultant", "team-leader"].map((tag) => ({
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
