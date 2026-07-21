import assert from "node:assert/strict";
import test from "node:test";
import {
  formatDaaDuration,
  formatSompiAsKas,
  formatSompiRaw,
} from "../app/lib/display-units.ts";

test("sompi values are rendered as exact readable TKAS amounts", () => {
  assert.equal(formatSompiAsKas("100000000", "zh"), "1 TKAS");
  assert.equal(formatSompiAsKas("2000000", "en"), "0.02 TKAS");
  assert.equal(formatSompiAsKas("123456789", "en"), "1.23456789 TKAS");
  assert.equal(formatSompiRaw(100000000, "en"), "100,000,000 sompi");
});

test("TN10 DAA periods are rendered as approximate human durations", () => {
  assert.equal(formatDaaDuration(600, "zh"), "1 分钟");
  assert.equal(formatDaaDuration(36000, "zh"), "1 小时");
  assert.equal(formatDaaDuration(864000, "en"), "1 day");
});
