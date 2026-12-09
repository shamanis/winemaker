-- Тип напитка у партии и штамма, цели партии, снимок характеристик
-- штамма в записи дрожжей (design add-yeast-reference-and-guidance D2, D3, D7).
-- Свободный текст «Стиль» удаляется вместе с данными (решение пользователя);
-- откат — только восстановлением резервной копии, которую приложение
-- создаёт перед миграцией. Существующим записям ставится «вино красное».
ALTER TABLE `yeast_strains` ADD `beverage_type` text NOT NULL DEFAULT 'wine-red';
--> statement-breakpoint
ALTER TABLE `yeast_strains` ADD `is_builtin` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `batches` ADD `beverage_type` text NOT NULL DEFAULT 'wine-red';
--> statement-breakpoint
ALTER TABLE `batches` ADD `target_abv_pct` real;
--> statement-breakpoint
ALTER TABLE `batches` ADD `sweetness_profile` text;
--> statement-breakpoint
ALTER TABLE `batches` DROP COLUMN `style`;
--> statement-breakpoint
ALTER TABLE `batch_yeast` ADD `strain_type` text;
--> statement-breakpoint
ALTER TABLE `batch_yeast` ADD `temp_min_c` real;
--> statement-breakpoint
ALTER TABLE `batch_yeast` ADD `temp_max_c` real;
--> statement-breakpoint
ALTER TABLE `batch_yeast` ADD `alcohol_tolerance_pct` real;
--> statement-breakpoint
-- Снимок характеристик штамма: там, где штамм ещё есть в справочнике
UPDATE `batch_yeast`
SET `strain_type` = s.`beverage_type`,
    `temp_min_c` = s.`temp_min_c`,
    `temp_max_c` = s.`temp_max_c`,
    `alcohol_tolerance_pct` = s.`alcohol_tolerance_pct`
FROM `yeast_strains` s
WHERE `batch_yeast`.`strain_id` = s.`id`;
