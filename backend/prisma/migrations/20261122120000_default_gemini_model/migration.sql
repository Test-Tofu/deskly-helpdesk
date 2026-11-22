-- gemini-2.5-flash returns 404 "no longer available to new users" on new
-- Google AI Studio keys. gemini-3.1-flash-lite answers on the free tier.
ALTER TABLE "platform_settings" ALTER COLUMN "aiModel" SET DEFAULT 'gemini-3.1-flash-lite';
UPDATE "platform_settings" SET "aiModel" = 'gemini-3.1-flash-lite' WHERE "aiModel" = 'gemini-2.5-flash';
