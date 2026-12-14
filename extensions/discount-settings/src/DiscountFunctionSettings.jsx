import "@shopify/ui-extensions/preact";
import {render} from "preact";
import {useState, useEffect, useMemo} from "preact/hooks";

export default async () => {
  render(<App />, document.body);
};

// This settings card writes the config the Tier Discount Function reads
// ($app:function-configuration). The same JSON feeds the function's
// input query variables (eligibleProductTags, eligibleCollectionIds,
// customerGroupTags), so those top-level keys are always written.
//
//   Shipping class off = automatic discount:
//     tiered quantity pricing (configurable thresholds + percentages)
//     plus Consultant / Team Leader group pricing for signed-in
//     customers with the configured customer tags.
//   Shipping class on = combined code discount:
//     product discount (percentage or fixed amount per item) plus
//     free shipping, from a single code.
//
// Eligibility (which products qualify) is configurable per discount:
// all products, selected products, selected collections, or a product
// tag. Percentages are capped at 90 to match the function's guard.

const TIER_ROWS = 5;

const DEFAULTS = {
  eligibilityMode: "tag",
  eligibleTag: "tiered-eligible",
  tierCountingMode: "cart",
  tiers: [
    {minQty: 1, percent: 15},
    {minQty: 2, percent: 20},
    {minQty: 3, percent: 25},
    {minQty: 5, percent: 0},
    {minQty: 10, percent: 0},
  ],
  consultantTag: "consultant",
  consultantPercent: 20,
  teamLeaderTag: "team-leader",
  teamLeaderPercent: 25,
  combinedType: "percentage",
  combinedPercent: 10,
  combinedAmount: 5,
};

