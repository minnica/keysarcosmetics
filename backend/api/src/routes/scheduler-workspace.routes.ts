import {
  openLayaways,
  recordLayawayPayment,
} from "../services/scheduler-workspace-layaways";
import { mountWorkspaceConfiguration } from "./scheduler-workspace-configuration";
import { mountWorkspaceReports } from "./scheduler-workspace-reports";
import { Router, type Router as ExpressRouter } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  type DesignAppointmentJournalEntry,
  type DesignAppointmentFollowUp,
} from "@cosmetics/types";
import {
  mountWorkspaceAccess,
  authorizeMutation,
} from "../services/scheduler-workspace-access";
import {
  appointmentScope,
  branchIds,
  day,
  endpoint,
  ensureCustomer,
  id,
  insist,
  type Operation,
} from "../services/scheduler-workspace";
import {
  appointmentContexts,
  savePreference,
  scopedAppointment,
  visitDto,
  visitAnswerSchema,
} from "../services/scheduler-workspace-visits";
import { schedulerLocalDateKey } from "../services/scheduler-appointments";
const router: ExpressRouter = Router();
const agenda = "scheduler/agenda";
mountWorkspaceAccess(router);
mountWorkspaceReports(router);
mountWorkspaceConfiguration(router);
const appt = "/appointments/:id";
endpoint(
  router,
  "post",
  "/appointments/contexts",
  agenda,
  "READ",
  async (ctx) => {
    const { appointmentIds } = z
      .object({ appointmentIds: z.array(id).max(2000) })
      .parse(ctx.req.body);
    return Object.fromEntries(
      (await appointmentContexts(ctx, appointmentIds)).map((row) => [
        row.appointmentId,
        row,
      ]),
    );
  },
);
endpoint(
  router,
  "get",
  appt + "/answers",
  agenda,
  "READ",
  async (ctx) =>
    (await scopedAppointment(ctx, ctx.req.params["id"]!)).visit?.answers ?? [],
);
endpoint(router, "get", appt + "/cabin-visit", agenda, "READ", async (ctx) =>
  visitDto(await scopedAppointment(ctx, ctx.req.params["id"]!)),
);
endpoint(
  router,
  "get",
  "/customers/:id/specialist-preference",
  agenda,
  "READ",
  async (ctx) => {
    const customerId = ctx.req.params["id"]!;
    await ensureCustomer(ctx.tx, ctx.access, customerId);
    const p = await ctx.tx.schedulerCustomerSpecialist.findUnique({
      where: { customerId },
      include: {
        specialist: {
          include: {
            employee: true,
            branchAssignments: {
              where: {
                active: true,
                branchProfile: { branchId: { in: branchIds(ctx.access) } },
              },
            },
          },
        },
      },
    });
    if (!p?.specialist.branchAssignments.length) return null;
    return {
      customerId,
      specialistProfileId: p.specialistProfileId,
      specialistName: p.specialist.employee.nombreCompleto,
      updatedAt: p.updatedAt.toISOString(),
    };
  },
);
endpoint(
  router,
  "put",
  "/customers/:id/specialist-preference",
  agenda,
  "WRITE",
  (ctx) =>
    savePreference(
      ctx,
      ctx.req.params["id"]!,
      z.object({ specialistProfileId: id.nullable() }).parse(ctx.req.body)
        .specialistProfileId,
    ),
);
const journalInclude = {
  appointment: {
    include: {
      customer: { select: { displayName: true } },
      branchProfile: { include: { branch: { select: { nombre: true } } } },
      services: { select: { serviceNameSnapshot: true } },
    },
  },
  actor: { select: { nombre: true, rol: true } },
  agent: { select: { name: true, role: true } },
} satisfies Prisma.SchedulerVisitJournalInclude;
const kinds = [
  "SELLER_COMMENT",
  "POST_SALE_COMMENT",
  "CANCELLATION_REASON",
  "RESCHEDULE_REASON",
] as const;
type Journal = Prisma.SchedulerVisitJournalGetPayload<{
  include: typeof journalInclude;
}>;
function entry(j: Journal): DesignAppointmentJournalEntry {
  const a = j.appointment;
  return {
    id: j.id,
    appointmentId: a.id,
    kind: z.enum(kinds).parse(j.kind),
    comment: j.comment,
    categoryId: j.categoryId,
    categoryLabel: j.categoryLabel,
    categoryVersion: j.categoryVersion,
    tentativeDate: j.tentativeDate,
    actorId: j.agentId ?? j.actorUserId,
    actorName: j.agent?.name ?? j.actor.nombre,
    actorRole: j.agent?.role ?? j.actor.rol,
    customerId: a.customerId,
    customerName: a.customer.displayName,
    branchId: a.branchProfile.branchId,
    branchName: a.branchProfile.branch.nombre,
    serviceNames: a.services.map((s) => s.serviceNameSnapshot),
    appointmentStartsAt: a.startsAt.toISOString(),
    appointmentStatus: a.status,
    createdAt: j.createdAt.toISOString(),
  };
}
endpoint(router, "get", appt + "/journal", agenda, "READ", async (ctx) => {
  const a = await scopedAppointment(ctx, ctx.req.params["id"]!);
  return (
    await ctx.tx.schedulerVisitJournal.findMany({
      where: { appointmentId: a.id },
      include: journalInclude,
      orderBy: { createdAt: "desc" },
    })
  ).map(entry);
});
export const journalSchema = z
  .object({
    kind: z.enum(kinds),
    comment: z.string().trim().min(1).max(4000),
    categoryId: id.nullable().optional(),
    categoryLabel: id.nullable().optional(),
    categoryVersion: z.number().int().positive().nullable().optional(),
    tentativeDate: day.nullable().optional(),
    authorizationToken: z.string().length(64).optional(),
  })
  .strict();
