import { isDeepStrictEqual } from "node:util";
import { Prisma } from "@prisma/client";
import { nextPayrollPeriod } from "./payroll-calculation";

type DeductionLine = {
  employeeId: string;
  employeeName: string;
  loanPayment: Prisma.Decimal;
};

const installmentSelect = {
  id: true,
  loanAdvanceId: true,
  amount: true,
  periodStart: true,
  sequence: true,
  loanAdvance: { select: { employeeId: true, kind: true, requestedAt: true } },
} satisfies Prisma.LoanAdvanceInstallmentSelect;

type Installment = Prisma.LoanAdvanceInstallmentGetPayload<{
  select: typeof installmentSelect;
}>;

type PlannedInstallment = {
  installmentId: string;
  loanId: string;
  kind: Installment["loanAdvance"]["kind"];
  requestedAt: string;
  periodStart: string;
  sequence: number;
  amount: string;
  deferred: string;
};

type SnapshotLine = DeductionLine & { loanInstallmentPlan: Prisma.JsonValue };

export function allocateInstallments(
  lines: DeductionLine[],
  installments: Installment[],
) {
  const remaining = new Map(
    lines.map((line) => [line.employeeId, line.loanPayment]),
  );
  const payments = [];
  const plans = new Map<string, PlannedInstallment[]>();

  // Cálculo, aprobación y pago usan el mismo orden, incluso para cuotas de igual importe.
  const ordered = [...installments].sort(
    (a, b) =>
      a.periodStart.getTime() - b.periodStart.getTime() ||
      a.sequence - b.sequence ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (const installment of ordered) {
    const employeeId = installment.loanAdvance.employeeId;
    const available = remaining.get(employeeId);
    if (!available?.greaterThan(0)) continue;

    const amount = Prisma.Decimal.min(installment.amount, available);
    const deferred = installment.amount.minus(amount);
    payments.push({
      id: installment.id,
      loanId: installment.loanAdvanceId,
      amount,
      deferred,
    });
    const plan = plans.get(employeeId) ?? [];
    plan.push({
      installmentId: installment.id,
      loanId: installment.loanAdvanceId,
      kind: installment.loanAdvance.kind,
      requestedAt: installment.loanAdvance.requestedAt
        .toISOString()
        .slice(0, 10),
      periodStart: installment.periodStart.toISOString().slice(0, 10),
      sequence: installment.sequence,
      amount: amount.toFixed(2),
      deferred: deferred.toFixed(2),
    });
    plans.set(employeeId, plan);
    remaining.set(employeeId, available.minus(amount));
  }

  const missing = lines.find((line) =>
    remaining.get(line.employeeId)?.greaterThan(0),
  );
  if (missing)
    throw new Error(
      `Las cuotas disponibles no cubren el descuento de ${missing.employeeName}. Revisa la corrida y los préstamos.`,
    );
  return { payments, plans };
}

export async function reservePayrollInstallments(
  tx: Prisma.TransactionClient,
  runId: string,
  periodEnd: Date,
  lines: (SnapshotLine & { totalPayment: Prisma.Decimal })[],
) {
  // La edición y cancelación de solicitudes toman el mismo bloqueo antes de modificar cuotas.
  await tx.$queryRaw`
    SELECT id FROM "LoanAdvance" WHERE status = 'PENDING'
      AND "employeeId" IN (${Prisma.join(lines.map((line) => line.employeeId))})
    ORDER BY id FOR UPDATE
  `;
  const installments = await tx.loanAdvanceInstallment.findMany({
    where: {
      status: "SCHEDULED",
      payrollRunId: null,
      periodEnd: { lte: periodEnd },
      loanAdvance: {
        status: "PENDING",
        employeeId: { in: lines.map((l) => l.employeeId) },
      },
    },
    select: installmentSelect,
  });

  const due = new Map<string, Prisma.Decimal>();
  for (const installment of installments) {
    const id = installment.loanAdvance.employeeId;
    due.set(id, installment.amount.plus(due.get(id) ?? 0));
  }
  for (const line of lines) {
    const available = Prisma.Decimal.max(
      0,
      line.totalPayment.plus(line.loanPayment),
    );
    if (
      !Prisma.Decimal.min(available, due.get(line.employeeId) ?? 0).equals(
        line.loanPayment,
      )
    )
      throw new Error(
        `Cambiaron las cuotas de ${line.employeeName}. Recalcula la corrida y revisa el descuento antes de aprobarla.`,
      );
  }

  const { payments, plans } = allocateInstallments(lines, installments);
  for (const line of lines) {
    const expected = line.loanInstallmentPlan;
    if (expected === null) {
      if (line.loanPayment.isZero()) continue;
      throw new Error(
        `Este borrador no tiene el detalle de las cuotas de ${line.employeeName}. Recalcula la corrida antes de aprobarla.`,
      );
    }
    if (!isDeepStrictEqual(expected, plans.get(line.employeeId) ?? []))
      throw new Error(
        `Cambiaron las cuotas de ${line.employeeName}. Recalcula la corrida y revisa en Préstamo / Adelanto qué solicitudes se van a descontar.`,
      );
  }
  if (!payments.length) return;
  const reserved = await tx.loanAdvanceInstallment.updateMany({
    where: {
      id: { in: payments.map((p) => p.id) },
      status: "SCHEDULED",
      payrollRunId: null,
    },
    data: { status: "RESERVED", payrollRunId: runId },
  });
  if (reserved.count !== payments.length)
    throw new Error(
      "Otra corrida modificó estas cuotas. Recalcula y revisa el descuento.",
    );
}

export async function settlePayrollInstallments(
  tx: Prisma.TransactionClient,
  runId: string,
  periodStart: Date,
  paidAt: Date,
  lines: SnapshotLine[],
) {
  const reserved = await tx.loanAdvanceInstallment.findMany({
    where: { payrollRunId: runId, status: "RESERVED" },
    select: installmentSelect,
  });
  const { payments, plans } = allocateInstallments(lines, reserved);
  for (const line of lines) {
    // Una aprobación anterior a la migración ya dejó sus cuotas reservadas.
    if (
      line.loanInstallmentPlan !== null &&
      !isDeepStrictEqual(
        line.loanInstallmentPlan,
        plans.get(line.employeeId) ?? [],
      )
    )
      throw new Error(
        `Las cuotas reservadas de ${line.employeeName} difieren de las aprobadas. Revisa la corrida antes de pagar.`,
      );
  }
  if (payments.length !== reserved.length)
    throw new Error(
      "Hay cuotas reservadas que no corresponden con los descuentos aprobados.",
    );
  if (!payments.length) return;

  const loanIds = [...new Set(payments.map((p) => p.loanId))];
  // Dos quincenas pueden abonar al mismo préstamo. Serializar su saldo y la numeración del remanente.
  await tx.$queryRaw`
    SELECT id FROM "LoanAdvance" WHERE id IN (${Prisma.join(loanIds)}) ORDER BY id FOR UPDATE
  `;
  const values = payments.map(
    (p) => Prisma.sql`(${p.id}::text, ${p.amount}::numeric)`,
  );
  const updated = await tx.$executeRaw`
    UPDATE "LoanAdvanceInstallment" AS i
    SET amount = p.amount, status = 'PAID', "paidAt" = ${paidAt}
    FROM (VALUES ${Prisma.join(values)}) AS p(id, amount)
    WHERE i.id = p.id AND i.status = 'RESERVED' AND i."payrollRunId" = ${runId}
  `;
  if (updated !== payments.length)
    throw new Error(
      "Las cuotas reservadas cambiaron. Actualiza la corrida y revisa su estado.",
    );

  const partial = payments.filter((payment) => payment.deferred.greaterThan(0));
  if (partial.length) {
    const sequences = await tx.loanAdvanceInstallment.groupBy({
      by: ["loanAdvanceId"],
      where: { loanAdvanceId: { in: partial.map((p) => p.loanId) } },
      _max: { sequence: true },
    });
    const last = new Map(
      sequences.map((s) => [s.loanAdvanceId, s._max.sequence ?? 0]),
    );
    const nextPeriod = nextPayrollPeriod(periodStart);
    await tx.loanAdvanceInstallment.createMany({
      data: partial.map((p) => {
        const sequence = (last.get(p.loanId) ?? 0) + 1;
        last.set(p.loanId, sequence);
        return {
          loanAdvanceId: p.loanId,
          sequence,
          ...nextPeriod,
          amount: p.deferred,
        };
      }),
    });
  }

  await tx.$executeRaw`
    UPDATE "LoanAdvance" AS loan
    SET "paidAmount" = totals.paid,
        balance = GREATEST(0, loan."requestedAmount" - totals.paid),
        status = CASE WHEN totals.paid >= loan."requestedAmount"
                      THEN 'PAID'::"LoanAdvanceStatus" ELSE loan.status END,
        "updatedAt" = ${paidAt}
    FROM (
      SELECT "loanAdvanceId", SUM(amount) AS paid FROM "LoanAdvanceInstallment"
      WHERE "loanAdvanceId" IN (${Prisma.join(loanIds)}) AND status = 'PAID'
      GROUP BY "loanAdvanceId"
    ) AS totals
    WHERE loan.id = totals."loanAdvanceId"
  `;
}
