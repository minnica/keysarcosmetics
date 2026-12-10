import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  SCHEDULER_CAPABILITIES,
  SCHEDULER_SCREEN_KEYS,
} from "@cosmetics/types";
import { prisma } from "../prisma/client";
import { authMiddleware } from "../middlewares/auth.middleware";
import {
  resolveSchedulerAccess,
  requireSchedulerAccessManager,
} from "../services/scheduler-access";
import { deliverSchedulerMessage } from "../services/scheduler-delivery";
import {
  WorkspaceError,
  branchIds,
  id,
  insist,
  sendWorkspaceError,
  type Tx,
} from "../services/scheduler-workspace";
import { toManagedPosition } from "./scheduler.routes";
const digest = (label: string, value: string) => {
  const secret = process.env["JWT_SECRET"];
  insist(secret, 503, "Autenticación no disponible.");
  return createHmac("sha256", secret)
    .update("scheduler-staff:" + label + "\0" + value)
    .digest("hex");
};
function publicBase() {
  const base = process.env["SCHEDULER_PUBLIC_URL"];
  insist(
    base && /^https:\/\//.test(base),
    503,
    "Configura la dirección pública de Agenda.",
  );
  return new URL(base).origin;
}
const roleInclude = {
  schedulerBranchAssignments: true,
  schedulerScreenPermissions: true,
} satisfies Prisma.PositionInclude;
const userInclude = {
  position: true,
  user: { select: { rol: true, activo: true } },
} satisfies Prisma.SchedulerStaffAccessInclude;
type Row = Prisma.SchedulerStaffAccessGetPayload<{
  include: typeof userInclude;
}>;
const userDto = (u: Row) => ({
  id: u.userId,
  firstName: u.firstName,
  lastName: u.lastName,
  email: u.email,
  phone: u.phone,
  roleId: u.positionId,
  roleName: u.position.nombre,
  branchIds: u.branchIds,
  active: u.active && u.user.activo,
  twoFactorEnabled: u.twoFactorEnabled,
  passwordResetSentAt: u.passwordResetSentAt?.toISOString() ?? null,
  version: u.version,
  createdAt: u.createdAt.toISOString(),
  updatedAt: u.updatedAt.toISOString(),
});
const userInput = z
  .object({
    firstName: z.string().trim().min(1).max(120),
    lastName: z.string().trim().min(1).max(180),
    email: z
      .string()
      .trim()
      .email()
      .max(320)
      .transform((v) => v.toLowerCase()),
    phone: z.string().trim().max(36).nullable().optional(),
    roleId: id,
    branchIds: z.array(id).min(1).max(500),
    active: z.boolean(),
    twoFactorEnabled: z.boolean(),
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict();
const roleInput = z
  .object({
    name: z.string().trim().min(2).max(160),
    description: z.string().max(1000).nullable().optional(),
    active: z.boolean(),
    canManageSchedulerAccess: z.boolean(),
    selfProfessionalOnly: z.boolean(),
    branchIds: z.array(id),
    permissions: z.array(
      z.object({
        screenKey: z.enum(SCHEDULER_SCREEN_KEYS),
        capabilities: z.array(z.enum(SCHEDULER_CAPABILITIES)),
      }),
    ),
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict();
function staffToken(userId: string, version: number) {
  return jwt.sign({ sub: userId, v: version }, digest("session", "v1"), {
    algorithm: "HS256",
    issuer: "keysar-agenda",
    audience: "scheduler-staff",
    expiresIn: "8h",
  });
}
export function schedulerAuthentication(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  void (async () => {
    const bearer = req.get("authorization")?.replace(/^Bearer /, "");
    if (bearer) {
      try {
        const claim = jwt.verify(bearer, digest("session", "v1"), {
          algorithms: ["HS256"],
          issuer: "keysar-agenda",
          audience: "scheduler-staff",
        });
        if (typeof claim === "object" && typeof claim.sub === "string") {
          const u = await prisma.usuario.findFirst({
            where: { id: claim.sub, activo: true },
            include: { agendaAccess: true },
          });
          insist(
            u &&
              u.agendaAccess?.active !== false &&
              (u.agendaAccess?.version ?? 0) === claim.v,
            401,
            "La sesión venció.",
          );
          req.user = {
            id: u.id,
            nombre: u.nombre,
            email: u.email,
            rol: u.rol,
            sucursalId: u.sucursalId,
            empleadoId: u.empleadoId,
          };
          next();
          return;
        }
      } catch (e) {
        if (e instanceof WorkspaceError) throw e;
      }
    }
    authMiddleware(req, res, () => {
      void (async () => {
        const profile = await prisma.schedulerStaffAccess.findUnique({
          where: { userId: req.user!.id },
          select: { active: true, twoFactorEnabled: true, passwordHash: true },
        });
        insist(
          !profile ||
            (profile.active &&
              !profile.twoFactorEnabled &&
              !profile.passwordHash),
          401,
          "Inicia sesión en Agenda.",
        );
        next();
      })().catch((e) => sendWorkspaceError(res, e));
    });
  })().catch((e) => sendWorkspaceError(res, e));
}
export function mountStaffPublic(router: Router) {
  router.post("/access/login", async (req, res) => {
    try {
      const { email, password } = z
        .object({
          email: z
            .string()
            .email()
            .transform((v) => v.trim().toLowerCase()),
          password: z.string().min(1).max(160),
        })
        .parse(req.body);
      const target = digest("login-attempt", email);
      const client = digest(
        "login-ip",
        req.ip ?? req.socket.remoteAddress ?? "local",
      );
      const since = new Date(Date.now() - 15 * 60_000);
      await prisma.$transaction(async (tx) => {
        for (const key of [client, target].sort())
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
        const base = {
          application: "SCHEDULER",
          action: "SCHEDULER_LOGIN_ATTEMPT",
          creadoEn: { gt: since },
        };
        const [individual, network] = await Promise.all([
          tx.auditLog.count({ where: { ...base, targetId: target } }),
          tx.auditLog.count({ where: { ...base, ipAddress: client } }),
        ]);
        insist(
          individual < 15 && network < 120,
          429,
          "Espera antes de intentar iniciar sesión nuevamente.",
        );
        await tx.auditLog.create({
          data: {
            application: "SCHEDULER",
            action: base.action,
            outcome: "ATTEMPT",
            targetId: target,
            ipAddress: client,
          },
        });
      });
      const managed = await prisma.schedulerStaffAccess.findUnique({
        where: { email },
        include: { user: true },
      });
      const shared =
        managed?.user ??
        (await prisma.usuario.findUnique({
          where: { email },
          include: { agendaAccess: true },
        }));
      const profile =
        managed ??
        (shared
          ? await prisma.schedulerStaffAccess.findUnique({
              where: { userId: shared.id },
            })
          : null);
      const permitted =
        shared?.activo &&
        (!profile || (profile.active && profile.email === email));
      const hashed = profile?.passwordHash ?? shared?.passwordHash;
      const ok = await bcrypt.compare(
        password,
        hashed ??
          "$2b$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.",
      );
      insist(ok && permitted && shared, 401, "Credenciales incorrectas.");
      if (profile?.twoFactorEnabled) {
        const ticket = randomBytes(32).toString("hex");
        const base = publicBase();
        const updated = await prisma.schedulerStaffAccess.updateMany({
          where: {
            userId: shared.id,
            version: profile.version,
            OR: [
              { loginExpiresAt: null },
              { loginExpiresAt: { lt: new Date(Date.now() + 4 * 60000) } },
            ],
          },
          data: {
            loginHash: digest("factor", ticket),
            loginExpiresAt: new Date(Date.now() + 5 * 60000),
          },
        });
        if (updated.count)
          await deliverSchedulerMessage(
            "EMAIL",
            profile.email,
            "Verifica tu acceso a Agenda",
            "Abre este enlace antes de cinco minutos: " +
              base +
              "/login#verificar=" +
              ticket,
          );
        res
          .status(202)
          .json({
            success: true,
            data: { verificationRequired: true },
            message: "Revisa tu correo para completar el acceso.",
          });
        return;
      }
      res.json({
        success: true,
        data: { token: staffToken(shared.id, profile?.version ?? 0) },
      });
    } catch (e) {
      sendWorkspaceError(res, e);
    }
  });
  router.post("/access/login/verify", async (req, res) => {
    try {
      const ticket = z.string().length(64).parse(req.body.token);
      const hashed = digest("factor", ticket);
      const profile = await prisma.schedulerStaffAccess.findUnique({
        where: { loginHash: hashed },
      });
      insist(
        profile?.active && profile.twoFactorEnabled,
        401,
        "El enlace ya no está disponible.",
      );
      const used = await prisma.schedulerStaffAccess.updateMany({
        where: {
          userId: profile.userId,
          version: profile.version,
          loginHash: hashed,
          loginExpiresAt: { gt: new Date() },
        },
        data: { loginHash: null, loginExpiresAt: null },
      });
      insist(used.count === 1, 401, "El enlace venció.");
      res.json({
        success: true,
        data: { token: staffToken(profile.userId, profile.version) },
      });
    } catch (e) {
      sendWorkspaceError(res, e);
    }
  });
  router.post("/access/password-reset/confirm", async (req, res) => {
    try {
      const input = z
        .object({
          token: z.string().length(64),
          password: z.string().min(10).max(72),
          passwordConfirmation: z.string(),
        })
        .parse(req.body);
      insist(
        input.password === input.passwordConfirmation,
        400,
        "Las contraseñas deben coincidir.",
      );
      const updated = await prisma.schedulerStaffAccess.updateMany({
        where: {
          resetHash: digest("reset", input.token),
          resetExpiresAt: { gt: new Date() },
          active: true,
        },
        data: {
          passwordHash: await bcrypt.hash(input.password, 12),
          resetHash: null,
          resetExpiresAt: null,
          loginHash: null,
          version: { increment: 1 },
        },
      });
      insist(updated.count === 1, 400, "El enlace expiró o ya fue utilizado.");
      res.json({ success: true, data: { changed: true } });
    } catch (e) {
      sendWorkspaceError(res, e);
    }
  });
}
const roleDto = (
  p: Prisma.PositionGetPayload<{ include: typeof roleInclude }>,
) => ({
  ...toManagedPosition(p),
  description: p.agendaDescription,
  version: p.agendaVersion,
  createdAt: p.creadoEn.toISOString(),
  updatedAt: p.actualizadoEn.toISOString(),
});
function manage(
  router: Router,
  method: "get" | "post" | "put" | "delete",
  path: string,
  fn: (req: Request, tx: Tx) => Promise<unknown>,
) {
  router[method](path, requireSchedulerAccessManager, async (req, res) => {
    try {
      const data = await prisma.$transaction((tx) => fn(req, tx), {
        isolationLevel: "Serializable",
        timeout: 15000,
      });
      res.json({ success: true, data });
    } catch (e) {
      sendWorkspaceError(res, e);
    }
  });
}
function assertDelegable(req: Request, role: ReturnType<typeof roleDto>) {
  const a = req.schedulerAccess!;
  if (a.role === "SUPER_ADMIN") return;
  insist(
    !role.canManageSchedulerAccess &&
      role.permissions.every((p) =>
        p.capabilities.every((c) =>
          a.permissions.some(
            (x) => x.screenKey === p.screenKey && x.capabilities.includes(c),
          ),
        ),
      ) &&
      role.branchIds.every((b) => branchIds(a).includes(b)),
    403,
    "El puesto supera tu alcance.",
  );
}
export function mountStaffManagement(router: Router) {
  manage(router, "get", "/access/users", async (req, tx) => {
    const a = req.schedulerAccess!,
      allowed = branchIds(a);
    const profiles = await tx.schedulerStaffAccess.findMany({
      include: userInclude,
      where:
        a.role === "SUPER_ADMIN" ? {} : { branchIds: { hasSome: allowed } },
    });
    const roles = await tx.position.findMany({
      include: roleInclude,
      orderBy: { nombre: "asc" },
    });
    const shared = await tx.usuario.findMany({
      where: {
        activo: true,
        agendaAccess: null,
        ...(a.role === "SUPER_ADMIN" ? {} : { sucursalId: { in: allowed } }),
      },
      include: { empleado: { include: { position: true } } },
    });
    const existing = shared.map((u) => ({
      id: u.id,
      firstName: u.nombre.split(" ")[0] ?? u.nombre,
      lastName: u.nombre.split(" ").slice(1).join(" "),
      email: u.email,
      phone: null,
      roleId: u.empleado?.positionId ?? "",
      roleName: u.empleado?.position?.nombre ?? u.rol,
      branchIds: [u.sucursalId ?? u.empleado?.sucursalId].filter(
        (v): v is string => !!v,
      ),
      active: true,
      twoFactorEnabled: false,
      passwordResetSentAt: null,
      version: 1,
      createdAt: u.creadoEn.toISOString(),
      updatedAt: u.actualizadoEn.toISOString(),
    }));
    return {
      users: [
        ...profiles
          .filter(
            (p) =>
              a.role === "SUPER_ADMIN" ||
              p.branchIds.every((b) => allowed.includes(b)),
          )
          .map(userDto),
        ...existing,
      ],
      roles: roles
        .filter(
          (p) =>
            a.role === "SUPER_ADMIN" ||
            p.schedulerBranchAssignments.every((x) =>
              allowed.includes(x.branchId),
            ),
        )
        .map(roleDto),
      branches: a.authorizedBranches,
      screens: SCHEDULER_SCREEN_KEYS,
      capabilities: SCHEDULER_CAPABILITIES,
    };
  });
  for (const method of ["post", "put"] as const)
    manage(
      router,
      method,
      "/access/users" + (method === "put" ? "/:id" : ""),
      async (req, tx) => {
        const a = req.schedulerAccess!,
          input = userInput.parse(req.body);
        branchIds(a, input.branchIds);
        const role = await tx.position.findFirst({
          where: { id: input.roleId, activo: true },
          include: roleInclude,
        });
        insist(role, 404, "Puesto no disponible.");
        assertDelegable(req, roleDto(role));
        const target =
          method === "put"
            ? await tx.usuario.findUnique({
                where: { id: id.parse(req.params["id"]) },
                include: { agendaAccess: true, empleado: true },
              })
            : await tx.usuario.findUnique({
                where: { email: input.email },
                include: { agendaAccess: true, empleado: true },
              });
        if (method === "put") insist(target, 404, "Usuario no encontrado.");
        if (method === "post")
          insist(
            !target,
            409,
            "El correo ya pertenece a una cuenta. Edita esa cuenta.",
          );
        if (target) {
          insist(
            target.rol !== "SUPER_ADMIN" && target.id !== a.userId,
            403,
            "Esta identidad se administra en el acceso compartido.",
          );
          if (a.role !== "SUPER_ADMIN")
            insist(
              (
                target.agendaAccess?.branchIds ?? [
                  target.sucursalId ?? target.empleado?.sucursalId,
                ]
              ).every((b) => !!b && branchIds(a).includes(b)),
              403,
              "Identidad fuera de alcance.",
            );
          insist(
            (target.agendaAccess?.version ?? 1) === input.expectedVersion,
            409,
            "El usuario cambió.",
          );
        }
        const collision = await tx.usuario.findUnique({
          where: { email: input.email },
          select: { id: true },
        });
        insist(
          !collision || collision.id === target?.id,
          409,
          "El correo pertenece a otra identidad.",
        );
        const user =
          target ??
          (await tx.usuario.create({
            data: {
              nombre: input.firstName + " " + input.lastName,
              email: "agenda-" + randomUUID() + "@internal.invalid",
              passwordHash: await bcrypt.hash(
                randomBytes(32).toString("hex"),
                10,
              ),
              rol: "CAPTURISTA",
            },
          }));
        const fields = {
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          phone: input.phone ?? null,
          positionId: role.id,
          branchIds: [...new Set(input.branchIds)],
          active: input.active,
          twoFactorEnabled: input.twoFactorEnabled,
        };
        const saved = await tx.schedulerStaffAccess.upsert({
          where: { userId: user.id },
          create: { ...fields, userId: user.id },
          update: {
            ...fields,
            resetHash: null,
            loginHash: null,
            version: { increment: 1 },
          },
          include: userInclude,
        });
        await tx.auditLog.create({
          data: {
            actorUserId: a.userId,
            application: "SCHEDULER",
            action: "SCHEDULER_ACCESS_USER_UPDATED",
            outcome: "SUCCESS",
            targetType: "Usuario",
            targetId: user.id,
          },
        });
        return userDto(saved);
      },
    );
  manage(router, "delete", "/access/users/:id", async (req, tx) => {
    const a = req.schedulerAccess!;
    const user = await tx.schedulerStaffAccess.findUnique({
      where: { userId: req.params["id"] },
      include: userInclude,
    });
    insist(
      user && user.user.rol !== "SUPER_ADMIN" && user.userId !== a.userId,
      409,
      "Sólo se puede retirar un acceso gestionado de Agenda.",
    );
    branchIds(a, user.branchIds);
    await tx.schedulerStaffAccess.update({
      where: { userId: user.userId },
      data: {
        active: false,
        resetHash: null,
        loginHash: null,
        version: { increment: 1 },
      },
    });
    return { deleted: true };
  });
  router.post(
    "/access/users/:id/password-reset",
    requireSchedulerAccessManager,
    async (req, res) => {
      try {
        const a = req.schedulerAccess!,
          user = await prisma.schedulerStaffAccess.findFirst({
            where: {
              userId: req.params["id"],
              active: true,
              user: { activo: true },
            },
          });
        insist(user, 409, "Guarda primero el acceso del usuario a Agenda.");
        branchIds(a, user.branchIds);
        const link = publicBase() + "/cambiar-contrasena";
        const token = randomBytes(32).toString("hex"),
          sentAt = new Date();
        const hash = digest("reset", token);
        await prisma.schedulerStaffAccess.update({
          where: { userId: user.userId },
          data: {
            resetHash: hash,
            resetExpiresAt: new Date(Date.now() + 30 * 60_000),
          },
        });
        try {
          await deliverSchedulerMessage(
            "EMAIL",
            user.email,
            "Contraseña de Agenda",
            "Configura tu contraseña antes de 30 minutos: " +
              link +
              "#token=" +
              token,
          );
        } catch (e) {
          await prisma.schedulerStaffAccess.updateMany({
            where: { userId: user.userId, resetHash: hash },
            data: { resetHash: null, resetExpiresAt: null },
          });
          throw e;
        }
        await prisma.schedulerStaffAccess.update({
          where: { userId: user.userId },
          data: { passwordResetSentAt: sentAt },
        });
        res.json({
          success: true,
          data: {
            userId: user.userId,
            email: user.email,
            sentAt: sentAt.toISOString(),
            delivery: "SENT",
          },
        });
      } catch (e) {
        sendWorkspaceError(res, e);
      }
    },
  );
  for (const method of ["post", "put"] as const)
    manage(
      router,
      method,
      "/access/roles" + (method === "put" ? "/:id" : ""),
      async (req, tx) => {
        const a = req.schedulerAccess!,
          input = roleInput.parse(req.body);
        branchIds(a, input.branchIds);
        insist(
          input.permissions.every(
            (p) => !p.capabilities.length || p.capabilities.includes("READ"),
          ),
          400,
          "Se requiere permiso de lectura.",
        );
        const old =
          method === "put"
            ? await tx.position.findUnique({
                where: { id: req.params["id"] },
                include: roleInclude,
              })
            : null;
        if (method === "put") {
          insist(
            old && old.agendaVersion === input.expectedVersion,
            409,
            "El puesto cambió.",
          );
          assertDelegable(req, roleDto(old));
        }
        const canonical = old && !old.agendaManaged;
        insist(
          !canonical ||
            (input.name === old.nombre && input.active === old.activo),
          409,
          "El nombre y la vigencia del puesto compartido pertenecen al catálogo de personal.",
        );
        if (a.role !== "SUPER_ADMIN")
          insist(
            !input.canManageSchedulerAccess &&
              input.permissions.every((p) =>
                p.capabilities.every((c) =>
                  a.permissions.some(
                    (x) =>
                      x.screenKey === p.screenKey && x.capabilities.includes(c),
                  ),
                ),
              ),
            403,
            "Los permisos superan tu alcance.",
          );
        const fields = {
          nombre: input.name,
          activo: input.active,
          agendaDescription: input.description,
          canManageSchedulerAccess: input.canManageSchedulerAccess,
          schedulerSelfProfessionalOnly: input.selfProfessionalOnly,
        };
        const role = old
          ? await tx.position.update({
              where: { id: old.id, agendaVersion: old.agendaVersion },
              data: { ...fields, agendaVersion: { increment: 1 } },
            })
          : await tx.position.create({
              data: { ...fields, agendaManaged: true },
            });
        await tx.positionSchedulerScreenPermission.deleteMany({
          where: { positionId: role.id },
        });
        await tx.positionSchedulerBranchAssignment.deleteMany({
          where: { positionId: role.id },
        });
        await tx.positionSchedulerScreenPermission.createMany({
          data: input.permissions.map((p) => ({
            positionId: role.id,
            screenKey: p.screenKey,
            canRead: p.capabilities.includes("READ"),
            canWrite: p.capabilities.includes("WRITE"),
            canAdmin: p.capabilities.includes("ADMIN"),
            canExport: p.capabilities.includes("EXPORT"),
            canOverride: p.capabilities.includes("EXCEPTION"),
          })),
        });
        await tx.positionSchedulerBranchAssignment.createMany({
          data: [...new Set(input.branchIds)].map((branchId) => ({
            positionId: role.id,
            branchId,
          })),
        });
        return roleDto(
          await tx.position.findUniqueOrThrow({
            where: { id: role.id },
            include: roleInclude,
          }),
        );
      },
    );
  manage(router, "delete", "/access/roles/:id", async (req, tx) => {
    const role = await tx.position.findUnique({
      where: { id: req.params["id"] },
      include: {
        ...roleInclude,
        _count: { select: { empleados: true, agendaUsers: true } },
      },
    });
    insist(
      role?.agendaManaged && !role._count.empleados && !role._count.agendaUsers,
      409,
      "El puesto está compartido o asignado.",
    );
    assertDelegable(req, roleDto(role));
    await tx.position.update({
      where: { id: role.id },
      data: { activo: false, agendaVersion: { increment: 1 } },
    });
    return { deleted: true };
  });
}