export async function insertJournal(
  context: Operation,
  appointmentId: string,
  input: z.infer<typeof journalSchema>,
  agentId: string | null,
) {
  return entry(
    await context.tx.schedulerVisitJournal.create({
      data: {
        appointmentId,
        actorUserId: context.access.userId,
        agentId,
        kind: input.kind,
        comment: input.comment,
        categoryId: input.categoryId,
        categoryLabel: input.categoryLabel,
        categoryVersion: input.categoryVersion,
        tentativeDate: input.tentativeDate,
      },
      include: journalInclude,
    }),
  );
}
endpoint(router, "post", appt + "/journal", agenda, "WRITE", async (ctx) => {
  const a = await scopedAppointment(ctx, ctx.req.params["id"]!);
  const input = journalSchema.parse(ctx.req.body);
  insist(
    input.kind !== "CANCELLATION_REASON",
    409,
    "Guarda el motivo al cancelar la cita.",
  );
  if (input.kind === "RESCHEDULE_REASON")
    insist(
      a.status !== "ATTENDED" && input.tentativeDate,
      409,
      "La solicitud de reagenda requiere fecha tentativa y una cita pendiente de atención.",
    );
  const agent = await authorizeMutation(
    ctx,
    input.authorizationToken,
    input.kind === "SELLER_COMMENT"
      ? "APPOINTMENT_COMMENT_CREATE"
      : input.kind === "POST_SALE_COMMENT"
        ? "POST_SALE_COMMENT_CREATE"
        : "APPOINTMENT_MOVE",
    a.id,
    a.branchProfile.branchId,
    undefined,
    "APPOINTMENT_JOURNAL",
  );
  return insertJournal(ctx, a.id, input, agent.id);
});
const journalFilters = z
  .object({
    dateFrom: day,
    dateTo: day,
    branchIds: z.array(id).max(500),
    kinds: z.array(z.enum(kinds)),
    query: z.string().max(240).optional(),
    marketingType: z.enum(["STANDARD", "CAMPAIGN", "PROMOTION"]).optional(),
  })
  .refine((x) => x.dateFrom <= x.dateTo);
