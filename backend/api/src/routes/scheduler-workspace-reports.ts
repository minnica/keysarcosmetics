import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  SCHEDULER_APPOINTMENT_STATUSES,
  type DesignCommissionCut,
  type DesignCommissionScheme,
  type DesignCustomerRecoveryCase,
} from "@cosmetics/types";
import {
  advancedCustomerSearch,
  buildCabinSalesReport,
  buildSalesProjectionReport,
  buildCommissionReport,
  customerDuplicateCandidates,
  customerRecoveryCases,
  customerRecoveryPurchaseReport,
} from "../services/scheduler-report-calculations";
import {
  reportData,
  recoveryDefaults,
} from "../services/scheduler-workspace-report-data";
import {
  authorizeMutation,
  visibleAgents,
} from "../services/scheduler-workspace-access";
import {
  endpoint,
  branchIds,
  ensureCommerce,
  saveConfiguration,
  configuration,
  day,
  id,
  insist,
  type Operation,
} from "../services/scheduler-workspace";
const ids = z.array(id).max(500);
const branches = z.object({ branchIds: ids });
const range = branches.extend({ dateFrom: day, dateTo: day });
const reportScreen = "scheduler/reports/sales";
const clients = "scheduler/clients";
const configScreen = "scheduler/administration/commissions";
const advanced = branches.extend({
  query: z.string().max(200),
  sourceId: id.optional(),
  noAppointmentWithinDays: z.number().int().positive().optional(),
  appointmentStatuses: z.array(z.enum(SCHEDULER_APPOINTMENT_STATUSES)),
  serviceProfileIds: ids,
  birthdayMonth: z.number().int().min(1).max(12).optional(),
  sellerNames: ids,
  customFields: z
    .array(z.object({ definitionId: id, value: z.string().max(1000) }))
    .max(100),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(5000),
});
const cabin = range.extend({
  cabinResourceId: id.optional(),
  status: z.enum(SCHEDULER_APPOINTMENT_STATUSES).optional(),
  purchaseKind: z.enum(["NONE", "FULL", "LAYAWAY"]).optional(),
  serviceProfileId: id.optional(),
  marketingType: z.enum(["STANDARD", "PROMOTION", "CAMPAIGN"]).optional(),
  specialistProfileId: id.optional(),
  sellerName: id.optional(),
  minSaleAmount: z.number().nonnegative().optional(),
  maxSaleAmount: z.number().nonnegative().optional(),
  query: z.string().max(220).optional(),
});
const commission = range.extend({ employeeIds: ids.optional() });
const scheme = z.object({
  id: id.optional(),
  commerceId: id,
  name: z.string().trim().min(1).max(160),
  period: z.enum(["DAY", "WEEK", "FORTNIGHT", "MONTH"]),
  calculationScope: z.enum(["INDIVIDUAL", "BRANCH_TOTAL", "COMPANY_TOTAL"]),
  customerSegment: z.enum(["ALL", "NEW", "RETURNING", "RECOVERED"]),
  active: z.boolean(),
  employeeIds: ids.min(1),
  viewerProfileIds: ids.min(1),
  expectedVersion: z.number().int().positive().optional(),
  rules: z
    .array(
      z.object({
        mode: z.enum([
          "ATTENDED_APPOINTMENT",
          "SALES_AMOUNT",
          "MEMBERSHIP_SALES",
        ]),
        amount: z.number().finite().nonnegative(),
        percentage: z.number().finite().min(0).max(100),
      }),
    )
    .min(1)
    .max(3),
});
async function recoveryTeams(ctx: Operation, selected: string[]) {
  const groups = await ctx.tx.schedulerProfessionalGroup.findMany({
    where: {
      active: true,
      branchProfile: { branchId: { in: branchIds(ctx.access, selected) } },
    },
    include: {
      branchProfile: { select: { branchId: true } },
      members: {
        where: { active: true },
        include: {
          professionalProfile: {
            include: { employee: { select: { id: true } } },
          },
        },
      },
    },
  });
  const agents = await visibleAgents(ctx.tx, ctx.access);
  const users = await ctx.tx.usuario.findMany({
    where: {
      id: {
        in: agents
          .filter((a) => a.source === "SCHEDULER")
          .map((a) => a.externalId),
      },
    },
    select: { id: true, empleadoId: true },
  });
  return groups.map((g) => {
    const employees = g.members.map((m) => m.professionalProfile.employee.id);
    const members = users.filter(
      (u) => u.empleadoId && employees.includes(u.empleadoId),
    );
    return {
      id: g.id,
      branchId: g.branchProfile.branchId,
      name: g.name,
      memberAgentIds: agents
        .filter(
          (a) =>
            a.source === "SCHEDULER" &&
            members.some((u) => u.id === a.externalId),
        )
        .map((a) => a.id),
      active: g.active,
      updatedAt: g.actualizadoEn.toISOString(),
    };
  });
}
export function mountWorkspaceReports(router: Router) {
  endpoint(
    router,
    "post",
    "/customers/advanced-search",
    clients,
    "READ",
    async (c) => {
      const input = advanced.parse(c.req.body);
      return advancedCustomerSearch(
        await reportData(c, input.branchIds),
        input,
      );
    },
  );
  endpoint(
    router,
    "post",
    "/customers/duplicates",
    clients,
    "READ",
    async (c) => {
      const input = branches.parse(c.req.body);
      return customerDuplicateCandidates(
        await reportData(c, input.branchIds),
        input.branchIds,
      );
    },
  );
  endpoint(
    router,
    "post",
    "/reports/cabin-sales",
    reportScreen,
    "READ",
    async (c) => {
      const input = cabin.parse(c.req.body);
      return buildCabinSalesReport(
        await reportData(c, input.branchIds, false),
        input,
      );
    },
  );
  endpoint(
    router,
    "post",
    "/reports/sales-projections",
    reportScreen,
    "READ",
    async (c) => {
      const input = branches
        .extend({
          targetMonth: z.string().regex(/^\d{4}-(0[1-9]|1[012])$/),
          lookbackMonths: z.union([z.literal(3), z.literal(6), z.literal(12)]),
        })
        .parse(c.req.body);
      return buildSalesProjectionReport(
        await reportData(c, input.branchIds, false),
        input,
      );
    },
  );
  for (const kind of [
    "recovery",
    "recovery-purchases",
    "recovery-teams",
  ] as const)
    endpoint(
      router,
      "post",
      "/customers/" + kind,
      clients,
      "READ",
      async (c) => {
        const input = branches.parse(c.req.body);
        if (kind === "recovery-teams") return recoveryTeams(c, input.branchIds);
        const data = await reportData(c, input.branchIds);
        return kind === "recovery"
          ? customerRecoveryCases(data, input.branchIds)
          : customerRecoveryPurchaseReport(data, input.branchIds);
      },
    );
  endpoint(
    router,
    "get",
    "/customers/recovery-settings",
    clients,
    "READ",
    async (ctx) => {
      const branchId = id.parse(ctx.req.query["branchId"]);
      branchIds(ctx.access, [branchId]);
      return (
        (await configuration(ctx.tx, "RECOVERY_SETTINGS", branchId, "rules"))
          ?.value ?? recoveryDefaults(branchId)
      );
    },
  );
  endpoint(
    router,
    "put",
    "/customers/recovery-settings",
    clients,
    "ADMIN",
    async (ctx) => {
      const days = z.number().int().min(0).max(3650);
      const input = z
        .object({
          branchId: id,
          neverAttendedDays: days,
          membershipEndedDays: days,
          treatmentEndedDays: days,
          updatedAt: z.string().optional(),
        })
        .parse(ctx.req.body);
      branchIds(ctx.access, [input.branchId]);
      const prev = await configuration(
        ctx.tx,
        "RECOVERY_SETTINGS",
        input.branchId,
        "rules",
      );
      if (prev)
        insist(
          (prev.value as { updatedAt: string }).updatedAt === input.updatedAt,
          409,
          "La configuración cambió.",
        );
      const result = { ...input, updatedAt: new Date().toISOString() };
      await saveConfiguration(
        ctx,
        "RECOVERY_SETTINGS",
        input.branchId,
        "rules",
        result,
        prev?.version ?? 0,
      );
      return result;
    },
  );
  for (const assignment of [true, false])
    endpoint(
      router,
      "put",
      "/customers/recovery/:id" + (assignment ? "/assignment" : ""),
      clients,
      "WRITE",
      async (ctx) => {
        const data = await reportData(ctx);
        const prev = customerRecoveryCases(data, data.branchIds).find(
          (c) => c.id === ctx.req.params["id"],
        );
        insist(prev, 404, "Caso fuera de alcance.");
        const now = new Date().toISOString();
        const agents = await visibleAgents(ctx.tx, {
          ...ctx.access,
          authorizedBranches: ctx.access.authorizedBranches.filter(
            (b) => b.id === prev.branchId,
          ),
        });
        let next: DesignCustomerRecoveryCase;
        if (assignment) {
          const input = z
            .object({ mode: z.enum(["TEAM", "AGENT"]), targetId: id })
            .parse(ctx.req.body);
          const agent = agents.find((a) => a.id === input.targetId && a.active);
          const team = (await recoveryTeams(ctx, [prev.branchId])).find(
            (t) => t.id === input.targetId,
          );
          insist(
            input.mode === "TEAM" ? team : agent,
            400,
            "Asignación fuera de alcance.",
          );
          next = {
            ...prev,
            assignedAt: now,
            updatedAt: now,
            ...(input.mode === "TEAM"
              ? {
                  assignedTeamId: team!.id,
                  assignedTeamName: team!.name,
                  assignedAgentId: null,
                  assignedAgentName: null,
                }
              : { assignedAgentId: agent!.id, assignedAgentName: agent!.name }),
          };
        } else {
          const input = z
            .object({
              status: z.enum(["PENDING", "RECOVERED", "LOST"]),
              notes: z.string().trim().min(5).max(4000),
              recoveryAgentId: id,
              authorizationToken: id,
            })
            .parse(ctx.req.body);
          const assigned = agents.find(
            (a) => a.id === input.recoveryAgentId && a.active,
          );
          insist(assigned, 400, "Agente fuera de alcance.");
          const actor = await authorizeMutation(
            ctx,
            input.authorizationToken,
            "CUSTOMER_RECOVERY_STATUS_CHANGE",
            prev.id,
            prev.branchId,
            undefined,
            "CUSTOMER_RECOVERY",
          );
          next = {
            ...prev,
            status: input.status,
            updatedAt: now,
            history: [
              ...prev.history,
              {
                id: randomUUID(),
                fromStatus: prev.status,
                toStatus: input.status,
                notes: input.notes,
                recoveryAgentId: assigned.id,
                recoveryAgentName: assigned.name,
                recoveryAgentRole: assigned.role,
                actorName: actor.name,
                actorRole: actor.role,
                createdAt: now,
              },
            ],
          };
        }
        await saveConfiguration(ctx, "RECOVERY_CASE", prev.branchId, prev.id, {
          ...next,
          phone: null,
        });
        return next;
      },
    );
  endpoint(
    router,
    "get",
    "/commission-schemes",
    configScreen,
    "READ",
    async (ctx) => (await reportData(ctx, undefined, false)).commissionSchemes,
  );
  for (const method of ["post", "put"] as const)
    endpoint(
      router,
      method,
      "/commission-schemes" + (method === "put" ? "/:id" : ""),
      configScreen,
      "ADMIN",
      async (ctx) => {
        const input = scheme.parse(ctx.req.body);
        await ensureCommerce(ctx.tx, ctx.access, input.commerceId);
        const key =
          method === "put" ? id.parse(ctx.req.params["id"]) : randomUUID();
        const cfg = await configuration(
          ctx.tx,
          "COMMISSION_SCHEME",
          input.commerceId,
          key,
        );
        if (method === "put")
          insist(
            cfg && cfg.version === input.expectedVersion,
            409,
            "El esquema cambió.",
          );
        const data = await reportData(ctx, undefined, false);
        const staff = data.catalog.professionals.filter((p) =>
          input.employeeIds.includes(p.employeeId),
        );
        insist(
          new Set(staff.map((p) => p.employeeId)).size ===
            new Set(input.employeeIds).size,
          400,
          "Especialista fuera de alcance.",
        );
        const viewers = await visibleAgents(ctx.tx, ctx.access);
        insist(
          input.viewerProfileIds.every((id) =>
            viewers.some(
              (v) => v.externalId === id && v.source === "SCHEDULER",
            ),
          ),
          400,
          "Perfil de consulta desconocido.",
        );
        const result: DesignCommissionScheme = {
          ...input,
          id: key,
          employeeNames: staff.map((p) => p.name),
          currentVersion: (cfg?.version ?? 0) + 1,
          effectiveFrom: new Date().toISOString(),
          effectiveTo: null,
        };
        await saveConfiguration(
          ctx,
          "COMMISSION_SCHEME",
          input.commerceId,
          key,
          result,
          cfg?.version ?? 0,
        );
        return result;
      },
    );
  endpoint(
    router,
    "post",
    "/reports/commissions",
    reportScreen,
    "READ",
    async (ctx) => {
      const input = commission.parse(ctx.req.body);
      return buildCommissionReport(
        await reportData(ctx, input.branchIds),
        input,
      );
    },
  );
  endpoint(
    router,
    "get",
    "/commission-cuts",
    reportScreen,
    "READ",
    async (ctx) => {
      const rows = await ctx.tx.schedulerWorkspaceConfiguration.findMany({
        where: { scope: ctx.access.userId, kind: "COMMISSION_CUT" },
        orderBy: { createdAt: "desc" },
      });
      return rows
        .map((r) => r.value as unknown as DesignCommissionCut)
        .filter((c) =>
          c.report.filters.branchIds.every((b) =>
            branchIds(ctx.access).includes(b),
          ),
        );
    },
  );
  endpoint(
    router,
    "post",
    "/commission-cuts",
    reportScreen,
    "EXPORT",
    async (ctx) => {
      const input = commission.parse(ctx.req.body);
      const report = buildCommissionReport(
        await reportData(ctx, input.branchIds),
        input,
      );
      const cut = {
        id: randomUUID(),
        label: input.dateFrom + " – " + input.dateTo,
        createdAt: new Date().toISOString(),
        createdByName: ctx.access.name,
        report,
      };
      await saveConfiguration(
        ctx,
        "COMMISSION_CUT",
        ctx.access.userId,
        cut.id,
        cut,
        0,
      );
      return cut;
    },
  );
}