function App() {
  const {i18n} = shopify;
  const data = useExtensionData();
  const {
    applyExtensionMetafieldChange,
    resetForm,
    fields,
    setField,
    setTier,
    shippingOn,
    handleToggleShipping,
    error,
    loading,
    products,
    collections,
    onPickProducts,
    onPickCollections,
    removeProduct,
    removeCollection,
  } = data;

  if (loading) {
    return <s-text>{i18n.translate("loading")}</s-text>;
  }

  return (
    <s-function-settings
      onSubmit={event => {
        event.waitUntil?.(applyExtensionMetafieldChange());
      }}
      onReset={resetForm}
    >
      <s-heading>{i18n.translate("title")}</s-heading>
      <s-section>
        <s-stack gap="base">
          {error ? <s-banner tone="critical">{error}</s-banner> : null}

          <s-checkbox
            checked
            disabled
            label={i18n.translate("discountClasses.product")}
          />
          <s-checkbox
            checked={shippingOn}
            onChange={handleToggleShipping}
            label={i18n.translate("discountClasses.shipping")}
          />
          <s-text>
            {shippingOn
              ? i18n.translate("mode.combined")
              : i18n.translate("mode.automatic")}
          </s-text>

          <s-divider />

          <s-heading>{i18n.translate("eligibility.title")}</s-heading>
          <s-select
            label={i18n.translate("eligibility.mode")}
            name="eligibilityMode"
            value={fields.eligibilityMode}
            onChange={event =>
              setField("eligibilityMode", event.currentTarget.value)
            }
          >
            <s-option value="all">{i18n.translate("eligibility.all")}</s-option>
            <s-option value="products">
              {i18n.translate("eligibility.products")}
            </s-option>
            <s-option value="collections">
              {i18n.translate("eligibility.collections")}
            </s-option>
            <s-option value="tag">{i18n.translate("eligibility.tag")}</s-option>
          </s-select>

          {fields.eligibilityMode === "products" ? (
            <s-stack gap="base">
              <s-button onClick={onPickProducts}>
                {i18n.translate("eligibility.pickProducts")}
              </s-button>
              <ResourceList items={products} onRemove={removeProduct} />
              {products.length === 0 ? (
                <s-text>{i18n.translate("eligibility.noneSelected")}</s-text>
              ) : null}
            </s-stack>
          ) : null}

          {fields.eligibilityMode === "collections" ? (
            <s-stack gap="base">
              <s-button onClick={onPickCollections}>
                {i18n.translate("eligibility.pickCollections")}
              </s-button>
              <ResourceList items={collections} onRemove={removeCollection} />
              {collections.length === 0 ? (
                <s-text>{i18n.translate("eligibility.noneSelected")}</s-text>
              ) : null}
            </s-stack>
          ) : null}

          {fields.eligibilityMode === "tag" ? (
            <s-text-field
              label={i18n.translate("eligibility.tagLabel")}
              name="eligibleTag"
              value={fields.eligibleTag}
              onChange={event =>
                setField("eligibleTag", event.currentTarget.value)
              }
            />
          ) : null}

          <s-divider />

          {shippingOn ? (
            <s-stack gap="base">
              <s-heading>{i18n.translate("combined.title")}</s-heading>
              <s-select
                label={i18n.translate("combined.type")}
                name="combinedType"
                value={fields.combinedType}
                onChange={event =>
                  setField("combinedType", event.currentTarget.value)
                }
              >
                <s-option value="percentage">
                  {i18n.translate("combined.percentage")}
                </s-option>
                <s-option value="fixed_amount">
                  {i18n.translate("combined.fixedAmount")}
                </s-option>
              </s-select>
              {fields.combinedType === "fixed_amount" ? (
                <s-number-field
                  label={i18n.translate("combined.amount")}
                  name="combinedAmount"
                  value={String(fields.combinedAmount)}
                  min={0}
                  onChange={event =>
                    setField("combinedAmount", event.currentTarget.value)
                  }
                />
              ) : (
                <s-number-field
                  label={i18n.translate("combined.percent")}
                  name="combinedPercent"
                  value={String(fields.combinedPercent)}
                  min={0}
                  max={90}
                  suffix="%"
                  onChange={event =>
                    setField("combinedPercent", event.currentTarget.value)
                  }
                />
              )}
              <s-text>{i18n.translate("combined.note")}</s-text>
            </s-stack>
          ) : (
            <s-stack gap="base">
              <s-heading>{i18n.translate("tiers.title")}</s-heading>
              <s-text>{i18n.translate("tiers.note")}</s-text>
              <s-select
                label={i18n.translate("tiers.countingMode")}
                name="tierCountingMode"
                value={fields.tierCountingMode}
                onChange={event =>
                  setField("tierCountingMode", event.currentTarget.value)
                }
              >
                <s-option value="cart">{i18n.translate("tiers.countingCart")}</s-option>
                <s-option value="per_product">
                  {i18n.translate("tiers.countingPerProduct")}
                </s-option>
              </s-select>
              <s-text>
                {fields.tierCountingMode === "per_product"
                  ? i18n.translate("tiers.countingPerProductNote")
                  : i18n.translate("tiers.countingCartNote")}
              </s-text>
              {fields.tiers.map((tier, index) => (
                <s-stack direction="inline" gap="base" key={index}>
                  <s-number-field
                    label={i18n.translate("tiers.minQty")}
                    name={`tierMinQty${index}`}
                    value={String(tier.minQty)}
                    min={1}
                    onChange={event =>
                      setTier(index, "minQty", event.currentTarget.value)
                    }
                  />
                  <s-number-field
                    label={i18n.translate("tiers.percent")}
                    name={`tierPercent${index}`}
                    value={String(tier.percent)}
                    min={0}
                    max={90}
                    suffix="%"
                    onChange={event =>
                      setTier(index, "percent", event.currentTarget.value)
                    }
                  />
                </s-stack>
              ))}

              <s-divider />

              <s-heading>{i18n.translate("groups.title")}</s-heading>
              <s-text>{i18n.translate("groups.note")}</s-text>
              <s-text-field
                label={i18n.translate("groups.consultantTag")}
                name="consultantTag"
                value={fields.consultantTag}
                onChange={event =>
                  setField("consultantTag", event.currentTarget.value)
                }
              />
              <s-number-field
                label={i18n.translate("groups.consultantPercent")}
                name="consultantPercent"
                value={String(fields.consultantPercent)}
                min={0}
                max={90}
                suffix="%"
                onChange={event =>
                  setField("consultantPercent", event.currentTarget.value)
                }
              />
              <s-text-field
                label={i18n.translate("groups.teamLeaderTag")}
                name="teamLeaderTag"
                value={fields.teamLeaderTag}
                onChange={event =>
                  setField("teamLeaderTag", event.currentTarget.value)
                }
              />
              <s-number-field
                label={i18n.translate("groups.teamLeaderPercent")}
                name="teamLeaderPercent"
                value={String(fields.teamLeaderPercent)}
                min={0}
                max={90}
                suffix="%"
                onChange={event =>
                  setField("teamLeaderPercent", event.currentTarget.value)
                }
              />
            </s-stack>
          )}
        </s-stack>
      </s-section>
    </s-function-settings>
  );
}

