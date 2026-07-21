export const INHERITANCE_VAULT_SOURCE = `pragma silverscript ^0.1.0;

contract InheritanceVault(pubkey ownerPubKey, pubkey beneficiaryPubKey, int heartbeatDaa) {
    entrypoint function inherit() {
        require(heartbeatDaa >= 600);
        require(heartbeatDaa <= 3153600000);
        require(this.age >= heartbeatDaa);
        int minerFee = 2000000;
        require(tx.inputs[this.activeInputIndex].value <= 1000000000000);
        int amount = tx.inputs[this.activeInputIndex].value - minerFee;
        require(amount > 0);
        byte[34] beneficiarySPK = new ScriptPubKeyP2PK(beneficiaryPubKey);
        require(tx.outputs[0].value == amount);
        require(tx.outputs[0].scriptPubKey == byte[](beneficiarySPK));
    }

    entrypoint function withdraw(sig ownerSig) {
        require(checkSig(ownerSig, ownerPubKey));
        int minerFee = 2000000;
        require(tx.inputs[this.activeInputIndex].value <= 1000000000000);
        int amount = tx.inputs[this.activeInputIndex].value - minerFee;
        require(amount > 0);
        byte[34] ownerSPK = new ScriptPubKeyP2PK(ownerPubKey);
        require(tx.outputs[0].value == amount);
        require(tx.outputs[0].scriptPubKey == byte[](ownerSPK));
    }

    entrypoint function refresh(sig ownerSig) {
        require(checkSig(ownerSig, ownerPubKey));
        int minerFee = 2000000;
        require(tx.inputs[this.activeInputIndex].value <= 1000000000000);
        int amount = tx.inputs[this.activeInputIndex].value - minerFee;
        require(amount > 0);
        require(tx.outputs[0].value == amount);
        require(tx.outputs[0].scriptPubKey == tx.inputs[this.activeInputIndex].scriptPubKey);
    }
}`;

export type InheritanceBeneficiary = {
  address: string;
  shareBps: number;
};

export const INHERITANCE_FUNDING_FEE = 500_000;
export const INHERITANCE_SPEND_FEE = 2_000_000;
export const MIN_INHERITANCE_AMOUNT = 10_000_000;
export const MAX_INHERITANCE_AMOUNT = 1_000_000_000_000;
export const MIN_HEARTBEAT_SECONDS = 60;
export const MAX_HEARTBEAT_SECONDS = 10 * 365 * 24 * 60 * 60;
export const MAX_INHERITANCE_BENEFICIARIES = 5;
export const INHERITANCE_SHARE_TOTAL_BPS = 10_000;
export const TN10_DAA_PER_SECOND = 10;

export function validateBeneficiaryShares<T extends Pick<InheritanceBeneficiary, "shareBps">>(beneficiaries: T[]) {
  if (beneficiaries.length < 1 || beneficiaries.length > MAX_INHERITANCE_BENEFICIARIES) {
    throw new Error(`继承人数量必须在 1–${MAX_INHERITANCE_BENEFICIARIES} 人之间`);
  }
  let total = 0;
  for (const beneficiary of beneficiaries) {
    if (!Number.isSafeInteger(beneficiary.shareBps) || beneficiary.shareBps <= 0 || beneficiary.shareBps > INHERITANCE_SHARE_TOTAL_BPS) {
      throw new Error("每位继承人的份额必须大于 0 且不超过 100%");
    }
    total += beneficiary.shareBps;
  }
  if (total !== INHERITANCE_SHARE_TOTAL_BPS) throw new Error("全部继承人的份额合计必须等于 100%");
  return beneficiaries;
}

