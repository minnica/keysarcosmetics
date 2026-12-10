import { randomUUID } from "node:crypto";
import { schedulerMessageProviderFromEnvironment } from "./scheduler-messaging";
import { WorkspaceError } from "./scheduler-workspace";
export function deliveryConfigured() {
  return (
    process.env["SCHEDULER_MESSAGING_PROVIDER"] === "http" &&
    !!process.env["SCHEDULER_MESSAGING_PROVIDER_URL"] &&
    !!process.env["SCHEDULER_MESSAGING_PROVIDER_TOKEN"] &&
    (process.env["NODE_ENV"] !== "production" ||
      process.env["SCHEDULER_MESSAGING_SANDBOX_VERIFIED"] === "true")
  );
}
export async function deliverSchedulerMessage(
  channel: "EMAIL" | "SMS",
  destination: string,
  subject: string,
  body: string,
) {
  if (!deliveryConfigured())
    throw new WorkspaceError(
      503,
      "El canal de entrega aún no está configurado.",
    );
  try {
    await schedulerMessageProviderFromEnvironment().send({
      channel,
      destination,
      subject,
      body,
      idempotencyKey: randomUUID(),
    });
  } catch {
    throw new WorkspaceError(503, "El proveedor no pudo entregar el mensaje.");
  }
}
