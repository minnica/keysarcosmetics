import { createHash } from "node:crypto";
import type {
  DesignCommissionScheme,
  DesignCustomerRecoveryCase,
  DesignCustomerRecoveryReason,
  DesignCustomerRecoverySettings,
  SchedulerServiceMarketingType,
} from "@cosmetics/types";
import {
  appointmentDto,
  appointmentInclude,
} from "../routes/scheduler-appointments.routes";
import {
  customerSummaryInclude,
  toCustomerSummary,
} from "../routes/scheduler-customers.routes";
import {
  appointmentScope,
  branchIds,
  customerScope,
  type Operation,
} from "./scheduler-workspace";
import { hasSchedulerCapability } from "./scheduler-access";
import type { ReportData } from "./scheduler-report-calculations";
import { visitDto, visitInclude } from "./scheduler-workspace-visits";

export const recoveryDefaults = (
  branchId: string,
): DesignCustomerRecoverySettings => ({
  branchId,
  neverAttendedDays: 15,
  membershipEndedDays: 7,
  treatmentEndedDays: 7,
  updatedAt: new Date(0).toISOString(),
});
export async function reportData(
  ctx: Operation,
  requested?: string[],
  includeCustomers = true,
): Promise<ReportData> {
  const { access, tx } = ctx;
  const selected = branchIds(access, requested);
  const scope = appointmentScope(access, selected);
  const [
    appointments,
    customers,
    profiles,
    services,
    configs,
    memberships,
    journal,
  ] = await Promise.all([
    tx.schedulerAppointment.findMany({
      where: scope,
      include: {
        ...visitInclude,
        ...appointmentInclude,
        visit: visitInclude.visit,
        posAppointments: visitInclude.posAppointments,
        services: {
          include: {
            ...appointmentInclude.services.include,
            ...visitInclude.services.include,
          },
          orderBy: { sequence: "asc" },
        },
        branchProfile: { include: { branch: true } },
        customer: true,
      },
      orderBy: { startsAt: "asc" },
    }),
    includeCustomers
      ? tx.customer.findMany({
          where: customerScope(access, selected),
          include: {
            ...customerSummaryInclude(selected),
            schedulerFieldValues: {
              where: { definition: { active: true } },
              include: { definition: true },
            },
          },
        })
      : [],
    tx.schedulerProfessionalProfile.findMany({
      where: {
        branchAssignments: {
          some: { branchProfile: { branchId: { in: selected } } },
        },
        ...(access.selfProfessionalOnly
          ? { employeeId: access.professionalEmployeeId ?? "" }
          : {}),
      },
      select: {
        id: true,
        employeeId: true,
        employee: { select: { nombreCompleto: true } },
      },
    }),
    tx.schedulerServiceProfile.findMany({
      where: {
        branchAssignments: {
          some: { branchProfile: { branchId: { in: selected } } },
        },
      },
      select: {
        id: true,
        catalogItem: { select: { name: true } },
        marketingType: true,
        campaignName: true,
      },
    }),
    tx.schedulerWorkspaceConfiguration.findMany({
      where: {
        OR: [
          {
            kind: { in: ["RECOVERY_CASE", "RECOVERY_SETTINGS"] },
            scope: { in: selected },
          },
          {
            kind: "COMMISSION_SCHEME",
            scope: {
              in: (
                await tx.schedulerBranchProfile.findMany({
                  where: { branchId: { in: selected } },
                  select: { commerceId: true },
                  distinct: ["commerceId"],
                })
              ).map((b) => b.commerceId),
            },
          },
        ],
      },
    }),
    includeCustomers
      ? tx.posClientMembership.findMany({
          where: {
            purchaseBranchId: { in: selected },
            status: "EXHAUSTED",
            exhaustedAt: { not: null },
            customer: customerScope(access, selected),
          },
          select: {
            id: true,
            customerId: true,
            purchaseBranchId: true,
            exhaustedAt: true,
            membershipNameSnapshot: true,
          },
        })
      : [],
    tx.schedulerVisitJournal.findMany({
      where: { appointment: scope, kind: "RESCHEDULE_REASON" },
      select: { appointmentId: true, kind: true, createdAt: true },
    }),
  ]);
  const dtos = appointments.map(appointmentDto);
  const branches = access.authorizedBranches
    .filter((b) => selected.includes(b.id))
    .map((b) => ({ branchId: b.id, branchName: b.name }));
  const data: ReportData = {
    branchIds: selected,
    viewerId: access.userId,
    now: new Date().toISOString(),
    showPhone: hasSchedulerCapability(access, "scheduler/clients", "EXCEPTION"),
    appointments: dtos,
    customers: customers.map((c) => ({
      ...toCustomerSummary(c),
      customFields: c.schedulerFieldValues.map((f) => ({
        definitionId: f.definitionId,
        definitionVersion: f.definitionVersionSnapshot,
        key: f.definition.key,
        label: f.definition.label,
        type: f.definition.type,
        value: f.value,
      })),
    })),
    catalog: {
      branches,
      professionals: profiles.map((p) => ({
        id: p.id,
        employeeId: p.employeeId,
        name: p.employee.nombreCompleto,
      })),
      services: services.map((s) => ({
        id: s.id,
        name: s.catalogItem.name,
        marketingType: s.marketingType as SchedulerServiceMarketingType,
        campaignName: s.campaignName,
      })),
    },
    appointmentCabinVisits: Object.fromEntries(
      appointments.map((a) => [a.id, visitDto(a) ?? undefined]),
    ),
    owners: Object.fromEntries(
      appointments.map((a) => [
        a.id,
        a.visit?.portfolioOwnerName ?? "Cartera de la empresa",
      ]),
    ),
    appointmentJournal: journal.map((j) => ({
      ...j,
      createdAt: j.createdAt.toISOString(),
    })),
    commissionSchemes: configs
      .filter((c) => c.kind === "COMMISSION_SCHEME")
      .map((c) => c.value as unknown as DesignCommissionScheme),
    customerRecoveryCases: [],
    customerRecoverySettings: Object.fromEntries(
      selected.map((id) => [id, recoveryDefaults(id)]),
    ),
  };
  for (const cfg of configs.filter((c) => c.kind === "RECOVERY_SETTINGS"))
    data.customerRecoverySettings[cfg.scope] =
      cfg.value as unknown as DesignCustomerRecoverySettings;
  const saved = new Map(
    configs
      .filter((c) => c.kind === "RECOVERY_CASE")
      .map((c) => [c.key, c.value as unknown as DesignCustomerRecoveryCase]),
  );
  for (const customer of customers) {
    const own = dtos.filter((a) => a.customerId === customer.id);
    const relevant = new Set([
      ...customer.portfolios.flatMap((p) => (p.branchId ? [p.branchId] : [])),
      ...own.map((a) => a.branchId),
      ...memberships
        .filter((m) => m.customerId === customer.id)
        .map((m) => m.purchaseBranchId),
    ]);
    for (const branchId of relevant) {
      if (!selected.includes(branchId)) continue;
      const history = own.filter((a) => a.branchId === branchId);
      const attended = history.filter((a) => a.status === "ATTENDED");
      const portfolio = customer.portfolios.find(
        (p) => p.branchId === branchId,
      );
      const candidate = (
        reason: DesignCustomerRecoveryReason,
        date: Date,
        detail: string,
        source: string,
      ) => {
        const id = createHash("sha256")
          .update([customer.id, branchId, reason, source].join("\0"))
          .digest("hex");
        const now = date.toISOString();
        const previous = saved.get(id);
        const row: DesignCustomerRecoveryCase = {
          id,
          customerId: customer.id,
          customerName: customer.displayName,
          phone: customer.phone,
          branchId,
          branchName:
            branches.find((b) => b.branchId === branchId)?.branchName ??
            branchId,
          portfolioOwnerName:
            portfolio?.ownerNameSnapshot ?? "Cartera de la empresa",
          reason,
          reasonDetail: detail,
          eligibilityAt: now,
          lastAppointmentAt: history.at(-1)?.startsAt ?? null,
          attendedCount: attended.length,
          assignedTeamId: null,
          assignedTeamName: null,
          assignedAgentId: null,
          assignedAgentName: null,
          assignedAt: null,
          activityStatus: "AWAITING_APPOINTMENT",
          activityUpdatedAt: now,
          recoveryAppointmentId: null,
          status: "PENDING",
          updatedAt: now,
          history: [],
        };
        data.customerRecoveryCases.push(
          previous
            ? {
                ...row,
                ...previous,
                phone: customer.phone,
                customerName: customer.displayName,
              }
            : row,
        );
        saved.delete(id);
      };
      if (!attended.length)
        candidate(
          "NEVER_ATTENDED",
          portfolio?.effectiveFrom ?? customer.creadoEn,
          "Sin cita atendida.",
          customer.id,
        );
      for (const m of memberships.filter(
        (m) =>
          m.customerId === customer.id &&
          m.purchaseBranchId === branchId &&
          m.exhaustedAt,
      ))
        candidate(
          "MEMBERSHIP_ENDED",
          m.exhaustedAt!,
          m.membershipNameSnapshot,
          m.id,
        );
      const last = attended.at(-1);
      if (
        last &&
        !history.some(
          (a) =>
            a.startsAt > last.startsAt &&
            !["CANCELED", "NO_SHOW"].includes(a.status),
        )
      )
        candidate(
          "TREATMENT_ENDED",
          new Date(last.endsAt),
          last.services.map((s) => s.serviceName).join(", "),
          last.id,
        );
    }
  }
  for (const item of saved.values())
    if (
      customers.some((c) => c.id === item.customerId) &&
      selected.includes(item.branchId)
    )
      data.customerRecoveryCases.push(item);
  return data;
}
