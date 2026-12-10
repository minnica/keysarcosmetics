import { schedulerCustomerScopeWhere } from "./scheduler-customers";
import type { Request, Response, Router } from "express";
import { Prisma } from "@prisma/client";
import type { SchedulerCapability, SchedulerScreenKey } from "@cosmetics/types";
import { z } from "zod";
import { prisma } from "../prisma/client";
import {
  requireSchedulerCapability,
  type ResolvedSchedulerAccess,
} from "./scheduler-access";

export type Tx = Prisma.TransactionClient;
export const id = z.string().trim().min(1).max(191);
export const day = z.string().date();
export const code = z.string().regex(/^\d{4,12}$/);
export class WorkspaceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function insist(
  value: unknown,
  status: number,
  message: string,
): asserts value {
  if (!value) throw new WorkspaceError(status, message);
}
export function branchIds(
  access: ResolvedSchedulerAccess,
  requested?: string[],
) {
  const allowed = access.authorizedBranches.map((branch) => branch.id);
  if (!requested?.length) return allowed;
  insist(
    requested.every((branch) => allowed.includes(branch)),
    403,
    "Sucursal fuera de tu alcance.",
  );
  return [...new Set(requested)];
}
export function appointmentScope(
  access: ResolvedSchedulerAccess,
  selected?: string[],
): Prisma.SchedulerAppointmentWhereInput {
  return {
    branchProfile: { branchId: { in: branchIds(access, selected) } },
    ...(access.selfProfessionalOnly
      ? {
          services: {
            some: {
              participants: {
                some: {
                  professionalProfile: {
                    employeeId: access.professionalEmployeeId ?? "",
                  },
                },
              },
            },
          },
        }
      : {}),
  };
}
export function customerScope(
  access: ResolvedSchedulerAccess,
  selected?: string[],
): Prisma.CustomerWhereInput {
  const branches = branchIds(access, selected);
  return {
    active: true,
    deletedAt: null,
    AND: [
      schedulerCustomerScopeWhere({
        ...access,
        authorizedBranches: access.authorizedBranches.filter((branch) =>
          branches.includes(branch.id),
        ),
      }),
    ],
  };
}
export async function ensureCommerce(
  tx: Tx,
  access: ResolvedSchedulerAccess,
  commerceId: string,
) {
  const found = await tx.schedulerBranchProfile.findFirst({
    where: { commerceId, branchId: { in: branchIds(access) } },
    select: { id: true },
  });
  insist(found, 403, "Comercio fuera de tu alcance.");
}
export async function ensureCustomer(
  tx: Tx,
  access: ResolvedSchedulerAccess,
  customerId: string,
) {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, ...customerScope(access) },
    select: { id: true, displayName: true },
  });
  insist(customer, 404, "Cliente no disponible.");
  return customer;
}
export function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
export interface Operation {
  req: Request;
  tx: Tx;
  access: ResolvedSchedulerAccess;
}
export function sendWorkspaceError(res: Response, err: unknown) {
  if (err instanceof z.ZodError) {
    res.status(400).json({
      success: false,
      data: null,
      message: err.issues
        .map((i) => i.path.join(".") + " " + i.message)
        .join(", "),
    });
    return;
  }
  const conflict =
    err instanceof Prisma.PrismaClientKnownRequestError &&
    ["P2002", "P2034", "P2003"].includes(err.code);
  const status =
    err instanceof WorkspaceError ? err.status : conflict ? 409 : 500;
  res.status(status).json({
    success: false,
    data: null,
    message:
      err instanceof WorkspaceError
        ? err.message
        : conflict
          ? "El registro cambió. Actualiza y vuelve a intentar."
          : "No fue posible completar la operación.",
  });
}
export function endpoint(
  router: Router,
  method: "get" | "post" | "put" | "delete",
  path: string,
  screen: SchedulerScreenKey | readonly SchedulerScreenKey[],
  capability: SchedulerCapability,
  handler: (context: Operation) => Promise<unknown>,
) {
  router[method](
    path,
    requireSchedulerCapability(screen, capability),
    async (req, res) => {
      try {
        const execute = () =>
          prisma.$transaction(
            (tx) => handler({ tx, req, access: req.schedulerAccess! }),
            {
              isolationLevel:
                capability === "READ"
                  ? Prisma.TransactionIsolationLevel.RepeatableRead
                  : Prisma.TransactionIsolationLevel.Serializable,
              timeout: 15000,
            },
          );
        let data: unknown;
        for (let attempt = 0; ; attempt++) {
          try {
            data = await execute();
            break;
          } catch (err) {
            if (
              attempt >= 2 ||
              !(err instanceof Prisma.PrismaClientKnownRequestError) ||
              err.code !== "P2034"
            )
              throw err;
          }
        }
        res.json({ success: true, data, message: "OK" });
      } catch (err) {
        sendWorkspaceError(res, err);
      }
    },
  );
}
export async function configuration(
  tx: Tx,
  kind: string,
  scope: string,
  key: string,
) {
  return tx.schedulerWorkspaceConfiguration.findUnique({
    where: { kind_scope_key: { kind, scope, key } },
  });
}
export async function saveConfiguration(
  context: Operation,
  kind: string,
  scope: string,
  key: string,
  value: unknown,
  expectedVersion?: number,
) {
  const { tx, access } = context;
  const previous = await configuration(tx, kind, scope, key);
  if (expectedVersion !== undefined)
    insist(
      expectedVersion === (previous?.version ?? 0),
      409,
      "La configuración cambió. Actualiza y vuelve a intentar.",
    );
  const row = await tx.schedulerWorkspaceConfiguration.upsert({
    where: { kind_scope_key: { kind, scope, key } },
    create: {
      kind,
      scope,
      key,
      value: toJson(value),
      updatedById: access.userId,
    },
    update: {
      value: toJson(value),
      version: { increment: 1 },
      updatedById: access.userId,
    },
  });
  await tx.auditLog.create({
    data: {
      application: "SCHEDULER",
      action: "SCHEDULER_CONFIG_" + kind,
      outcome: "SUCCESS",
      actorUserId: access.userId,
      targetType: kind,
      targetId: row.id,
      metadata: { version: row.version },
    },
  });
  return row;
}