const normalized = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
async function followUps(
  ctx: Operation,
  selected: string[],
  marketingType?: "STANDARD" | "CAMPAIGN" | "PROMOTION",
): Promise<DesignAppointmentFollowUp[]> {
  const { tx, access } = ctx;
  const now = new Date();
  const scope = appointmentScope(access, selected);
  const candidates = await tx.schedulerAppointment.findMany({
    where: {
      ...scope,
      ...(marketingType
        ? { services: { some: { serviceProfile: { marketingType } } } }
        : {}),
      OR: [
        { status: { in: ["CANCELED", "NO_SHOW"] } },
        { visit: { attendees: { some: { attendance: "NO_SHOW" } } } },
      ],
    },
    include: {
      branchProfile: {
        select: { branchId: true, branch: { select: { nombre: true } } },
      },
      customer: { select: { displayName: true } },
      visit: { select: { attendees: true } },
      services: {
        orderBy: { sequence: "asc" },
        select: {
          serviceProfileId: true,
          serviceNameSnapshot: true,
          membershipBenefit: { select: { status: true } },
        },
      },
      stateHistory: {
        where: { toStatus: { in: ["CANCELED", "NO_SHOW"] } },
        orderBy: { version: "desc" },
        take: 1,
      },
    },
  });
  const ids = [
    ...new Set(
      candidates.flatMap((a) => [
        a.customerId,
        ...(a.visit?.attendees.flatMap((v) =>
          v.customerId ? [v.customerId] : [],
        ) ?? []),
      ]),
    ),
  ];
  if (!ids.length) return [];
  const [clients, memberships, history, contacts] = await Promise.all([
    tx.customer.findMany({
      where: { id: { in: ids } },
      select: { id: true, source: { select: { name: true } } },
    }),
    tx.posClientMembership.findMany({
      where: {
        customerId: { in: ids },
        purchaseBranchId: { in: branchIds(access) },
        status: "ACTIVE",
      },
      select: { customerId: true, usedSessions: true, totalSessions: true },
    }),
    tx.schedulerAppointment.findMany({
      where: {
        ...appointmentScope(access),
        OR: [
          { customerId: { in: ids } },
          { visit: { attendees: { some: { customerId: { in: ids } } } } },
        ],
      },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        customerId: true,
        startsAt: true,
        status: true,
        visit: {
          select: {
            attendees: {
              select: {
                customerId: true,
                attendance: true,
                purchaseKind: true,
                purchaseSnapshot: true,
              },
            },
          },
        },
      },
    }),
    tx.auditLog.findMany({
      where: {
        application: "SCHEDULER",
        action: "SCHEDULER_FOLLOW_UP",
        branchId: { in: selected },
      },
      orderBy: { creadoEn: "desc" },
      select: { targetId: true, creadoEn: true },
    }),
  ]);
  const result: DesignAppointmentFollowUp[] = [];
  for (const a of candidates) {
    const canceled = a.status === "CANCELED";
    const event = a.stateHistory[0];
    const automatic =
      canceled && !!event && !event.actorUserId && !event.actorCustomerId;
    for (const v of a.visit?.attendees.length ? a.visit.attendees : [null]) {
      if (!canceled && (v?.attendance ?? a.status) !== "NO_SHOW") continue;
      const customerId = v ? v.customerId : a.customerId;
      const personHistory = customerId
        ? history.filter(
            (h) =>
              h.customerId === customerId ||
              h.visit?.attendees.some((p) => p.customerId === customerId),
          )
        : [];
      const attended = (h: (typeof history)[number]) =>
        h.status !== "CANCELED" &&
        ["ARRIVED", "ATTENDED"].includes(
          h.visit?.attendees.find((p) => p.customerId === customerId)
            ?.attendance ?? h.status,
        );
      const previous = personHistory.filter((h) => h.startsAt < a.startsAt),
        next = personHistory.find(
          (h) =>
            h.id !== a.id &&
            h.startsAt >= now &&
            h.startsAt >= a.startsAt &&
            ["RESERVED", "PENDING", "CONFIRMED", "ARRIVED", "WAITING"].includes(
              h.status,
            ),
        );
      const social = normalized(
        clients.find((c) => c.id === customerId)?.source?.name ?? "",
      );
      const weekly =
        (!canceled || automatic) &&
        /redes sociales|instagram|facebook|tiktok/.test(social) &&
        !!(
          v?.courtesy ||
          a.services.some(
            (l) =>
              /facial/.test(normalized(l.serviceNameSnapshot)) &&
              /cortesia|regalo|gratis/.test(normalized(l.serviceNameSnapshot)),
          )
        ) &&
        !previous.some(attended);
      const hasMembership =
        memberships.some(
          (m) =>
            m.customerId === customerId && m.usedSessions < m.totalSessions,
        ) ||
        previous.some(
          (h) =>
            h.status !== "CANCELED" &&
            h.visit?.attendees.some(
              (p) =>
                p.customerId === customerId &&
                p.purchaseKind === "FULL" &&
                z
                  .object({ saleCategory: z.literal("MEMBERSHIP") })
                  .safeParse(p.purchaseSnapshot).success,
            ),
        ) ||
        (customerId === a.customerId &&
          a.services.some(
            (l) =>
              l.membershipBenefit && l.membershipBenefit.status !== "RELEASED",
          ));
      const needsFollowUp =
        !next &&
        !personHistory.some((h) => h.startsAt > a.startsAt && attended(h)) &&
        (canceled || weekly || hasMembership || a.services.length > 1);
      const occurred = canceled
        ? (event?.creadoEn ?? a.actualizadoEn)
        : (v?.noShowAt ?? event?.creadoEn ?? a.actualizadoEn);
      const recordId = a.id + ":" + (v?.visitorId ?? "primary");
      const last = contacts.find((c) => c.targetId === recordId)?.creadoEn;
      result.push({
        id: recordId,
        appointmentId: a.id,
        customerId,
        customerName: v?.name ?? a.customer.displayName,
        branchId: a.branchProfile.branchId,
        branchName: a.branchProfile.branch.nombre,
        appointmentStartsAt: a.startsAt.toISOString(),
        occurredAt: occurred.toISOString(),
        status: canceled ? "CANCELED" : "NO_SHOW",
        reason: canceled
          ? (a.cancellationReason ?? event?.reason ?? null)
          : (v?.noShowReason ?? event?.reason ?? null),
        automatic,
        serviceProfileId: a.services[0]?.serviceProfileId ?? null,
        hasNextAppointment: !!next,
        nextAppointmentAt: next?.startsAt.toISOString() ?? null,
        nextFollowUpAt:
          weekly && needsFollowUp
            ? (last
                ? new Date(last.getTime() + 7 * 86400000)
                : occurred
              ).toISOString()
            : null,
        lastContactAt: last?.toISOString() ?? null,
        needsFollowUp,
        weekly,
      });
    }
  }
  return result.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}
