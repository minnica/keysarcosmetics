import { layawayBalances } from "./scheduler-workspace-layaways";
import { schedulerLocalDateKey } from "./scheduler-appointments";
import { Prisma } from "@prisma/client";
import type {
  DesignAppointmentCabinVisit,
  DesignAppointmentContext,
  DesignCabinVisitPerson,
  DesignPosTicketSnapshot,
  DesignOperationAgentSource,
} from "@cosmetics/types";
import { z } from "zod";
import { validateSchedulerCustomerFieldValue } from "./scheduler-customers";
import { hasSchedulerCapability } from "./scheduler-access";
import { authorizeMutation, resolveAgent } from "./scheduler-workspace-access";
import {
  appointmentScope,
  ensureCustomer,
  id,
  insist,
  toJson,
  type Operation,
} from "./scheduler-workspace";
const ticketFields = {
  include: {
    lines: {
      select: {
        id: true,
        itemNameSnapshot: true,
        quantity: true,
        total: true,
        clientMemberships: { select: { id: true } },
        item: { select: { kind: true } },
      },
    },
    clientMemberships: {
      select: {
        id: true,
        membershipNameSnapshot: true,
        originalSellerId: true,
      },
    },
  },
} satisfies Prisma.PosTicketDefaultArgs;
export const visitInclude = {
  branchProfile: {
    include: { branch: { select: { id: true, nombre: true } } },
  },
  customer: { select: { id: true, displayName: true } },
  services: {
    include: {
      participants: {
        include: {
          professionalProfile: {
            include: { employee: { select: { nombreCompleto: true } } },
          },
        },
      },
      resources: true,
    },
    orderBy: { sequence: "asc" },
  },
  visit: {
    include: {
      cabin: true,
      representative: true,
      paymentsFrom: true,
      attendees: {
        include: {
          specialist: {
            include: { employee: { select: { nombreCompleto: true } } },
          },
          ticket: ticketFields,
        },
        orderBy: { sequence: "asc" },
      },
    },
  },
  posAppointments: { include: { ticket: ticketFields } },
} satisfies Prisma.SchedulerAppointmentInclude;
export type VisitAppointment = Prisma.SchedulerAppointmentGetPayload<{
  include: typeof visitInclude;
}>;
type Ticket = Prisma.PosTicketGetPayload<typeof ticketFields>;
export const visitAnswerSchema = z
  .object({
    definitionId: id,
    value: z.union([z.string().max(4000), z.number().finite(), z.boolean()]),
  })
  .strict();
const amount = z.number().finite().min(0).max(999999999).nullable();
const visitorSchema = z
  .object({
    id,
    customerId: id.nullable(),
    name: z.string().trim().min(1).max(240),
    specialistProfileId: id,
    attendanceStatus: z
      .enum(["PENDING", "ARRIVED", "ATTENDED", "NO_SHOW"])
      .default("PENDING"),
    noShowReason: z.string().trim().max(500).optional(),
    courtesyFacial: z.boolean().optional(),
    purchased: z.boolean().nullable(),
    purchaseAmount: amount,
    purchaseKind: z.enum(["NONE", "FULL", "LAYAWAY"]).nullable(),
    saleAmount: amount,
    depositAmount: amount,
    saleCategory: z.enum(["SERVICE", "MEMBERSHIP"]).nullable(),
    membershipName: z.string().max(240).nullable(),
    membershipSellerSpecialistProfileId: id.nullable(),
  })
  .strict();
export const cabinVisitSchema = z
  .object({
    cabinResourceId: id,
    cabinCapacity: z.number().int().min(1).max(1000),
    representativeId: id,
    visitors: z.array(visitorSchema).min(1).max(1000),
  })
  .strict();
export const captureSchema = z
  .object({
    visit: cabinVisitSchema,
    answers: z.array(visitAnswerSchema).max(250).optional(),
    rememberSpecialist: z.boolean().optional(),
    purchaseAuthorizationToken: z.string().length(64).optional(),
  })
  .strict();
