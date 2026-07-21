export const ESCROW_ROOM_SOURCE = `pragma silverscript ^0.1.0;

contract EscrowTrade(pubkey buyerPubKey, pubkey sellerPubKey, int buyerAmount, int sellerAmount, int timeoutTimestamp) {
    function validTerms() : bool {
        return buyerPubKey != sellerPubKey && buyerAmount > 0 && sellerAmount > 0 && timeoutTimestamp > 0;
    }

    entrypoint function release(sig buyerSig) {
        require(validTerms());
        require(checkSig(buyerSig, buyerPubKey));
        int totalAmount = buyerAmount + sellerAmount;
        require(totalAmount > buyerAmount);
        require(tx.inputs[this.activeInputIndex].value == totalAmount);
        byte[34] sellerSPK = new ScriptPubKeyP2PK(sellerPubKey);
        require(tx.outputs[0].value == totalAmount);
        require(tx.outputs[0].scriptPubKey == byte[](sellerSPK));
    }

    entrypoint function mutualRefund(sig buyerSig, sig sellerSig) {
        require(validTerms());
        require(checkSig(buyerSig, buyerPubKey));
        require(checkSig(sellerSig, sellerPubKey));
        int totalAmount = buyerAmount + sellerAmount;
        require(totalAmount > buyerAmount);
        require(tx.inputs[this.activeInputIndex].value == totalAmount);
        byte[34] buyerSPK = new ScriptPubKeyP2PK(buyerPubKey);
        byte[34] sellerSPK = new ScriptPubKeyP2PK(sellerPubKey);
        require(tx.outputs[0].value == buyerAmount);
        require(tx.outputs[0].scriptPubKey == byte[](buyerSPK));
        require(tx.outputs[1].value == sellerAmount);
        require(tx.outputs[1].scriptPubKey == byte[](sellerSPK));
    }

    entrypoint function timeoutRefund(sig buyerSig) {
        require(validTerms());
        require(tx.time >= timeoutTimestamp);
        require(checkSig(buyerSig, buyerPubKey));
        int totalAmount = buyerAmount + sellerAmount;
        require(totalAmount > buyerAmount);
        require(tx.inputs[this.activeInputIndex].value == totalAmount);
        byte[34] buyerSPK = new ScriptPubKeyP2PK(buyerPubKey);
        byte[34] sellerSPK = new ScriptPubKeyP2PK(sellerPubKey);
        require(tx.outputs[0].value == buyerAmount);
        require(tx.outputs[0].scriptPubKey == byte[](buyerSPK));
        require(tx.outputs[1].value == sellerAmount);
        require(tx.outputs[1].scriptPubKey == byte[](sellerSPK));
    }
}`;

export const FUNDING_FEE_PER_PARTY = 500_000;
export const SETTLEMENT_FEE = 2_000_000;
export const MIN_ESCROW_AMOUNT = 1_000_000;
export const MAX_ESCROW_AMOUNT = 1_000_000_000_000;

export type EscrowActionKind = "release" | "mutual_refund" | "timeout_refund";

export function normalizeXOnlyPublicKey(value: string) {
  const clean = value.trim().replace(/^0x/i, "").toLowerCase();
  if (/^[0-9a-f]{64}$/.test(clean)) return clean;
  if (/^(02|03)[0-9a-f]{64}$/.test(clean)) return clean.slice(2);
  throw new Error("钱包公钥必须是 32 字节 x-only 或 33 字节压缩公钥");
}

export function isTn10Address(value: string) {
  return /^kaspatest:[a-z0-9]{50,80}$/i.test(value);
}
