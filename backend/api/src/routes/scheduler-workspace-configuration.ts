import { randomUUID } from "node:crypto";
import type { Router } from "express";
import { z } from "zod";
import {
  SCHEDULER_APPOINTMENT_STATUSES,
  SCHEDULER_WEEKDAYS,
  type DesignStatusDefinition,
  type DesignStatusDefinitionRevision,
  type DesignBranchCommercialModel,
  type DesignSmartPricingStrategy,
} from "@cosmetics/types";
import { consumeSchedulerAuthorization } from "../services/scheduler-access";
import {
  isValidIanaTimezone,
  normalizeSchedulerCatalogName,
} from "../services/scheduler-operations";
import {
  branchIds,
  configuration,
  endpoint,
  ensureCommerce,
  id,
  insist,
  saveConfiguration,
  type Operation,
} from "../services/scheduler-workspace";
const statusLabels = [
  "Pendiente",
  "Reservada",
  "Confirmada",
  "Llegó",
  "En espera",
  "Atendida",
  "No asistió",
  "Cancelada",
];
const defaults: Record<string, [string, string]> = {
  PENDING: [statusLabels[0]!, "#d8a54a"],
  RESERVED: [statusLabels[1]!, "#6485a8"],
  CONFIRMED: [statusLabels[2]!, "#4f8b73"],
  ARRIVED: [statusLabels[3]!, "#9274a5"],
  WAITING: [statusLabels[4]!, "#c1835b"],
  ATTENDED: [statusLabels[5]!, "#3f7f6a"],
  NO_SHOW: [statusLabels[6]!, "#a86b62"],
  CANCELED: [statusLabels[7]!, "#7c858f"],
};
async function statusCatalog(ctx: Operation, commerceId: string) {
  await ensureCommerce(ctx.tx, ctx.access, commerceId);
  const commerce = await ctx.tx.schedulerCommerce.findUniqueOrThrow({
    where: { id: commerceId },
    select: { creadoEn: true },
  });
  const origin = commerce.creadoEn.toISOString();
  const rows = await ctx.tx.schedulerWorkspaceConfiguration.findMany({
    where: { kind: "STATUS_REVISION", scope: commerceId },
    orderBy: { createdAt: "asc" },
  });
  const history: DesignStatusDefinition[] = SCHEDULER_APPOINTMENT_STATUSES.map(
    (status) => ({
      id: commerceId + "-" + status,
      key: status,
      commerceId,
      canonicalStatus: status,
      label: defaults[status]![0],
      color: defaults[status]![1],
      active: true,
      visibleInAgenda: true,
      system: true,
      version: 1,
      createdAt: origin,
      updatedAt: origin,
    }),
  );
  history.push(
    ...rows.map((r) => r.value as unknown as DesignStatusDefinition),
  );
  const current = new Map<string, DesignStatusDefinition>();
  const revisions: DesignStatusDefinitionRevision[] = history.map((d) => ({
    ...d,
    effectiveFrom: d.updatedAt,
    effectiveTo: null,
  }));
  const latest = new Map<string, DesignStatusDefinitionRevision>();
  for (const item of revisions) {
    const prev = latest.get(item.id);
    if (prev) prev.effectiveTo = item.effectiveFrom;
    latest.set(item.id, item);
    current.set(item.id, item);
  }
  return { items: [...current.values()], revisions: revisions.reverse() };
}
const commercial = z.object({
  id: id.optional(),
  commerceId: id,
  mode: z.enum(["POS_LINKED", "SCHEDULER_STANDALONE"]),
  posBranchId: id.optional(),
  branchName: z.string().trim().max(160).optional(),
  timezone: z.string().refine(isValidIanaTimezone),
  cabinCount: z.number().int().min(1).max(20),
  cabinCapacity: z.number().int().min(1).max(10),
  branchMonthlyAmount: z.number().finite().positive().optional(),
  cabinMonthlyAmount: z.number().finite().positive().optional(),
});
const win = z
  .object({
    id: id.optional(),
    weekday: z.enum(SCHEDULER_WEEKDAYS),
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
    discountType: z.enum(["PERCENTAGE", "FIXED_AMOUNT"]),
    maximumDiscount: z.number().finite().positive(),
  })
  .refine(
    (w) =>
      w.startMinute < w.endMinute &&
      (w.discountType !== "PERCENTAGE" || w.maximumDiscount <= 100),
  );
