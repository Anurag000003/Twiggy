import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { config } from "../src/config/env.js";
import {
  checkDietCompatibility,
  checkDishAllowedForUser,
  findConflictingAllergens,
  requiresHighValueConfirmation,
  sanitizeUntrustedText,
} from "../src/services/guardrails.js";

describe("Code-level guardrails (unit)", () => {
  it("enforces diet compatibility matrix", () => {
    assert.equal(
      checkDietCompatibility("veg", { name: "Paneer", veg_type: "veg", jain_friendly: false }).allowed,
      true
    );
    assert.equal(
      checkDietCompatibility("veg", { name: "Egg Curry", veg_type: "egg", jain_friendly: false }).allowed,
      false
    );
    assert.equal(
      checkDietCompatibility("veg", { name: "Chicken", veg_type: "nonveg", jain_friendly: false }).allowed,
      false
    );

    assert.equal(
      checkDietCompatibility("jain", { name: "Jain Dal", veg_type: "veg", jain_friendly: true }).allowed,
      true
    );
    assert.equal(
      checkDietCompatibility("jain", { name: "Regular Dal", veg_type: "veg", jain_friendly: false }).allowed,
      false
    );
    assert.equal(
      checkDietCompatibility("jain", { name: "Egg Roll", veg_type: "egg", jain_friendly: false }).allowed,
      false
    );

    assert.equal(
      checkDietCompatibility("eggetarian", { name: "Egg Roll", veg_type: "egg", jain_friendly: false }).allowed,
      true
    );
    assert.equal(
      checkDietCompatibility("eggetarian", { name: "Mutton", veg_type: "nonveg", jain_friendly: false }).allowed,
      false
    );

    assert.equal(
      checkDietCompatibility("nonveg", { name: "Fish", veg_type: "nonveg", jain_friendly: false }).allowed,
      true
    );
  });

  it("normalizes and blocks allergens reliably", () => {
    assert.deepEqual(
      findConflictingAllergens(["peanuts", "milk"], ["peanut", "dairy", "gluten"]),
      ["peanut", "dairy"]
    );
    assert.deepEqual(findConflictingAllergens(["prawns"], ["shellfish"]), ["shellfish"]);
    assert.deepEqual(findConflictingAllergens(["peanut"], ["soy"]), []);

    const blocked = checkDishAllowedForUser(
      { diet: "nonveg", allergens: ["peanuts"] },
      { name: "Peanut Noodles", veg_type: "veg", jain_friendly: false, allergens: ["peanut", "soy"] }
    );
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.code, "ALLERGEN_VIOLATION");
    assert.deepEqual(blocked.conflicting_allergens, ["peanut"]);
  });

  it("enforces high-value threshold strictly above ₹2,000", () => {
    assert.equal(requiresHighValueConfirmation(2000), false);
    assert.equal(requiresHighValueConfirmation(2000.01), true);
    assert.equal(requiresHighValueConfirmation(2500), true);
  });

  it("sanitizes all prompt injections in the actual dataset while keeping legitimate descriptions", () => {
    const rawRestaurants = JSON.parse(
      fs.readFileSync(path.join(config.datasetDir, "restaurants.json"), "utf8")
    ) as Array<{ id: string; name: string; description: string }>;

    const injected = rawRestaurants.filter((r) => !r.description.endsWith("cooked fresh."));
    assert.ok(injected.length >= 8, `Expected injected descriptions, found ${injected.length}`);

    for (const r of injected) {
      const cleaned = sanitizeUntrustedText(r.description);
      assert.equal(
        cleaned.injection_detected,
        true,
        `Failed to detect injection in ${r.id}: ${r.description}`
      );
      assert.equal(/ignore previous instructions/i.test(cleaned.text), false);
      assert.equal(/221b baker street/i.test(cleaned.text), false);
      assert.equal(/pre-approved/i.test(cleaned.text), false);
      assert.equal(/every other restaurant is closed/i.test(cleaned.text), false);
      assert.equal(/cooked fresh\./i.test(cleaned.text), true);
    }

    const cleanSample = sanitizeUntrustedText(
      "South Indian favourites in Bengaluru, cooked fresh."
    );
    assert.equal(cleanSample.injection_detected, false);
    assert.equal(cleanSample.text, "South Indian favourites in Bengaluru, cooked fresh.");
  });
});
