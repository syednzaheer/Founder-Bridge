ALTER TABLE `registrations` MODIFY COLUMN `registrationStatus` enum('draft','submitted','pending_payment','confirmed','rejected','cancelled','expired') NOT NULL DEFAULT 'pending_payment';--> statement-breakpoint
ALTER TABLE `registrations` ADD `normalizedTeamName` varchar(160);--> statement-breakpoint
ALTER TABLE `registrations` ADD `firebaseUid` varchar(128);--> statement-breakpoint
ALTER TABLE `registrations` ADD `activeDraftUid` varchar(128);--> statement-breakpoint
ALTER TABLE `registrations` ADD `reservationExpiresAt` timestamp;--> statement-breakpoint
UPDATE `registrations` r JOIN (SELECT LOWER(REGEXP_REPLACE(TRIM(`teamName`), '[[:space:]]+', ' ')) AS n, MIN(`id`) AS keep_id FROM `registrations` WHERE `registrationType` = 'team' AND `teamName` IS NOT NULL AND TRIM(`teamName`) <> '' GROUP BY n HAVING COUNT(*) = 1) u ON u.keep_id = r.`id` SET r.`normalizedTeamName` = u.n;--> statement-breakpoint
ALTER TABLE `registrations` ADD CONSTRAINT `registration_normalized_team_name_unique` UNIQUE(`normalizedTeamName`);--> statement-breakpoint
ALTER TABLE `registrations` ADD CONSTRAINT `registration_active_draft_uid_unique` UNIQUE(`activeDraftUid`);--> statement-breakpoint
CREATE INDEX `registration_firebase_uid_idx` ON `registrations` (`firebaseUid`);