const pricing = z.object({
  id: id.optional(),
  commerceId: id,
  branchProfileId: id,
  name: z.string().trim().min(2).max(160),
  active: z.boolean(),
  serviceProfileIds: z.array(id),
  professionalProfileIds: z.array(id),
  windows: z.array(win).min(1).max(96),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});
export function mountWorkspaceConfiguration(router: Router) {
  endpoint(
    router,
    "get",
    "/status-definitions",
    "scheduler/agenda",
    "READ",
    (ctx) => statusCatalog(ctx, id.parse(ctx.req.query["commerceId"])),
  );
  for (const method of ["post", "put"] as const)
    endpoint(
      router,
      method,
      "/status-definitions" + (method === "put" ? "/:id" : ""),
      "scheduler/administration/status-colors",
      "ADMIN",
      async (ctx) => {
        const input = z
          .object({
            id: id.optional(),
            commerceId: id,
            label: z.string().trim().min(1).max(120),
            color: z.string().regex(/^#[a-f0-9]{6}$/i),
            active: z.boolean(),
            visibleInAgenda: z.boolean(),
            expectedVersion: z.number().int().positive().optional(),
            authorizationToken: id,
          })
          .parse(ctx.req.body);
        const catalog = await statusCatalog(ctx, input.commerceId);
        const target =
          method === "put" ? id.parse(ctx.req.params["id"]) : randomUUID();
        const old = catalog.items.find((x) => x.id === target);
        if (method === "put")
          insist(
            old && old.version === input.expectedVersion,
            409,
            "El estado cambió.",
          );
        insist(
          !catalog.items.some(
            (s) =>
              s.id !== target &&
              normalizeSchedulerCatalogName(s.label) ===
                normalizeSchedulerCatalogName(input.label),
          ),
          409,
          "Ya existe este estado.",
        );
        insist(
          await consumeSchedulerAuthorization({
            tx: ctx.tx,
            actorUserId: ctx.access.userId,
            screenKey: "scheduler/administration/status-colors",
            purpose: "STATUS_COLORS_CHANGE",
            targetType: "SchedulerCommerce",
            targetId: input.commerceId,
            token: input.authorizationToken,
          }),
          403,
          "Vuelve a autorizar el cambio.",
        );
        const now = new Date().toISOString();
        const row: DesignStatusDefinition = {
          id: target,
          key: old?.key ?? "CUSTOM_" + target,
          commerceId: input.commerceId,
          canonicalStatus: old?.canonicalStatus ?? null,
          label: input.label,
          color: input.color,
          active: old?.system ? true : input.active,
          visibleInAgenda: input.visibleInAgenda,
          system: old?.system ?? false,
          version: (old?.version ?? 0) + 1,
          createdAt: old?.createdAt ?? now,
          updatedAt: now,
        };
        await saveConfiguration(
          ctx,
          "STATUS_REVISION",
          input.commerceId,
          target + ":" + row.version,
          row,
          0,
        );
        return row;
      },
    );
  endpoint(
    router,
    "get",
    "/branch-commercial-models",
    "scheduler/agenda",
    "READ",
    async (ctx) => {
      const branches = await ctx.tx.schedulerBranchProfile.findMany({
        where: { branchId: { in: branchIds(ctx.access) } },
        include: {
          branch: true,
          resources: { where: { kind: "ROOM", active: true } },
        },
      });
      const saved = await ctx.tx.schedulerWorkspaceConfiguration.findMany({
        where: {
          kind: "BRANCH_COMMERCIAL",
          scope: { in: branchIds(ctx.access) },
        },
      });
      return branches.map((b) => {
        const row = saved.find((c) => c.scope === b.branchId);
        return (
          row?.value ?? {
            id: b.id,
            branchProfileId: b.id,
            branchId: b.branchId,
            branchName: b.branch.nombre,
            commerceId: b.commerceId,
            mode: b.standalone ? "SCHEDULER_STANDALONE" : "POS_LINKED",
            posBranchId: b.standalone ? null : b.branchId,
            cabinCount: b.resources.length,
            cabinCapacity: b.resources[0]?.capacity ?? 1,
            branchMonthlyAmount: null,
            cabinMonthlyAmount: null,
            estimatedMonthlyAmount: null,
            currency: "MXN",
            updatedAt: b.actualizadoEn.toISOString(),
          }
        );
      });
    },
  );
  endpoint(
    router,
    "post",
    "/branch-commercial-models",
    "scheduler/administration/locals",
    "ADMIN",
    async (ctx) => {
      const input = commercial.parse(ctx.req.body);
      await ensureCommerce(ctx.tx, ctx.access, input.commerceId);
      const standalone = input.mode === "SCHEDULER_STANDALONE";
      const previous = input.id
        ? await ctx.tx.schedulerBranchProfile.findFirst({
            where: {
              id: input.id,
              branchId: { in: branchIds(ctx.access) },
              commerceId: input.commerceId,
            },
            include: { branch: true },
          })
        : null;
      if (input.id)
        insist(
          previous && previous.standalone === standalone,
          409,
          "No se puede cambiar el origen de la sucursal.",
        );
      if (standalone)
        insist(
          input.branchName &&
            input.branchMonthlyAmount &&
            input.cabinMonthlyAmount &&
            input.cabinMonthlyAmount < input.branchMonthlyAmount,
          400,
          "Revisa el nombre y las rentas.",
        );
      if (!standalone)
        insist(
          input.posBranchId &&
            branchIds(ctx.access).includes(input.posBranchId),
          403,
          "Sucursal fuera de alcance.",
        );
      if (standalone && !previous)
        insist(
          ctx.access.role === "SUPER_ADMIN",
          403,
          "La creación de una sucursal requiere alcance global.",
        );
      const branch =
        previous?.branch ??
        (standalone
          ? await ctx.tx.sucursal.create({
              data: { nombre: input.branchName!, activa: false },
            })
          : await ctx.tx.sucursal.findFirst({
              where: { id: input.posBranchId, activa: true },
            }));
      insist(branch, 404, "Sucursal no disponible.");
      const found = await ctx.tx.schedulerBranchProfile.findUnique({
        where: { branchId: branch.id },
      });
      insist(
        !found || found.commerceId === input.commerceId,
        409,
        "La sucursal ya pertenece a otro comercio.",
      );
      if (standalone && previous && input.branchName !== branch.nombre)
        await ctx.tx.sucursal.update({
          where: { id: branch.id },
          data: { nombre: input.branchName },
        });
      const profile = await ctx.tx.schedulerBranchProfile.upsert({
        where: { branchId: branch.id },
        create: {
          branchId: branch.id,
          commerceId: input.commerceId,
          timezone: input.timezone,
          standalone,
          bookingEnabled: true,
        },
        update: {
          timezone: input.timezone,
          bookingEnabled: true,
          version: { increment: 1 },
        },
      });
      const rooms = await ctx.tx.schedulerResource.findMany({
        where: { kind: "ROOM", branchProfileId: profile.id },
        orderBy: [{ creadoEn: "asc" }, { id: "asc" }],
      });
      for (const [index, room] of rooms.entries()) {
        const active = index < input.cabinCount;
        if (
          room.active === active &&
          (!active || room.capacity === input.cabinCapacity)
        )
          continue;
        const future = await ctx.tx.schedulerAppointmentResource.count({
          where: {
            resourceId: room.id,
            appointmentService: {
              appointment: {
                startsAt: { gt: new Date() },
                status: {
                  in: [
                    "PENDING",
                    "RESERVED",
                    "CONFIRMED",
                    "ARRIVED",
                    "WAITING",
                  ],
                },
              },
            },
          },
        });
        insist(
          !future,
          409,
          "Una cabina con reservas futuras conserva su capacidad.",
        );
        await ctx.tx.schedulerResource.update({
          where: { id: room.id },
          data: {
            active,
            capacity: active ? input.cabinCapacity : room.capacity,
            version: { increment: 1 },
          },
        });
      }
      for (let n = rooms.length + 1; n <= input.cabinCount; n++) {
        const name = "Cabina " + n;
        await ctx.tx.schedulerResource.create({
          data: {
            branchProfileId: profile.id,
            name,
            normalizedName: normalizeSchedulerCatalogName(name),
            kind: "ROOM",
            capacity: input.cabinCapacity,
            exclusive: true,
          },
        });
      }
      const model: DesignBranchCommercialModel = {
        id: profile.id,
        branchProfileId: profile.id,
        branchId: branch.id,
        branchName: standalone ? input.branchName! : branch.nombre,
        commerceId: profile.commerceId,
        mode: input.mode,
        posBranchId: standalone ? null : branch.id,
        cabinCount: input.cabinCount,
        cabinCapacity: input.cabinCapacity,
        branchMonthlyAmount: standalone ? input.branchMonthlyAmount! : null,
        cabinMonthlyAmount: standalone ? input.cabinMonthlyAmount! : null,
        estimatedMonthlyAmount: standalone
          ? Math.round(
              (input.branchMonthlyAmount! +
                input.cabinMonthlyAmount! * input.cabinCount) *
                100,
            ) / 100
          : null,
        currency: "MXN",
        updatedAt: new Date().toISOString(),
      };
      await saveConfiguration(
        ctx,
        "BRANCH_COMMERCIAL",
        branch.id,
        profile.id,
        model,
      );
      return model;
    },
  );
  endpoint(
    router,
    "get",
    "/smart-pricing-strategies",
    "scheduler/administration/services",
    "READ",
    async (ctx) => {
      const rows = await ctx.tx.schedulerWorkspaceConfiguration.findMany({
        where: { kind: "SMART_PRICING", scope: { in: branchIds(ctx.access) } },
      });
      const bookings = await ctx.tx.schedulerPortalBooking.findMany({
        where: {
          appointment: {
            branchProfile: { branchId: { in: branchIds(ctx.access) } },
            status: { notIn: ["CANCELED", "NO_SHOW"] },
          },
        },
        include: { appointment: { include: { branchProfile: true } } },
      });
      return rows.map((r) => {
        const strategy = r.value as unknown as DesignSmartPricingStrategy;
        const visits = bookings.filter(
          (b) =>
            b.appointment.branchProfileId === strategy.branchProfileId &&
            Number(b.finalPrice) < Number(b.originalPrice),
        );
        return {
          ...strategy,
          performance: {
            marketplaceReservations: visits.length,
            generatedRevenue: visits.reduce(
              (n, v) => n + Number(v.finalPrice),
              0,
            ),
            averageDiscount: visits.length
              ? visits.reduce(
                  (n, v) =>
                    n +
                    100 * (1 - Number(v.finalPrice) / Number(v.originalPrice)),
                  0,
                ) / visits.length
              : 0,
            filledHours: visits.reduce(
              (n, v) =>
                n +
                (v.appointment.endsAt.getTime() -
                  v.appointment.startsAt.getTime()) /
                  3600000,
              0,
            ),
          },
        };
      });
    },
  );
  for (const method of ["post", "put"] as const)
    endpoint(
      router,
      method,
      "/smart-pricing-strategies" + (method === "put" ? "/:id" : ""),
      "scheduler/administration/services",
      "ADMIN",
      async (ctx) => {
        const input = pricing.parse(ctx.req.body);
        const branch = await ctx.tx.schedulerBranchProfile.findFirst({
          where: {
            id: input.branchProfileId,
            commerceId: input.commerceId,
            branchId: { in: branchIds(ctx.access) },
          },
        });
        insist(branch, 403, "Sucursal fuera de alcance.");
        const extant = await configuration(
          ctx.tx,
          "SMART_PRICING",
          branch.branchId,
          "strategy",
        );
        if (method === "put")
          insist(
            extant &&
              extant.id === ctx.req.params["id"] &&
              extant.version === input.expectedVersion,
            409,
            "La estrategia cambió.",
          );
        else insist(!extant, 409, "La sucursal ya tiene una estrategia.");
        const [services, staff] = await Promise.all([
          ctx.tx.schedulerServiceProfile.findMany({
            where: {
              id: { in: input.serviceProfileIds },
              branchAssignments: {
                some: { active: true, branchProfileId: branch.id },
              },
            },
            include: { catalogItem: true },
          }),
          ctx.tx.schedulerProfessionalProfile.findMany({
            where: {
              id: { in: input.professionalProfileIds },
              branchAssignments: {
                some: { active: true, branchProfileId: branch.id },
              },
            },
            include: { employee: true },
          }),
        ]);
        insist(
          services.length === input.serviceProfileIds.length &&
            staff.length === input.professionalProfileIds.length,
          400,
          "Revisa las asignaciones.",
        );
        insist(
          !input.validFrom ||
            !input.validTo ||
            input.validFrom <= input.validTo,
          400,
          "La vigencia no es válida.",
        );
        const result = {
          ...input,
          id: extant?.id ?? "",
          branchName: (
            await ctx.tx.sucursal.findUniqueOrThrow({
              where: { id: branch.branchId },
            })
          ).nombre,
          serviceNames: services.map((s) => s.catalogItem.name),
          professionalNames: staff.map((s) => s.employee.nombreCompleto),
          windows: input.windows.map((w) => ({
            ...w,
            id: w.id ?? randomUUID(),
          })),
          bookingOrigin: "MARKETPLACE" as const,
          currentVersion: (extant?.version ?? 0) + 1,
          updatedAt: new Date().toISOString(),
          performance: {
            marketplaceReservations: 0,
            generatedRevenue: 0,
            averageDiscount: 0,
            filledHours: 0,
          },
        };
        const row = await saveConfiguration(
          ctx,
          "SMART_PRICING",
          branch.branchId,
          "strategy",
          result,
          extant?.version ?? 0,
        );
        if (!extant) {
          result.id = row.id;
          await ctx.tx.schedulerWorkspaceConfiguration.update({
            where: { id: row.id },
            data: { value: result },
          });
        }
        return result;
      },
    );
  endpoint(
    router,
    "get",
    "/smart-pricing-recommendations",
    "scheduler/administration/services",
    "READ",
    async (ctx) => {
      const since = new Date(Date.now() - 28 * 86400000);
      const branches = await ctx.tx.schedulerBranchProfile.findMany({
        where: { active: true, branchId: { in: branchIds(ctx.access) } },
        include: {
          branch: true,
          availabilityRules: {
            where: {
              active: true,
              kind: "WORKING",
              professionalProfileId: null,
              resourceId: null,
            },
          },
          appointments: {
            where: {
              startsAt: { gte: since, lt: new Date() },
              status: "ATTENDED",
            },
            select: { startsAt: true, endsAt: true },
          },
        },
      });
      return branches.flatMap((b) => {
        const minutes = b.availabilityRules.reduce(
          (n, r) => n + 4 * (r.endMinute - r.startMinute),
          0,
        );
        if (!minutes || !b.appointments.length) return [];
        const occupancyPercent = Math.min(
          100,
          Math.round(
            (b.appointments.reduce(
              (n, a) => n + (a.endsAt.getTime() - a.startsAt.getTime()) / 60000,
              0,
            ) *
              100) /
              minutes,
          ),
        );
        if (occupancyPercent >= 80) return [];
        const suggestedDiscountPercent = occupancyPercent < 50 ? 15 : 10;
        return [
          {
            branchProfileId: b.id,
            branchName: b.branch.nombre,
            occupancyPercent,
            suggestedDiscountPercent,
            estimatedReservations: Math.round(
              (b.appointments.length * (100 - occupancyPercent)) / 100,
            ),
            windows: b.availabilityRules.map((r) => ({
              id: r.id,
              weekday: r.weekday,
              startMinute: r.startMinute,
              endMinute: r.endMinute,
              discountType: "PERCENTAGE",
              maximumDiscount: suggestedDiscountPercent,
            })),
          },
        ];
      });
    },
  );
}
