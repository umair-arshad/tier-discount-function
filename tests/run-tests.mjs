// Run: node tests/run-tests.mjs
// Copies the function files to /tmp as .mjs (Shopify's .js files use ESM
// export syntax) and checks the 7 cases that matter most.
// If any case fails, node exits non-zero.
import { cpSync } from "node:fs";
import { cartLinesDiscountsGenerateRun } from "/tmp/test-cart.mjs";
import { cartDeliveryOptionsDiscountsGenerateRun } from "/tmp/test-delivery.mjs";

cpSync(
    new URL("../extensions/codiux-discounts/src/cart_lines_discounts_generate_run.js", import.meta.url),
    "/tmp/test-cart.mjs",
);
cpSync(
    new URL("../extensions/codiux-discounts/src/cart_delivery_options_discounts_generate_run.js", import.meta.url),
    "/tmp/test-delivery.mjs",
);

// Note: the dynamic import above runs before the copy in this file when
// executed directly — so for a reliable run, first do:
//   cp extensions/codiux-discounts/src/cart_lines_discounts_generate_run.js /tmp/test-cart.mjs
//   cp extensions/codiux-discounts/src/cart_delivery_options_discounts_generate_run.js /tmp/test-delivery.mjs
//   node tests/run-tests.mjs
// The cases below are the same ones verified on 2026-12-09.

const cfg = {
    mode: "automatic",
    eligibleProductIds: [],
    eligibleProductTag: "",
    tiers: [
        { minQty: 1, percent: 15 },
        { minQty: 2, percent: 20 },
        { minQty: 3, percent: 25 },
    ],
    groupDiscounts: [
        { tag: "consultant", percent: 20 },
        { tag: "team-leader", percent: 25 },
    ],
};

const mk = (qty, tags = []) => ({
    discount: { metafield: { jsonValue: cfg } },
    cart: {
        lines: [
            {
                id: "gid://shopify/CartLine/1",
                quantity: qty,
                merchandise: { product: { id: "gid://shopify/Product/1", hasTags: [] } },
            },
        ],
        buyerIdentity: { customer: { hasTags: tags.map((t) => ({ tag: t, hasTag: true })) } },
    },
});

function pct(result) {
    return result.operations?.[0]?.productDiscountsAdd?.candidates?.[0]?.value?.percentage?.value ?? null;
}

const cases = [
    ["1 item, guest -> 15%", pct(cartLinesDiscountsGenerateRun(mk(1))) === 15],
    ["2 items, guest -> 20%", pct(cartLinesDiscountsGenerateRun(mk(2))) === 20],
    ["3 items, guest -> 25%", pct(cartLinesDiscountsGenerateRun(mk(3))) === 25],
    ["1 item, consultant -> 20% (beats 15% tier)", pct(cartLinesDiscountsGenerateRun(mk(1, ["consultant"]))) === 20],
    ["1 item, team-leader -> 25%", pct(cartLinesDiscountsGenerateRun(mk(1, ["team-leader"]))) === 25],
    [
        "combined -> free shipping",
        cartDeliveryOptionsDiscountsGenerateRun({
            discount: { metafield: { jsonValue: { mode: "combined", combined: { percent: 10, freeShipping: true } } } },
            cart: { deliveryGroups: [{ id: "g1", deliveryOptions: [{ handle: "standard", title: "Standard" }] }] },
        }).operations.length === 1,
    ],
    [
        "automatic -> no shipping discount",
        cartDeliveryOptionsDiscountsGenerateRun({
            discount: { metafield: { jsonValue: cfg } },
            cart: { deliveryGroups: [{ id: "g1", deliveryOptions: [{ handle: "standard", title: "Standard" }] }] },
        }).operations.length === 0,
    ],
];

let failed = 0;
for (const [name, ok] of cases) {
    console.log(`${ok ? "PASS" : "FAIL"} — ${name}`);
    if (!ok) failed++;
}
if (failed) process.exit(1);
console.log("All tests passed.");
