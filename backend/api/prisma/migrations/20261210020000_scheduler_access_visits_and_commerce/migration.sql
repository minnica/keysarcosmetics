-- AlterTable
ALTER TABLE "Position" ADD COLUMN     "agendaDescription" TEXT,
ADD COLUMN     "agendaManaged" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "agendaVersion" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "SchedulerBranchProfile" ADD COLUMN     "standalone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SchedulerPackageProfile" ADD COLUMN     "displayName" VARCHAR(160),
ADD COLUMN     "schedulerPrice" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "SchedulerVisitAttendee" ADD COLUMN     "depositRecorded" DECIMAL(14,2),
ADD COLUMN     "saleRecorded" DECIMAL(14,2),
ADD COLUMN     "standaloneSale" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SchedulerStaffAccess" (
    "userId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "branchIds" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false,
    "passwordHash" TEXT,
    "loginHash" TEXT,
    "loginExpiresAt" TIMESTAMP(3),
    "resetHash" TEXT,
    "resetExpiresAt" TIMESTAMP(3),
    "passwordResetSentAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerStaffAccess_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "SchedulerAestheticPhoto" (
    "id" UUID NOT NULL,
    "recordId" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "encryptionKeyVersion" TEXT NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchedulerAestheticPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerVisitPayment" (
    "id" UUID NOT NULL,
    "sourceAppointmentId" UUID NOT NULL,
    "visitAppointmentId" UUID NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "posPaymentOperationId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchedulerVisitPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerStaffAccess_email_key" ON "SchedulerStaffAccess"("email");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerStaffAccess_loginHash_key" ON "SchedulerStaffAccess"("loginHash");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerStaffAccess_resetHash_key" ON "SchedulerStaffAccess"("resetHash");

-- CreateIndex
CREATE INDEX "SchedulerAestheticPhoto_recordId_idx" ON "SchedulerAestheticPhoto"("recordId");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerVisitPayment_posPaymentOperationId_key" ON "SchedulerVisitPayment"("posPaymentOperationId");

-- CreateIndex
CREATE INDEX "SchedulerVisitPayment_sourceAppointmentId_customerId_idx" ON "SchedulerVisitPayment"("sourceAppointmentId", "customerId");

-- AddForeignKey
ALTER TABLE "SchedulerStaffAccess" ADD CONSTRAINT "SchedulerStaffAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerStaffAccess" ADD CONSTRAINT "SchedulerStaffAccess_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "Position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerAestheticPhoto" ADD CONSTRAINT "SchedulerAestheticPhoto_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "SchedulerAestheticVisit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitPayment" ADD CONSTRAINT "SchedulerVisitPayment_sourceAppointmentId_fkey" FOREIGN KEY ("sourceAppointmentId") REFERENCES "SchedulerVisit"("appointmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerVisitPayment" ADD CONSTRAINT "SchedulerVisitPayment_visitAppointmentId_fkey" FOREIGN KEY ("visitAppointmentId") REFERENCES "SchedulerVisit"("appointmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SchedulerVisitAttendee" DROP CONSTRAINT "SchedulerVisitAttendee_check1";
ALTER TABLE "SchedulerVisitAttendee" ADD CONSTRAINT scheduler_visit_purchase_source CHECK (
  "purchaseKind" IS NULL OR "purchaseKind"='NONE' OR
  ("attendance"='ATTENDED' AND (
    ("ticketId" IS NOT NULL AND NOT "standaloneSale") OR
    ("standaloneSale" AND "ticketId" IS NULL AND "saleRecorded">0 AND "depositRecorded" IS NOT NULL AND "depositRecorded" BETWEEN 0 AND "saleRecorded")
  ))
);
ALTER TABLE "SchedulerVisitPayment" ADD CHECK (amount>0 AND kind IN ('PAYMENT','SETTLEMENT'));
ALTER TABLE "SchedulerVisitPayment" ADD FOREIGN KEY ("customerId") REFERENCES "Customer"(id) ON DELETE RESTRICT;
CREATE TRIGGER scheduler_visit_payment_immutable BEFORE UPDATE OR DELETE ON "SchedulerVisitPayment" FOR EACH ROW EXECUTE FUNCTION scheduler_visit_journal_immutable();
CREATE FUNCTION scheduler_signed_visit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD."signedAt" IS NOT NULL THEN RAISE EXCEPTION 'Un expediente firmado es inmutable'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER scheduler_signed_visit_immutable BEFORE UPDATE OR DELETE ON "SchedulerAestheticVisit" FOR EACH ROW EXECUTE FUNCTION scheduler_signed_visit_immutable();