export function inheritanceVaultSource(beneficiaryCount: number) {
  if (beneficiaryCount === 1) return INHERITANCE_VAULT_SOURCE;
  if (!Number.isSafeInteger(beneficiaryCount) || beneficiaryCount < 2 || beneficiaryCount > MAX_INHERITANCE_BENEFICIARIES) {
    throw new Error(`多继承人契约只支持 2–${MAX_INHERITANCE_BENEFICIARIES} 位继承人`);
  }
  const beneficiaryArgs = Array.from({ length: beneficiaryCount }, (_, index) => `pubkey beneficiaryPubKey${index}, int beneficiaryShare${index}`).join(", ");
  const shareChecks = Array.from({ length: beneficiaryCount }, (_, index) => `        require(beneficiaryShare${index} > 0);`).join("\n");
  const shareTotal = Array.from({ length: beneficiaryCount }, (_, index) => `beneficiaryShare${index}`).join(" + ");
  const payoutLines: string[] = [];
  for (let index = 0; index < beneficiaryCount; index += 1) {
    if (index < beneficiaryCount - 1) {
      payoutLines.push(`        int beneficiaryAmount${index} = amount * beneficiaryShare${index} / 10000;`);
      payoutLines.push(`        require(beneficiaryAmount${index} > 0);`);
    } else {
      const previous = Array.from({ length: beneficiaryCount - 1 }, (_, prior) => `beneficiaryAmount${prior}`).join(" + ");
      payoutLines.push(`        int beneficiaryAmount${index} = amount - (${previous});`);
      payoutLines.push(`        require(beneficiaryAmount${index} > 0);`);
    }
    payoutLines.push(`        byte[34] beneficiarySPK${index} = new ScriptPubKeyP2PK(beneficiaryPubKey${index});`);
    payoutLines.push(`        require(tx.outputs[${index}].value == beneficiaryAmount${index});`);
    payoutLines.push(`        require(tx.outputs[${index}].scriptPubKey == byte[](beneficiarySPK${index}));`);
  }
  return `pragma silverscript ^0.1.0;

contract InheritanceVault${beneficiaryCount}(pubkey ownerPubKey, ${beneficiaryArgs}, int heartbeatDaa) {
    entrypoint function inherit() {
        require(heartbeatDaa >= 600);
        require(heartbeatDaa <= 3153600000);
        require(this.age >= heartbeatDaa);
${shareChecks}
        require(${shareTotal} == 10000);
        int minerFee = 2000000;
        require(tx.inputs[this.activeInputIndex].value <= 1000000000000);
        int amount = tx.inputs[this.activeInputIndex].value - minerFee;
        require(amount > 0);
${payoutLines.join("\n")}
    }

    entrypoint function withdraw(sig ownerSig) {
        require(checkSig(ownerSig, ownerPubKey));
        int minerFee = 2000000;
        require(tx.inputs[this.activeInputIndex].value <= 1000000000000);
        int amount = tx.inputs[this.activeInputIndex].value - minerFee;
        require(amount > 0);
        byte[34] ownerSPK = new ScriptPubKeyP2PK(ownerPubKey);
        require(tx.outputs[0].value == amount);
        require(tx.outputs[0].scriptPubKey == byte[](ownerSPK));
    }

    entrypoint function refresh(sig ownerSig) {
        require(checkSig(ownerSig, ownerPubKey));
        int minerFee = 2000000;
        require(tx.inputs[this.activeInputIndex].value <= 1000000000000);
        int amount = tx.inputs[this.activeInputIndex].value - minerFee;
        require(amount > 0);
        require(tx.outputs[0].value == amount);
        require(tx.outputs[0].scriptPubKey == tx.inputs[this.activeInputIndex].scriptPubKey);
    }
}`;
}

export function computeInheritancePayouts(amount: number | bigint, beneficiaries: InheritanceBeneficiary[]) {
  validateBeneficiaryShares(beneficiaries);
  const distributable = BigInt(amount);
  if (distributable <= 0n) throw new Error("可继承金额必须大于 0");
  let distributed = 0n;
  return beneficiaries.map((beneficiary, index) => {
    const value = index === beneficiaries.length - 1
      ? distributable - distributed
      : distributable * BigInt(beneficiary.shareBps) / BigInt(INHERITANCE_SHARE_TOTAL_BPS);
    if (value <= 0n) throw new Error("锁定金额过小，无法按当前份额分配给每位继承人");
    distributed += value;
    return { ...beneficiary, amount: value };
  });
}

export function heartbeatSecondsToDaa(seconds: number) {
  const daa = seconds * TN10_DAA_PER_SECOND;
  if (!Number.isSafeInteger(daa)) throw new Error("签名周期超出链上时间锁范围");
  return daa;
}

export function validateBeneficiaryScript(value: string) {
  const clean = value.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^20[0-9a-f]{64}ac$/.test(clean)) throw new Error("受益钱包必须是标准 TN10 P2PK 钱包地址");
  return clean;
}

export function beneficiaryPublicKeyFromScript(value: string) {
  return validateBeneficiaryScript(value).slice(2, 66);
}
