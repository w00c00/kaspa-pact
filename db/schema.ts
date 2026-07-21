import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const escrowRooms = sqliteTable("escrow_rooms", {
  id: text("id").primaryKey(),
  network: text("network").notNull().default("testnet-10"),
  status: text("status").notNull().default("waiting_seller"),
  note: text("note").notNull().default(""),

  buyerAddress: text("buyer_address").notNull(),
  buyerPublicKey: text("buyer_public_key").notNull(),
  buyerAmount: integer("buyer_amount").notNull(),
  buyerTokenHash: text("buyer_token_hash").notNull(),
  buyerUtxo: text("buyer_utxo"),

  sellerAddress: text("seller_address"),
  sellerPublicKey: text("seller_public_key"),
  sellerAmount: integer("seller_amount").notNull(),
  sellerTokenHash: text("seller_token_hash"),
  sellerUtxo: text("seller_utxo"),

  timeoutAt: integer("timeout_at").notNull(),
  source: text("source").notNull(),
  programHex: text("program_hex"),

  fundingJson: text("funding_json"),
  fundingDigest: text("funding_digest"),
  buyerFundingSigned: integer("buyer_funding_signed", { mode: "boolean" }).notNull().default(false),
  sellerFundingSigned: integer("seller_funding_signed", { mode: "boolean" }).notNull().default(false),
  fundingTxId: text("funding_tx_id"),
  covenantId: text("covenant_id"),
  contractAddress: text("contract_address"),

  actionKind: text("action_kind"),
  actionJson: text("action_json"),
  actionDigest: text("action_digest"),
  buyerActionSignature: text("buyer_action_signature"),
  sellerActionSignature: text("seller_action_signature"),
  settlementTxId: text("settlement_tx_id"),

  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("escrow_rooms_buyer_address_idx").on(table.buyerAddress),
  index("escrow_rooms_seller_address_idx").on(table.sellerAddress),
  index("escrow_rooms_status_updated_idx").on(table.status, table.updatedAt),
]);

export const inheritanceVaults = sqliteTable("inheritance_vaults", {
  id: text("id").primaryKey(),
  network: text("network").notNull().default("testnet-10"),
  status: text("status").notNull().default("awaiting_funding"),

  ownerAddress: text("owner_address").notNull(),
  ownerPublicKey: text("owner_public_key").notNull(),
  ownerTokenHash: text("owner_token_hash").notNull(),
  beneficiaryAddress: text("beneficiary_address").notNull(),
  beneficiaryScript: text("beneficiary_script").notNull(),
  beneficiariesJson: text("beneficiaries_json"),
  heartbeatPeriod: integer("heartbeat_period").notNull(),
  requestedAmount: integer("requested_amount").notNull(),

  source: text("source").notNull(),
  programHex: text("program_hex").notNull(),
  fundingTxId: text("funding_tx_id"),
  covenantId: text("covenant_id"),
  contractAddress: text("contract_address"),
  currentTxId: text("current_tx_id"),
  currentOutputIndex: integer("current_output_index"),
  currentAmount: integer("current_amount"),
  lastHeartbeatAt: integer("last_heartbeat_at"),
  nextHeartbeatAt: integer("next_heartbeat_at"),
  outcomeTxId: text("outcome_tx_id"),

  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("inheritance_vaults_owner_address_idx").on(table.ownerAddress),
  index("inheritance_vaults_status_updated_idx").on(table.status, table.updatedAt),
]);
