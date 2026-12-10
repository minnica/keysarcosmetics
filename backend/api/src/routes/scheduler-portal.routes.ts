import { layawayBalances } from "../services/scheduler-workspace-layaways";
import { scheduleRuleMessages } from "../services/scheduler-notification-rules";
import { Router, type Request, type Router as ExpressRouter } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type {
  DesignSmartPricingStrategy,
  SchedulerCustomerPortalAppointmentDto,
  SchedulerCustomerPortalOverviewDto,
} from "@cosmetics/types";
import { prisma } from "../prisma/client";
import {
  requestPortalCode,
  verifyPortalCode,
  portalCustomer,
} from "../services/scheduler-portal-access";
import {
  assertScheduleAvailable,
  lockSchedule,
  materializeServices,
  replaceAppointmentServices,
  resolveBranchProfile,
  schedulerAvailability,
} from "./scheduler-appointments.routes";
import {
  SchedulerAppointmentError,
  assertSchedulerStatusTransition,
  schedulerLocalDateKey,
  schedulerLocalMinute,
  schedulerWeekday,
} from "../services/scheduler-appointments";
import {
  refreshSchedulerAppointmentReminders,
  schedulerSha256,
} from "../services/scheduler-engagement";
import { propagateSchedulerAppointmentStatusToPos } from "../services/scheduler-pos-events";
import {
  insist,
  id,
  day,
  sendWorkspaceError,
  type Tx,
} from "../services/scheduler-workspace";
const router: ExpressRouter = Router();
const policy = {
  minimumBookingLeadMinutes: 120,
  bookingHorizonDays: 90,
  cancellationWindowHours: 12,
  rescheduleWindowHours: 6,
  maximumReschedules: 2,
};
const apptInclude = {
  branchProfile: { include: { branch: { select: { nombre: true } } } },
  portalBooking: true,
  services: {
    orderBy: { sequence: "asc" },
    include: {
      serviceProfile: { include: { catalogItem: true } },
      participants: { orderBy: { role: "asc" } },
      resources: true,
      membershipBenefit: true,
    },
  },
  visit: { include: { attendees: true } },
} satisfies Prisma.SchedulerAppointmentInclude;
type Appt = Prisma.SchedulerAppointmentGetPayload<{
  include: typeof apptInclude;
}>;
function appointment(a: Appt): SchedulerCustomerPortalAppointmentDto {
  const service = a.services[0]!;
  const price = Number(
    a.portalBooking?.originalPrice ??
      service.serviceProfile.schedulerPrice ??
      service.serviceProfile.catalogItem.listPrice,
  );
  const final = Number(a.portalBooking?.finalPrice ?? price);
  const lead = (a.startsAt.getTime() - Date.now()) / 3600000;
  const editable = ["PENDING", "RESERVED", "CONFIRMED"].includes(a.status);
  const count = a.portalBooking?.rescheduleCount ?? 0;
  return {
    id: a.id,
    branchId: a.branchProfile.branchId,
    branchName: a.branchProfile.branch.nombre,
    serviceProfileId: service.serviceProfileId,
    serviceName: service.serviceNameSnapshot,
    professionalName: service.participants[0]?.professionalNameSnapshot ?? null,
    startsAt: a.startsAt.toISOString(),
    endsAt: a.endsAt.toISOString(),
    status: a.status,
    originalPrice: price,
    finalPrice: final,
    smartPricingApplied: final < price,
    rescheduleCount: count,
    canConfirm: ["PENDING", "RESERVED"].includes(a.status) && lead > 0,
    canCancel: editable && lead >= policy.cancellationWindowHours,
    canReschedule:
      editable &&
      lead >= policy.rescheduleWindowHours &&
      count < policy.maximumReschedules &&
      a.services.length === 1 &&
      !a.visit?.attendees.some((v) => v.attendance !== "PENDING" || v.ticketId),
  };
}
function route(
  method: "get" | "post" | "put",
  path: string,
  fn: (r: Request) => Promise<unknown>,
) {
  router[method](path, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      res.json({ success: true, data: await fn(req), message: "OK" });
    } catch (e) {
      if (e instanceof SchedulerAppointmentError)
        res.status(e.status).json({ success: false, message: e.message });
      else sendWorkspaceError(res, e);
    }
  });
}
route("post", "/access", (r) =>
  requestPortalCode(
    r,
    z.string().trim().min(5).max(320).parse(r.body.identifier),
  ),
);
route("post", "/access/:id/verify", (r) =>
  verifyPortalCode(
    z.string().uuid().parse(r.params["id"]),
    z
      .string()
      .regex(/^\d{6}$/)
      .parse(r.body.code),
  ),
);
const onlineBranches = {
  active: true,
  bookingEnabled: true,
  commerce: { active: true },
  OR: [{ branch: { activa: true } }, { standalone: true }],
} satisfies Prisma.SchedulerBranchProfileWhereInput;
route("get", "/overview", async (r) => {
  const c = await portalCustomer(r);
  const [
    appointments,
    services,
    branches,
    memberships,
    balances,
    docs,
    localBalances,
  ] = await Promise.all([
    prisma.schedulerAppointment.findMany({
      where: { customerId: c.id },
      include: apptInclude,
      orderBy: { startsAt: "desc" },
    }),
    prisma.schedulerServiceProfile.findMany({
      where: {
        active: true,
        acceptsOnline: true,
        catalogItem: { active: true },
        branchAssignments: {
          some: { active: true, branchProfile: onlineBranches },
        },
      },
      include: { catalogItem: true },
      orderBy: { catalogItem: { name: "asc" } },
    }),
    prisma.schedulerBranchProfile.findMany({
      where: onlineBranches,
      include: { branch: true },
      orderBy: { branch: { nombre: "asc" } },
    }),
    prisma.posClientMembership.findMany({
      where: { customerId: c.id, status: { in: ["ACTIVE", "EXHAUSTED"] } },
    }),
    prisma.posTicket.findMany({
      where: { customerId: c.id, status: "LAYAWAY", pendingAmount: { gt: 0 } },
      orderBy: { creadoEn: "desc" },
    }),
    prisma.schedulerConsentRecord.findMany({
      where: { customerId: c.id, status: { in: ["PENDING", "SIGNED"] } },
      include: { templateVersion: { include: { template: true } } },
      orderBy: { actualizadoEn: "desc" },
    }),
    layawayBalances(prisma, [c.id], { branchProfile: { standalone: true } }),
  ]);
  const list = appointments
    .filter((a) => a.services.length > 0)
    .map(appointment);
  const upcoming = (a: SchedulerCustomerPortalAppointmentDto) =>
    new Date(a.endsAt) >= new Date() &&
    !["CANCELED", "ATTENDED", "NO_SHOW"].includes(a.status);
  return {
    customer: {
      id: c.id,
      displayName: c.displayName,
      contactHint: c.email
        ? c.email.replace(/^(.).*(@.*)$/, "$1•••$2")
        : "•••" + (c.phone ?? "").slice(-4),
    },
    policy,
    upcomingAppointments: list.filter(upcoming).reverse(),
    appointmentHistory: list.filter((a) => !upcoming(a)),
    memberships: memberships.map((m) => ({
      id: m.id,
      name: m.membershipNameSnapshot,
      usedSessions: m.usedSessions,
      totalSessions: m.totalSessions,
      expiresAt: null,
      status: m.status === "ACTIVE" ? "ACTIVE" : "EXHAUSTED",
    })),
    balances: [
      ...localBalances
        .filter((l) => l.settlementStatus === "OPEN")
        .map((l) => ({
          id: l.sourceAppointmentId,
          description: "Apartado · " + l.branchName,
          saleAmount: l.saleAmount,
          receivedAmount: l.paidAmount,
          balanceAmount: l.balanceAmount,
          status: "OPEN" as const,
        })),
      ...balances.map((t) => ({
        id: t.id,
        description: "Ticket " + t.folio,
        saleAmount: Number(t.total),
        receivedAmount: Number(t.amountPaid),
        balanceAmount: Number(t.pendingAmount),
        status: "OPEN" as const,
      })),
    ],
    documents: docs.map((d) => ({
      id: d.id,
      name: d.templateVersion.template.name,
      kind: "CONSENT",
      version: d.templateVersion.version,
      status: d.status === "SIGNED" ? "SIGNED" : "PENDING_SIGNATURE",
      signedAt: d.signedAt?.toISOString() ?? null,
      signerDisplayName: d.portalSignerName,
      updatedAt: d.actualizadoEn.toISOString(),
    })),
    services: services.map((s) => ({
      id: s.id,
      name: s.catalogItem.name,
      durationMinutes: s.durationMinutes,
      price: Number(s.schedulerPrice ?? s.catalogItem.listPrice),
    })),
    branches: branches.map((b) => ({
      id: b.branchId,
      name: b.branch.nombre,
      address: "",
    })),
  } satisfies SchedulerCustomerPortalOverviewDto;
});
function bookable(date: Date) {
  return (
    date.getTime() >= Date.now() + policy.minimumBookingLeadMinutes * 60000 &&
    date.getTime() <= Date.now() + policy.bookingHorizonDays * 86400000
  );
}
function quote(
  base: number,
  strategies: DesignSmartPricingStrategy[],
  serviceId: string,
  professionalId: string,
  start: Date,
  timezone: string,
) {
  const date = schedulerLocalDateKey(start, timezone),
    minute = schedulerLocalMinute(start, timezone);
  let discount = 0;
  for (const s of strategies) {
    if (
      !s.active ||
      (s.validFrom && date < s.validFrom.slice(0, 10)) ||
      (s.validTo && date > s.validTo.slice(0, 10)) ||
      (s.serviceProfileIds.length &&
        !s.serviceProfileIds.includes(serviceId)) ||
      (s.professionalProfileIds.length &&
        !s.professionalProfileIds.includes(professionalId))
    )
      continue;
    for (const window of s.windows)
      if (
        schedulerWeekday(date) === window.weekday &&
        minute >= window.startMinute &&
        minute < window.endMinute
      )
        discount = Math.max(
          discount,
          window.discountType === "PERCENTAGE"
            ? (base * window.maximumDiscount) / 100
            : window.maximumDiscount,
        );
  }
  const finalPrice = Math.max(0, Math.round((base - discount) * 100) / 100);
  return {
    originalPrice: base,
    finalPrice,
    smartPricingApplied: finalPrice < base,
  };
}
const strategies = async (tx: Tx, branchId: string) =>
  (
    await tx.schedulerWorkspaceConfiguration.findMany({
      where: { scope: branchId, kind: "SMART_PRICING" },
    })
  ).map((r) => r.value as unknown as DesignSmartPricingStrategy);
