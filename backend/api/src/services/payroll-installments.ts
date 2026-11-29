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
  loanAdvance: { select: { employeeId: true } },
} satisfies Prisma.LoanAdvanceInstallmentSelect;

const installmentOrder = [
  { periodStart: "asc" },
  { sequence: "asc" },
  { id: "asc" },
] satisfies Prisma.LoanAdvanceInstallmentOrderByWithRelationInput[];

type Installment = Prisma.LoanAdvanceInstallmentGetPayload<{
  select: typeof installmentSelect;
}>;

function allocateInstallments(
  lines: DeductionLine[],
  installments: Installment[],
) {
  const remaining = new Map(
    lines.map((line) => [line.employeeId, line.loanPayment]),
  );
  const payments = [];

  for (const installment of installments) {
    const employeeId = installment.loanAdvance.employeeId;
    const available = remaining.get(employeeId);
    if (!available?.greaterThan(0)) continue;

    const amount = Prisma.Decimal.min(installment.amount, available);
    payments.push({
      id: installment.id,
      loanId: installment.loanAdvanceId,
      amount,
      deferred: installment.amount.minus(amount),
    });
    remaining.set(employeeId, available.minus(amount));
  }

  const missing = lines.find((line) =>
    remaining.get(line.employeeId)?.greaterThan(0),
  );
  if (missing)
    throw new Error(
      `Las cuotas disponibles no cubren el descuento de ${missing.employeeName}. Revisa la corrida y los préstamos.`,
    );
  return payments;
}

export async function reservePayrollInstallments(
  tx: Prisma.TransactionClient,
  runId: string,
  periodEnd: Date,
  lines: (DeductionLine & { totalPayment: Prisma.Decimal })[],
) {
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
    orderBy: installmentOrder,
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

  const payments = allocateInstallments(lines, installments);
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
  lines: DeductionLine[],
) {
  const reserved = await tx.loanAdvanceInstallment.findMany({
    where: { payrollRunId: runId, status: "RESERVED" },
    select: installmentSelect,
    orderBy: installmentOrder,
  });
  const payments = allocateInstallments(lines, reserved);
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
