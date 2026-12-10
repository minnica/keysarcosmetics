-- Los clientes se autentican ante la API. El backend usa su conexión de servidor.
ALTER TABLE "SchedulerVisit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerVisitAttendee" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerVisitJournal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerOperationAgent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerCustomerSpecialist" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerWorkspaceConfiguration" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerServiceCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerPortalChallenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerPortalBooking" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerAestheticVisit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerPortalSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerStaffAccess" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerAestheticPhoto" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchedulerVisitPayment" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=browser_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE "SchedulerVisit", "SchedulerVisitAttendee", "SchedulerVisitJournal", "SchedulerOperationAgent", "SchedulerCustomerSpecialist", "SchedulerWorkspaceConfiguration", "SchedulerServiceCategory", "SchedulerPortalChallenge", "SchedulerPortalBooking", "SchedulerAestheticVisit", "SchedulerPortalSession", "SchedulerStaffAccess", "SchedulerAestheticPhoto", "SchedulerVisitPayment" FROM %I', browser_role);
    END IF;
  END LOOP;
END $$;
