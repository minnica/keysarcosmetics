import { prisma } from "../prisma/client";
import { SCHEDULER_SIGNED_URL_TTL_SECONDS } from "../services/scheduler-private-storage";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import multer from "multer";
import type { Router } from "express";
import { z } from "zod";
import type {
  SchedulerAestheticRecordTemplateDto,
  SchedulerAestheticVisitRecordDto,
  SchedulerAestheticVisitPhotoDto,
} from "@cosmetics/types";
import type { SchedulerAestheticVisit } from "@prisma/client";
import {
  encryptSchedulerValue,
  decryptSchedulerValue,
} from "../services/scheduler-engagement";
import {
  requireSchedulerCapability,
  consumeSchedulerAuthorization,
  verifySchedulerSecondarySecret,
} from "../services/scheduler-access";
import {
  id,
  endpoint,
  appointmentScope,
  branchIds,
  ensureCustomer,
  insist,
  configuration,
  sendWorkspaceError,
  type Operation,
} from "../services/scheduler-workspace";
const screen = "scheduler/settings/records";
const path = "/aesthetic-records/:customerId";
const maxSize = 5 * 1024 * 1024;
const field = z.object({
  key: id,
  label: id,
  type: z.enum(["TEXT", "NUMBER", "SELECT", "BOOLEAN"]),
  required: z.boolean(),
  options: z.array(z.string().max(240)).max(100),
});
const categories = z
  .array(z.object({ id, name: id, fields: z.array(field).min(1).max(100) }))
  .min(1)
  .max(30);
