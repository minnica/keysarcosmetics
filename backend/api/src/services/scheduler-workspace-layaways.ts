import type {
  DesignCustomerLayawaySummary,
  DesignLayawayPayment,
} from "@cosmetics/types";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  appointmentScope,
  insist,
  type Operation,
  type Tx,
} from "./scheduler-workspace";
import { authorizeMutation } from "./scheduler-workspace-access";
import { scheduleRuleMessages } from "./scheduler-notification-rules";

const ledger = {
  visit: {
    include: {
      appointment: {
        select: {
          id: true,
          startsAt: true,
          branchProfile: { select: { branch: { select: { nombre: true } } } },
        },
      },
      paymentsFrom: { orderBy: { createdAt: "asc" } },
    },
  },
  ticket: {
    include: {
      paymentOperations: {
        where: { kind: "LAYAWAY_PAYMENT", reversedBy: null },
        include: { actorCredential: { select: { alias: true } } },
        orderBy: { creadoEn: "asc" },
      },
    },
  },
} satisfies Prisma.SchedulerVisitAttendeeInclude;

export async function layawayBalances(
  tx: Tx,
  customers: string[],
  scope: Prisma.SchedulerAppointmentWhereInput,
): Promise<DesignCustomerLayawaySummary[]> {
  if (!customers.length) return [];
  const entries = await tx.schedulerVisitAttendee.findMany({
    where: {
      customerId: { in: customers },
      purchaseKind: "LAYAWAY",
      visit: { appointment: scope },
    },
    include: ledger,
  });
  return entries.flatMap((v) => {
    const customerId = v.customerId;
    if (
      !customerId ||
      (!v.standaloneSale &&
        (!v.ticket || !["LAYAWAY", "COMPLETED"].includes(v.ticket.status)))
    )
      return [];
    const source = v.visit.appointment;
    const recorded = v.visit.paymentsFrom.filter(
      (p) => p.customerId === customerId,
    );
    const sale = Number(v.ticket?.total ?? v.saleRecorded);
    const paid = v.ticket
      ? Number(v.ticket.amountPaid)
      : Number(v.depositRecorded) +
        recorded.reduce((sum, p) => sum + Number(p.amount), 0);
    const balance = Math.max(0, Math.round((sale - paid) * 100) / 100);
    const payments: DesignLayawayPayment[] = recorded.map((p) => ({
      id: p.id,
      sourceAppointmentId: source.id,
      visitAppointmentId: p.visitAppointmentId,
      customerId,
      amount: Number(p.amount),
      kind: p.kind === "SETTLEMENT" ? "SETTLEMENT" : "PAYMENT",
      actorId: p.actorId,
      actorName: p.actorName,
      actorRole: p.actorRole,
      createdAt: p.createdAt.toISOString(),
    }));
    const operations = v.ticket?.paymentOperations ?? [];
    for (const [index, p] of operations.entries())
      if (!recorded.some((r) => r.posPaymentOperationId === p.id))
        payments.push({
          id: p.id,
          sourceAppointmentId: source.id,
          visitAppointmentId: "",
          customerId,
          amount: Number(p.amount),
          kind:
            index === operations.length - 1 && balance === 0
              ? "SETTLEMENT"
              : "PAYMENT",
          actorId: p.actorCredentialId,
          actorName: p.actorCredential.alias,
          actorRole: "POS",
          createdAt: p.creadoEn.toISOString(),
        });
    return [
      {
        sourceAppointmentId: source.id,
        customerId,
        customerName: v.name,
        sourceStartsAt: source.startsAt.toISOString(),
        branchName: source.branchProfile.branch.nombre,
        saleAmount: sale,
        paidAmount: paid,
        balanceAmount: balance,
        settlementStatus: balance > 0 ? ("OPEN" as const) : ("PAID" as const),
        payments: payments.sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      },
    ];
  });
}
async function paymentVisit(c: Operation, customerId: string, id: string) {
  const row = await c.tx.schedulerAppointment.findFirst({
    where: {
      ...appointmentScope(c.access),
      id,
      OR: [{ customerId }, { visit: { attendees: { some: { customerId } } } }],
    },
    include: {
      branchProfile: { select: { branchId: true, standalone: true } },
      visit: {
        select: {
          attendees: { where: { customerId }, select: { attendance: true } },
        },
      },
    },
  });
  insist(row, 404, "La visita de esta clienta no está disponible.");
  return row;
}
export async function openLayaways(
  c: Operation,
  customerId: string,
  visitId: string,
) {
  const visit = await paymentVisit(c, customerId, visitId);
  return (
    await layawayBalances(c.tx, [customerId], {
      ...appointmentScope(c.access),
      startsAt: { lt: visit.startsAt },
    })
  ).filter((v) => v.settlementStatus === "OPEN");
}
export async function recordLayawayPayment(
  c: Operation,
  customerId: string,
  sourceId: string,
) {
  const input = z
    .object({
      visitAppointmentId: z.string().uuid(),
      amount: z.number().positive().max(999999999).multipleOf(0.01),
      authorizationToken: z.string().length(64),
    })
    .strict()
    .parse(c.req.body);
  const current = await paymentVisit(c, customerId, input.visitAppointmentId);
  const source = await paymentVisit(c, customerId, sourceId);
  insist(
    source.startsAt < current.startsAt &&
      ["ARRIVED", "ATTENDED"].includes(
        current.visit?.attendees[0]?.attendance ?? current.status,
      ),
    409,
    "El abono requiere una visita posterior con asistencia de la clienta.",
  );
  insist(
    source.branchProfile.standalone && current.branchProfile.standalone,
    409,
    "Los pagos de esta sucursal se consultan desde el POS. La agenda aún no tiene habilitado el registro de abonos de caja.",
  );
  const scope = { ...appointmentScope(c.access), id: sourceId };
  const [before] = await layawayBalances(c.tx, [customerId], scope);
  insist(
    before &&
      before.settlementStatus === "OPEN" &&
      input.amount <= before.balanceAmount,
    409,
    "El importe supera el saldo disponible o el apartado ya está liquidado.",
  );
  const agent = await authorizeMutation(
    c,
    input.authorizationToken,
    "PURCHASE_CAPTURE",
    sourceId,
    current.branchProfile.branchId,
    "PURCHASE_CAPTURE",
    "LAYAWAY",
  );
  await c.tx.schedulerVisit.upsert({
    where: { appointmentId: current.id },
    create: { appointmentId: current.id },
    update: {},
  });
  await c.tx.schedulerVisitPayment.create({
    data: {
      sourceAppointmentId: sourceId,
      visitAppointmentId: current.id,
      customerId,
      amount: input.amount,
      kind: input.amount === before.balanceAmount ? "SETTLEMENT" : "PAYMENT",
      actorId: agent.id,
      actorName: agent.name,
      actorRole: agent.role,
    },
  });
  if (customerId === current.customerId)
    await scheduleRuleMessages(c.tx, current.id, "PAYMENT_RECEIVED");
  const [after] = await layawayBalances(c.tx, [customerId], scope);
  return after;
}
