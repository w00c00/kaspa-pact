CREATE TABLE `inheritance_vaults` (
	`id` text PRIMARY KEY NOT NULL,
	`network` text DEFAULT 'testnet-10' NOT NULL,
	`status` text DEFAULT 'awaiting_funding' NOT NULL,
	`owner_address` text NOT NULL,
	`owner_public_key` text NOT NULL,
	`owner_token_hash` text NOT NULL,
	`beneficiary_address` text NOT NULL,
	`beneficiary_script` text NOT NULL,
	`heartbeat_period` integer NOT NULL,
	`requested_amount` integer NOT NULL,
	`source` text NOT NULL,
	`program_hex` text NOT NULL,
	`funding_tx_id` text,
	`covenant_id` text,
	`contract_address` text,
	`current_tx_id` text,
	`current_output_index` integer,
	`current_amount` integer,
	`last_heartbeat_at` integer,
	`next_heartbeat_at` integer,
	`outcome_tx_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `inheritance_vaults_owner_address_idx` ON `inheritance_vaults` (`owner_address`);--> statement-breakpoint
CREATE INDEX `inheritance_vaults_status_updated_idx` ON `inheritance_vaults` (`status`,`updated_at`);