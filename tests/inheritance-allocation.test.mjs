import assert from "node:assert/strict";
import test from "node:test";
import {
  computeInheritancePayouts,
  inheritanceVaultSource,
  validateBeneficiaryShares,
} from "../app/lib/inheritance.ts";

test("inheritance shares require one to five positive entries totaling 100%", () => {
  assert.equal(validateBeneficiaryShares([{ shareBps: 6_000 }, { shareBps: 4_000 }]).length, 2);
  assert.throws(() => validateBeneficiaryShares([{ shareBps: 9_999 }]), /100%/);
  assert.throws(() => validateBeneficiaryShares([{ shareBps: 10_000 }, { shareBps: 0 }]), /大于 0/);
  assert.throws(() => validateBeneficiaryShares(Array.from({ length: 6 }, () => ({ shareBps: 2_000 }))), /1–5/);
});

test("the last heir receives integer rounding remainder without losing sompi", () => {
  const payouts = computeInheritancePayouts(98_000_001n, [
    { address: "heir-1", shareBps: 3_333 },
    { address: "heir-2", shareBps: 3_333 },
    { address: "heir-3", shareBps: 3_334 },
  ]);
  assert.deepEqual(payouts.map((item) => item.amount), [32_663_400n, 32_663_400n, 32_673_201n]);
  assert.equal(payouts.reduce((sum, item) => sum + item.amount, 0n), 98_000_001n);
});

test("multi-heir SilverScript binds every share, amount, and output script", () => {
  const source = inheritanceVaultSource(3);
  assert.match(source, /contract InheritanceVault3/);
  assert.match(source, /beneficiaryShare0 \+ beneficiaryShare1 \+ beneficiaryShare2 == 10000/);
  assert.match(source, /tx\.outputs\[0\]\.value == beneficiaryAmount0/);
  assert.match(source, /tx\.outputs\[1\]\.scriptPubKey == byte\[\]\(beneficiarySPK1\)/);
  assert.match(source, /int beneficiaryAmount2 = amount - \(beneficiaryAmount0 \+ beneficiaryAmount1\)/);
  assert.match(source, /tx\.outputs\[2\]\.scriptPubKey == byte\[\]\(beneficiarySPK2\)/);
});
