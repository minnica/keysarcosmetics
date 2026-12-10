import { prisma } from "../prisma/client";
import { refreshSchedulerAppointmentReminders } from "./scheduler-engagement";
import { scheduleRuleMessages } from "./scheduler-notification-rules";
import { propagateSchedulerAppointmentStatusToPos } from "./scheduler-pos-events";

const reason =
  "Confirmación enviada sin respuesta; la cita terminó sin asistencia.";
export async function expireUnansweredAppointments(now = new Date()) {
  const candidates = await prisma.schedulerAppointment.findMany({
    where: {
      status: "WAITING",
      endsAt: { lte: now },
      stateHistory: {
        some: {
          toStatus: "WAITING",
          fromStatus: { in: ["PENDING", "RESERVED", "CONFIRMED"] },
        },
      },
      OR: [
        { visit: null },
        {
          visit: {
            attendees: {
              none: { attendance: { in: ["ARRIVED", "ATTENDED"] } },
            },
          },
        },
      ],
    },
    include: {
      stateHistory: {
        where: { toStatus: "WAITING" },
        orderBy: { version: "desc" },
        take: 1,
      },
      branchProfile: { select: { branchId: true } },
    },
    orderBy: { endsAt: "asc" },
    take: 250,
  });
  let expired = 0;
  for (const item of candidates) {
    if (
      !["PENDING", "RESERVED", "CONFIRMED"].includes(
        item.stateHistory[0]?.fromStatus ?? "",
      )
    )
      continue;
    const done = await prisma.$transaction(async (tx) => {
      const updated = await tx.schedulerAppointment.updateMany({
        where: {
          id: item.id,
          version: item.version,
          status: "WAITING",
          OR: [
            { visit: null },
            {
              visit: {
                attendees: {
                  none: { attendance: { in: ["ARRIVED", "ATTENDED"] } },
                },
              },
            },
          ],
        },
        data: {
          status: "CANCELED",
          cancellationReason: reason,
          updatedByUserId: null,
          version: { increment: 1 },
        },
      });
      if (!updated.count) return false;
      const version = item.version + 1;
      await tx.schedulerAppointmentStateHistory.create({
        data: {
          appointmentId: item.id,
          fromStatus: "WAITING",
          toStatus: "CANCELED",
          version,
          reason,
          creadoEn: item.endsAt,
        },
      });
      await tx.schedulerAppointmentMembershipBenefit.updateMany({
        where: {
          appointmentService: { appointmentId: item.id },
          status: "RESERVED",
        },
        data: { status: "RELEASED", releasedAt: now },
      });
      await refreshSchedulerAppointmentReminders(tx, {
        appointmentId: item.id,
        previousStartsAt: item.startsAt,
        nextStartsAt: item.startsAt,
        nextAppointmentVersion: version,
        canceled: true,
      });
      await propagateSchedulerAppointmentStatusToPos(tx, {
        schedulerAppointmentId: item.id,
        status: "CANCELED",
        version,
      });
      await scheduleRuleMessages(tx, item.id, "APPOINTMENT_CANCELED");
      await tx.auditLog.create({
        data: {
          application: "SCHEDULER",
          action: "SCHEDULER_UNANSWERED_CANCELED",
          outcome: "SUCCESS",
          branchId: item.branchProfile.branchId,
          targetType: "APPOINTMENT",
          targetId: item.id,
          metadata: { version },
        },
      });
      return true;
    });
    if (done) expired++;
  }
  return expired;
}
export function startConfirmationExpiry() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await expireUnansweredAppointments();
    } catch (error) {
      console.error(
        "[scheduler-expiry]",
        error instanceof Error ? error.name : "Error",
      );
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), 60_000);
  timer.unref();
  return timer;
}
