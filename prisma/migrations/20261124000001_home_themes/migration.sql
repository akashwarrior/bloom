ALTER TABLE "UserPreferences" ALTER COLUMN "homeTheme" DROP DEFAULT;
CREATE TYPE "HomeTheme_new" AS ENUM ('Meadow', 'Coast', 'Rail', 'Sky', 'Dock');
ALTER TABLE "UserPreferences" ALTER COLUMN "homeTheme" TYPE "HomeTheme_new" USING ("homeTheme"::text::"HomeTheme_new");
ALTER TYPE "HomeTheme" RENAME TO "HomeTheme_old";
ALTER TYPE "HomeTheme_new" RENAME TO "HomeTheme";
DROP TYPE "HomeTheme_old";
ALTER TABLE "UserPreferences" ALTER COLUMN "homeTheme" SET DEFAULT 'Meadow';
