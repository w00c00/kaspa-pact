CREATE INDEX `escrow_rooms_buyer_address_idx` ON `escrow_rooms` (`buyer_address`);--> statement-breakpoint
CREATE INDEX `escrow_rooms_seller_address_idx` ON `escrow_rooms` (`seller_address`);--> statement-breakpoint
CREATE INDEX `escrow_rooms_status_updated_idx` ON `escrow_rooms` (`status`,`updated_at`);