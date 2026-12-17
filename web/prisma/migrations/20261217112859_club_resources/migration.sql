-- CreateTable
CREATE TABLE "club_resources" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "path" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "club_resources_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "club_resources_org_id_idx" ON "club_resources"("org_id");

-- AddForeignKey
ALTER TABLE "club_resources" ADD CONSTRAINT "club_resources_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