const photo = z.object({
  id: z.string().uuid().optional(),
  kind: z.enum(["BEFORE", "AFTER", "DETAIL"]),
  area: z.string().trim().min(1).max(240),
  fileName: z.string().min(1).max(255),
  mimeType: z.enum(["image/jpeg", "image/png"]),
  sizeBytes: z.number().int().min(1).max(maxSize),
});
const recordInput = z
  .object({
    appointmentId: z.string().uuid(),
    templateId: id,
    fieldValues: z.record(
      z.union([
        z.string().max(4000),
        z.number().finite(),
        z.boolean(),
        z.null(),
      ]),
    ),
    products: z.array(id).max(100),
    techniques: z.array(id).max(100),
    recommendations: z.string().max(12000),
    photos: z.array(photo).max(6),
    expectedVersion: z.number().int().positive().optional(),
    authorizationToken: id,
  })
  .strict();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxSize, files: 6, fields: 1, fieldSize: 200000 },
}).array("photos", 6);
function decrypt(row: {
  ciphertext: string;
  iv: string;
  authTag: string;
  encryptionKeyVersion: string;
}) {
  return decryptSchedulerValue({
    ...row,
    keyVersion: row.encryptionKeyVersion,
  });
}
function encode(value: string) {
  const v = encryptSchedulerValue(value);
  return {
    ciphertext: v.ciphertext,
    iv: v.iv,
    authTag: v.authTag,
    encryptionKeyVersion: v.keyVersion,
  };
}
function dto(row: SchedulerAestheticVisit): SchedulerAestheticVisitRecordDto {
  const data = JSON.parse(decrypt(row)) as SchedulerAestheticVisitRecordDto;
  return {
    ...data,
    id: row.id,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    status: row.signedAt ? "SIGNED" : "DRAFT",
    signedAt: row.signedAt?.toISOString() ?? null,
    signedBy: row.signedBy,
  };
}
async function grant(
  c: Operation,
  token: unknown,
  purpose: "AESTHETIC_RECORD_VIEW" | "AESTHETIC_RECORD_EDIT",
) {
  const customerId = id.parse(c.req.params["customerId"]);
  await ensureCustomer(c.tx, c.access, customerId);
  insist(
    await consumeSchedulerAuthorization({
      token: id.parse(token),
      actorUserId: c.access.userId,
      screenKey: screen,
      purpose,
      targetType: "SchedulerAestheticVisitRecord",
      targetId: customerId,
      tx: c.tx,
    }),
    403,
    "Vuelve a autorizar el acceso al expediente.",
  );
  return customerId;
}
async function log(c: Operation, kind: string, id: string, branchId: string) {
  await c.tx.auditLog.create({
    data: {
      actorUserId: c.access.userId,
      application: "SCHEDULER",
      action: "SCHEDULER_AESTHETIC_" + kind,
      outcome: "SUCCESS",
      targetType: "SchedulerAestheticVisitRecord",
      targetId: id,
      branchId,
    },
  });
}
async function eligible(c: Operation, customerId: string, branchId?: string) {
  return c.tx.schedulerAppointment.findMany({
    where: {
      ...appointmentScope(c.access, branchId ? [branchId] : undefined),
      status: "ATTENDED",
      OR: [
        {
          customerId,
          OR: [{ visit: null }, { visit: { attendees: { none: {} } } }],
        },
        {
          visit: {
            attendees: { some: { customerId, attendance: "ATTENDED" } },
          },
        },
      ],
    },
    include: {
      branchProfile: { include: { branch: true } },
      services: {
        orderBy: { sequence: "asc" },
        include: {
          serviceProfile: { include: { schedulerCategory: true } },
          participants: {
            include: { professionalProfile: { include: { employee: true } } },
          },
        },
      },
      visit: { include: { attendees: { where: { customerId } } } },
    },
    orderBy: { startsAt: "desc" },
  });
}
type Appt = Awaited<ReturnType<typeof eligible>>[number];
async function templateFor(
  c: Operation,
  a: Appt,
): Promise<SchedulerAestheticRecordTemplateDto | null> {
  const svc = a.services[0];
  if (!svc) return null;
  const base = {
    id: svc.serviceProfileId,
    commerceId: a.branchProfile.commerceId,
    serviceProfileId: svc.serviceProfileId,
    serviceName: svc.serviceNameSnapshot,
    active: true,
  };
  const configured = await configuration(
    c.tx,
    "AESTHETIC_TEMPLATE",
    a.branchProfile.commerceId,
    svc.serviceProfileId,
  );
  if (configured) {
    const v = z.object({ name: id, categories }).parse(configured.value);
    return { ...base, ...v, version: configured.version };
  }
  const name = (
    svc.serviceNameSnapshot +
    " " +
    (svc.serviceProfile.schedulerCategory?.name ?? "")
  ).toLowerCase();
  if (!/facial|corporal/.test(name)) return null;
  const facial = name.includes("facial");
  return {
    ...base,
    version: 1,
    name: facial
      ? "Valoración facial y evolución"
      : "Valoración corporal y seguimiento",
    categories: [
      {
        id: "assessment",
        name: "Valoración inicial",
        fields: [
          {
            key: "skinCondition",
            label: facial ? "Condición de la piel" : "Condición del área",
            type: "SELECT",
            required: true,
            options: facial
              ? ["Hidratada", "Deshidratada", "Sensible", "Mixta"]
              : ["Normal", "Retención", "Flacidez", "Celulitis"],
          },
          {
            key: "sensitivity",
            label: "Sensibilidad observada",
            type: "TEXT",
            required: true,
            options: [],
          },
        ],
      },
      {
        id: "session",
        name: "Sesión y evolución",
        fields: [
          {
            key: "intensity",
            label: "Intensidad aplicada",
            type: "NUMBER",
            required: true,
            options: [],
          },
          {
            key: "reaction",
            label: "Reacción posterior",
            type: "TEXT",
            required: true,
            options: [],
          },
          {
            key: "contraindication",
            label: "¿Presentó contraindicación?",
            type: "BOOLEAN",
            required: false,
            options: [],
          },
        ],
      },
    ],
  };
}
function origin(a: Appt, template: SchedulerAestheticRecordTemplateDto | null) {
  const service = a.services[0];
  const specialist = a.visit?.attendees[0]?.specialistProfileId;
  const person =
    service?.participants.find((p) => p.professionalProfileId === specialist) ??
    service?.participants[0];
  if (!service || !person) return null;
  return {
    id: a.id,
    startsAt: a.startsAt.toISOString(),
    branchId: a.branchProfile.branchId,
    branchName: a.branchProfile.branch.nombre,
    serviceProfileId: service.serviceProfileId,
    serviceName: service.serviceNameSnapshot,
    specialistProfileId: person.professionalProfileId,
    specialistName: person.professionalNameSnapshot,
    templateId: template?.id ?? null,
  };
}
function photoSignature(id: string, deadline: number) {
  const key = process.env["JWT_SECRET"];
  insist(key, 503, "Autenticación no disponible.");
  return createHmac("sha256", key)
    .update(["scheduler-photo", id, deadline].join(":"))
    .digest("hex");
}
export function mountPhotoDownloads(router: Router) {
  router.get("/aesthetic-photos/:photoId", async (req, res) => {
    res.set({
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    try {
      const photoId = z.string().uuid().parse(req.params["photoId"]);
      const expires = z.coerce
        .number()
        .int()
        .positive()
        .parse(req.query["expires"]);
      const signature = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(req.query["signature"]);
      const now = Math.floor(Date.now() / 1000);
      insist(
        expires > now &&
          expires <= now + SCHEDULER_SIGNED_URL_TTL_SECONDS &&
          timingSafeEqual(
            Buffer.from(photoSignature(photoId, expires), "hex"),
            Buffer.from(signature, "hex"),
          ),
        403,
        "El enlace de la fotografía venció.",
      );
      const photo = await prisma.schedulerAestheticPhoto.findFirst({
        where: {
          id: photoId,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        include: { record: true },
      });
      insist(photo, 404, "La fotografía ya no está disponible.");
      const meta = dto(photo.record).photos.find((p) => p.id === photoId);
      insist(meta, 404, "Fotografía no disponible.");
      const bytes = Buffer.from(decrypt(photo), "base64");
      insist(
        bytes.length === meta.sizeBytes &&
          createHash("sha256").update(bytes).digest("hex") === photo.digest,
        500,
        "No se pudo verificar la fotografía.",
      );
      res.type(meta.mimeType).send(bytes);
    } catch (err) {
      sendWorkspaceError(res, err);
    }
  });
}
export function mountAesthetic(router: Router) {
  endpoint(
    router,
    "post",
    path + "/:recordId/photos/:photoId/access",
    screen,
    "READ",
    async (c) => {
      const customerId = await grant(
        c,
        c.req.get("x-scheduler-authorization"),
        "AESTHETIC_RECORD_VIEW",
      );
      const photoId = z.string().uuid().parse(c.req.params["photoId"]);
      const recordId = id.parse(c.req.params["recordId"]);
      const photo = await c.tx.schedulerAestheticPhoto.findFirst({
        where: {
          id: photoId,
          recordId,
          record: { customerId, appointment: appointmentScope(c.access) },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        select: {
          record: {
            select: {
              appointment: {
                select: { branchProfile: { select: { branchId: true } } },
              },
            },
          },
        },
      });
      insist(photo, 404, "Fotografía no disponible.");
      const expires =
        Math.floor(Date.now() / 1000) + SCHEDULER_SIGNED_URL_TTL_SECONDS;
      await log(
        c,
        "PHOTO_ACCESS",
        recordId,
        photo.record.appointment.branchProfile.branchId,
      );
      return {
        url:
          "/api/scheduler/aesthetic-photos/" +
          photoId +
          "?expires=" +
          expires +
          "&signature=" +
          photoSignature(photoId, expires),
        expiresAt: new Date(expires * 1000).toISOString(),
      };
    },
  );
  endpoint(router, "get", path, screen, "READ", async (c) => {
    const customerId = await grant(
      c,
      c.req.get("x-scheduler-authorization"),
      "AESTHETIC_RECORD_VIEW",
    );
    const branch = id.parse(c.req.query["branchId"]),
      commerce = id.parse(c.req.query["commerceId"]);
    branchIds(c.access, [branch]);
    const apps = (await eligible(c, customerId, branch)).filter(
      (a) => a.branchProfile.commerceId === commerce,
    );
    const records = await c.tx.schedulerAestheticVisit.findMany({
      where: {
        customerId,
        appointment: {
          ...appointmentScope(c.access, [branch]),
          branchProfile: { branchId: branch, commerceId: commerce },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    const templates = new Map<string, SchedulerAestheticRecordTemplateDto>();
    const available = [];
    for (const a of apps) {
      const template = await templateFor(c, a);
      if (template) templates.set(template.id, template);
      const item = origin(a, template);
      if (item && !records.some((r) => r.appointmentId === a.id))
        available.push(item);
    }
    await log(c, "VIEW", customerId, branch);
    return {
      templates: [...templates.values()],
      eligibleAppointments: available,
      records: records.map(dto),
    };
  });
  for (const method of ["post", "put"] as const) {
    const url = path + (method === "put" ? "/:recordId" : "");
    router[method](
      url,
      requireSchedulerCapability(screen, "WRITE"),
      (req, res, next) => {
        if (!req.is("multipart/form-data")) return next();
        upload(req, res, (e) => {
          if (e)
            return res
              .status(400)
              .json({
                success: false,
                message:
                  "Revisa los archivos. Se admiten seis imágenes de hasta 5 MB.",
              });
          try {
            req.body = JSON.parse(req.body.metadata);
            next();
          } catch {
            return res
              .status(400)
              .json({
                success: false,
                message: "Datos de expediente inválidos.",
              });
          }
        });
      },
    );
    endpoint(router, method, url, screen, "WRITE", async (c) => {
      const input = recordInput.parse(c.req.body);
      const customerId = await grant(
        c,
        input.authorizationToken,
        "AESTHETIC_RECORD_EDIT",
      );
      const a = (await eligible(c, customerId)).find(
        (a) => a.id === input.appointmentId,
      );
      insist(a, 404, "La cita no está atendida o pertenece a otra persona.");
      const old = await c.tx.schedulerAestheticVisit.findUnique({
        where: {
          appointmentId_customerId: { appointmentId: a.id, customerId },
        },
      });
      if (method === "put")
        insist(
          old &&
            old.id === c.req.params["recordId"] &&
            !old.signedAt &&
            old.version === input.expectedVersion,
          409,
          "El registro está firmado o cambió.",
        );
      else insist(!old, 409, "Esta visita ya tiene expediente.");
      const previous = old ? dto(old) : null;
      const template = previous
        ? {
            id: previous.templateId,
            name: previous.templateName,
            version: previous.templateVersion,
            categories: previous.categories,
          }
        : await templateFor(c, a);
      insist(
        template && template.id === input.templateId,
        400,
        "Selecciona la plantilla del servicio.",
      );
      const source = origin(a, null);
      insist(source, 400, "La cita carece de especialista.");
      const filled = template.categories.map((cat) => ({
        ...cat,
        fields: cat.fields.map((f) => {
          const v = input.fieldValues[f.key] ?? null;
          insist(
            !f.required || (v !== null && v !== ""),
            400,
            "Completa " + f.label,
          );
          if (v !== null && v !== "") {
            insist(
              f.type === "NUMBER"
                ? Number.isFinite(Number(v))
                : f.type === "SELECT"
                  ? f.options.includes(String(v))
                  : f.type === "BOOLEAN"
                    ? typeof v === "boolean"
                    : typeof v === "string",
              400,
              "Revisa " + f.label,
            );
          }
          return {
            ...f,
            value:
              f.type === "NUMBER" && v !== null && v !== "" ? Number(v) : v,
          };
        }),
      }));
      const recordId = old?.id ?? randomUUID();
      const photos: SchedulerAestheticVisitPhotoDto[] = [];
      const assets = [];
      const uploads = Array.isArray(c.req.files) ? [...c.req.files] : [];
      for (const meta of input.photos) {
        const prior = previous?.photos.find((p) => p.id === meta.id);
        if (prior) {
          photos.push({ ...prior, kind: meta.kind, area: meta.area });
          continue;
        }
        const file = uploads.shift();
        insist(
          !meta.id &&
            file &&
            file.size === meta.sizeBytes &&
            file.mimetype === meta.mimeType,
          400,
          "Adjunta los archivos originales.",
        );
        const bytes = file.buffer;
        insist(
          meta.mimeType === "image/png"
            ? bytes
                .subarray(0, 8)
                .equals(Buffer.from("89504e470d0a1a0a", "hex"))
            : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
          400,
          "La imagen no coincide con su formato.",
        );
        const id = randomUUID();
        const retention = Number(process.env["SCHEDULER_PHOTO_RETENTION_DAYS"]);
        assets.push({
          id,
          recordId,
          ...encode(bytes.toString("base64")),
          digest: createHash("sha256").update(bytes).digest("hex"),
          expiresAt:
            Number.isInteger(retention) && retention > 0
              ? new Date(Date.now() + retention * 86400000)
              : null,
        });
        photos.push({ ...meta, id, capturedAt: new Date().toISOString() });
      }
      insist(!uploads.length, 400, "Hay archivos sin referencia.");
      const record = {
        customerId,
        appointmentId: a.id,
        appointmentAt: source.startsAt,
        branchId: source.branchId,
        branchName: source.branchName,
        serviceProfileId: source.serviceProfileId,
        serviceName: source.serviceName,
        specialistProfileId: source.specialistProfileId,
        specialistName: source.specialistName,
        templateId: template.id,
        templateName: template.name,
        templateVersion: template.version,
        categories: filled,
        products: input.products,
        techniques: input.techniques,
        recommendations: input.recommendations,
        photos,
      };
      const encrypted = encode(JSON.stringify(record));
      const row = old
        ? await c.tx.schedulerAestheticVisit.update({
            where: {
              id: recordId,
              version: input.expectedVersion,
              signedAt: null,
            },
            data: { ...encrypted, version: { increment: 1 } },
          })
        : await c.tx.schedulerAestheticVisit.create({
            data: {
              id: recordId,
              appointmentId: a.id,
              customerId,
              ...encrypted,
            },
          });
      if (assets.length)
        await c.tx.schedulerAestheticPhoto.createMany({ data: assets });
      await c.tx.schedulerAestheticPhoto.deleteMany({
        where: { recordId, id: { notIn: photos.map((p) => p.id) } },
      });
      await log(c, "WRITE", recordId, source.branchId);
      return dto(row);
    });
  }
  endpoint(
    router,
    "post",
    path + "/:recordId/sign",
    screen,
    "WRITE",
    async (c) => {
      const input = z
        .object({
          personalCode: id,
          expectedVersion: z.number().int().positive(),
        })
        .parse(c.req.body);
      const row = await c.tx.schedulerAestheticVisit.findFirst({
        where: {
          id: c.req.params["recordId"],
          customerId: c.req.params["customerId"],
          appointment: appointmentScope(c.access),
        },
      });
      insist(
        row && !row.signedAt && row.version === input.expectedVersion,
        409,
        "El expediente cambió o está firmado.",
      );
      const data = dto(row);
      const specialist = await c.tx.schedulerProfessionalProfile.findUnique({
        where: { id: data.specialistProfileId },
        include: { employee: { include: { usuario: true } } },
      });
      const user = specialist?.employee.usuario;
      insist(
        user?.activo &&
          (await verifySchedulerSecondarySecret({
            userId: user.id,
            secret: input.personalCode,
          })),
        403,
        "Se requiere el código personal de la especialista asignada.",
      );
      const updated = await c.tx.schedulerAestheticVisit.update({
        where: { id: row.id, version: row.version, signedAt: null },
        data: {
          signedAt: new Date(),
          signedBy: specialist!.employee.nombreCompleto,
          version: { increment: 1 },
        },
      });
      await log(c, "SIGN", row.id, data.branchId);
      return dto(updated);
    },
  );
  endpoint(
    router,
    "post",
    path + "/:recordId/export",
    screen,
    "READ",
    async (c) => {
      const row = await c.tx.schedulerAestheticVisit.findFirst({
        where: {
          id: c.req.params["recordId"],
          customerId: c.req.params["customerId"],
          appointment: appointmentScope(c.access),
        },
      });
      insist(row, 404, "Registro no disponible.");
      await log(c, "EXPORT", row.id, dto(row).branchId);
      return { id: row.id };
    },
  );
}
