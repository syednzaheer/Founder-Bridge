ALTER TABLE `ideas` MODIFY COLUMN `title` varchar(500) NOT NULL;--> statement-breakpoint
ALTER TABLE `ideas` ADD `theme` varchar(120) NOT NULL;--> statement-breakpoint
ALTER TABLE `registrations` ADD `submissionHash` varchar(64);--> statement-breakpoint
ALTER TABLE `registrations` ADD CONSTRAINT `registration_submission_hash_unique` UNIQUE(`submissionHash`);