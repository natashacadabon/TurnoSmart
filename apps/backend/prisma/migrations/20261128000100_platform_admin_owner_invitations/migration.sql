ALTER TABLE "businesses"
  ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "profiles"
  ALTER COLUMN "business_id" DROP NOT NULL,
  ALTER COLUMN "role" DROP DEFAULT,
  ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

ALTER TYPE "ProfileRole" RENAME TO "ProfileRole_old";
CREATE TYPE "ProfileRole" AS ENUM ('OWNER', 'ADMIN');

ALTER TABLE "profiles"
  ALTER COLUMN "role" TYPE "ProfileRole"
  USING (
    CASE WHEN "role"::text = 'ADMIN'
      THEN 'ADMIN'::"ProfileRole"
      ELSE 'OWNER'::"ProfileRole"
    END
  );

ALTER TABLE "profiles"
  ALTER COLUMN "role" SET DEFAULT 'OWNER'::"ProfileRole";

DROP TYPE "ProfileRole_old";

UPDATE "profiles"
SET "business_id" = NULL
WHERE "role" = 'ADMIN'::"ProfileRole";

ALTER TABLE "profiles"
  ADD CONSTRAINT "profiles_role_business_consistency"
  CHECK (
    ("role" = 'ADMIN'::"ProfileRole" AND "business_id" IS NULL)
    OR ("role" = 'OWNER'::"ProfileRole" AND "business_id" IS NOT NULL)
  );

CREATE TYPE "OwnerInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');

CREATE TABLE "owner_invitations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "business_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "status" "OwnerInvitationStatus" NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "accepted_at" TIMESTAMPTZ(3),
  "revoked_at" TIMESTAMPTZ(3),
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "owner_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "owner_invitations_business_id_fkey"
    FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "owner_invitations_token_hash_key"
  ON "owner_invitations"("token_hash");
CREATE INDEX "owner_invitations_business_id_status_idx"
  ON "owner_invitations"("business_id", "status");
CREATE INDEX "owner_invitations_email_status_idx"
  ON "owner_invitations"("email", "status");
