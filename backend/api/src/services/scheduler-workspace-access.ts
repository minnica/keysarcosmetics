import { createHmac, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Router } from "express";
import type { Prisma, SchedulerOperationAgent } from "@prisma/client";
import { z } from "zod";
import {
  SCHEDULER_APPOINTMENT_STATUSES,
  type DesignOperationAgent,
  type DesignOperationPurpose,
  type DesignOperationGrant,
  type DesignAuthorizationScopeKey,
  type DesignMovementRecord,
} from "@cosmetics/types";
import {
  hasSchedulerCapability,
  schedulerAuthorizationTokenHash,
  verifySchedulerSecondarySecret,
  type ResolvedSchedulerAccess,
} from "./scheduler-access";
import { prisma } from "../prisma/client";
import {
  branchIds,
  code,
  configuration,
  endpoint,
  id,
  insist,
  saveConfiguration,
  toJson,
  WorkspaceError,
  type Operation,
  type Tx,
} from "./scheduler-workspace";

const purposes = [
  "APPOINTMENT_CREATE",
  "APPOINTMENT_UPDATE",
  "APPOINTMENT_MOVE",
  "APPOINTMENT_STATUS_CHANGE",
  "APPOINTMENT_CANCEL",
  "SCHEDULE_BLOCK_CREATE",
  "SCHEDULE_BLOCK_UPDATE",
  "SCHEDULE_BLOCK_DELETE",
  "CUSTOMER_UPDATE",
  "CUSTOMER_RECOVERY_STATUS_CHANGE",
  "PURCHASE_CAPTURE",
  "PURCHASE_CORRECTION",
  "APPOINTMENT_COMMENT_CREATE",
  "POST_SALE_COMMENT_CREATE",
] as const;
const purposeSchema = z.enum(purposes);
const sources = z.enum(["SCHEDULER", "POS_CRM"]);
const scopeKeys = [
  ...SCHEDULER_APPOINTMENT_STATUSES.map((status) => "STATUS:" + status),
  "PURCHASE_CAPTURE",
  "PURCHASE_CORRECTION",
];
const scopeSchema = z.string().refine((value) => scopeKeys.includes(value));
const rulesSchema = z
  .array(z.object({ scopeKey: scopeSchema, roleIds: z.array(id).max(200) }))
  .max(32);
const grantScopeSchema = z.object({
  agentId: id,
  targetType: id,
  targetId: id.optional(),
  scopeKey: scopeSchema.nullable(),
});
const actorInput = z
  .object({
    id: id.optional(),
    externalId: id,
    source: sources,
    name: id,
    role: id,
    active: z.boolean(),
    code: code.optional(),
    allowedPurposes: z.array(purposeSchema).max(purposes.length),
  })
  .strict();
const grantInput = z
  .object({
    code,
    purpose: purposeSchema,
    scopeKey: scopeSchema.optional(),
    targetType: id,
    targetId: id.optional(),
    branchId: id.optional(),
  })
  .strict();