route("get", "/availability", async (r) => {
  await portalCustomer(r);
  const filters = z
    .object({ branchId: id, serviceProfileId: id, date: day })
    .parse(r.query);
  insist(
    Math.abs(Date.now() - Date.parse(filters.date + "T12:00:00Z")) <
      (policy.bookingHorizonDays + 2) * 86400_000,
    400,
    "Fecha fuera del periodo de reserva.",
  );
  const available = await schedulerAvailability(filters, null, true);
  const service = await prisma.schedulerServiceProfile.findFirstOrThrow({
    where: { id: filters.serviceProfileId },
    include: { catalogItem: true },
  });
  const configs = await strategies(prisma, filters.branchId);
  return available.slots
    .filter((s) => bookable(new Date(s.startsAt)))
    .map((s) => ({
      ...s,
      ...quote(
        Number(service.schedulerPrice ?? service.catalogItem.listPrice),
        configs,
        service.id,
        s.professionalProfileId,
        new Date(s.startsAt),
        available.timezone,
      ),
    }));
});
const booking = z.object({
  branchId: id,
  serviceProfileId: id,
  professionalProfileId: id,
  startsAt: z.string().datetime({ offset: true }),
  repeatAppointmentId: z.string().uuid().nullable().optional(),
});
async function reserve(
  tx: Tx,
  customerId: string,
  input: z.infer<typeof booking>,
  previous?: Appt,
) {
  const at = new Date(input.startsAt);
  insist(bookable(at), 409, "El horario quedó fuera del periodo de reserva.");
  if (input.repeatAppointmentId)
    insist(
      await tx.schedulerAppointment.findFirst({
        where: { id: input.repeatAppointmentId, customerId },
      }),
      404,
      "No se encontró la cita anterior.",
    );
  const branch = await resolveBranchProfile(tx, input.branchId, at);
  const svc = await tx.schedulerServiceProfile.findFirst({
    where: {
      id: input.serviceProfileId,
      active: true,
      acceptsOnline: true,
      professionalAssignments: {
        some: {
          active: true,
          branchProfileId: branch.id,
          professionalProfileId: input.professionalProfileId,
          professionalProfile: { active: true, acceptsOnline: true },
        },
      },
    },
    include: { catalogItem: true },
  });
  insist(svc, 409, "El servicio o la especialista ya no admite reservas.");
  const visit = previous?.visit;
  const professionals = [
    input.professionalProfileId,
    ...(visit?.attendees.slice(1).map((v) => v.specialistProfileId) ?? []),
  ];
  const services = await materializeServices({
    tx,
    branchProfileId: branch.id,
    appointmentStartsAt: at,
    services: [
      {
        serviceProfileId: svc.id,
        professionalProfileIds: professionals,
        membershipId: previous?.services[0]?.membershipBenefit?.membershipId,
      },
    ],
    selfProfessionalEmployeeId: null,
    ...(visit?.cabinResourceId
      ? { cabin: { id: visit.cabinResourceId, specialists: professionals } }
      : {}),
  });
  await lockSchedule(tx, branch.id, services);
  await assertScheduleAvailable({
    tx,
    branchProfileId: branch.id,
    timezone: branch.timezone,
    services,
    excludeAppointmentId: previous?.id,
    allowOverride: false,
  });
  const price = quote(
    Number(svc.schedulerPrice ?? svc.catalogItem.listPrice),
    await strategies(tx, input.branchId),
    svc.id,
    input.professionalProfileId,
    at,
    branch.timezone,
  );
  const fields = {
    startsAt: at,
    endsAt: services[0]!.endsAt,
    timezone: branch.timezone,
  };
  const row = previous
    ? await tx.schedulerAppointment.update({
        where: { id: previous.id, version: previous.version },
        data: { ...fields, version: { increment: 1 }, updatedByUserId: null },
      })
    : await tx.schedulerAppointment.create({
        data: {
          ...fields,
          branchProfileId: branch.id,
          customerId,
          origin: "CUSTOMER_PORTAL",
          status: "RESERVED",
        },
      });
  await replaceAppointmentServices(tx, row.id, services);
  if (visit?.attendees[0])
    await tx.schedulerVisitAttendee.update({
      where: {
        appointmentId_visitorId: {
          appointmentId: row.id,
          visitorId: visit.attendees[0].visitorId,
        },
      },
      data: { specialistProfileId: input.professionalProfileId },
    });
  await tx.schedulerPortalBooking.upsert({
    where: { appointmentId: row.id },
    create: {
      appointmentId: row.id,
      ...{ originalPrice: price.originalPrice, finalPrice: price.finalPrice },
      rescheduleCount: previous ? 1 : 0,
    },
    update: {
      rescheduleCount: { increment: 1 },
      originalPrice: price.originalPrice,
      finalPrice: price.finalPrice,
    },
  });
  await tx.schedulerAppointmentStateHistory.create({
    data: {
      appointmentId: row.id,
      actorCustomerId: customerId,
      fromStatus: previous?.status,
      toStatus: row.status,
      version: row.version,
      reason: previous ? "Reprogramada desde el portal" : null,
    },
  });
  if (previous)
    await refreshSchedulerAppointmentReminders(tx, {
      appointmentId: row.id,
      previousStartsAt: previous.startsAt,
      nextStartsAt: at,
      nextAppointmentVersion: row.version,
      canceled: false,
    });
  await scheduleRuleMessages(
    tx,
    row.id,
    previous ? "APPOINTMENT_UPDATED" : "APPOINTMENT_CREATED",
  );
  return appointment(
    await tx.schedulerAppointment.findUniqueOrThrow({
      where: { id: row.id },
      include: apptInclude,
    }),
  );
}
route("post", "/appointments", async (r) => {
  const c = await portalCustomer(r);
  const input = booking.parse(r.body);
  return prisma.$transaction((tx) => reserve(tx, c.id, input), {
    isolationLevel: "Serializable",
  });
});
route("put", "/appointments/:id", async (r) => {
  const c = await portalCustomer(r);
  const aid = z.string().uuid().parse(r.params["id"]);
  const input = z
    .discriminatedUnion("action", [
      z.object({ action: z.literal("CONFIRM") }),
      z.object({ action: z.literal("CANCEL") }),
      z.object({
        action: z.literal("RESCHEDULE"),
        startsAt: z.string().datetime({ offset: true }),
        professionalProfileId: id,
      }),
    ])
    .parse(r.body);
  return prisma.$transaction(
    async (tx) => {
      const row = await tx.schedulerAppointment.findFirst({
        where: { id: aid, customerId: c.id },
        include: apptInclude,
      });
      insist(row?.services.length, 404, "Cita no disponible.");
      const dto = appointment(row);
      if (input.action === "RESCHEDULE") {
        insist(dto.canReschedule, 409, "La cita ya no admite cambios.");
        return reserve(
          tx,
          c.id,
          {
            ...input,
            branchId: dto.branchId,
            serviceProfileId: dto.serviceProfileId,
          },
          row,
        );
      }
      const cancel = input.action === "CANCEL";
      const status = cancel ? "CANCELED" : "CONFIRMED";
      insist(
        cancel ? dto.canCancel : dto.canConfirm,
        409,
        "La cita ya no admite esta acción.",
      );
      assertSchedulerStatusTransition(row.status, status);
      const updated = await tx.schedulerAppointment.update({
        where: { id: row.id, version: row.version },
        data: {
          status,
          version: { increment: 1 },
          cancellationReason: cancel ? "Cancelada desde el portal" : null,
          updatedByUserId: null,
        },
        include: apptInclude,
      });
      await tx.schedulerAppointmentStateHistory.create({
        data: {
          appointmentId: row.id,
          actorCustomerId: c.id,
          fromStatus: row.status,
          toStatus: status,
          version: updated.version,
        },
      });
      if (cancel)
        await tx.schedulerAppointmentMembershipBenefit.updateMany({
          where: {
            appointmentService: { appointmentId: row.id },
            status: "RESERVED",
          },
          data: { status: "RELEASED", releasedAt: new Date() },
        });
      await scheduleRuleMessages(
        tx,
        row.id,
        cancel ? "APPOINTMENT_CANCELED" : "APPOINTMENT_UPDATED",
      );
      await refreshSchedulerAppointmentReminders(tx, {
        appointmentId: row.id,
        previousStartsAt: row.startsAt,
        nextStartsAt: row.startsAt,
        nextAppointmentVersion: updated.version,
        canceled: cancel,
      });
      await propagateSchedulerAppointmentStatusToPos(tx, {
        schedulerAppointmentId: row.id,
        status,
        version: updated.version,
      });
      return appointment(updated);
    },
    { isolationLevel: "Serializable" },
  );
});
route("post", "/documents/:id/sign", async (r) => {
  const c = await portalCustomer(r);
  const documentId = z.string().uuid().parse(r.params["id"]);
  const name = z.string().trim().min(2).max(240).parse(r.body.signatureName);
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const doc = await tx.schedulerConsentRecord.findFirst({
      where: { id: documentId, customerId: c.id, status: "PENDING" },
    });
    insist(doc, 409, "El documento ya no admite firma.");
    const update = await tx.schedulerConsentRecord.updateMany({
      where: { id: doc.id, status: "PENDING", customerId: c.id },
      data: {
        status: "SIGNED",
        signedAt: now,
        portalSignerName: name,
        signatureEvidenceHash: schedulerSha256(
          JSON.stringify([
            doc.id,
            doc.templateVersionId,
            c.id,
            name,
            now.toISOString(),
          ]),
        ),
      },
    });
    insist(update.count === 1, 409, "El documento cambió.");
    return { id: doc.id, status: "SIGNED", updatedAt: now.toISOString() };
  });
});
export default router;
