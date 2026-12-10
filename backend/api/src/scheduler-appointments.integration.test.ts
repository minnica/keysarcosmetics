import { expireUnansweredAppointments } from "./services/scheduler-confirmation-expiry";
import type {
  DesignAppointmentContext,
  DesignOperationGrant,
  SchedulerAppointmentDto,
  SchedulerCustomerPortalAccessChallengeDto,
  SchedulerCustomerPortalOverviewDto,
  SchedulerCustomerPortalSessionDto,
} from "@cosmetics/types";
import { createServer, type Server } from "node:http";
import { randomInt, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "./app";
import { prisma } from "./prisma/client";

const enabled = process.env["RUN_DATABASE_TESTS"] === "true";
const integrationDescribe = enabled ? describe : describe.skip;
const suffix = `${process.pid}-${Date.now()}`;
const nextFriday = new Date();
const daysUntilFriday = (5 - nextFriday.getUTCDay() + 7) % 7 || 7;
nextFriday.setUTCDate(nextFriday.getUTCDate() + daysUntilFriday);
const bookingDate = nextFriday.toISOString().slice(0, 10);
const password = "Scheduler-Integration-2026";
let server: Server;
let baseUrl: string;
let token: string;
let branchId: string;
let branchProfileId: string;
let staffId: string;
let customerId: string;
let serviceProfileId: string;
let professionalProfileId: string;

async function request<T = unknown>(path: string, init?: RequestInit) {
  const response = await fetch(`${baseUrl}${path}`, init);
  return {
    response,
    body: (await response.json()) as {
      success: boolean;
      data: T;
      message?: string;
    },
  };
}

integrationDescribe("Scheduler appointment concurrency with PostgreSQL", () => {
  beforeAll(async () => {
    process.env["JWT_SECRET"] = "scheduler-integration-secret-with-safe-length";
    const branch = await prisma.sucursal.create({
      data: { nombre: `Scheduler branch ${suffix}` },
    });
    branchId = branch.id;
    const commerce = await prisma.schedulerCommerce.create({
      data: {
        name: `Scheduler commerce ${suffix}`,
        normalizedName: `scheduler commerce ${suffix}`,
      },
    });
    const branchProfile = await prisma.schedulerBranchProfile.create({
      data: {
        branchId,
        commerceId: commerce.id,
        bookingEnabled: true,
        timezone: "America/Mexico_City",
      },
    });
    branchProfileId = branchProfile.id;
    await prisma.schedulerAvailabilityRule.create({
      data: {
        branchProfileId: branchProfile.id,
        kind: "WORKING",
        weekday: "FRIDAY",
        startMinute: 9 * 60,
        endMinute: 18 * 60,
      },
    });
    const employee = await prisma.empleado.create({
      data: {
        nombres: "Scheduler",
        apellidoPaterno: "Integration",
        apellidoMaterno: "Professional",
        nombreCompleto: `Scheduler Professional ${suffix}`,
        banco: "TEST",
        numeroCuenta: suffix,
        puesto: "TEST",
        metaIndividual: 0,
        sucursalId: branchId,
      },
    });
    const professional = await prisma.schedulerProfessionalProfile.create({
      data: {
        employeeId: employee.id,
        branchAssignments: {
          create: { branchProfileId: branchProfile.id },
        },
      },
    });
    professionalProfileId = professional.id;
    const item = await prisma.catalogItem.create({
      data: {
        sku: `SCHEDULER-SERVICE-${suffix}`,
        name: "Servicio concurrencia",
        normalizedName: `servicio concurrencia ${suffix}`,
        kind: "SERVICE",
        published: true,
      },
    });
    const service = await prisma.schedulerServiceProfile.create({
      data: {
        catalogItemId: item.id,
        durationMinutes: 60,
        branchAssignments: {
          create: { branchProfileId: branchProfile.id },
        },
        professionalAssignments: {
          create: {
            branchProfileId: branchProfile.id,
            professionalProfileId: professional.id,
          },
        },
      },
    });
    serviceProfileId = service.id;
    const customer = await prisma.customer.create({
      data: {
        displayName: `Scheduler Customer ${suffix}`,
        normalizedName: `scheduler customer ${suffix}`,
      },
    });
    customerId = customer.id;
    const email = `scheduler-integration-${suffix}@keysar.test`;
    const staff = await prisma.usuario.create({
      data: {
        nombre: "Scheduler Integration Admin",
        email,
        passwordHash: await bcrypt.hash(password, 4),
        rol: "SUPER_ADMIN",
      },
    });
    staffId = staff.id;
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Puerto inválido");
    baseUrl = `http://127.0.0.1:${address.port}`;
    const login = await request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    token = (login.body as { data: { token: string } }).data.token;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
    await prisma.$disconnect();
  });

  it("enforces authentication and exposes the materialized Scheduler bootstrap", async () => {
    const anonymous = await request("/api/scheduler/bootstrap");
    expect(anonymous.response.status).toBe(401);

    const authenticated = await request("/api/scheduler/bootstrap", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(authenticated.response.status).toBe(200);
    expect(authenticated.body).toMatchObject({
      success: true,
      data: { user: { role: "SUPER_ADMIN" } },
    });
  });

  it("replays an idempotent create and rejects a stale version", async () => {
    const body = {
      branchId,
      customerId,
      startsAt: `${bookingDate}T18:00:00.000Z`,
      services: [
        { serviceProfileId, professionalProfileIds: [professionalProfileId] },
      ],
    };
    const idempotencyKey = randomUUID();
    const create = () =>
      request("/api/scheduler/appointments", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify(body),
      });
    const first = await create();
    const replay = await create();
    expect(first.response.status).toBe(201);
    expect(replay.response.status).toBe(200);
    const appointment = (
      first.body as { data: { id: string; version: number } }
    ).data;
    expect(replay.body).toMatchObject({
      data: { id: appointment.id, version: 1 },
    });

    const changed = await request(
      `/api/scheduler/appointments/${appointment.id}/status`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "CONFIRMED", expectedVersion: 1 }),
      },
    );
    expect(changed.response.status).toBe(200);
    const stale = await request(
      `/api/scheduler/appointments/${appointment.id}/status`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "ARRIVED", expectedVersion: 1 }),
      },
    );
    expect(stale.response.status).toBe(409);
    expect(stale.body).toMatchObject({
      success: false,
      data: { code: "VERSION_CONFLICT" },
    });
  });

  it("accepts exactly one request for the last professional slot", async () => {
    const body = {
      branchId,
      customerId,
      startsAt: `${bookingDate}T16:00:00.000Z`,
      services: [
        { serviceProfileId, professionalProfileIds: [professionalProfileId] },
      ],
    };
    const create = (key: string) =>
      request("/api/scheduler/appointments", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        body: JSON.stringify(body),
      });
    const results = await Promise.all([
      create(randomUUID()),
      create(randomUUID()),
    ]);
    expect(results.map(({ response }) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const conflict = results.find(({ response }) => response.status === 409)!;
    expect(conflict.body).toMatchObject({
      success: false,
      data: { code: "PROFESSIONAL_BUSY" },
    });
  });

  it("commits the room, attendee, and personal authorization together and replays a successful booking", async () => {
    const pin = String(randomInt(100000, 1000000));
    await prisma.schedulerSecondaryCredential.create({
      data: { userId: staffId, secretHash: await bcrypt.hash(pin, 4) },
    });
    const cabin = await prisma.schedulerResource.create({
      data: {
        branchProfileId,
        kind: "ROOM",
        name: "Cabina de integración",
        normalizedName: "cabina de integracion",
        capacity: 1,
      },
    });
    const call = <T = unknown>(path: string, body: unknown, key?: string) =>
      request<T>("/api/scheduler" + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          ...(key ? { "idempotency-key": key } : {}),
        },
        body: JSON.stringify(body),
      });
    const issue = await call<DesignOperationGrant>(
      "/workspace/operation-authorizations",
      {
        code: pin,
        purpose: "APPOINTMENT_CREATE",
        targetType: "APPOINTMENT",
        branchId,
      },
    );
    expect(issue.response.status, JSON.stringify(issue.body?.message)).toBe(
      200,
    );
    const grant = issue.body.data.token;
    const visit = {
      cabinResourceId: cabin.id,
      cabinCapacity: 1,
      representativeId: "SCHEDULER:" + staffId,
      visitors: [
        {
          id: randomUUID(),
          customerId,
          name: "Visitante de integración",
          specialistProfileId: professionalProfileId,
          attendanceStatus: "PENDING",
          purchased: null,
          purchaseAmount: null,
          purchaseKind: null,
          saleAmount: null,
          depositAmount: null,
          saleCategory: null,
          membershipName: null,
          membershipSellerSpecialistProfileId: null,
        },
      ],
    };
    const input = {
      branchId,
      customerId,
      startsAt: bookingDate + "T20:00:00.000Z",
      services: [
        {
          serviceProfileId,
          professionalProfileIds: [professionalProfileId],
          resourceIds: [cabin.id],
        },
      ],
      authorizationToken: grant,
      capture: { visit },
    };
    const key = randomUUID();
    const invalid = await call(
      "/appointments",
      { ...input, capture: { visit: { ...visit, cabinCapacity: 2 } } },
      key,
    );
    expect(invalid.response.status).toBe(409);
    expect(
      await prisma.schedulerAppointment.count({
        where: { branchProfileId, startsAt: new Date(input.startsAt) },
      }),
    ).toBe(0);
    const valid = await call<SchedulerAppointmentDto>(
      "/appointments",
      input,
      key,
    );
    expect(valid.response.status, valid.body?.message).toBe(201);
    const appointmentId = valid.body.data.id;
    expect(
      (await call<SchedulerAppointmentDto>("/appointments", input, key)).body
        .data.id,
    ).toBe(appointmentId);
    const contexts = await call<Record<string, DesignAppointmentContext>>(
      "/workspace/appointments/contexts",
      {
        appointmentIds: [appointmentId, randomUUID()],
      },
    );
    expect(contexts.body.data[appointmentId]).toMatchObject({
      appointmentId,
      attendeeNames: ["Visitante de integración"],
      representativeName: "Scheduler Integration Admin",
      hasPurchase: false,
      openLayaways: [],
    });
    expect(Object.keys(contexts.body.data)).toEqual([appointmentId]);
    const movement = await call("/workspace/operation-authorizations/commit", {
      token: grant,
      targetType: "APPOINTMENT",
      targetId: appointmentId,
    });
    expect(movement.body.data).toMatchObject({
      purpose: "APPOINTMENT_CREATE",
      targetId: appointmentId,
      actor: "Scheduler Integration Admin",
    });
    expect(
      (
        await call(
          "/appointments",
          { ...input, startsAt: bookingDate + "T22:00:00.000Z" },
          randomUUID(),
        )
      ).response.status,
    ).toBe(403);
    expect(
      await prisma.schedulerVisitAttendee.count({ where: { appointmentId } }),
    ).toBe(1);
  });

  it("validates customer imports by row and commits a successful batch exactly once", async () => {
    const name = "Importación transaccional " + suffix;
    const phone = String(randomInt(1000000000, 9999999999));
    const row = { rowNumber: 2, input: { displayName: name, phone } };
    const other = {
      rowNumber: 3,
      input: { displayName: name + " dos", phone },
    };
    const send = (mode: "CHECK" | "COMMIT", rows: (typeof row)[]) =>
      request<{ imported: number; issues: Array<{ rowNumber: number }> }>(
        "/api/scheduler/clients/import",
        {
          method: "POST",
          headers: {
            authorization: "Bearer " + token,
            "content-type": "application/json",
          },
          body: JSON.stringify({ branchId, mode, rows }),
        },
      );
    expect((await send("CHECK", [row, other])).body.data.issues).toMatchObject([
      { rowNumber: 3 },
    ]);
    expect((await send("COMMIT", [row, other])).response.status).toBe(409);
    expect(await prisma.customer.count({ where: { displayName: name } })).toBe(
      0,
    );
    expect((await send("COMMIT", [row])).body.data.imported).toBe(1);
    expect((await send("COMMIT", [row])).body.data.imported).toBe(1);
    expect(await prisma.customer.count({ where: { displayName: name } })).toBe(
      1,
    );
  });

  it("keeps standalone deposits on the original sale and leaves POS payments untouched", async () => {
    const pin = String(randomInt(100000, 1000000));
    const secretHash = await bcrypt.hash(pin, 4);
    await prisma.schedulerSecondaryCredential.upsert({
      where: { userId: staffId },
      update: { secretHash },
      create: { userId: staffId, secretHash },
    });
    const commerce = await prisma.schedulerBranchProfile.findUniqueOrThrow({
      where: { id: branchProfileId },
      select: { commerceId: true },
    });
    const local = await prisma.sucursal.create({
      data: { nombre: "Agenda independiente " + suffix, activa: false },
    });
    const profile = await prisma.schedulerBranchProfile.create({
      data: {
        branchId: local.id,
        commerceId: commerce.commerceId,
        standalone: true,
        bookingEnabled: true,
      },
    });
    const now = Date.now();
    const appt = (profileId: string, days: number) =>
      prisma.schedulerAppointment.create({
        data: {
          branchProfileId: profileId,
          customerId,
          timezone: "America/Mexico_City",
          status: "ATTENDED",
          startsAt: new Date(now - days * 86400_000),
          endsAt: new Date(now - days * 86400_000 + 3600000),
        },
      });
    const origin = await appt(profile.id, 6);
    const current = await appt(profile.id, 2);
    await prisma.schedulerVisit.create({
      data: {
        appointmentId: origin.id,
        attendees: {
          create: {
            visitorId: randomUUID(),
            sequence: 0,
            customerId,
            name: "Visitante de prueba",
            specialistProfileId: professionalProfileId,
            attendance: "ATTENDED",
            purchaseKind: "LAYAWAY",
            standaloneSale: true,
            saleRecorded: 500,
            depositRecorded: 100,
          },
        },
      },
    });
    const cashDesk = await appt(branchProfileId, 1);
    const post = <T = unknown>(path: string, body: unknown) =>
      request<T>("/api/scheduler/workspace" + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const issue = () =>
      post<DesignOperationGrant>("/operation-authorizations", {
        code: pin,
        branchId: local.id,
        purpose: "PURCHASE_CAPTURE",
        scopeKey: "PURCHASE_CAPTURE",
        targetType: "LAYAWAY",
        targetId: origin.id,
      });
    const path =
      "/customers/" + customerId + "/layaways/" + origin.id + "/payments";
    const submit = (
      visitAppointmentId: string,
      amount: number,
      authorizationToken: string,
    ) =>
      post<{
        paidAmount: number;
        balanceAmount: number;
        settlementStatus: string;
        payments: unknown[];
      }>(path, { visitAppointmentId, amount, authorizationToken });
    const grant = await issue();
    expect(grant.response.status, grant.body.message).toBe(200);
    const auth = grant.body.data.token;
    expect((await submit(cashDesk.id, 200, auth)).response.status).toBe(409);
    expect((await submit(current.id, 401, auth)).response.status).toBe(409);
    const first = await submit(current.id, 200, auth);
    expect(first.body.data).toMatchObject({
      saleAmount: 500,
      paidAmount: 300,
      balanceAmount: 200,
    });
    expect((await submit(current.id, 200, auth)).response.status).toBe(403);
    const final = await submit(
      current.id,
      200,
      (await issue()).body.data.token,
    );
    expect(final.body.data).toMatchObject({
      saleAmount: 500,
      paidAmount: 500,
      balanceAmount: 0,
      settlementStatus: "PAID",
    });
    expect(final.body.data.payments).toHaveLength(2);
    expect(await prisma.posTicket.count({ where: { customerId } })).toBe(0);
  });

  it("expires unanswered confirmations once, preserving a client who already arrived", async () => {
    const past = new Date(Date.now() - 24 * 3600000),
      start = new Date(past.getTime() - 3600000);
    const create = (fromStatus: "RESERVED" | "ARRIVED") =>
      prisma.schedulerAppointment.create({
        data: {
          branchProfileId,
          customerId,
          timezone: "America/Mexico_City",
          status: "WAITING",
          startsAt: start,
          endsAt: past,
          stateHistory: {
            create: {
              fromStatus,
              toStatus: "WAITING",
              version: 1,
              actorUserId: staffId,
            },
          },
        },
      });
    const unanswered = await create("RESERVED"),
      arrived = await create("ARRIVED");
    await Promise.all([
      expireUnansweredAppointments(),
      expireUnansweredAppointments(),
    ]);
    const canceled = await prisma.schedulerAppointment.findUniqueOrThrow({
      where: { id: unanswered.id },
      include: { stateHistory: { where: { toStatus: "CANCELED" } } },
    });
    expect(canceled.status).toBe("CANCELED");
    expect(canceled.stateHistory).toHaveLength(1);
    expect(canceled.stateHistory[0]).toMatchObject({
      actorUserId: null,
      actorCustomerId: null,
      creadoEn: past,
    });
    expect(
      (
        await prisma.schedulerAppointment.findUniqueOrThrow({
          where: { id: arrived.id },
        })
      ).status,
    ).toBe("WAITING");
  });

  it("allows a client-only operator to authorize recovery within their branch", async () => {
    const email = "recovery-" + suffix + "@keysar.test",
      pin = String(randomInt(100000, 1000000));
    const role = await prisma.position.create({
      data: {
        nombre: "Recuperación " + suffix,
        schedulerScreenPermissions: {
          create: {
            screenKey: "scheduler/clients",
            canRead: true,
            canWrite: true,
          },
        },
      },
    });
    const operator = await prisma.usuario.create({
      data: {
        nombre: "Recuperación agenda",
        email,
        passwordHash: await bcrypt.hash(password, 4),
        rol: "CAPTURISTA",
        sucursalId: branchId,
        agendaAccess: {
          create: {
            positionId: role.id,
            firstName: "Prueba",
            lastName: "Recuperación",
            email,
            branchIds: [branchId],
          },
        },
        schedulerSecondaryCredential: {
          create: { secretHash: await bcrypt.hash(pin, 4) },
        },
      },
    });
    await prisma.schedulerOperationAgent.create({
      data: {
        source: "SCHEDULER",
        externalId: operator.id,
        name: "Prueba Recuperación",
        role: role.nombre,
        allowedPurposes: ["CUSTOMER_RECOVERY_STATUS_CHANGE"],
      },
    });
    const login = await request<{ token: string }>(
      "/api/scheduler/access/login",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      },
    );
    expect(login.response.status).toBe(200);
    const headers = {
      authorization: "Bearer " + login.body.data.token,
      "content-type": "application/json",
    };
    expect(
      (
        await request("/api/scheduler/workspace/authorization-agents", {
          headers,
        })
      ).response.status,
    ).toBe(200);
    const authorize = (purpose: string) =>
      request<DesignOperationGrant>(
        "/api/scheduler/workspace/operation-authorizations",
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            code: pin,
            branchId,
            purpose,
            targetType: "CUSTOMER_RECOVERY",
            targetId: customerId,
          }),
        },
      );
    const grant = await authorize("CUSTOMER_RECOVERY_STATUS_CHANGE");
    expect(grant.response.status, grant.body.message).toBe(200);
    expect((await authorize("APPOINTMENT_CREATE")).response.status).toBe(403);
  });

  it("delivers a one-use portal challenge to the verified address and isolates the resulting session", async () => {
    const address = "client-" + suffix + "@keysar.test";
    await prisma.schedulerCustomerEmail.create({
      data: {
        customerId,
        email: address,
        normalizedEmail: address,
        verifiedAt: new Date(),
      },
    });
    let delivered = "";
    const transport = createServer((req, res) => {
      let body = "";
      req.on("data", (b) => {
        body += b.toString();
      });
      req.on("end", () => {
        const message = JSON.parse(body);
        if (message.destination === address)
          delivered = message.body.match(/\b\d{6}\b/)?.[0] ?? "";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ messageId: randomUUID() }));
      });
    });
    await new Promise<void>((r) => transport.listen(0, "127.0.0.1", r));
    const bound = transport.address();
    if (!bound || typeof bound === "string")
      throw new Error("Puerto no disponible");
    const config = {
      SCHEDULER_MESSAGING_PROVIDER: "http",
      SCHEDULER_MESSAGING_PROVIDER_URL: "http://127.0.0.1:" + bound.port,
      SCHEDULER_MESSAGING_PROVIDER_TOKEN: randomUUID(),
    };
    const old = Object.fromEntries(
      Object.keys(config).map((k) => [k, process.env[k]]),
    );
    Object.assign(process.env, config);
    try {
      const url = "/api/scheduler/customer-portal";
      const post = <T = unknown>(path: string, body: unknown) =>
        request<T>(url + path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const challenge = await post<SchedulerCustomerPortalAccessChallengeDto>(
        "/access",
        { identifier: address },
      );
      expect(challenge.response.status, challenge.body.message).toBe(200);
      expect(delivered.length).toBe(6);
      const path = "/access/" + challenge.body.data.challengeId + "/verify";
      const wrong = delivered === "000000" ? "999999" : "000000";
      expect((await post(path, { code: wrong })).response.status).toBe(401);
      const verified = await post<SchedulerCustomerPortalSessionDto>(path, {
        code: delivered,
      });
      expect(verified.response.status).toBe(200);
      expect((await post(path, { code: delivered })).response.status).toBe(401);
      const session = verified.body.data.portalToken;
      const overview = await request<SchedulerCustomerPortalOverviewDto>(
        url + "/overview",
        {
          headers: { "x-customer-portal-token": session },
        },
      );
      expect(overview.response.status, overview.body.message).toBe(200);
      expect(overview.body.data.customer.id).toBe(customerId);
      expect(
        (
          await request("/api/scheduler/bootstrap", {
            headers: { authorization: "Bearer " + session },
          })
        ).response.status,
      ).toBe(401);
      expect(
        (
          await request(url + "/overview", {
            headers: { authorization: "Bearer " + token },
          })
        ).response.status,
      ).toBe(401);
    } finally {
      for (const [k, v] of Object.entries(old)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await new Promise<void>((r) => transport.close(() => r()));
    }
  });
});