endpoint(
  router,
  "post",
  "/reports/appointment-journal",
  agenda,
  "READ",
  async (ctx) => {
    const filters = journalFilters.parse(ctx.req.body);
    const selected = branchIds(ctx.access, filters.branchIds);
    const term = normalized(filters.query ?? "");
    const raw = await ctx.tx.schedulerVisitJournal.findMany({
      where: {
        appointment: {
          AND: [
            appointmentScope(ctx.access, selected),
            filters.marketingType
              ? {
                  services: {
                    some: {
                      serviceProfile: { marketingType: filters.marketingType },
                    },
                  },
                }
              : {},
          ],
        },
        ...(filters.kinds.length ? { kind: { in: filters.kinds } } : {}),
        createdAt: {
          gte: new Date(filters.dateFrom + "T00:00:00Z"),
          lt: new Date(Date.parse(filters.dateTo + "T00:00:00Z") + 86400_000),
        },
      },
      include: journalInclude,
      orderBy: { createdAt: "desc" },
    });
    const rows = raw
      .map(entry)
      .filter((e) =>
        [
          e.customerName,
          e.actorName,
          e.comment,
          e.categoryLabel ?? "",
          e.branchName,
          ...e.serviceNames,
        ].some((x) => normalized(x).includes(term)),
      );
    const exceptions = (
      await followUps(ctx, selected, filters.marketingType)
    ).filter(
      (row) =>
        (!filters.kinds.length ||
          (filters.kinds.includes("CANCELLATION_REASON") &&
            row.status === "CANCELED")) &&
        [row.customerName, row.branchName, row.reason ?? ""].some((x) =>
          normalized(x).includes(term),
        ),
    );
    const zones = await ctx.tx.schedulerBranchProfile.findMany({
      where: { branchId: { in: selected } },
      select: { branchId: true, timezone: true },
    });
    const scoped = exceptions.filter((row) => {
      const date = schedulerLocalDateKey(
        new Date(row.occurredAt),
        zones.find((b) => b.branchId === row.branchId)?.timezone ??
          "America/Mexico_City",
      );
      return date >= filters.dateFrom && date <= filters.dateTo;
    });
    return {
      generatedAt: new Date().toISOString(),
      filters,
      rows,
      followUps: scoped,
      openAlerts: exceptions.filter((r) => r.needsFollowUp),
      summary: {
        appointments: new Set(rows.map((r) => r.appointmentId)).size,
        entries: rows.length,
        sellerComments: rows.filter((r) => r.kind === "SELLER_COMMENT").length,
        postSaleComments: rows.filter((r) => r.kind === "POST_SALE_COMMENT")
          .length,
        cancellations: scoped.filter((r) => r.status === "CANCELED").length,
        reschedules: rows.filter((r) => r.kind === "RESCHEDULE_REASON").length,
      },
    };
  },
);
endpoint(
  router,
  "post",
  "/appointment-follow-up",
  agenda,
  "WRITE",
  async (ctx) => {
    const recordId = id.parse(ctx.req.body.id);
    const pos = recordId.indexOf(":");
    const appointmentId = z
      .string()
      .uuid()
      .parse(pos < 0 ? recordId : recordId.slice(0, pos));
    const a = await scopedAppointment(ctx, appointmentId);
    const row = (await followUps(ctx, [a.branchProfile.branchId])).find(
      (v) => v.id === recordId,
    );
    insist(
      row?.weekly && row.needsFollowUp,
      409,
      "La visita ya no requiere seguimiento semanal.",
    );
    const m = await ctx.tx.auditLog.create({
      data: {
        application: "SCHEDULER",
        action: "SCHEDULER_FOLLOW_UP",
        outcome: "SUCCESS",
        actorUserId: ctx.access.userId,
        branchId: a.branchProfile.branchId,
        targetType: "APPOINTMENT_VISITOR",
        targetId: recordId,
      },
    });
    return { contactedAt: m.creadoEn.toISOString() };
  },
);
endpoint(router, "get", "/customers/:id/layaways", agenda, "READ", (ctx) =>
  openLayaways(
    ctx,
    ctx.req.params["id"]!,
    id.parse(ctx.req.query["currentAppointmentId"]),
  ),
);
endpoint(
  router,
  "post",
  "/customers/:id/layaways/:source/payments",
  agenda,
  "WRITE",
  (ctx) =>
    recordLayawayPayment(
      ctx,
      id.parse(ctx.req.params["id"]),
      z.string().uuid().parse(ctx.req.params["source"]),
    ),
);
export default router;