const primaryScreen = "scheduler/agenda";
const operationScreens = [primaryScreen, "scheduler/clients"] as const;
function operationScreen(purpose: DesignOperationPurpose) {
  return purpose === "CUSTOMER_UPDATE" ||
    purpose === "CUSTOMER_RECOVERY_STATUS_CHANGE"
    ? ("scheduler/clients" as const)
    : primaryScreen;
}
function fingerprint(pin: string) {
  const secret = process.env["JWT_SECRET"];
  insist(secret, 503, "No se ha configurado la autenticación de Agenda.");
  return createHmac("sha256", secret)
    .update("scheduler-operation-pin\0" + pin)
    .digest("hex");
}
function roleId(source: string, role: string) {
  return (
    source.toLowerCase() +
    ":" +
    role
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
  );
}
async function identities(
  tx: Tx,
  access: ResolvedSchedulerAccess,
  selectedBranch?: string,
) {
  const allowed = branchIds(
    access,
    selectedBranch ? [selectedBranch] : undefined,
  );
  const global = access.role === "SUPER_ADMIN" && !selectedBranch;
  const users = await tx.usuario.findMany({
    where: {
      activo: true,
      OR: [
        {
          agendaAccess: {
            active: true,
            ...(global ? {} : { branchIds: { hasSome: allowed } }),
          },
        },
        {
          agendaAccess: null,
          ...(global
            ? {}
            : {
                OR: [
                  { rol: "SUPER_ADMIN" },
                  { sucursalId: { in: allowed } },
                  { empleado: { sucursalId: { in: allowed }, activo: true } },
                ],
              }),
        },
      ],
    },
    select: {
      id: true,
      nombre: true,
      rol: true,
      agendaAccess: {
        select: {
          firstName: true,
          lastName: true,
          position: { select: { nombre: true, activo: true } },
        },
      },
      empleado: {
        select: { activo: true, position: { select: { nombre: true } } },
      },
      schedulerSecondaryCredential: { select: { active: true } },
    },
  });
  const operators = await tx.posCredential.findMany({
    where: {
      active: true,
      ...(global
        ? {}
        : {
            OR: [
              { posBranchAssignments: { some: { branchId: { in: allowed } } } },
              { employee: { sucursalId: { in: allowed }, activo: true } },
            ],
          }),
    },
    select: {
      id: true,
      alias: true,
      employee: { select: { position: { select: { nombre: true } } } },
    },
  });
  const localBranches = await tx.schedulerBranchProfile.findMany({
    where: { standalone: true, active: true, branchId: { in: allowed } },
    select: { branchId: true },
  });
  const assigned = await tx.schedulerWorkspaceConfiguration.findMany({
    where: {
      kind: "LOCAL_OPERATION_AGENT",
      scope: { in: localBranches.map((b) => b.branchId) },
    },
    select: { key: true },
  });
  const locals = await tx.schedulerOperationAgent.findMany({
    where: {
      source: "SCHEDULER",
      externalId: { in: [...new Set(assigned.map((x) => x.key))] },
    },
  });
  return [
    ...locals.map((x) => ({
      id: x.externalId,
      source: "SCHEDULER" as const,
      name: x.name,
      role: x.role,
      master: false,
      secondary: false,
    })),
    ...users
      .filter(
        (u) =>
          u.empleado?.activo !== false &&
          u.agendaAccess?.position.activo !== false,
      )
      .map((u) => ({
        id: u.id,
        source: "SCHEDULER" as const,
        name: u.agendaAccess
          ? [u.agendaAccess.firstName, u.agendaAccess.lastName].join(" ")
          : u.nombre,
        role:
          u.agendaAccess?.position.nombre ??
          u.empleado?.position?.nombre ??
          u.rol,
        master: u.rol === "SUPER_ADMIN",
        secondary: !!u.schedulerSecondaryCredential?.active,
      })),
    ...operators.map((o) => ({
      id: o.id,
      source: "POS_CRM" as const,
      name: o.alias,
      role: o.employee?.position?.nombre ?? "POS",
      master: false,
      secondary: false,
    })),
  ];
}
export async function visibleAgents(
  tx: Tx,
  access: ResolvedSchedulerAccess,
): Promise<DesignOperationAgent[]> {
  const [people, saved] = await Promise.all([
    identities(tx, access),
    tx.schedulerOperationAgent.findMany(),
  ]);
  const byKey = new Map(saved.map((a) => [a.source + ":" + a.externalId, a]));
  return people.map((p) => {
    const a = byKey.get(p.source + ":" + p.id);
    const allowed: DesignOperationPurpose[] = a
      ? z.array(purposeSchema).parse(a.allowedPurposes)
      : p.master
        ? [...purposes]
        : [];
    return {
      id: a?.id ?? p.source + ":" + p.id,
      externalId: p.id,
      name: p.name,
      role: p.role,
      source: p.source,
      active: a?.active ?? true,
      codeConfigured: !!a?.codeHash || p.secondary,
      allowedPurposes: allowed,
      canAuthorizePurchases: allowed.includes("PURCHASE_CAPTURE"),
      updatedAt: a?.updatedAt.toISOString() ?? new Date(0).toISOString(),
    };
  });
}
export async function resolveAgent(
  tx: Tx,
  access: ResolvedSchedulerAccess,
  selected: string,
  selectedBranch?: string,
): Promise<SchedulerOperationAgent> {
  const item = (await visibleAgents(tx, access)).find(
    (a) =>
      a.active &&
      (a.id === selected || a.source + ":" + a.externalId === selected),
  );
  insist(item, 403, "El agente no está disponible en esta sucursal.");
  if (selectedBranch)
    insist(
      (await identities(tx, access, selectedBranch)).some(
        (p) => p.id === item.externalId && p.source === item.source,
      ),
      403,
      "El representante no pertenece a esta sucursal.",
    );
  return tx.schedulerOperationAgent.upsert({
    where: {
      source_externalId: { source: item.source, externalId: item.externalId },
    },
    create: {
      source: item.source,
      externalId: item.externalId,
      name: item.name,
      role: item.role,
      allowedPurposes: item.allowedPurposes,
    },
    update: {},
  });
}
async function policy(context: Operation) {
  const cfg = await configuration(
    context.tx,
    "AUTHORIZATION_POLICY",
    "GLOBAL",
    "rules",
  );
  const agents = await visibleAgents(context.tx, context.access);
  const roles = new Map<
    string,
    {
      id: string;
      label: string;
      source: "SCHEDULER" | "POS_CRM";
      activeAgents: number;
    }
  >();
  for (const agent of agents) {
    const key = roleId(agent.source, agent.role);
    const role = roles.get(key) ?? {
      id: key,
      label: agent.role,
      source: agent.source,
      activeAgents: 0,
    };
    if (agent.active) role.activeAgents++;
    roles.set(key, role);
  }
  const saved = cfg ? rulesSchema.parse(cfg.value) : [];
  return {
    version: cfg?.version ?? 0,
    updatedAt: cfg?.updatedAt.toISOString() ?? new Date(0).toISOString(),
    roles: [...roles.values()],
    rules: scopeKeys.map((key) => ({
      scopeKey: key,
      label: key,
      kind: key.startsWith("STATUS:") ? "STATUS" : "PURCHASE",
      roleIds: saved.find((r) => r.scopeKey === key)?.roleIds ?? [],
    })),
  };
}
async function checkPurpose(
  context: Operation,
  agent: SchedulerOperationAgent,
  purpose: DesignOperationPurpose,
  scopeKey?: string | null,
  branchId?: string | null,
) {
  const identity = (
    await identities(context.tx, context.access, branchId ?? undefined)
  ).find((a) => a.id === agent.externalId && a.source === agent.source);
  insist(
    identity && agent.active,
    403,
    "El agente ya no está activo dentro de este alcance.",
  );
  if (identity.master) return;
  if (scopeKey) {
    const rules = (await policy(context)).rules;
    insist(
      rules
        .find((r) => r.scopeKey === scopeKey)
        ?.roleIds.includes(roleId(agent.source, identity.role)),
      403,
      "El puesto no autoriza esta operación.",
    );
  } else
    insist(
      agent.allowedPurposes.includes(purpose),
      403,
      "El agente no autoriza este movimiento.",
    );
}
const attemptsWindow = 15 * 60_000;
async function issue(
  context: Operation,
  input: z.infer<typeof grantInput>,
): Promise<DesignOperationGrant> {
  const { access, tx } = context;
  insist(
    hasSchedulerCapability(access, operationScreen(input.purpose), "WRITE"),
    403,
    "El movimiento requiere permiso de escritura en su módulo.",
  );
  if (input.branchId) branchIds(access, [input.branchId]);
  if (
    input.purpose === "PURCHASE_CAPTURE" ||
    input.purpose === "PURCHASE_CORRECTION"
  )
    input.scopeKey = input.purpose;
  if (input.purpose === "APPOINTMENT_CANCEL")
    insist(
      input.scopeKey === "STATUS:CANCELED",
      400,
      "Indica el estado de cancelación.",
    );
  if (input.purpose === "APPOINTMENT_STATUS_CHANGE")
    insist(
      input.scopeKey?.startsWith("STATUS:"),
      400,
      "Indica el estado solicitado.",
    );
  const since = new Date(Date.now() - attemptsWindow);
  const failed = await prisma.auditLog.count({
    where: {
      actorUserId: access.userId,
      application: "SCHEDULER",
      action: "SCHEDULER_OPERATION_CODE",
      outcome: "DENIED",
      creadoEn: { gt: since },
    },
  });
  insist(failed < 5, 429, "Demasiados intentos. Intenta más tarde.");
  const configured = await tx.schedulerOperationAgent.findUnique({
    where: { codeFingerprint: fingerprint(input.code) },
  });
  let agent: SchedulerOperationAgent | null = null;
  if (
    configured?.codeHash &&
    (await bcrypt.compare(input.code, configured.codeHash))
  )
    agent = configured;
  else if (
    await verifySchedulerSecondarySecret({
      userId: access.userId,
      secret: input.code,
    })
  ) {
    const self = (await visibleAgents(tx, access)).find(
      (a) => a.source === "SCHEDULER" && a.externalId === access.userId,
    );
    if (self) agent = await resolveAgent(tx, access, self.id);
  }
  if (!agent) {
    await prisma.auditLog.create({
      data: {
        application: "SCHEDULER",
        action: "SCHEDULER_OPERATION_CODE",
        outcome: "DENIED",
        actorUserId: access.userId,
      },
    });
    throw new WorkspaceError(403, "Código inválido o no autorizado.");
  }
  await checkPurpose(
    context,
    agent,
    input.purpose,
    input.scopeKey,
    input.branchId,
  );
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 120_000);
  await tx.schedulerAuthorization.create({
    data: {
      tokenHash: schedulerAuthorizationTokenHash(token),
      actorUserId: access.userId,
      screenKey: operationScreen(input.purpose),
      purpose: input.purpose,
      branchId: input.branchId,
      expiresAt,
      scope: toJson({
        agentId: agent.id,
        targetType: input.targetType,
        targetId: input.targetId,
        scopeKey: input.scopeKey ?? null,
      }),
    },
  });
  return {
    token,
    purpose: input.purpose,
    scopeKey: (input.scopeKey ?? null) as DesignAuthorizationScopeKey | null,
    expiresAt: expiresAt.toISOString(),
    actor: {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      source: sources.parse(agent.source),
    },
  };
}
export async function authorizeMutation(
  context: Operation,
  token: unknown,
  purpose: DesignOperationPurpose,
  targetId: string,
  branchId: string,
  scopeKey?: string,
  targetType?: string,
) {
  const { access, tx } = context;
  branchIds(access, [branchId]);
  insist(
    typeof token === "string" && token.length === 64,
    403,
    "Se requiere un código para esta operación.",
  );
  const grant = await tx.schedulerAuthorization.findUnique({
    where: { tokenHash: schedulerAuthorizationTokenHash(token) },
  });
  insist(
    grant &&
      grant.actorUserId === access.userId &&
      grant.purpose === purpose &&
      grant.screenKey === operationScreen(purpose) &&
      hasSchedulerCapability(access, operationScreen(purpose), "WRITE") &&
      !grant.revokedAt &&
      !grant.usedAt &&
      grant.expiresAt > new Date() &&
      (!grant.branchId || grant.branchId === branchId),
    403,
    "La autorización venció o ya fue utilizada.",
  );
  const scope = grantScopeSchema.parse(grant.scope);
  insist(
    (!scope.targetId || scope.targetId === targetId) &&
      (!scopeKey || scope.scopeKey === scopeKey) &&
      (!targetType || scope.targetType === targetType),
    403,
    "La autorización pertenece a otro movimiento.",
  );
  const agent = await tx.schedulerOperationAgent.findUnique({
    where: { id: scope.agentId },
  });
  insist(agent, 403, "Agente no disponible.");
  await checkPurpose(context, agent, purpose, scope.scopeKey, branchId);
  const consumed = await tx.schedulerAuthorization.updateMany({
    where: {
      id: grant.id,
      usedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    data: {
      usedAt: new Date(),
      branchId,
      scope: toJson({ ...scope, targetId }),
    },
  });
  insist(consumed.count === 1, 409, "La autorización ya se utilizó.");
  await tx.auditLog.create({
    data: {
      application: "SCHEDULER",
      action: purpose,
      outcome: "SUCCESS",
      actorUserId: access.userId,
      branchId,
      targetType: scope.targetType,
      targetId,
      metadata: {
        agentId: agent.id,
        agentName: agent.name,
        agentRole: agent.role,
        agentSource: agent.source,
        authorizationId: grant.id,
      },
    },
  });
  return agent;
}
const actionNames: Record<string, string> = {
  APPOINTMENT_CREATE: "Alta de cita",
  APPOINTMENT_UPDATE: "Edición de cita",
  APPOINTMENT_MOVE: "Movimiento de cita",
  APPOINTMENT_STATUS_CHANGE: "Cambio de estado de cita",
  APPOINTMENT_CANCEL: "Cancelación de cita",
  SCHEDULE_BLOCK_CREATE: "Alta de bloqueo",
  SCHEDULE_BLOCK_UPDATE: "Cambio de bloqueo",
  SCHEDULE_BLOCK_DELETE: "Retiro de bloqueo",
  CUSTOMER_UPDATE: "Actualización de cliente",
  CUSTOMER_RECOVERY_STATUS_CHANGE: "Seguimiento de recuperación",
  PURCHASE_CAPTURE: "Registro de compra o apartado",
  PURCHASE_CORRECTION: "Corrección de compra o apartado",
  APPOINTMENT_COMMENT_CREATE: "Comentario de vendedor",
  POST_SALE_COMMENT_CREATE: "Comentario postventa",
  SCHEDULER_UNANSWERED_CANCELED:
    "Cancelación automática por falta de confirmación",
};
const movementInclude = {
  actorUser: { select: { nombre: true, rol: true } },
} satisfies Prisma.AuditLogInclude;
function movement(
  row: Prisma.AuditLogGetPayload<{ include: typeof movementInclude }>,
): DesignMovementRecord {
  const meta = z.record(z.unknown()).safeParse(row.metadata);
  const fields = meta.success ? meta.data : {};
  const stringField = (key: string, fallback: string) =>
    typeof fields[key] === "string" ? String(fields[key]) : fallback;
  const purpose = purposeSchema.safeParse(row.action);
  return {
    id: row.id,
    actorId: stringField("agentId", row.actorUserId ?? ""),
    actor: stringField("agentName", row.actorUser?.nombre ?? "Sistema"),
    actorRole: stringField("agentRole", row.actorUser?.rol ?? "Sistema"),
    actorSource: sources.safeParse(fields.agentSource).success
      ? sources.parse(fields.agentSource)
      : "SESSION",
    action:
      row.targetType === "LAYAWAY"
        ? "Abono o liquidación de apartado"
        : row.targetType === "APPOINTMENT_JOURNAL" &&
            row.action === "APPOINTMENT_MOVE"
          ? "Solicitud de reagenda"
          : (actionNames[row.action] ?? row.action),
    purpose: purpose.success ? purpose.data : "SYSTEM_WRITE",
    targetType: row.targetType ?? "",
    targetId: row.targetId ?? "",
    metadata: row.branchId ? { branchId: row.branchId } : {},
    createdAt: row.creadoEn.toISOString(),
  };
}
export function mountWorkspaceAccess(router: Router) {
  endpoint(
    router,
    "get",
    "/authorization-agents",
    [
      ...operationScreens,
      "scheduler/settings/authorizations",
      "scheduler/administration/commissions",
    ],
    "READ",
    ({ tx, access }) => visibleAgents(tx, access),
  );
  for (const method of ["post", "put"] as const)
    endpoint(
      router,
      method,
      "/authorization-agents" + (method === "put" ? "/:id" : ""),
      "scheduler/settings/authorizations",
      "ADMIN",
      async (context) => {
        const { tx, req, access } = context;
        insist(
          access.role === "SUPER_ADMIN",
          403,
          "Se requiere administración de identidades.",
        );
        const input = actorInput.parse(req.body);
        if (input.id)
          insist(
            input.id === req.params["id"],
            409,
            "El agente solicitado cambió.",
          );
        let identity = (await identities(tx, access)).find(
          (p) => p.id === input.externalId && p.source === input.source,
        );
        if (
          !identity &&
          method === "post" &&
          input.source === "SCHEDULER" &&
          /^scheduler-local-[0-9a-f-]{36}$/.test(input.externalId)
        ) {
          insist(
            input.code && input.role === "Vendedor local",
            400,
            "La persona representante requiere nombre y código.",
          );
          const local = await tx.schedulerBranchProfile.findMany({
            where: {
              active: true,
              standalone: true,
              branchId: { in: branchIds(access) },
            },
            select: { branchId: true },
          });
          insist(
            local.length,
            409,
            "Primero configura una sucursal de Agenda independiente.",
          );
          identity = {
            id: input.externalId,
            source: "SCHEDULER",
            name: input.name,
            role: "Vendedor local",
            master: false,
            secondary: false,
          };
          for (const b of local)
            await saveConfiguration(
              context,
              "LOCAL_OPERATION_AGENT",
              b.branchId,
              input.externalId,
              { externalId: input.externalId },
              0,
            );
        }
        insist(identity, 404, "Identidad de la empresa no encontrada.");
        const existing = await tx.schedulerOperationAgent.findUnique({
          where: {
            source_externalId: {
              source: input.source,
              externalId: input.externalId,
            },
          },
        });
        if (req.params["id"])
          insist(
            req.params["id"] === existing?.id ||
              req.params["id"] === input.source + ":" + input.externalId,
            409,
            "La identidad cambió.",
          );
        const values = {
          source: input.source,
          externalId: input.externalId,
          name: identity.name,
          role: identity.role,
          active: input.active,
          allowedPurposes: [...new Set(input.allowedPurposes)],
          ...(input.code
            ? {
                codeFingerprint: fingerprint(input.code),
                codeHash: await bcrypt.hash(input.code, 12),
              }
            : {}),
        };
        const agent = await tx.schedulerOperationAgent.upsert({
          where: {
            source_externalId: {
              source: input.source,
              externalId: input.externalId,
            },
          },
          create: values,
          update: values,
        });
        await tx.auditLog.create({
          data: {
            application: "SCHEDULER",
            action: "SCHEDULER_AGENT_UPDATED",
            outcome: "SUCCESS",
            actorUserId: access.userId,
            targetType: "AGENT",
            targetId: agent.id,
          },
        });
        return (await visibleAgents(tx, access)).find((a) => a.id === agent.id);
      },
    );
  endpoint(
    router,
    "get",
    "/authorization-policy",
    "scheduler/settings/authorizations",
    "READ",
    policy,
  );
  endpoint(
    router,
    "put",
    "/authorization-policy",
    "scheduler/settings/authorizations",
    "ADMIN",
    async (context) => {
      insist(
        context.access.role === "SUPER_ADMIN",
        403,
        "Se requiere administración global.",
      );
      const input = z
        .object({
          rules: rulesSchema,
          expectedVersion: z.number().int().nonnegative(),
        })
        .strict()
        .parse(context.req.body);
      const valid = new Set((await policy(context)).roles.map((r) => r.id));
      insist(
        input.rules.every((rule) =>
          rule.roleIds.every((role) => valid.has(role)),
        ),
        400,
        "Puesto desconocido.",
      );
      await saveConfiguration(
        context,
        "AUTHORIZATION_POLICY",
        "GLOBAL",
        "rules",
        input.rules,
        input.expectedVersion,
      );
      return policy(context);
    },
  );
  endpoint(
    router,
    "post",
    "/operation-authorizations",
    operationScreens,
    "WRITE",
    (context) => issue(context, grantInput.parse(context.req.body)),
  );
  endpoint(
    router,
    "post",
    "/operation-authorizations/commit",
    operationScreens,
    "WRITE",
    async ({ tx, req, access }) => {
      const input = z
        .object({ token: z.string().length(64), targetId: id, targetType: id })
        .parse(req.body);
      const grant = await tx.schedulerAuthorization.findUnique({
        where: { tokenHash: schedulerAuthorizationTokenHash(input.token) },
      });
      insist(
        grant?.usedAt && grant.actorUserId === access.userId,
        403,
        "El movimiento aún no se ha confirmado.",
      );
      const scope = grantScopeSchema.parse(grant.scope);
      insist(
        scope.targetId === input.targetId &&
          scope.targetType === input.targetType,
        403,
        "Registro fuera del movimiento.",
      );
      const event = await tx.auditLog.findFirst({
        where: {
          application: "SCHEDULER",
          actorUserId: access.userId,
          targetId: input.targetId,
          metadata: { path: ["authorizationId"], equals: grant.id },
        },
        include: movementInclude,
      });
      insist(event, 404, "Movimiento no encontrado.");
      return movement(event);
    },
  );
  endpoint(
    router,
    "get",
    "/movements",
    primaryScreen,
    "READ",
    async ({ tx, access }) => {
      const rows = await tx.auditLog.findMany({
        where: {
          application: "SCHEDULER",
          branchId: { in: branchIds(access) },
          ...(access.canManageAccess ? {} : { actorUserId: access.userId }),
        },
        include: { actorUser: { select: { nombre: true, rol: true } } },
        orderBy: { creadoEn: "desc" },
        take: 1000,
      });
      return rows.map(movement);
    },
  );
}