function ResourceList({items, onRemove}) {
  if (items.length === 0) return null;
  return items.map(item => (
    <s-stack
      direction="inline"
      alignItems="center"
      justifyContent="space-between"
      key={item.id}
    >
      <s-text>{item.title}</s-text>
      <s-button variant="tertiary" onClick={() => onRemove(item.id)}>
        <s-icon type="x-circle" />
      </s-button>
    </s-stack>
  ));
}

function clampPercent(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(90, Math.max(0, n));
}

function cleanAmount(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function cleanTiers(rows) {
  const byThreshold = new Map();
  for (const row of rows || []) {
    const minQty = Math.floor(Number(row?.minQty));
    const percent = clampPercent(row?.percent, 0);
    if (!Number.isFinite(minQty) || minQty < 1 || percent <= 0) continue;
    if (!byThreshold.has(minQty) || percent > byThreshold.get(minQty)) {
      byThreshold.set(minQty, percent);
    }
  }
  return [...byThreshold.entries()]
    .map(([minQty, percent]) => ({minQty, percent}))
    .sort((a, b) => a.minQty - b.minQty);
}

function padTierRows(savedTiers) {
  const rows = savedTiers.map(t => ({...t}));
  while (rows.length < TIER_ROWS) {
    const lastQty = rows.length > 0 ? rows[rows.length - 1].minQty : 0;
    rows.push({minQty: lastQty + 1, percent: 0});
  }
  return rows.slice(0, TIER_ROWS);
}

function parseConfig(value) {
  const fallback = {
    ...DEFAULTS,
    tiers: DEFAULTS.tiers.map(t => ({...t})),
    eligibleProductIds: [],
    eligibleCollectionIds: [],
  };
  try {
    const cfg = JSON.parse(value || "{}");
    if (!cfg || typeof cfg !== "object" || typeof cfg.mode !== "string") {
      return fallback;
    }
    const ids = Array.isArray(cfg.eligibleProductIds) ? cfg.eligibleProductIds : [];
    const collections = Array.isArray(cfg.eligibleCollectionIds)
      ? cfg.eligibleCollectionIds
      : [];
    const tag =
      (Array.isArray(cfg.eligibleProductTags) && cfg.eligibleProductTags[0]) ||
      cfg.eligibleProductTag ||
      "";
    const modes = ["all", "products", "collections", "tag"];
    const eligibilityMode = modes.includes(cfg.eligibilityMode)
      ? cfg.eligibilityMode
      : ids.length > 0
        ? "products"
        : collections.length > 0
          ? "collections"
          : tag
            ? "tag"
            : cfg.mode === "combined"
              ? "all"
              : "tag";

    const savedTiers = cleanTiers(cfg.tiers);
    // Pad with disabled (0%) rows, never with the starter defaults:
    // padding by index with defaults resurrects tiers the merchant
    // removed (e.g. a saved 3->15% row reappearing as 3->25% on
    // reopen, then winning the duplicate threshold on the next save).
    // A config with no tiers array at all is a fresh discount, so it
    // keeps the starter defaults.
    const tiers = Array.isArray(cfg.tiers)
      ? padTierRows(savedTiers)
      : DEFAULTS.tiers.map(t => ({...t}));

    const groupAt = tagName =>
      (Array.isArray(cfg.groupDiscounts) ? cfg.groupDiscounts : []).find(
        g => g?.tag === tagName,
      );
    const consultant = groupAt("consultant") || (cfg.groupDiscounts || [])[0];
    const teamLeader = groupAt("team-leader") || (cfg.groupDiscounts || [])[1];

    return {
      eligibilityMode,
      eligibleTag: tag || DEFAULTS.eligibleTag,
      eligibleProductIds: ids,
      eligibleCollectionIds: collections,
      tierCountingMode: cfg.tierCountingMode === "per_product" ? "per_product" : "cart",
      tiers,
      consultantTag: consultant?.tag || DEFAULTS.consultantTag,
      consultantPercent: clampPercent(
        consultant?.percent,
        DEFAULTS.consultantPercent,
      ),
      teamLeaderTag: teamLeader?.tag || DEFAULTS.teamLeaderTag,
      teamLeaderPercent: clampPercent(
        teamLeader?.percent,
        DEFAULTS.teamLeaderPercent,
      ),
      combinedType:
        cfg.combined?.discountType === "fixed_amount"
          ? "fixed_amount"
          : "percentage",
      combinedPercent: clampPercent(
        cfg.combined?.percent,
        DEFAULTS.combinedPercent,
      ),
      combinedAmount: cleanAmount(cfg.combined?.amount, DEFAULTS.combinedAmount),
    };
  } catch {
    return fallback;
  }
}

function useExtensionData() {
  const {applyMetafieldChange, i18n, data, resourcePicker, query} = shopify;
  const {discounts} = shopify;
  const discountClasses = discounts?.discountClasses?.value ?? [];
  const shippingOn = discountClasses.includes("shipping");

  const initial = useMemo(
    () =>
      parseConfig(
        data?.metafields?.find(
          metafield => metafield.key === "function-configuration",
        )?.value,
      ),
    [data?.metafields],
  );

  const [fields, setFields] = useState(initial);
  const [products, setProducts] = useState([]);
  const [collections, setCollections] = useState([]);
  const [initialProducts, setInitialProducts] = useState([]);
  const [initialCollections, setInitialCollections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState();

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const [loadedProducts, loadedCollections] = await Promise.all([
        getNodes(initial.eligibleProductIds, query),
        getNodes(initial.eligibleCollectionIds, query),
      ]);
      setProducts(loadedProducts);
      setInitialProducts(loadedProducts);
      setCollections(loadedCollections);
      setInitialCollections(loadedCollections);
      setLoading(false);
    };
    load();
  }, [initial.eligibleProductIds, initial.eligibleCollectionIds, query]);

  const setField = (key, value) => {
    setFields(prev => ({...prev, [key]: value}));
  };

  const setTier = (index, key, value) => {
    setFields(prev => ({
      ...prev,
      tiers: prev.tiers.map((tier, i) =>
        i === index ? {...tier, [key]: value} : tier,
      ),
    }));
  };

  const handleToggleShipping = async () => {
    const next = shippingOn
      ? discountClasses.filter(c => c !== "shipping")
      : [...discountClasses, "shipping"];
    // Product class always stays on: both modes discount product lines.
    const withProduct = next.includes("product") ? next : [...next, "product"];
    const result = await discounts?.updateDiscountClasses?.(withProduct);
    if (!result?.success) {
      setError(i18n.translate("error"));
    } else if (error) {
      setError(undefined);
    }
  };

  const pick = async (type, current, setter) => {
    const selection = await resourcePicker({
      type,
      selectionIds: current.map(({id}) => ({id})),
      action: "select",
      multiple: true,
    });
    if (selection) {
      setter(selection.map(item => ({id: item.id, title: item.title || item.id})));
    }
  };

  const onPickProducts = () => pick("product", products, setProducts);
  const onPickCollections = () => pick("collection", collections, setCollections);
  const removeProduct = id =>
    setProducts(prev => prev.filter(p => p.id !== id));
  const removeCollection = id =>
    setCollections(prev => prev.filter(c => c.id !== id));

  async function applyExtensionMetafieldChange() {
    const eligibilityMode = fields.eligibilityMode;
    const eligibleTag = String(fields.eligibleTag || "").trim();
    const consultantTag =
      String(fields.consultantTag || "").trim() || DEFAULTS.consultantTag;
    const teamLeaderTag =
      String(fields.teamLeaderTag || "").trim() || DEFAULTS.teamLeaderTag;
    const consultantPercent = clampPercent(
      fields.consultantPercent,
      DEFAULTS.consultantPercent,
    );
    const teamLeaderPercent = clampPercent(
      fields.teamLeaderPercent,
      DEFAULTS.teamLeaderPercent,
    );

    const base = {
      eligibilityMode,
      eligibleProductIds:
        eligibilityMode === "products" ? products.map(p => p.id) : [],
      eligibleCollectionIds:
        eligibilityMode === "collections" ? collections.map(c => c.id) : [],
      eligibleProductTag: eligibilityMode === "tag" ? eligibleTag : "",
      eligibleProductTags:
        eligibilityMode === "tag" && eligibleTag ? [eligibleTag] : [],
      customerGroupTags: [consultantTag, teamLeaderTag],
    };

    let config;
    if (shippingOn) {
      const percent = clampPercent(
        fields.combinedPercent,
        DEFAULTS.combinedPercent,
      );
      const amount = cleanAmount(fields.combinedAmount, DEFAULTS.combinedAmount);
      const fixed = fields.combinedType === "fixed_amount";
      config = {
        ...base,
        mode: "combined",
        combined: {
          discountType: fixed ? "fixed_amount" : "percentage",
          percent,
          amount,
          freeShipping: true,
          message: fixed
            ? `Save ${amount} per item + free shipping`
            : `Save ${percent}% + free shipping`,
        },
      };
    } else {
      config = {
        ...base,
        mode: "automatic",
        tierCountingMode: fields.tierCountingMode === "per_product" ? "per_product" : "cart",
        tiers: cleanTiers(fields.tiers),
        groupDiscounts: [
          {
            tag: consultantTag,
            percent: consultantPercent,
            message: `Consultant pricing — ${consultantPercent}% off`,
          },
          {
            tag: teamLeaderTag,
            percent: teamLeaderPercent,
            message: `Team Leader pricing — ${teamLeaderPercent}% off`,
          },
        ],
      };
    }

    await applyMetafieldChange({
      type: "updateMetafield",
      namespace: "$app",
      key: "function-configuration",
      value: JSON.stringify(config),
      valueType: "json",
    });
    setInitialProducts(products);
    setInitialCollections(collections);
  }

  const resetForm = () => {
    setFields(initial);
    setProducts(initialProducts);
    setCollections(initialCollections);
  };

  return {
    applyExtensionMetafieldChange,
    resetForm,
    fields,
    setField,
    setTier,
    shippingOn,
    handleToggleShipping,
    error,
    loading,
    products,
    collections,
    onPickProducts,
    onPickCollections,
    removeProduct,
    removeCollection,
  };
}

async function getNodes(ids, adminApiQuery) {
  if (!ids || ids.length === 0) return [];
  const query = `#graphql
    query GetNodes($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Product {
          id
          title
        }
        ... on Collection {
          id
          title
        }
      }
    }
  `;
  const result = await adminApiQuery(query, {variables: {ids}});
  return (result?.data?.nodes ?? []).filter(Boolean);
}
