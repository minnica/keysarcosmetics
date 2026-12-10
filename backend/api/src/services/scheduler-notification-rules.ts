import { randomUUID } from "node:crypto";
import type { Router } from "express";
import {
  SCHEDULER_MESSAGE_CHANNELS,
  SCHEDULER_NOTIFICATION_ACTIONS,
  SCHEDULER_NOTIFICATION_EVENTS,
  type SchedulerNotificationRuleDto,
  type SchedulerNotificationEvent,
} from "@cosmetics/types";
import { z } from "zod";
import { encryptSchedulerValue, schedulerSha256 } from "./scheduler-engagement";
import {
  branchIds,
  id,
  insist,
  configuration,
  endpoint,
  ensureCommerce,
  saveConfiguration,
  type Tx,
  type Operation,
} from "./scheduler-workspace";
const inputRule = z.object({
  commerceId: id,
  name: z.string().trim().min(2).max(160),
  event: z.enum(SCHEDULER_NOTIFICATION_EVENTS),
  scope: z.enum(["COMPANY", "BRANCH", "PROFESSIONAL"]),
  branchId: id.nullable().optional(),
  professionalId: id.nullable().optional(),
  templateId: id,
  channels: z.array(z.enum(SCHEDULER_MESSAGE_CHANNELS)).min(1),
  timingMinutes: z.number().int().min(-43200).max(43200),
  allowedActions: z.array(z.enum(SCHEDULER_NOTIFICATION_ACTIONS)),
  active: z.boolean().optional(),
  expectedVersion: z.number().int().positive().optional(),
});
async function rules(ctx: Operation) {
  const scope = branchIds(ctx.access);
  const branches = await ctx.tx.schedulerBranchProfile.findMany({
    where: { branchId: { in: scope } },
    select: { commerceId: true },
  });
  const data = await ctx.tx.schedulerWorkspaceConfiguration.findMany({
    where: {
      kind: "NOTIFICATION_RULE",
      scope: { in: branches.map((b) => b.commerceId) },
    },
  });
  return data
    .map((r) => r.value as unknown as SchedulerNotificationRuleDto)
    .filter((r) => !r.branchId || scope.includes(r.branchId));
}
export function mountNotificationRules(router: Router) {
  const screen = "scheduler/administration/whatsapp";
  endpoint(router, "get", "/communications/rules", screen, "READ", rules);
  for (const method of ["post", "put"] as const)
    endpoint(
      router,
      method,
      "/communications/rules" + (method === "put" ? "/:id" : ""),
      screen,
      "ADMIN",
      async (ctx) => {
        const input = inputRule.parse(ctx.req.body);
        await ensureCommerce(ctx.tx, ctx.access, input.commerceId);
        if (input.scope === "COMPANY")
          insist(
            ctx.access.role === "SUPER_ADMIN",
            403,
            "Se requiere alcance de todas las sucursales.",
          );
        if (input.scope === "BRANCH")
          insist(input.branchId, 400, "Selecciona una sucursal.");
        if (input.branchId) branchIds(ctx.access, [input.branchId]);
        if (input.scope === "PROFESSIONAL")
          insist(
            input.professionalId &&
              (await ctx.tx.schedulerProfessionalProfile.findFirst({
                where: {
                  id: input.professionalId,
                  branchAssignments: {
                    some: {
                      active: true,
                      branchProfile: {
                        commerceId: input.commerceId,
                        branchId: {
                          in: input.branchId
                            ? [input.branchId]
                            : branchIds(ctx.access),
                        },
                      },
                    },
                  },
                },
              })),
            400,
            "Especialista fuera de alcance.",
          );
        const template = await ctx.tx.schedulerMessageTemplate.findFirst({
          where: {
            id: input.templateId,
            commerceId: input.commerceId,
            active: true,
          },
        });
        insist(template, 400, "Se requiere una plantilla activa del comercio.");
        const key =
          method === "put" ? id.parse(ctx.req.params["id"]) : randomUUID();
        const previous = await configuration(
          ctx.tx,
          "NOTIFICATION_RULE",
          input.commerceId,
          key,
        );
        if (method === "put") {
          insist(
            previous && previous.version === input.expectedVersion,
            409,
            "La regla cambió.",
          );
          const original =
            previous.value as unknown as SchedulerNotificationRuleDto;
          if (original.branchId) branchIds(ctx.access, [original.branchId]);
          else
            insist(
              ctx.access.role === "SUPER_ADMIN",
              403,
              "La regla tiene alcance global.",
            );
        }
        const rule: SchedulerNotificationRuleDto = {
          ...input,
          id: key,
          branchId: input.branchId ?? null,
          professionalId: input.professionalId ?? null,
          active: input.active ?? true,
          version: (previous?.version ?? 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        await saveConfiguration(
          ctx,
          "NOTIFICATION_RULE",
          input.commerceId,
          key,
          rule,
          previous?.version ?? 0,
        );
        return { id: key, version: rule.version };
      },
    );
  endpoint(
    router,
    "get",
    "/communications/summary",
    screen,
    "READ",
    async (ctx) => {
      const selected = branchIds(ctx.access);
      const now = new Date();
      const since = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
      );
      const list = await ctx.tx.schedulerMessageOutbox.findMany({
        where: {
          branchProfile: { branchId: { in: selected } },
          creadoEn: { gte: since },
        },
        select: {
          status: true,
          appointmentId: true,
          sentAt: true,
          deliveredAt: true,
          readAt: true,
        },
      });
      const confirmed = await ctx.tx.schedulerAppointmentStateHistory.findMany({
        where: {
          appointment: { branchProfile: { branchId: { in: selected } } },
          toStatus: "CONFIRMED",
          creadoEn: { gte: since },
        },
        select: { appointmentId: true, creadoEn: true, actorCustomerId: true },
      });
      return {
        monthlyLimit: Number(
          process.env["SCHEDULER_MESSAGE_MONTHLY_LIMIT"] ?? 0,
        ),
        monthlyUsed: list.filter((r) => r.sentAt).length,
        sent: list.filter((r) => r.sentAt).length,
        delivered: list.filter((r) => r.deliveredAt).length,
        read: list.filter((r) => r.readAt).length,
        failed: list.filter((r) => r.status === "FAILED").length,
        appointmentsConfirmed: new Set(confirmed.map((c) => c.appointmentId))
          .size,
        confirmationsAttributedToNotifications: await ctx.tx.auditLog.count({
          where: {
            application: "SCHEDULER",
            action: "SCHEDULER_NOTIFICATION_CONFIRMATION",
            branchId: { in: selected },
            creadoEn: { gte: since },
          },
        }),
      };
    },
  );
}
export async function scheduleRuleMessages(
  tx: Tx,
  appointmentId: string,
  event: SchedulerNotificationEvent,
) {
  const a = await tx.schedulerAppointment.findUniqueOrThrow({
    where: { id: appointmentId },
    include: {
      customer: true,
      branchProfile: { include: { branch: true } },
      services: { include: { participants: true } },
    },
  });
  const configs = await tx.schedulerWorkspaceConfiguration.findMany({
    where: { kind: "NOTIFICATION_RULE", scope: a.branchProfile.commerceId },
  });
  for (const config of configs) {
    const rule = config.value as unknown as SchedulerNotificationRuleDto;
    if (
      !rule.active ||
      event !== rule.event ||
      (rule.branchId && rule.branchId !== a.branchProfile.branchId) ||
      (rule.professionalId &&
        !a.services.some((s) =>
          s.participants.some(
            (p) => p.professionalProfileId === rule.professionalId,
          ),
        ))
    )
      continue;
    const template = await tx.schedulerMessageTemplate.findFirst({
      where: { id: rule.templateId, active: true },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    });
    const version = template?.versions[0];
    if (!version) continue;
    const dictionary: Record<string, string> = {
      cliente: a.customer.displayName,
      customerName: a.customer.displayName,
      sucursal: a.branchProfile.branch.nombre,
      branchName: a.branchProfile.branch.nombre,
      servicio: a.services.map((s) => s.serviceNameSnapshot).join(", "),
      serviceName: a.services.map((s) => s.serviceNameSnapshot).join(", "),
      fecha: a.startsAt.toLocaleDateString("es-MX", { timeZone: a.timezone }),
      hora: a.startsAt.toLocaleTimeString("es-MX", {
        timeZone: a.timezone,
        hour: "2-digit",
        minute: "2-digit",
      }),
      portalUrl: process.env["SCHEDULER_PUBLIC_URL"]
        ? process.env["SCHEDULER_PUBLIC_URL"] + "/portal"
        : "",
    };
    const keys = z.array(z.string()).safeParse(version.variables);
    if (!keys.success || !keys.data.every((k) => dictionary[k])) continue;
    for (const channel of new Set(rule.channels)) {
      const dest =
        channel === "EMAIL"
          ? a.customer.email
          : channel === "IN_APP"
            ? a.customerId
            : a.customer.phone;
      if (!dest) continue;
      if (channel !== "IN_APP") {
        const pref = await tx.schedulerCustomerContactChannel.findUnique({
          where: { customerId_channel: { customerId: a.customerId, channel } },
        });
        if (
          !pref?.verifiedAt ||
          pref.status !== "OPTED_IN" ||
          pref.destinationHash !== schedulerSha256(dest.trim().toLowerCase())
        )
          continue;
      }
      const key = [
        rule.id,
        rule.version,
        appointmentId,
        a.version,
        event,
        channel,
      ].join(":");
      const encrypted = encryptSchedulerValue(dest);
      const at = new Date(
        Math.max(
          Date.now(),
          (rule.timingMinutes < 0 ? a.startsAt.getTime() : Date.now()) +
            rule.timingMinutes * 60000,
        ),
      );
      await tx.schedulerMessageOutbox.upsert({
        where: { idempotencyKey: key },
        create: {
          idempotencyKey: key,
          requestHash: schedulerSha256(key),
          appointmentId,
          customerId: a.customerId,
          branchProfileId: a.branchProfileId,
          templateVersionId: version.id,
          channel,
          destinationCiphertext: encrypted.ciphertext,
          destinationIv: encrypted.iv,
          destinationAuthTag: encrypted.authTag,
          encryptionKeyVersion: encrypted.keyVersion,
          variablesSnapshot: Object.fromEntries(
            keys.data.map((k) => [k, dictionary[k]]),
          ),
          scheduledAt: at,
          nextAttemptAt: at,
          createdByUserId: config.updatedById,
        },
        update: {},
      });
    }
  }
}