export type Capture = z.infer<typeof captureSchema>;
export async function scopedAppointment(
  context: Operation,
  appointmentId: string,
) {
  const row = await context.tx.schedulerAppointment.findFirst({
    where: { ...appointmentScope(context.access), id: appointmentId },
    include: visitInclude,
  });
  insist(row, 404, "Cita no disponible.");
  return row;
}
function ticketSnapshot(
  ticket: Ticket,
  fromPos: boolean,
): DesignPosTicketSnapshot | null {
  if (ticket.status !== "LAYAWAY" && ticket.status !== "COMPLETED") return null;
  return {
    ticketId: ticket.id,
    folio: ticket.folio,
    status: ticket.status,
    businessDate: ticket.businessDate.toISOString().slice(0, 10),
    total: Number(ticket.total),
    appointmentCreatedFromPos: fromPos,
    lines: ticket.lines.map((line) => ({
      id: line.id,
      kind: line.clientMemberships.length
        ? "MEMBERSHIP"
        : line.item?.kind === "SERVICE"
          ? "SERVICE"
          : "PRODUCT",
      name: line.itemNameSnapshot,
      quantity: Number(line.quantity),
      total: Number(line.total),
      membershipId: line.clientMemberships[0]?.id ?? null,
    })),
  };
}
function canonicalTicket(row: VisitAppointment, customerId: string | null) {
  if (!customerId) return null;
  const tickets = new Map(
    row.posAppointments
      .filter(
        (a) =>
          a.customerId === customerId &&
          a.ticket.customerId === customerId &&
          a.ticket.businessDate.toISOString().slice(0, 10) ===
            schedulerLocalDateKey(row.startsAt, row.timezone) &&
          a.ticket.branchId === row.branchProfile.branchId &&
          (a.ticket.status === "LAYAWAY" || a.ticket.status === "COMPLETED"),
      )
      .map((a) => [a.ticket.id, a.ticket]),
  );
  return tickets.size === 1 ? [...tickets.values()][0]! : null;
}
export function visitDto(
  row: VisitAppointment,
): DesignAppointmentCabinVisit | null {
  const visit = row.visit;
  if (!visit?.cabin || !visit.representative) return null;
  const visitors = visit.attendees.map((a): DesignCabinVisitPerson => {
    const snapshot = a.purchaseSnapshot as unknown as Pick<
      DesignCabinVisitPerson,
      | "saleCategory"
      | "membershipName"
      | "membershipSellerSpecialistProfileId"
      | "posTicket"
    > | null;
    const ticket = a.ticket;
    const purchaseKind =
      a.purchaseKind as DesignCabinVisitPerson["purchaseKind"];
    const payments = visit.paymentsFrom.filter(
      (p) => p.customerId === a.customerId,
    );
    const sale = ticket
      ? Number(ticket.total)
      : a.standaloneSale
        ? Number(a.saleRecorded)
        : null;
    const paid = ticket
      ? Number(ticket.amountPaid)
      : a.standaloneSale
        ? Number(a.depositRecorded) +
          payments.reduce((n, p) => n + Number(p.amount), 0)
        : null;
    const status =
      sale !== null
        ? sale - (paid ?? 0) > 0
          ? "OPEN"
          : "PAID"
        : "NOT_APPLICABLE";
    return {
      id: a.visitorId,
      customerId: a.customerId,
      name: a.name,
      specialistProfileId: a.specialistProfileId,
      attendanceStatus:
        a.attendance as DesignCabinVisitPerson["attendanceStatus"],
      ...(a.noShowReason ? { noShowReason: a.noShowReason } : {}),
      ...(a.noShowAt ? { noShowAt: a.noShowAt.toISOString() } : {}),
      courtesyFacial: a.courtesy,
      purchased: purchaseKind === null ? null : purchaseKind !== "NONE",
      purchaseKind,
      purchaseAmount: sale,
      saleAmount: sale,
      depositAmount: paid,
      saleCategory: snapshot?.saleCategory ?? null,
      membershipName: snapshot?.membershipName ?? null,
      membershipSellerSpecialistProfileId:
        snapshot?.membershipSellerSpecialistProfileId ?? null,
      saleOwnerSpecialistProfileId:
        snapshot?.membershipSellerSpecialistProfileId ?? a.specialistProfileId,
      settlementStatus: status,
      settledAt:
        payments
          .find((p) => p.kind === "SETTLEMENT")
          ?.createdAt.toISOString() ?? null,
      posTicket: snapshot?.posTicket ?? null,
    };
  });
  return {
    appointmentId: row.id,
    cabinResourceId: visit.cabin.id,
    cabinName: visit.cabin.name,
    cabinCapacity: visit.capacity,
    representativeId: visit.representative.id,
    representativeName: visit.representative.name,
    representativeRole: visit.representative.role,
    representativeSource: visit.representative
      .source as DesignOperationAgentSource,
    visitors,
    updatedAt: visit.updatedAt.toISOString(),
  };
}
export async function saveAnswers(
  context: Operation,
  row: VisitAppointment,
  answers: z.infer<typeof visitAnswerSchema>[],
) {
  const ids = answers.map((a) => a.definitionId);
  insist(new Set(ids).size === ids.length, 400, "Pregunta repetida.");
  const definitions =
    await context.tx.schedulerCustomerFieldDefinition.findMany({
      where: {
        commerceId: row.branchProfile.commerceId,
        id: { in: ids },
        active: true,
      },
    });
  insist(
    definitions.length === ids.length &&
      answers.every((a) => {
        const d = definitions.find((v) => v.id === a.definitionId);
        return (
          d && validateSchedulerCustomerFieldValue(d.type, a.value, d.options)
        );
      }),
    400,
    "Respuesta de cita inválida.",
  );
  await context.tx.schedulerVisit.upsert({
    where: { appointmentId: row.id },
    create: { appointmentId: row.id, answers: toJson(answers) },
    update: { answers: toJson(answers) },
  });
  return answers;
}
export async function savePreference(
  context: Operation,
  customerId: string,
  specialistProfileId: string | null,
) {
  await ensureCustomer(context.tx, context.access, customerId);
  if (!specialistProfileId) {
    await context.tx.schedulerCustomerSpecialist.deleteMany({
      where: { customerId },
    });
    return null;
  }
  const specialist = await context.tx.schedulerProfessionalProfile.findFirst({
    where: {
      id: specialistProfileId,
      active: true,
      branchAssignments: {
        some: {
          active: true,
          branchProfile: {
            branchId: {
              in: context.access.authorizedBranches.map((b) => b.id),
            },
          },
        },
      },
      ...(context.access.selfProfessionalOnly
        ? { employeeId: context.access.professionalEmployeeId ?? "" }
        : {}),
    },
    include: { employee: { select: { nombreCompleto: true } } },
  });
  insist(specialist, 400, "Especialista fuera de alcance.");
  const saved = await context.tx.schedulerCustomerSpecialist.upsert({
    where: { customerId },
    create: { customerId, specialistProfileId },
    update: { specialistProfileId },
  });
  return {
    customerId,
    specialistProfileId,
    specialistName: specialist.employee.nombreCompleto,
    updatedAt: saved.updatedAt.toISOString(),
  };
}
export async function saveVisit(
  context: Operation,
  row: VisitAppointment,
  input: z.infer<typeof cabinVisitSchema>,
  mode: "booking" | "attendance",
  purchaseToken?: string,
) {
  const { tx } = context;
  const cabin = await tx.schedulerResource.findFirst({
    where: {
      id: input.cabinResourceId,
      branchProfileId: row.branchProfileId,
      active: true,
      kind: "ROOM",
    },
  });
  insist(
    cabin &&
      input.cabinCapacity === cabin.capacity &&
      input.visitors.length === cabin.capacity,
    409,
    "Revisa la cabina y el número de visitantes.",
  );
  if (mode === "attendance" && row.visit?.cabinResourceId)
    insist(
      row.visit.cabinResourceId === cabin.id,
      409,
      "La asistencia corresponde a la cabina reservada.",
    );
  insist(
    row.services.some((s) =>
      s.resources.some((r) => r.resourceId === cabin.id),
    ),
    409,
    "La cabina debe formar parte de la reserva confirmada.",
  );
  const visitors = input.visitors;
  insist(
    visitors[0]?.customerId === row.customerId,
    400,
    "La primera visitante debe ser la clienta de la reserva.",
  );
  const ids = visitors.map((v) => v.id),
    customers = visitors.flatMap((v) => (v.customerId ? [v.customerId] : []));
  insist(
    new Set(ids).size === ids.length &&
      new Set(customers).size === customers.length,
    400,
    "Visitante repetida.",
  );
  const agent = await resolveAgent(
    tx,
    context.access,
    input.representativeId,
    row.branchProfile.branchId,
  );
  if (mode === "attendance" && row.visit?.representativeId)
    insist(
      agent.id === row.visit.representativeId,
      409,
      "La asistencia conserva al representante de la reserva.",
    );
  const professionals = [
    ...new Set(visitors.map((v) => v.specialistProfileId)),
  ];
  const active = await tx.schedulerProfessionalBranchAssignment.count({
    where: {
      branchProfileId: row.branchProfileId,
      professionalProfileId: { in: professionals },
      active: true,
      professionalProfile: { active: true },
    },
  });
  insist(
    active === professionals.length,
    400,
    "Especialista fuera de la sucursal.",
  );
  for (const cid of customers.filter((c) => c !== row.customerId))
    await ensureCustomer(tx, context.access, cid);
  const prior = visitDto(row);
  let purchasePurpose: "PURCHASE_CAPTURE" | "PURCHASE_CORRECTION" | undefined;
  for (const old of prior?.visitors ?? [])
    if (old.attendanceStatus !== "PENDING" || old.purchased)
      insist(
        visitors.some(
          (v) => v.id === old.id && v.customerId === old.customerId,
        ),
        409,
        "Una visitante con actividad debe conservar su identidad.",
      );
  insist(
    new Set(professionals).size === visitors.length,
    400,
    "Se requiere una especialista por visitante.",
  );
  const records = visitors.map((v, index) => {
    const prev = prior?.visitors.find((p) => p.id === v.id);
    if (mode === "booking")
      insist(
        v.attendanceStatus === (prev?.attendanceStatus ?? "PENDING") &&
          (v.purchaseKind ?? null) === (prev?.purchaseKind ?? null),
        409,
        "La asistencia y las compras se registran desde el estado de la cita.",
      );
    if (mode === "attendance" && prior)
      insist(
        prev &&
          prev.customerId === v.customerId &&
          prev.name === v.name &&
          prev.specialistProfileId === v.specialistProfileId,
        409,
        "La asistencia conserva las visitantes y especialistas reservadas.",
      );
    if (prev && prev.attendanceStatus !== "PENDING")
      insist(
        prev.customerId === v.customerId,
        409,
        "La identidad de la visitante con asistencia es inmutable.",
      );
    if (v.attendanceStatus === "ATTENDED")
      insist(row.endsAt <= new Date(), 409, "La sesión todavía no termina.");
    if (v.attendanceStatus === "NO_SHOW")
      insist(v.noShowReason?.trim(), 400, "Indica el motivo de inasistencia.");
    const changed =
      (prev?.purchaseKind ?? null) !== v.purchaseKind ||
      ((v.purchaseKind === "FULL" || v.purchaseKind === "LAYAWAY") &&
        (prev?.saleAmount !== v.saleAmount ||
          prev.depositAmount !== v.depositAmount ||
          prev.saleCategory !== v.saleCategory ||
          prev.membershipName !== v.membershipName ||
          prev.membershipSellerSpecialistProfileId !==
            v.membershipSellerSpecialistProfileId));
    if (changed && mode === "booking")
      insist(
        !prev?.purchased,
        409,
        "Corrige la compra desde el resultado de asistencia.",
      );
    if (
      changed &&
      (v.purchaseKind === "FULL" ||
        v.purchaseKind === "LAYAWAY" ||
        prev?.purchaseKind === "FULL" ||
        prev?.purchaseKind === "LAYAWAY")
    ) {
      if (prev?.purchaseKind === "FULL" || prev?.purchaseKind === "LAYAWAY")
        purchasePurpose = "PURCHASE_CORRECTION";
      else purchasePurpose ??= "PURCHASE_CAPTURE";
    }
    const bought = v.purchaseKind === "FULL" || v.purchaseKind === "LAYAWAY";
    const existing = row.visit?.attendees.find(
      (a) => a.visitorId === v.id && a.customerId === v.customerId,
    );
    const ticket = bought
      ? (existing?.ticket ?? canonicalTicket(row, v.customerId))
      : null;
    if (bought) {
      insist(
        v.attendanceStatus === "ATTENDED",
        409,
        "La compra requiere asistencia.",
      );
      if (row.branchProfile.standalone) {
        const received =
          row.visit?.paymentsFrom
            .filter((p) => p.customerId === v.customerId)
            .reduce((n, p) => n + Number(p.amount), 0) ?? 0;
        insist(
          (v.depositAmount ?? 0) >= received,
          409,
          "Los abonos anteriores forman parte del acumulado.",
        );
        insist(
          v.customerId &&
            v.saleAmount &&
            v.depositAmount !== null &&
            v.depositAmount > 0 &&
            v.depositAmount <= v.saleAmount &&
            (v.purchaseKind !== "FULL" || v.saleAmount === v.depositAmount),
          400,
          "El importe y el anticipo deben coincidir con el resultado capturado.",
        );
      } else {
        insist(
          ticket,
          409,
          "Vincula primero un ticket de POS de esta clienta a la cita.",
        );
        insist(
          Number(ticket.total) === v.saleAmount &&
            Number(ticket.amountPaid) === v.depositAmount,
          409,
          "Los importes no coinciden con el ticket de POS.",
        );
      }
    }
    const snapshot =
      !changed && existing?.purchaseSnapshot
        ? existing.purchaseSnapshot
        : ticket
          ? {
              posTicket: ticketSnapshot(ticket, row.origin === "POS"),
              saleCategory: ticket.clientMemberships.length
                ? "MEMBERSHIP"
                : "SERVICE",
              membershipName:
                ticket.clientMemberships[0]?.membershipNameSnapshot ?? null,
              membershipSellerSpecialistProfileId: ticket.clientMemberships
                .length
                ? v.membershipSellerSpecialistProfileId
                : null,
            }
          : bought && row.branchProfile.standalone
            ? {
                posTicket: null,
                saleCategory: v.saleCategory,
                membershipName: v.membershipName,
                membershipSellerSpecialistProfileId:
                  v.membershipSellerSpecialistProfileId,
              }
            : null;
    return {
      appointmentId: row.id,
      visitorId: v.id,
      sequence: index,
      customerId: v.customerId,
      name: v.name,
      specialistProfileId: v.specialistProfileId,
      attendance: v.attendanceStatus,
      noShowReason: v.attendanceStatus === "NO_SHOW" ? v.noShowReason : null,
      noShowAt:
        v.attendanceStatus === "NO_SHOW"
          ? (row.visit?.attendees.find((a) => a.visitorId === v.id)?.noShowAt ??
            new Date())
          : null,
      courtesy: v.courtesyFacial ?? false,
      purchaseKind: v.purchaseKind,
      ticketId: ticket?.id ?? null,
      standaloneSale: bought && row.branchProfile.standalone,
      saleRecorded:
        bought && row.branchProfile.standalone ? v.saleAmount : null,
      depositRecorded:
        bought && row.branchProfile.standalone
          ? Math.max(
              0,
              (v.depositAmount ?? 0) -
                (row.visit?.paymentsFrom
                  .filter((p) => p.customerId === v.customerId)
                  .reduce((n, p) => n + Number(p.amount), 0) ?? 0),
            )
          : null,
      purchaseSnapshot: snapshot ? toJson(snapshot) : Prisma.DbNull,
    };
  });
  if (purchaseToken && !purchasePurpose)
    purchasePurpose = prior?.visitors.some((v) => v.purchased)
      ? "PURCHASE_CORRECTION"
      : "PURCHASE_CAPTURE";
  if (purchasePurpose)
    await authorizeMutation(
      context,
      purchaseToken,
      purchasePurpose,
      row.id,
      row.branchProfile.branchId,
      purchasePurpose,
      "APPOINTMENT_PURCHASE",
    );
  const portfolio =
    row.visit?.portfolioOwnerName ??
    (
      await tx.customerPortfolioAssignment.findFirst({
        where: {
          customerId: row.customerId,
          branchId: row.branchProfile.branchId,
          effectiveTo: null,
        },
        select: { ownerNameSnapshot: true },
        orderBy: { effectiveFrom: "desc" },
      })
    )?.ownerNameSnapshot ??
    "Cartera de la empresa";
  const values = {
    portfolioOwnerName: portfolio,
    cabinResourceId: cabin.id,
    representativeId: agent.id,
    capacity: cabin.capacity,
  };
  await tx.schedulerVisit.upsert({
    where: { appointmentId: row.id },
    update: values,
    create: { appointmentId: row.id, ...values },
  });
  // Reemplazo atómico de las posiciones de la misma reserva; permite intercambiar sus lugares.
  await tx.schedulerVisitAttendee.deleteMany({
    where: { appointmentId: row.id },
  });
  await tx.schedulerVisitAttendee.createMany({ data: records });
  return visitDto(await scopedAppointment(context, row.id));
}
export async function applyCapture(
  context: Operation,
  appointmentId: string,
  capture: Capture,
  mode: "booking" | "attendance" = "booking",
) {
  const row = await scopedAppointment(context, appointmentId);
  if (mode === "attendance")
    insist(
      !capture.answers && !capture.rememberSpecialist,
      400,
      "El movimiento de asistencia no actualiza las preguntas ni preferencias.",
    );
  if (capture.answers) await saveAnswers(context, row, capture.answers);
  await saveVisit(
    context,
    row,
    capture.visit,
    mode,
    capture.purchaseAuthorizationToken,
  );
  if (capture.rememberSpecialist !== undefined)
    await savePreference(
      context,
      row.customerId,
      capture.rememberSpecialist
        ? capture.visit.visitors[0]!.specialistProfileId
        : null,
    );
}
export async function appointmentContexts(
  context: Operation,
  ids: string[],
): Promise<DesignAppointmentContext[]> {
  const { tx, access } = context;
  const rows = await tx.schedulerAppointment.findMany({
    where: { ...appointmentScope(access), id: { in: ids } },
    include: visitInclude,
  });
  const customerIds = [
    ...new Set(
      rows.flatMap((row) => [
        row.customerId,
        ...(row.visit?.attendees ?? []).flatMap((a) =>
          a.customerId ? [a.customerId] : [],
        ),
      ]),
    ),
  ];
  const clients = await tx.customer.findMany({
    where: { id: { in: customerIds } },
    select: {
      id: true,
      displayName: true,
      phone: true,
      email: true,
      portfolios: {
        where: {
          effectiveTo: null,
          branchId: { in: access.authorizedBranches.map((b) => b.id) },
        },
        select: { ownerNameSnapshot: true },
      },
    },
  });
  const upcoming = await tx.schedulerAppointment.findMany({
    where: {
      ...appointmentScope(access),
      startsAt: { gt: new Date() },
      status: { in: ["PENDING", "RESERVED", "CONFIRMED"] },
      OR: [
        { customerId: { in: customerIds } },
        { visit: { attendees: { some: { customerId: { in: customerIds } } } } },
      ],
    },
    select: {
      id: true,
      customerId: true,
      startsAt: true,
      visit: { select: { attendees: { select: { customerId: true } } } },
    },
    orderBy: { startsAt: "asc" },
  });
  const accounts = await layawayBalances(
    tx,
    customerIds,
    appointmentScope(access),
  );
  return rows.map((row) => {
    const visit = visitDto(row);
    const primary = row.services[0]?.participants[0];
    const people = visit?.visitors ?? [
      {
        id: row.customerId,
        customerId: row.customerId,
        name: row.customer.displayName,
        specialistProfileId: primary?.professionalProfileId ?? "",
        attendanceStatus: "PENDING" as const,
        purchaseKind: null,
        saleAmount: null,
        depositAmount: null,
        saleCategory: null,
        membershipName: null,
        membershipSellerSpecialistProfileId: null,
        settlementStatus: "NOT_APPLICABLE" as const,
        posTicket: null,
      },
    ];
    const attendees = people.map((person) => {
      const client = clients.find((c) => c.id === person.customerId);
      const next = upcoming.find(
        (a) =>
          a.id !== row.id &&
          a.startsAt > row.startsAt &&
          (a.customerId === person.customerId ||
            a.visit?.attendees.some(
              (v) => v.customerId && v.customerId === person.customerId,
            )),
      );
      const specialist =
        row.visit?.attendees.find((a) => a.visitorId === person.id)?.specialist
          .employee.nombreCompleto ??
        primary?.professionalNameSnapshot ??
        null;
      const contact = hasSchedulerCapability(
        access,
        "scheduler/clients",
        "EXCEPTION",
      );
      return {
        visitorId: person.id,
        customerId: person.customerId,
        name: person.name,
        phone: contact
          ? (client?.phone ?? null)
          : client?.phone
            ? "__SCHEDULER_PHONE_RESTRICTED__"
            : null,
        email: contact ? (client?.email ?? null) : null,
        specialistProfileId: person.specialistProfileId || null,
        specialistName: specialist,
        attendanceStatus: person.attendanceStatus ?? "PENDING",
        purchaseKind: person.purchaseKind,
        saleAmount: person.saleAmount ?? 0,
        depositAmount: person.depositAmount ?? 0,
        balanceAmount: (person.saleAmount ?? 0) - (person.depositAmount ?? 0),
        saleCategory: person.saleCategory,
        membershipName: person.membershipName,
        membershipSellerSpecialistName:
          row.visit?.attendees.find(
            (a) =>
              a.specialistProfileId ===
              person.membershipSellerSpecialistProfileId,
          )?.specialist.employee.nombreCompleto ?? null,
        settlementStatus: person.settlementStatus,
        posTicket: person.posTicket,
        portfolioSellerName: client?.portfolios[0]?.ownerNameSnapshot ?? null,
        nextAppointmentId: next?.id ?? null,
        nextAppointmentAt: next?.startsAt.toISOString() ?? null,
      };
    });
    return {
      appointmentId: row.id,
      appointmentOrigin: row.origin,
      attendeeNames: attendees.map((a) => a.name),
      attendees,
      attendingSpecialistProfileIds: [
        ...new Set(
          attendees.flatMap((a) =>
            a.specialistProfileId ? [a.specialistProfileId] : [],
          ),
        ),
      ],
      representativeId: visit?.representativeId ?? null,
      representativeName: visit?.representativeName ?? null,
      representativeRole: visit?.representativeRole ?? null,
      representativeSource: visit?.representativeSource ?? null,
      portfolioSellerName: attendees[0]?.portfolioSellerName ?? null,
      hasPurchase: attendees.some((a) => a.saleAmount > 0),
      purchaseKind:
        attendees.find((a) => a.saleAmount > 0)?.purchaseKind ?? null,
      saleAmount: attendees.reduce((sum, a) => sum + a.saleAmount, 0),
      depositAmount: attendees.reduce((sum, a) => sum + a.depositAmount, 0),
      nextAppointmentId: attendees[0]?.nextAppointmentId ?? null,
      nextAppointmentAt: attendees[0]?.nextAppointmentAt ?? null,
      openLayaways: accounts.filter(
        (v) =>
          v.settlementStatus === "OPEN" &&
          v.sourceStartsAt < row.startsAt.toISOString() &&
          attendees.some((a) => a.customerId === v.customerId),
      ),
    };
  });
}
