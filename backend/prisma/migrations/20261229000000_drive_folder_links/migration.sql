-- CreateTable
CREATE TABLE `drive_folder_links` (
    `connected_account_id` VARCHAR(191) NOT NULL,
    `drive_folder_id` VARCHAR(128) NOT NULL,
    `folder_id` VARCHAR(191) NULL,

    PRIMARY KEY (`connected_account_id`, `drive_folder_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `drive_folder_links` ADD CONSTRAINT `drive_folder_links_connected_account_id_fkey` FOREIGN KEY (`connected_account_id`) REFERENCES `connected_accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `drive_folder_links` ADD CONSTRAINT `drive_folder_links_folder_id_fkey` FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
