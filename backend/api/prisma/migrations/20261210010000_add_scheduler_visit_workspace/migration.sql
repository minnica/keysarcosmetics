-- AlterEnum
ALTER TYPE "SchedulerAppointmentOrigin" ADD VALUE 'CUSTOMER_PORTAL';

-- AlterEnum
ALTER TYPE "SchedulerMessageChannel" ADD VALUE 'IN_APP';

-- AlterTable
ALTER TABLE "SchedulerServiceProfile" ADD COLUMN     "campaignName" VARCHAR(160),
ADD COLUMN     "marketingType" VARCHAR(32) NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "schedulerCategoryId" TEXT,
ADD COLUMN     "schedulerPrice" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "SchedulerAppointment" ALTER COLUMN "createdByUserId" DROP NOT NULL,
ALTER COLUMN "updatedByUserId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SchedulerAppointmentStateHistory" ADD COLUMN     "actorCustomerId" TEXT,
ALTER COLUMN "actorUserId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SchedulerPackageProfile" ADD COLUMN     "kind" VARCHAR(16) NOT NULL DEFAULT 'PACKAGE';

-- AlterTable
ALTER TABLE "SchedulerConsentRecord" ADD COLUMN     "portalSignerName" VARCHAR(240);

-- CreateTable
CREATE TABLE "SchedulerVisit" (
    "appointmentId" UUID NOT NULL,
    "cabinResourceId" TEXT,
    "representativeId" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 1,
    "portfolioOwnerName" VARCHAR(240),
    "answers" JSONB NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerVisit_pkey" PRIMARY KEY ("appointmentId")
);

-- CreateTable
CREATE TABLE "SchedulerVisitAttendee" (
    "appointmentId" UUID NOT NULL,
    "visitorId" VARCHAR(191) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "customerId" TEXT,
    "name" VARCHAR(240) NOT NULL,
    "specialistProfileId" TEXT NOT NULL,
    "attendance" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "noShowReason" VARCHAR(500),
    "noShowAt" TIMESTAMP(3),
    "courtesy" BOOLEAN NOT NULL DEFAULT false,
    "purchaseKind" VARCHAR(16),
    "ticketId" UUID,
    "purchaseSnapshot" JSONB,

    CONSTRAINT "SchedulerVisitAttendee_pkey" PRIMARY KEY ("appointmentId","visitorId")
);

