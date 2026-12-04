CREATE TABLE `auditLogs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int,
	`action` varchar(120) NOT NULL,
	`entity` varchar(120) NOT NULL,
	`entityId` varchar(120) NOT NULL,
	`previousState` text,
	`newState` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `auditLogs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ideas` (
	`id` int AUTO_INCREMENT NOT NULL,
	`registrationId` varchar(24) NOT NULL,
	`title` varchar(200) NOT NULL,
	`description` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ideas_id` PRIMARY KEY(`id`),
	CONSTRAINT `ideas_registrationId_unique` UNIQUE(`registrationId`)
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`participantId` int NOT NULL,
	`registrationId` varchar(24) NOT NULL,
	`channel` enum('email','whatsapp') NOT NULL,
	`notificationStatus` enum('queued','sent','delivered','failed') NOT NULL DEFAULT 'queued',
	`providerReference` varchar(200),
	`attemptCount` int NOT NULL DEFAULT 0,
	`failureReason` text,
	`attemptedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `participants` (
	`id` int AUTO_INCREMENT NOT NULL,
	`registrationId` varchar(24) NOT NULL,
	`fullName` varchar(160) NOT NULL,
	`phone` varchar(20) NOT NULL,
	`email` varchar(320) NOT NULL,
	`emergencyContact` varchar(20) NOT NULL,
	`isTeamLeader` boolean NOT NULL DEFAULT false,
	`whatsappConsent` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `participants_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`registrationId` varchar(24) NOT NULL,
	`amount` decimal(10,2) NOT NULL DEFAULT '150.00',
	`currency` varchar(3) NOT NULL DEFAULT 'INR',
	`gatewayOrderId` varchar(160),
	`gatewayPaymentId` varchar(160),
	`transactionReference` varchar(160),
	`paymentStatus` enum('pending','processing','verified','failed','rejected','refund_pending','refunded') NOT NULL DEFAULT 'pending',
	`evidenceKey` varchar(500),
	`verificationTimestamp` timestamp,
	`verifyingUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `payments_registrationId_unique` UNIQUE(`registrationId`)
);
--> statement-breakpoint
CREATE TABLE `registrations` (
	`id` varchar(24) NOT NULL,
	`registrationType` enum('individual','team') NOT NULL,
	`teamName` varchar(160),
	`teamSize` int NOT NULL,
	`registrationStatus` enum('submitted','pending_payment','confirmed','rejected','cancelled') NOT NULL DEFAULT 'pending_payment',
	`submittedAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `registrations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('user','admin','technical','pmo','finance') NOT NULL DEFAULT 'user';--> statement-breakpoint
CREATE INDEX `participant_registration_idx` ON `participants` (`registrationId`);--> statement-breakpoint
CREATE INDEX `participant_email_idx` ON `participants` (`email`);--> statement-breakpoint
CREATE INDEX `team_name_idx` ON `registrations` (`teamName`);--> statement-breakpoint
CREATE INDEX `registration_status_idx` ON `registrations` (`registrationStatus`);