import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { app } from "../app";
import { prisma } from "../prisma/client";
import * as payrollService from "./payroll.service";

const prefix = `settlement-${randomUUID()}`;
const start = new Date("2040-11-16T00:00:00Z");
const end = new Date("2040-11-30T00:00:00Z");
const integration =
  process.env["RUN_DATABASE_TESTS"] === "true" ? describe : describe.skip;

integration("Cierre de nómina por HTTP con PostgreSQL", () => {
  let server: Server;
  let url: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const password = "Payroll-test-password";
    const email = `${prefix}@keysar.test`;
    const user = await prisma.usuario.create({
      data: {
        nombre: "Payroll test",
        email,
        passwordHash: await bcrypt.hash(password, 4),
        rol: "SUPER_ADMIN",
      },
    });
    userId = user.id;
    process.env["JWT_SECRET"] = "integration-test-secret-with-adequate-length";
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Sin puerto de prueba");
    url = `http://127.0.0.1:${address.port}`;
    const login = await fetch(`${url}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(login.status).toBe(200);
    const session = (await login.json()) as { data: { token: string } };
    token = session.data.token;
  });

  afterEach(async () => {
    if (!userId) return;
    const runIds = await prisma.payrollRun.findMany({
      where: { createdById: userId },
      select: { id: true },
    });
    const runs = { in: runIds.map((run) => run.id) };
    const id = { startsWith: prefix };
    await prisma.payrollAuditEvent.deleteMany({
      where: { entityType: "PayrollRun", entityId: runs },
    });
    await prisma.payrollReceipt.deleteMany({
      where: { payrollRunLine: { payrollRunId: runs } },
    });
    await prisma.loanAdvanceInstallment.deleteMany({
      where: { loanAdvanceId: id },
    });
    await prisma.loanAdvance.deleteMany({ where: { id } });
    await prisma.payrollRun.deleteMany({ where: { id: runs } });
    await prisma.empleado.deleteMany({ where: { id } });
  });

  afterAll(async () => {
    if (server)
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
    if (userId) await prisma.usuario.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  async function draft(label: string, amounts: number[]) {
    const runId = `${prefix}-${label}`;
    const people = amounts.map((_, index) => `${runId}-employee-${index}`);
    await prisma.empleado.createMany({
      data: people.map((id, index) => ({
        id,
        nombres: "Prueba",
        apellidoPaterno: "Nómina",
        apellidoMaterno: "Local",
        nombreCompleto: id,
        sueldo: Math.max(1, amounts[index]!) * 2,
        banco: "Banco de prueba",
        numeroCuenta: "1234",
        puesto: "Prueba",
        metaIndividual: 0,
      })),
    });
    await prisma.payrollRun.create({
      data: {
        id: runId,
        createdById: userId,
        mode: "WITH_VAT",
        periodStart: start,
        periodEnd: end,
        payDate: end,
        lines: {
          createMany: {
            data: people.map((id, i) => ({
              employeeId: id,
              employeeName: id,
              loanPayment: amounts[i],
              totalPayment: 0,
            })),
          },
        },
      },
    });
    return { runId, people };
  }

  function action(
    runId: string,
    name: "pay" | "approve" | "cancel" | "recalculate",
  ) {
    return fetch(`${url}/api/payroll/runs/${runId}/${name}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
  }

  it("impide sustituir un adelanto por otro del mismo importe al liberar la quincena anterior", async () => {
    const employeeId = `${prefix}-anticipo`;
    await prisma.empleado.create({
      data: {
        id: employeeId,
        nombres: "Prueba",
        apellidoPaterno: "Nómina",
        apellidoMaterno: "Local",
        nombreCompleto: employeeId,
        puesto: "Prueba",
        sueldo: 200,
        banco: "Banco de prueba",
        numeroCuenta: "1234",
        metaIndividual: 0,
      },
    });
    async function createPeriod(from: string, to: string) {
      const loan = await prisma.loanAdvance.create({
        data: {
          id: `${employeeId}-${from}`,
          employeeId,
          kind: "PAYROLL_ADVANCE",
          requestedAt: new Date(from),
          createdById: userId,
          requestedAmount: 100,
          balance: 100,
          installmentAmount: 100,
          installmentCount: 1,
          installments: {
            create: {
              sequence: 1,
              amount: 100,
              periodStart: new Date(from),
              periodEnd: new Date(to),
            },
          },
        },
        include: { installments: true },
      });
      const response = await fetch(`${url}/api/payroll/runs`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          periodStart: from,
          periodEnd: to,
          payDate: to,
          mode: "WITH_VAT",
        }),
      });
      expect(response.status).toBe(201);
      const body = (await response.json()) as { data: { id: string } };
      return { run: body.data.id, quota: loan.installments[0]!.id };
    }
    const earlier = await createPeriod("2042-10-16", "2042-10-31");
    expect((await action(earlier.run, "approve")).status).toBe(200);
    const later = await createPeriod("2042-11-01", "2042-11-15");
    expect((await action(earlier.run, "cancel")).status).toBe(200);

    const stale = await action(later.run, "approve");
    expect(stale.status).toBe(400);
    expect(await stale.json()).toMatchObject({
      message: expect.stringContaining("Recalcula"),
    });
    expect(
      (await prisma.payrollRun.findUniqueOrThrow({ where: { id: later.run } }))
        .status,
    ).toBe("DRAFT");
    expect(
      await prisma.loanAdvanceInstallment.count({
        where: {
          id: { in: [earlier.quota, later.quota] },
          status: "SCHEDULED",
          payrollRunId: null,
        },
      }),
    ).toBe(2);

    const recalculated = await action(later.run, "recalculate");
    expect(recalculated.status).toBe(200);
    const detail = await fetch(`${url}/api/payroll/runs/${later.run}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(await detail.json()).toMatchObject({
      data: {
        lines: expect.arrayContaining([
          expect.objectContaining({
            employeeId,
            loanInstallmentPlan: [
              expect.objectContaining({
                installmentId: earlier.quota,
                periodStart: "2042-10-16",
                amount: "100.00",
              }),
            ],
          }),
        ]),
      },
    });
    expect((await action(later.run, "approve")).status).toBe(200);
    expect((await action(later.run, "pay")).status).toBe(200);
    expect(
      (
        await prisma.loanAdvanceInstallment.findUniqueOrThrow({
          where: { id: earlier.quota },
        })
      ).status,
    ).toBe("PAID");
    expect(
      (
        await prisma.loanAdvanceInstallment.findUniqueOrThrow({
          where: { id: later.quota },
        })
      ).status,
    ).toBe("SCHEDULED");
  }, 60_000);

  it("reserva y paga una sola vez con dos confirmaciones, conservando el abono parcial al centavo", async () => {
    const amounts = Array.from({ length: 59 }, (_, i) =>
      i === 0 ? 35.55 : i < 17 ? 100 : 0,
    );
    const { runId, people } = await draft("doble", amounts);
    const loans = people.slice(0, 17).map((employeeId, i) => ({
      id: `${runId}-loan-${i}`,
      employeeId,
      createdById: userId,
      requestedAt: start,
      kind: "LOAN" as const,
      requestedAmount: i === 0 ? 130 : 100,
      installmentCount: i === 0 ? 2 : 1,
      installmentAmount: i === 0 ? 109.8 : 100,
      paidAmount: i === 0 ? 20.2 : 0,
      balance: i === 0 ? 109.8 : 100,
    }));
    await prisma.loanAdvance.createMany({ data: loans });
    const firstId = loans[0]!.id;
    await prisma.loanAdvanceInstallment.createMany({
      data: [
        {
          loanAdvanceId: firstId,
          sequence: 1,
          periodStart: new Date("2040-11-01Z"),
          periodEnd: new Date("2040-11-15Z"),
          amount: 20.2,
          status: "PAID",
        },
        ...loans.map((loan, i) => ({
          loanAdvanceId: loan.id,
          sequence: i === 0 ? 2 : 1,
          periodStart: start,
          periodEnd: end,
          amount: loan.installmentAmount,
        })),
      ],
    });
    // Este borrador simula una nómina guardada antes de registrar el detalle de cuotas.
    const legacy = await action(runId, "approve");
    expect(legacy.status).toBe(400);
    expect(await legacy.json()).toMatchObject({
      message: expect.stringContaining("Recalcula"),
    });
    expect((await action(runId, "recalculate")).status).toBe(200);
    const approvals = await Promise.all([
      action(runId, "approve"),
      action(runId, "approve"),
    ]);
    expect(approvals.map((r) => r.status)).toEqual([200, 200]);
    expect(
      await prisma.loanAdvanceInstallment.count({
        where: { payrollRunId: runId, status: "RESERVED" },
      }),
    ).toBe(17);
    const payments = await Promise.all([
      action(runId, "pay"),
      action(runId, "pay"),
    ]);
    expect(payments.map((r) => r.status)).toEqual([200, 200]);
    const paid = await prisma.payrollRun.findUniqueOrThrow({
      where: { id: runId },
    });
    expect(paid.status).toBe("PAID");
    expect(paid.paidAt).not.toBeNull();
    expect(
      await prisma.payrollReceipt.count({
        where: { payrollRunLine: { payrollRunId: runId } },
      }),
    ).toBe(59);
    for (const event of ["APPROVED", "PAID"])
      expect(
        await prisma.payrollAuditEvent.count({
          where: { entityId: runId, action: event },
        }),
      ).toBe(1);
    expect(
      await prisma.loanAdvance.count({
        where: {
          id: { in: loans.map((l) => l.id) },
          status: "PAID",
          balance: 0,
        },
      }),
    ).toBe(16);
    const first = await prisma.loanAdvance.findUniqueOrThrow({
      where: { id: firstId },
      include: { installments: { orderBy: { sequence: "asc" } } },
    });
    expect(first.paidAmount.toFixed(2)).toBe("55.75");
    expect(first.balance.toFixed(2)).toBe("74.25");
    expect(
      first.installments.map((i) => [
        i.sequence,
        i.status,
        i.amount.toFixed(2),
      ]),
    ).toEqual([
      [1, "PAID", "20.20"],
      [2, "PAID", "35.55"],
      [3, "SCHEDULED", "74.25"],
    ]);
    expect(first.installments[2]?.periodStart.toISOString().slice(0, 10)).toBe(
      "2040-12-01",
    );
    expect((await action(runId, "cancel")).status).toBe(400);
  }, 60_000);

  it("revierte un fallo posterior al abono y permite reintentar sin duplicarlo", async () => {
    const { runId, people } = await draft("rollback", [25]);
    const loanId = `${runId}-loan`;
    await prisma.loanAdvance.create({
      data: {
        id: loanId,
        employeeId: people[0]!,
        kind: "LOAN",
        createdById: userId,
        requestedAt: start,
        requestedAmount: 200,
        installmentCount: 2,
        installmentAmount: 100,
        balance: 200,
        installments: {
          create: [
            { sequence: 1, periodStart: start, periodEnd: end, amount: 100 },
            {
              sequence: 2147483647,
              periodStart: new Date("2040-12-01Z"),
              periodEnd: new Date("2040-12-15Z"),
              amount: 100,
            },
          ],
        },
      },
    });
    expect((await action(runId, "recalculate")).status).toBe(200);
    expect((await action(runId, "approve")).status).toBe(200);
    // El siguiente número excede el entero de PostgreSQL después de escribir el abono.
    expect((await action(runId, "pay")).ok).toBe(false);
    const run = await prisma.payrollRun.findUniqueOrThrow({
      where: { id: runId },
    });
    expect(run.status).toBe("APPROVED");
    expect(run.paidAt).toBeNull();
    expect(
      await prisma.loanAdvanceInstallment.count({
        where: { payrollRunId: runId, status: "RESERVED", amount: 100 },
      }),
    ).toBe(1);
    expect(
      await prisma.payrollReceipt.count({
        where: { payrollRunLine: { payrollRunId: runId } },
      }),
    ).toBe(0);
    expect(
      await prisma.payrollAuditEvent.count({
        where: { entityId: runId, action: "PAID" },
      }),
    ).toBe(0);
    await prisma.loanAdvanceInstallment.update({
      where: {
        loanAdvanceId_sequence: { loanAdvanceId: loanId, sequence: 2147483647 },
      },
      data: { sequence: 2 },
    });
    expect((await action(runId, "pay")).status).toBe(200);
    const loan = await prisma.loanAdvance.findUniqueOrThrow({
      where: { id: loanId },
    });
    expect(loan.paidAmount.toFixed(2)).toBe("25.00");
    expect(loan.balance.toFixed(2)).toBe("175.00");
  }, 60_000);

  it("paga una aprobación anterior a la migración con la cuota que ya tenía reservada", async () => {
    const { runId, people } = await draft("aprobada-anterior", [80]);
    await prisma.payrollRun.update({
      where: { id: runId },
      data: { status: "APPROVED", approvedById: userId },
    });
    const loanId = `${runId}-loan`;
    await prisma.loanAdvance.create({
      data: {
        id: loanId,
        employeeId: people[0]!,
        kind: "PAYROLL_ADVANCE",
        createdById: userId,
        requestedAt: start,
        requestedAmount: 80,
        installmentAmount: 80,
        balance: 80,
        installmentCount: 1,
        installments: {
          create: {
            sequence: 1,
            periodStart: start,
            periodEnd: end,
            amount: 80,
            status: "RESERVED",
            payrollRunId: runId,
          },
        },
      },
    });
    expect((await action(runId, "pay")).status).toBe(200);
    const loan = await prisma.loanAdvance.findUniqueOrThrow({
      where: { id: loanId },
    });
    expect(loan.status).toBe("PAID");
    expect(loan.balance.toFixed(2)).toBe("0.00");
  });

  it("entrega solo el total a una cuenta con acceso a Resumen y sin acceso a Préstamos", async () => {
    const { runId, people } = await draft("solo-resumen", [25]);
    await prisma.payrollRunLine.updateMany({
      where: { payrollRunId: runId },
      data: {
        loanInstallmentPlan: [
          { installmentId: "visibilidad-de-prueba", amount: "25.00" },
        ],
      },
    });
    const position = await prisma.position.create({
      data: {
        nombre: `${prefix}-puesto`,
        payrollScreenPermissions: {
          create: { screenKey: "payroll/resumen", allowed: true },
        },
      },
    });
    const email = `${prefix}-lector@local.test`;
    const password = "Lectura-local-123";
    try {
      await prisma.empleado.update({
        where: { id: people[0]! },
        data: { positionId: position.id },
      });
      await prisma.usuario.create({
        data: {
          nombre: "Lector",
          email,
          rol: "CAPTURISTA",
          empleadoId: people[0]!,
          passwordHash: await bcrypt.hash(password, 4),
        },
      });
      const login = await fetch(`${url}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const session = (await login.json()) as { data: { token: string } };
      const response = await fetch(`${url}/api/payroll/runs/${runId}`, {
        headers: { authorization: `Bearer ${session.data.token}` },
      });
      expect(response.status).toBe(200);
      const summary = (await response.json()) as {
        data: { lines: Record<string, unknown>[] };
      };
      expect(summary.data.lines[0]?.loanPayment).toBe("25");
      expect(summary.data.lines[0]).not.toHaveProperty("loanInstallmentPlan");
    } finally {
      await prisma.usuario.deleteMany({ where: { email } });
      await prisma.empleado.update({
        where: { id: people[0]! },
        data: { positionId: null },
      });
      await prisma.position.delete({ where: { id: position.id } });
    }
  });

  it("serializa la edición de un adelanto con la aprobación que reserva su cuota", async () => {
    const { runId, people } = await draft("edicion-concurrente", [80]);
    const loan = await prisma.loanAdvance.create({
      data: {
        id: `${runId}-loan`,
        employeeId: people[0]!,
        kind: "PAYROLL_ADVANCE",
        createdById: userId,
        requestedAt: start,
        requestedAmount: 80,
        installmentAmount: 80,
        balance: 80,
        installmentCount: 1,
        installments: {
          create: {
            sequence: 1,
            periodStart: start,
            periodEnd: end,
            amount: 80,
          },
        },
      },
      include: { installments: true },
    });
    expect((await action(runId, "recalculate")).status).toBe(200);
    const endpoint = `${url}/api/payroll/loans/${loan.id}`;
    const headers = {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    };
    const [approval, edit] = await Promise.all([
      action(runId, "approve"),
      fetch(endpoint, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          employeeId: people[0],
          kind: "PAYROLL_ADVANCE",
          requestedAt: "2040-11-16",
          requestedAmount: 80,
          installmentCount: 1,
          firstPeriodStart: "2040-11-16",
        }),
      }),
    ]);
    expect([approval.status, edit.status].sort()).toEqual([200, 400]);
    const [item] = await prisma.loanAdvanceInstallment.findMany({
      where: { loanAdvanceId: loan.id },
    });
    if (approval.ok) {
      expect(item?.id).toBe(loan.installments[0]!.id);
    } else {
      expect(item?.id).not.toBe(loan.installments[0]!.id);
      expect(item?.status).toBe("SCHEDULED");
      expect((await action(runId, "recalculate")).status).toBe(200);
      expect((await action(runId, "approve")).status).toBe(200);
    }
    expect((await fetch(endpoint, { method: "DELETE", headers })).status).toBe(
      400,
    );
    expect(
      await prisma.loanAdvanceInstallment.count({
        where: {
          loanAdvanceId: loan.id,
          payrollRunId: runId,
          status: "RESERVED",
        },
      }),
    ).toBe(1);
  });

  it("rechaza un borrador cuyo descuento cambió y conserva las cuotas disponibles", async () => {
    const { runId, people } = await draft("desactualizado", [25]);
    await prisma.payrollRunLine.updateMany({
      where: { payrollRunId: runId },
      data: { totalPayment: 75 },
    });
    await prisma.loanAdvance.create({
      data: {
        id: `${runId}-loan`,
        employeeId: people[0]!,
        kind: "LOAN",
        createdById: userId,
        requestedAt: start,
        requestedAmount: 60,
        installmentAmount: 60,
        balance: 60,
        installmentCount: 1,
        installments: {
          create: {
            sequence: 1,
            periodStart: start,
            periodEnd: end,
            amount: 60,
          },
        },
      },
    });
    const result = await action(runId, "approve");
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({
      message: expect.stringContaining("Recalcula la corrida"),
    });
    expect(
      (await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } }))
        .status,
    ).toBe("DRAFT");
    expect(
      await prisma.loanAdvanceInstallment.count({
        where: { loanAdvanceId: `${runId}-loan`, status: "SCHEDULED" },
      }),
    ).toBe(1);
  });

  it("indica cómo verificar la nómina cuando Prisma pierde la transacción", async () => {
    const { runId } = await draft("interrumpida", [0]);
    expect((await action(runId, "approve")).status).toBe(200);
    const interrupted = vi
      .spyOn(payrollService, "payPayrollRun")
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("Transaction not found", {
          code: "P2028",
          clientVersion: Prisma.prismaVersion.client,
        }),
      );
    try {
      const result = await action(runId, "pay");
      expect(result.status).toBe(503);
      expect(await result.json()).toMatchObject({
        success: false,
        message: expect.stringContaining("revisa el estado de la nómina"),
      });
    } finally {
      interrupted.mockRestore();
    }
    expect(
      (await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } }))
        .status,
    ).toBe("APPROVED");
  });

  it("serializa pagar y cancelar una misma corrida", async () => {
    const { runId } = await draft("cancelar", [0]);
    expect((await action(runId, "approve")).status).toBe(200);
    const results = await Promise.all([
      action(runId, "pay"),
      action(runId, "cancel"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    const { status } = await prisma.payrollRun.findUniqueOrThrow({
      where: { id: runId },
    });
    const paid = status === "PAID";
    expect(["PAID", "CANCELED"]).toContain(status);
    expect(
      await prisma.payrollReceipt.count({
        where: { payrollRunLine: { payrollRunId: runId } },
      }),
    ).toBe(paid ? 1 : 0);
    expect(
      await prisma.payrollAuditEvent.count({
        where: { entityId: runId, action: paid ? "CANCELED" : "PAID" },
      }),
    ).toBe(0);
  });
});