-- CreateTable
CREATE TABLE "SchedulerVisitJournal" (
    "id" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "comment" VARCHAR(4000) NOT NULL,
    "categoryId" TEXT,
    "categoryLabel" TEXT,
    "categoryVersion" INTEGER,
    "tentativeDate" VARCHAR(10),
    "actorUserId" TEXT NOT NULL,
    "agentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchedulerVisitJournal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerOperationAgent" (
    "id" TEXT NOT NULL,
    "source" VARCHAR(16) NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" VARCHAR(240) NOT NULL,
    "role" VARCHAR(160) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "allowedPurposes" TEXT[],
    "codeFingerprint" VARCHAR(64),
    "codeHash" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerOperationAgent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerCustomerSpecialist" (
    "customerId" TEXT NOT NULL,
    "specialistProfileId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerCustomerSpecialist_pkey" PRIMARY KEY ("customerId")
);

-- CreateTable
CREATE TABLE "SchedulerWorkspaceConfiguration" (
    "id" UUID NOT NULL,
    "kind" VARCHAR(48) NOT NULL,
    "scope" VARCHAR(191) NOT NULL,
    "key" VARCHAR(191) NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerWorkspaceConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerServiceCategory" (
    "id" TEXT NOT NULL,
    "commerceId" TEXT NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "normalizedName" VARCHAR(180) NOT NULL,
    "description" TEXT,
    "color" VARCHAR(10) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),

    CONSTRAINT "SchedulerServiceCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerPortalChallenge" (
    "id" UUID NOT NULL,
    "subjectHash" CHAR(64) NOT NULL,
    "clientHash" CHAR(64) NOT NULL,
    "customerId" TEXT,
    "secretHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchedulerPortalChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerPortalBooking" (
    "appointmentId" UUID NOT NULL,
    "originalPrice" DECIMAL(14,2) NOT NULL,
    "finalPrice" DECIMAL(14,2) NOT NULL,
    "rescheduleCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SchedulerPortalBooking_pkey" PRIMARY KEY ("appointmentId")
);

-- CreateTable
CREATE TABLE "SchedulerAestheticVisit" (
    "id" TEXT NOT NULL,
    "appointmentId" UUID NOT NULL,
    "customerId" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "encryptionKeyVersion" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "signedAt" TIMESTAMP(3),
    "signedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerAestheticVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerPortalSession" (
    "id" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "customerId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchedulerPortalSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SchedulerVisitAttendee_customerId_idx" ON "SchedulerVisitAttendee"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerVisitAttendee_appointmentId_sequence_key" ON "SchedulerVisitAttendee"("appointmentId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerVisitAttendee_appointmentId_customerId_key" ON "SchedulerVisitAttendee"("appointmentId", "customerId");

-- CreateIndex
CREATE INDEX "SchedulerVisitJournal_appointmentId_createdAt_idx" ON "SchedulerVisitJournal"("appointmentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerOperationAgent_codeFingerprint_key" ON "SchedulerOperationAgent"("codeFingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerOperationAgent_source_externalId_key" ON "SchedulerOperationAgent"("source", "externalId");

-- CreateIndex
CREATE INDEX "SchedulerWorkspaceConfiguration_kind_scope_idx" ON "SchedulerWorkspaceConfiguration"("kind", "scope");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerWorkspaceConfiguration_kind_scope_key_key" ON "SchedulerWorkspaceConfiguration"("kind", "scope", "key");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerServiceCategory_commerceId_normalizedName_key" ON "SchedulerServiceCategory"("commerceId", "normalizedName");

-- CreateIndex
CREATE INDEX "SchedulerPortalChallenge_subjectHash_createdAt_idx" ON "SchedulerPortalChallenge"("subjectHash", "createdAt");

-- CreateIndex
CREATE INDEX "SchedulerPortalChallenge_clientHash_createdAt_idx" ON "SchedulerPortalChallenge"("clientHash", "createdAt");

-- CreateIndex
CREATE INDEX "SchedulerAestheticVisit_customerId_idx" ON "SchedulerAestheticVisit"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerAestheticVisit_appointmentId_customerId_key" ON "SchedulerAestheticVisit"("appointmentId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerPortalSession_tokenHash_key" ON "SchedulerPortalSession"("tokenHash");

-- CreateIndex
CREATE INDEX "SchedulerPortalSession_customerId_expiresAt_idx" ON "SchedulerPortalSession"("customerId", "expiresAt");

-- AddForeignKey
ALTER TABLE "SchedulerServiceProfile" ADD CONSTRAINT "SchedulerServiceProfile_schedulerCategoryId_fkey" FOREIGN KEY ("schedulerCategoryId") REFERENCES "SchedulerServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerAppointmentStateHistory" ADD CONSTRAINT "SchedulerAppointmentStateHistory_actorCustomerId_fkey" FOREIGN KEY ("actorCustomerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisit" ADD CONSTRAINT "SchedulerVisit_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "SchedulerAppointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisit" ADD CONSTRAINT "SchedulerVisit_cabinResourceId_fkey" FOREIGN KEY ("cabinResourceId") REFERENCES "SchedulerResource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisit" ADD CONSTRAINT "SchedulerVisit_representativeId_fkey" FOREIGN KEY ("representativeId") REFERENCES "SchedulerOperationAgent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitAttendee" ADD CONSTRAINT "SchedulerVisitAttendee_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "SchedulerVisit"("appointmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitAttendee" ADD CONSTRAINT "SchedulerVisitAttendee_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitAttendee" ADD CONSTRAINT "SchedulerVisitAttendee_specialistProfileId_fkey" FOREIGN KEY ("specialistProfileId") REFERENCES "SchedulerProfessionalProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitAttendee" ADD CONSTRAINT "SchedulerVisitAttendee_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "PosTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitJournal" ADD CONSTRAINT "SchedulerVisitJournal_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "SchedulerAppointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitJournal" ADD CONSTRAINT "SchedulerVisitJournal_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitJournal" ADD CONSTRAINT "SchedulerVisitJournal_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "SchedulerOperationAgent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerCustomerSpecialist" ADD CONSTRAINT "SchedulerCustomerSpecialist_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerCustomerSpecialist" ADD CONSTRAINT "SchedulerCustomerSpecialist_specialistProfileId_fkey" FOREIGN KEY ("specialistProfileId") REFERENCES "SchedulerProfessionalProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerWorkspaceConfiguration" ADD CONSTRAINT "SchedulerWorkspaceConfiguration_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerServiceCategory" ADD CONSTRAINT "SchedulerServiceCategory_commerceId_fkey" FOREIGN KEY ("commerceId") REFERENCES "SchedulerCommerce"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerPortalBooking" ADD CONSTRAINT "SchedulerPortalBooking_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "SchedulerAppointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerAestheticVisit" ADD CONSTRAINT "SchedulerAestheticVisit_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "SchedulerAppointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerAestheticVisit" ADD CONSTRAINT "SchedulerAestheticVisit_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerPortalSession" ADD CONSTRAINT "SchedulerPortalSession_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SchedulerAppointmentStateHistory" ADD CONSTRAINT "scheduler_appointment_single_actor" CHECK (num_nonnulls("actorUserId","actorCustomerId")=1);
ALTER TABLE "SchedulerVisit" ADD CHECK ("capacity">0 AND jsonb_typeof("answers")='array');
ALTER TABLE "SchedulerVisitAttendee" ADD CHECK ("sequence">=0 AND "attendance" IN ('PENDING','ARRIVED','ATTENDED','NO_SHOW'));
ALTER TABLE "SchedulerVisitAttendee" ADD CHECK ("purchaseKind" IS NULL OR "purchaseKind" IN ('NONE','FULL','LAYAWAY'));
ALTER TABLE "SchedulerVisitAttendee" ADD CHECK ("purchaseKind" NOT IN ('FULL','LAYAWAY') OR ("ticketId" IS NOT NULL AND "attendance"='ATTENDED'));
ALTER TABLE "SchedulerPortalBooking" ADD CHECK ("finalPrice" BETWEEN 0 AND "originalPrice" AND "rescheduleCount">=0);
ALTER TABLE "SchedulerServiceProfile" ADD CHECK ("marketingType" IN ('STANDARD','PROMOTION','CAMPAIGN') AND ("schedulerPrice" IS NULL OR "schedulerPrice">=0));
CREATE FUNCTION scheduler_visit_journal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'La bitácora de la cita es inmutable';
END $$;
CREATE TRIGGER scheduler_visit_journal_immutable BEFORE UPDATE OR DELETE ON "SchedulerVisitJournal" FOR EACH ROW EXECUTE FUNCTION scheduler_visit_journal_immutable();
