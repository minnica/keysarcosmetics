import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Request } from "express";
import { prisma } from "../prisma/client";
import {
  deliveryConfigured,
  deliverSchedulerMessage,
} from "./scheduler-delivery";
import { insist } from "./scheduler-workspace";
import { schedulerSha256 } from "./scheduler-engagement";
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function fingerprint(value: string) {
  const secret = process.env["JWT_SECRET"];
  insist(secret, 503, "Autenticación no disponible.");
  return createHmac("sha256", secret)
    .update("scheduler-portal-v1\0" + value)
    .digest("hex");
}
const ttl = 10 * 60_000;
export async function requestPortalCode(req: Request, identifier: string) {
  const raw = identifier.trim();
  const isEmail = raw.includes("@");
  const address = isEmail ? raw.toLowerCase() : raw.replace(/[\s().-]/g, "");
  insist(
    isEmail
      ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)
      : /^\+?\d{8,15}$/.test(address),
    400,
    "Ingresa un correo o teléfono válido.",
  );
  const channel = isEmail ? "EMAIL" : "SMS";
  insist(
    deliveryConfigured(),
    503,
    "El canal de entrega aún no está configurado.",
  );
  const normalized = channel === "SMS" ? address.replace(/^\+/, "") : address;
  const subjectHash = fingerprint("subject:" + normalized),
    clientHash = fingerprint(
      "client:" + (req.ip ?? req.socket.remoteAddress ?? "local"),
    );
  const challengeId = randomUUID(),
    pin = String(randomInt(0, 1_000_000)).padStart(6, "0"),
    expiresAt = new Date(Date.now() + ttl);
  const destination = await prisma.$transaction(async (tx) => {
    for (const key of [clientHash, subjectHash].sort())
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
    const since = new Date(Date.now() - 15 * 60_000);
    const [perSubject, perClient] = await Promise.all([
      tx.schedulerPortalChallenge.count({
        where: { subjectHash, createdAt: { gte: since } },
      }),
      tx.schedulerPortalChallenge.count({
        where: { clientHash, createdAt: { gte: since } },
      }),
    ]);
    insist(
      perSubject < 3 && perClient < 30,
      429,
      "Espera antes de pedir otro código.",
    );
    const verifiedEmails = isEmail
      ? await tx.schedulerCustomerEmail.findMany({
          where: {
            normalizedEmail: address,
            verifiedAt: { not: null },
            active: true,
            customer: { active: true, deletedAt: null },
          },
          select: { customerId: true, email: true },
          take: 2,
        })
      : [];
    const verified = await tx.schedulerCustomerContactChannel.findMany({
      where: {
        channel,
        status: "OPTED_IN",
        verifiedAt: { not: null },
        destinationHash: {
          in: [schedulerSha256(address), schedulerSha256(raw.toLowerCase())],
        },
        customer: { active: true, deletedAt: null },
      },
      include: { customer: { select: { id: true, email: true, phone: true } } },
      take: 2,
    });
    const matches = new Map(verifiedEmails.map((e) => [e.customerId, e.email]));
    for (const v of verified) {
      const target = isEmail ? v.customer.email : v.customer.phone;
      if (
        target &&
        schedulerSha256(target.trim().toLowerCase()) === v.destinationHash
      )
        matches.set(v.customerId, target);
    }
    const match = matches.size === 1 ? [...matches.entries()][0] : undefined;
    await tx.schedulerPortalChallenge.updateMany({
      where: { subjectHash, usedAt: null },
      data: { usedAt: new Date() },
    });
    await tx.schedulerPortalChallenge.create({
      data: {
        id: challengeId,
        subjectHash,
        clientHash,
        customerId: match?.[0],
        secretHash: fingerprint(challengeId + ":" + pin),
        expiresAt,
      },
    });
    return match?.[1];
  });
  if (destination) {
    try {
      await deliverSchedulerMessage(
        channel,
        destination,
        "Código de acceso a tu agenda",
        "Tu código de acceso es " + pin + ". Vence en diez minutos.",
      );
    } catch (error) {
      await prisma.schedulerPortalChallenge.update({
        where: { id: challengeId },
        data: { usedAt: new Date() },
      });
      throw error;
    }
  }
  return {
    challengeId,
    destinationHint: isEmail
      ? "el correo registrado"
      : "el teléfono registrado",
    expiresAt: expiresAt.toISOString(),
  };
}
export async function verifyPortalCode(challengeId: string, pin: string) {
  const session = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${challengeId},0))`;
    const c = await tx.schedulerPortalChallenge.findUnique({
      where: { id: challengeId },
    });
    if (!c || c.usedAt || c.expiresAt <= new Date() || c.attempts >= 5)
      return null;
    const matches = timingSafeEqual(
      Buffer.from(c.secretHash, "hex"),
      Buffer.from(fingerprint(challengeId + ":" + pin), "hex"),
    );
    if (!matches || !c.customerId) {
      await tx.schedulerPortalChallenge.update({
        where: { id: c.id },
        data: { attempts: { increment: 1 } },
      });
      return null;
    }
    await tx.schedulerPortalChallenge.update({
      where: { id: c.id },
      data: { usedAt: new Date() },
    });
    const portalToken = randomBytes(32).toString("hex"),
      expiresAt = new Date(Date.now() + 60 * 60_000);
    await tx.schedulerPortalSession.create({
      data: {
        tokenHash: digest(portalToken),
        customerId: c.customerId,
        expiresAt,
      },
    });
    return { portalToken, expiresAt: expiresAt.toISOString() };
  });
  insist(session, 401, "El código es incorrecto o ya venció.");
  return session;
}
export async function portalCustomer(req: Request) {
  const token = req.get("X-Customer-Portal-Token");
  insist(
    token && /^[a-f0-9]{64}$/.test(token),
    401,
    "Vuelve a ingresar al portal.",
  );
  const s = await prisma.schedulerPortalSession.findFirst({
    where: {
      tokenHash: digest(token),
      expiresAt: { gt: new Date() },
      customer: { active: true, deletedAt: null },
    },
    include: {
      customer: {
        select: { id: true, displayName: true, email: true, phone: true },
      },
    },
  });
  insist(s, 401, "La sesión del portal venció.");
  return s.customer;
}
