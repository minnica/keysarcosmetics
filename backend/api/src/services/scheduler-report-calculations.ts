import type {
  DesignAppointmentCabinVisit,
  DesignCabinSalesReport,
  DesignCabinSalesReportBreakdown,
  DesignCabinSalesReportFilters,
  DesignCabinSalesReportRow,
  DesignCabinSalesSpecialistBreakdown,
  DesignCabinServiceAnalytics,
  DesignCommissionCustomerSegment,
  DesignCommissionReport,
  DesignCommissionReportFilters,
  DesignCommissionReportRow,
  DesignCommissionScheme,
  DesignCustomerAdvancedFilters,
  DesignCustomerAdvancedPage,
  DesignCustomerDuplicateCandidate,
  DesignCustomerRecoveryActivityStatus,
  DesignCustomerRecoveryCase,
  DesignCustomerRecoveryPurchaseReport,
  DesignCustomerRecoveryReason,
  DesignCustomerRecoverySettings,
  DesignSalesProjectionFilters,
  DesignSalesProjectionReport,
  DesignVisitAttendanceStatus,
  SchedulerAppointmentDto,
  SchedulerAppointmentStatus,
  SchedulerCustomerDetailDto,
  SchedulerCustomerSummaryDto,
  SchedulerServiceMarketingType,
} from "@cosmetics/types";
import { WorkspaceError } from "./scheduler-workspace";
export interface ReportData {
  branchIds: string[];
  viewerId: string;
  now: string;
  showPhone: boolean;
  appointments: SchedulerAppointmentDto[];
  customers: Array<
    SchedulerCustomerSummaryDto & {
      customFields: SchedulerCustomerDetailDto["customFields"];
    }
  >;
  catalog: {
    branches: Array<{ branchId: string; branchName: string }>;
    professionals: Array<{ id: string; employeeId: string; name: string }>;
    services: Array<{
      id: string;
      name: string;
      marketingType: SchedulerServiceMarketingType;
      campaignName: string | null;
    }>;
  };
  appointmentCabinVisits: Record<
    string,
    DesignAppointmentCabinVisit | undefined
  >;
  owners: Record<string, string>;
  appointmentJournal: Array<{
    appointmentId: string;
    kind: string;
    createdAt: string;
  }>;
  commissionSchemes: DesignCommissionScheme[];
  customerRecoveryCases: DesignCustomerRecoveryCase[];
  customerRecoverySettings: Record<
    string,
    DesignCustomerRecoverySettings | undefined
  >;
}
const fail = (status: number, message: string): never => {
  throw new WorkspaceError(status, message);
};
function inScope(state: ReportData, id: string) {
  if (!state.branchIds.includes(id)) fail(403, "Sucursal fuera de alcance.");
}
function appointmentPortfolioOwner(
  state: ReportData,
  a: SchedulerAppointmentDto,
) {
  return state.owners[a.id] ?? "Cartera de la empresa";
}
const textKey = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const phoneKey = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const restrictedPhoneValue = "__SCHEDULER_PHONE_RESTRICTED__";
function protectCustomerPhone<T extends { phone?: string | null }>(
  state: ReportData,
  item: T,
): T {
  return state.showPhone
    ? item
    : { ...item, phone: item.phone ? restrictedPhoneValue : null };
}
export const attendanceStatuses = [
  "PENDING",
  "ARRIVED",
  "ATTENDED",
  "NO_SHOW",
] as const satisfies readonly DesignVisitAttendanceStatus[];

export function resolveAttendance(
  value: unknown,
  appointmentStatus: SchedulerAppointmentStatus,
): DesignVisitAttendanceStatus {
  if (attendanceStatuses.includes(value as DesignVisitAttendanceStatus)) {
    return value as DesignVisitAttendanceStatus;
  }
  if (
    appointmentStatus === "ARRIVED" ||
    appointmentStatus === "ATTENDED" ||
    appointmentStatus === "NO_SHOW"
  ) {
    return appointmentStatus;
  }
  return "PENDING";
}

export function aggregateAttendance(
  statuses: readonly DesignVisitAttendanceStatus[],
): "ARRIVED" | "ATTENDED" | "NO_SHOW" | "PENDING" {
  if (statuses.some((status) => status === "ATTENDED")) return "ATTENDED";
  if (statuses.some((status) => status === "ARRIVED")) return "ARRIVED";
  if (statuses.length && statuses.every((status) => status === "NO_SHOW")) {
    return "NO_SHOW";
  }
  return "PENDING";
}

export function visitorReportStatus(
  attendanceStatus: DesignVisitAttendanceStatus,
  appointmentStatus: SchedulerAppointmentStatus,
): SchedulerAppointmentStatus {
  if (appointmentStatus === "CANCELED") return "CANCELED";
  return attendanceStatus === "PENDING" ? appointmentStatus : attendanceStatus;
}
function localDateKey(value: string, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function monthKey(value: string) {
  return value.slice(0, 7);
}

function shiftMonth(value: string, offset: number) {
  const [year, month] = value.split("-").map(Number);
  const date = new Date(year!, month! - 1 + offset, 1, 12, 0, 0);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function weekKey(value: string) {
  const date = new Date(`${value}T12:00:00`);
  const weekday = date.getDay() || 7;
  date.setDate(date.getDate() - weekday + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function roundRate(numerator: number, denominator: number) {
  return denominator ? Math.round((numerator / denominator) * 10_000) / 100 : 0;
}

function cabinSalesBreakdown(
  rowsToGroup: DesignCabinSalesReportRow[],
  keyForRow: (row: DesignCabinSalesReportRow) => string,
  labelForRow: (row: DesignCabinSalesReportRow) => string,
): DesignCabinSalesReportBreakdown[] {
  const groups = new Map<
    string,
    { label: string; rows: DesignCabinSalesReportRow[] }
  >();
  for (const row of rowsToGroup) {
    const key = keyForRow(row);
    const group = groups.get(key) ?? { label: labelForRow(row), rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({
      key,
      label: group.label,
      appointments: new Set(group.rows.map((row) => row.appointmentId)).size,
      visitors: group.rows.length,
      buyers: group.rows.filter(
        (row) => row.purchaseKind === "FULL" || row.purchaseKind === "LAYAWAY",
      ).length,
      saleAmount: group.rows.reduce((sum, row) => sum + row.saleAmount, 0),
      depositAmount: group.rows.reduce(
        (sum, row) => sum + row.depositAmount,
        0,
      ),
      balanceAmount: group.rows.reduce(
        (sum, row) => sum + row.balanceAmount,
        0,
      ),
    }))
    .sort((left, right) => left.key.localeCompare(right.key, "es-MX"));
}

export function buildCabinSalesReport(
  state: ReportData,
  input: DesignCabinSalesReportFilters,
): DesignCabinSalesReport {
  const authorized = state.branchIds;
  const branchIds = (
    input.branchIds.length ? input.branchIds : authorized
  ).filter((branchId, index, values) => values.indexOf(branchId) === index);
  branchIds.forEach((branchId) => inScope(state, branchId));
  if (!input.dateFrom || !input.dateTo || input.dateFrom > input.dateTo) {
    fail(400, "Selecciona un rango de fechas válido.");
  }
  if (
    input.minSaleAmount !== undefined &&
    input.maxSaleAmount !== undefined &&
    input.minSaleAmount > input.maxSaleAmount
  ) {
    fail(400, "El monto mínimo no puede superar el monto máximo.");
  }
  const query = textKey(input.query ?? "");
  const baseAppointments = state.appointments.filter((appointmentItem) => {
    const date = localDateKey(
      appointmentItem.startsAt,
      appointmentItem.timezone,
    );
    return (
      branchIds.includes(appointmentItem.branchId) &&
      date >= input.dateFrom &&
      date <= input.dateTo
    );
  });
  const rowCandidates: DesignCabinSalesReportRow[] = [];
  const sellers = new Set<string>();
  const cabinOptions = new Map<string, string>();
  const serviceOptions = new Map<string, string>();
  const specialistOptions = new Map<string, string>();
  for (const appointmentItem of baseAppointments) {
    const visit = state.appointmentCabinVisits[appointmentItem.id];
    if (!visit) continue;
    const sellerName = appointmentPortfolioOwner(state, appointmentItem);
    sellers.add(sellerName);
    cabinOptions.set(visit.cabinResourceId, visit.cabinName);
    appointmentItem.services.forEach((service) =>
      serviceOptions.set(service.serviceProfileId, service.serviceName),
    );
    const confirmedAt =
      appointmentItem.stateHistory.find(
        (history) => history.toStatus === "CONFIRMED",
      )?.createdAt ?? null;
    const nextAppointment = state.appointments
      .filter(
        (candidate) =>
          candidate.id !== appointmentItem.id &&
          candidate.customerId === appointmentItem.customerId &&
          state.branchIds.includes(candidate.branchId) &&
          candidate.startsAt > appointmentItem.startsAt &&
          !["CANCELED", "NO_SHOW"].includes(candidate.status),
      )
      .sort((left, right) => left.startsAt.localeCompare(right.startsAt))[0];
    for (const visitor of visit.visitors) {
      const attendingSpecialistName =
        state.catalog.professionals.find(
          (professional) => professional.id === visitor.specialistProfileId,
        )?.name ?? "Sin especialista";
      const purchaseKind =
        visitor.purchaseKind ??
        (visitor.purchased === true
          ? "FULL"
          : visitor.purchased === false
            ? "NONE"
            : null);
      const visitorAttendanceStatus = resolveAttendance(
        visitor.attendanceStatus,
        appointmentItem.status,
      );
      if (visitorAttendanceStatus === "PENDING" && purchaseKind === null) {
        continue;
      }
      const reportSpecialistProfileId =
        visitor.saleOwnerSpecialistProfileId ?? visitor.specialistProfileId;
      const reportSpecialistName =
        state.catalog.professionals.find(
          (professional) => professional.id === reportSpecialistProfileId,
        )?.name ?? attendingSpecialistName;
      specialistOptions.set(reportSpecialistProfileId, reportSpecialistName);
      const saleAmount =
        purchaseKind === "NONE"
          ? 0
          : Number(visitor.saleAmount ?? visitor.purchaseAmount ?? 0);
      const depositAmount =
        purchaseKind === "FULL"
          ? saleAmount
          : purchaseKind === "LAYAWAY"
            ? Number(visitor.depositAmount ?? 0)
            : 0;
      const serviceProfiles = appointmentItem.services.map((scheduledService) =>
        state.catalog.services.find(
          (profile) => profile.id === scheduledService.serviceProfileId,
        ),
      );
      const row: DesignCabinSalesReportRow = {
        appointmentId: appointmentItem.id,
        visitorId: visitor.id,
        appointmentCreatedAt: appointmentItem.createdAt,
        confirmedAt,
        appointmentStartsAt: appointmentItem.startsAt,
        appointmentEndsAt: appointmentItem.endsAt,
        branchId: appointmentItem.branchId,
        branchName: appointmentItem.branchName,
        cabinResourceId: visit.cabinResourceId,
        cabinName: visit.cabinName,
        cabinCapacity: visit.cabinCapacity,
        customerId: appointmentItem.customerId,
        customerName: appointmentItem.customerName,
        visitorName: visitor.name,
        serviceProfileIds: appointmentItem.services.map(
          (service) => service.serviceProfileId,
        ),
        serviceNames: appointmentItem.services.map(
          (service) => service.serviceName,
        ),
        serviceMarketingTypes: serviceProfiles.map(
          (service) => service?.marketingType ?? "STANDARD",
        ),
        promotionLabels: serviceProfiles.flatMap((service) =>
          service?.marketingType !== "STANDARD" && service?.campaignName
            ? [service.campaignName]
            : [],
        ),
        hasPromotion: serviceProfiles.some(
          (service) => service?.marketingType !== "STANDARD",
        ),
        sellerName,
        representativeName: visit.representativeName,
        representativeSource: visit.representativeSource,
        nextAppointmentAt: nextAppointment?.startsAt ?? null,
        specialistProfileId: reportSpecialistProfileId,
        specialistName: reportSpecialistName,
        attendingSpecialistProfileId: visitor.specialistProfileId,
        attendingSpecialistName,
        saleOwnerSpecialistProfileId:
          visitor.saleOwnerSpecialistProfileId ??
          (purchaseKind === "FULL" || purchaseKind === "LAYAWAY"
            ? visitor.specialistProfileId
            : null),
        saleOwnerSpecialistName:
          purchaseKind === "FULL" || purchaseKind === "LAYAWAY"
            ? reportSpecialistName
            : "No aplica",
        settlementStatus:
          visitor.settlementStatus ??
          (purchaseKind === "LAYAWAY"
            ? "OPEN"
            : purchaseKind === "FULL"
              ? "PAID"
              : "NOT_APPLICABLE"),
        settledAt: visitor.settledAt ?? null,
        purchaseKind,
        saleAmount,
        depositAmount,
        balanceAmount: Math.max(0, saleAmount - depositAmount),
        notes: appointmentItem.notes ?? "",
        status: visitorReportStatus(
          visitorAttendanceStatus,
          appointmentItem.status,
        ),
        origin: appointmentItem.origin,
        cancellationReason: appointmentItem.cancellationReason ?? "",
        updatedAt: appointmentItem.updatedAt,
      };
      rowCandidates.push(row);
    }
  }
  const reportRows = rowCandidates.filter((row) => {
    if (input.cabinResourceId && row.cabinResourceId !== input.cabinResourceId)
      return false;
    if (input.status && row.status !== input.status) return false;
    if (input.purchaseKind && row.purchaseKind !== input.purchaseKind)
      return false;
    if (
      input.marketingType &&
      !row.serviceMarketingTypes.includes(input.marketingType)
    )
      return false;
    if (
      input.serviceProfileId &&
      !row.serviceProfileIds.includes(input.serviceProfileId)
    )
      return false;
    if (
      input.specialistProfileId &&
      row.specialistProfileId !== input.specialistProfileId
    )
      return false;
    if (input.sellerName && row.sellerName !== input.sellerName) return false;
    if (
      input.minSaleAmount !== undefined &&
      row.saleAmount < input.minSaleAmount
    )
      return false;
    if (
      input.maxSaleAmount !== undefined &&
      row.saleAmount > input.maxSaleAmount
    )
      return false;
    return (
      !query ||
      [
        row.appointmentId,
        row.customerName,
        row.visitorName,
        row.branchName,
        row.cabinName,
        row.serviceNames.join(" "),
        row.promotionLabels.join(" "),
        row.sellerName,
        row.representativeName,
        row.specialistName,
        row.attendingSpecialistName,
        row.saleOwnerSpecialistName,
        row.notes,
        row.status,
        row.origin,
      ].some((value) => textKey(value).includes(query))
    );
  });
  const rowsSorted = reportRows.sort((left, right) =>
    right.appointmentStartsAt.localeCompare(left.appointmentStartsAt),
  );
  const buyers = rowsSorted.filter(
    (row) => row.purchaseKind === "FULL" || row.purchaseKind === "LAYAWAY",
  );
  const serviceGroups = new Map<
    string,
    {
      name: string;
      appointments: Set<string>;
      statuses: SchedulerAppointmentStatus[];
    }
  >();
  rowsSorted.forEach((row) => {
    row.serviceProfileIds.forEach((serviceProfileId, serviceIndex) => {
      const group = serviceGroups.get(serviceProfileId) ?? {
        name: row.serviceNames[serviceIndex] ?? "Servicio",
        appointments: new Set<string>(),
        statuses: [],
      };
      group.appointments.add(row.appointmentId);
      group.statuses.push(row.status);
      serviceGroups.set(serviceProfileId, group);
    });
  });
  const serviceAnalytics: DesignCabinServiceAnalytics[] = [
    ...serviceGroups.entries(),
  ]
    .map(([serviceProfileId, group]) => {
      const appointments = group.appointments.size;
      const attended = group.statuses.filter(
        (status) => status === "ATTENDED",
      ).length;
      const canceled = group.statuses.filter(
        (status) => status === "CANCELED",
      ).length;
      const noShow = group.statuses.filter(
        (status) => status === "NO_SHOW",
      ).length;
      return {
        serviceProfileId,
        serviceName: group.name,
        marketingType:
          state.catalog.services.find((item) => item.id === serviceProfileId)
            ?.marketingType ?? "STANDARD",
        campaignName:
          state.catalog.services.find((item) => item.id === serviceProfileId)
            ?.campaignName ?? null,
        appointments,
        visitors: group.statuses.length,
        attended,
        canceled,
        noShow,
        attendanceRate: roundRate(attended, group.statuses.length),
        cancellationRate: roundRate(canceled, group.statuses.length),
      };
    })
    .sort((left, right) => right.appointments - left.appointments);
  const specialistGroups = new Map<string, DesignCabinSalesReportRow[]>();
  rowsSorted.forEach((row) => {
    const key = `${row.branchId}:${row.specialistProfileId}`;
    specialistGroups.set(key, [...(specialistGroups.get(key) ?? []), row]);
  });
  const bySpecialist: DesignCabinSalesSpecialistBreakdown[] = [
    ...specialistGroups.entries(),
  ]
    .map(([key, rows]) => {
      const first = rows[0]!;
      const specialistBuyers = rows.filter(
        (row) => row.purchaseKind === "FULL" || row.purchaseKind === "LAYAWAY",
      ).length;
      return {
        key,
        label: `${first.specialistName} · ${first.branchName}`,
        branchId: first.branchId,
        branchName: first.branchName,
        specialistProfileId: first.specialistProfileId,
        specialistName: first.specialistName,
        appointments: new Set(rows.map((row) => row.appointmentId)).size,
        visitors: rows.length,
        buyers: specialistBuyers,
        saleAmount: rows.reduce((sum, row) => sum + row.saleAmount, 0),
        depositAmount: rows.reduce((sum, row) => sum + row.depositAmount, 0),
        balanceAmount: rows.reduce((sum, row) => sum + row.balanceAmount, 0),
        conversionRate: roundRate(specialistBuyers, rows.length),
      };
    })
    .sort((left, right) => right.saleAmount - left.saleAmount);
  return {
    generatedAt: new Date().toISOString(),
    filters: {
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      branchIds,
      ...(input.cabinResourceId
        ? { cabinResourceId: input.cabinResourceId }
        : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.purchaseKind ? { purchaseKind: input.purchaseKind } : {}),
      ...(input.marketingType ? { marketingType: input.marketingType } : {}),
      ...(input.serviceProfileId
        ? { serviceProfileId: input.serviceProfileId }
        : {}),
      ...(input.specialistProfileId
        ? { specialistProfileId: input.specialistProfileId }
        : {}),
      ...(input.sellerName ? { sellerName: input.sellerName } : {}),
      ...(input.minSaleAmount !== undefined
        ? { minSaleAmount: input.minSaleAmount }
        : {}),
      ...(input.maxSaleAmount !== undefined
        ? { maxSaleAmount: input.maxSaleAmount }
        : {}),
      ...(input.query?.trim() ? { query: input.query.trim() } : {}),
    },
    summary: {
      branches: new Set(rowsSorted.map((row) => row.branchId)).size,
      cabins: new Set(rowsSorted.map((row) => row.cabinResourceId)).size,
      appointments: new Set(rowsSorted.map((row) => row.appointmentId)).size,
      visitors: rowsSorted.length,
      buyers: buyers.length,
      fullSales: buyers.filter((row) => row.purchaseKind === "FULL").length,
      layaways: buyers.filter((row) => row.purchaseKind === "LAYAWAY").length,
      saleAmount: rowsSorted.reduce((sum, row) => sum + row.saleAmount, 0),
      depositAmount: rowsSorted.reduce(
        (sum, row) => sum + row.depositAmount,
        0,
      ),
      balanceAmount: rowsSorted.reduce(
        (sum, row) => sum + row.balanceAmount,
        0,
      ),
      conversionRate: rowsSorted.length
        ? roundRate(buyers.length, rowsSorted.length)
        : 0,
      appointmentsWithoutNextVisit: new Set(
        rowsSorted
          .filter((row) => row.nextAppointmentAt === null)
          .map((row) => row.appointmentId),
      ).size,
    },
    byBranch: cabinSalesBreakdown(
      rowsSorted,
      (row) => row.branchId,
      (row) => row.branchName,
    ),
    byCabin: cabinSalesBreakdown(
      rowsSorted,
      (row) => row.cabinResourceId,
      (row) => row.cabinName,
    ),
    byDay: cabinSalesBreakdown(
      rowsSorted,
      (row) => localDateKey(row.appointmentStartsAt, "America/Mexico_City"),
      (row) => localDateKey(row.appointmentStartsAt, "America/Mexico_City"),
    ),
    byWeek: cabinSalesBreakdown(
      rowsSorted,
      (row) =>
        weekKey(localDateKey(row.appointmentStartsAt, "America/Mexico_City")),
      (row) =>
        `Semana del ${weekKey(localDateKey(row.appointmentStartsAt, "America/Mexico_City"))}`,
    ),
    byMonth: cabinSalesBreakdown(
      rowsSorted,
      (row) =>
        monthKey(localDateKey(row.appointmentStartsAt, "America/Mexico_City")),
      (row) =>
        monthKey(localDateKey(row.appointmentStartsAt, "America/Mexico_City")),
    ),
    bySpecialist,
    serviceAnalytics,
    filterOptions: {
      cabins: [...cabinOptions.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((left, right) => left.name.localeCompare(right.name, "es-MX")),
      services: [...serviceOptions.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((left, right) => left.name.localeCompare(right.name, "es-MX")),
      specialists: [...specialistOptions.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((left, right) => left.name.localeCompare(right.name, "es-MX")),
      sellers: [...sellers].sort((left, right) =>
        left.localeCompare(right, "es-MX"),
      ),
    },
    rows: rowsSorted,
  };
}

export function buildSalesProjectionReport(
  state: ReportData,
  input: DesignSalesProjectionFilters,
): DesignSalesProjectionReport {
  if (!/^\d{4}-\d{2}$/.test(input.targetMonth)) {
    fail(400, "Selecciona un mes objetivo válido.");
  }
  const lookbackMonths = [3, 6, 12].includes(input.lookbackMonths)
    ? input.lookbackMonths
    : 6;
  const firstMonth = shiftMonth(input.targetMonth, -lookbackMonths);
  const lastHistoricalMonth = shiftMonth(input.targetMonth, -1);
  const base = buildCabinSalesReport(state, {
    dateFrom: `${firstMonth}-01`,
    dateTo: `${input.targetMonth}-31`,
    branchIds: input.branchIds,
  });
  const months = Array.from({ length: lookbackMonths }, (_value, index) =>
    shiftMonth(input.targetMonth, index - lookbackMonths),
  );
  const historical = months.map((month) => {
    const rows = base.rows.filter(
      (row) =>
        monthKey(
          localDateKey(row.appointmentStartsAt, "America/Mexico_City"),
        ) === month,
    );
    return {
      month,
      label: month,
      saleAmount: rows.reduce((sum, row) => sum + row.saleAmount, 0),
      depositAmount: rows.reduce((sum, row) => sum + row.depositAmount, 0),
      balanceAmount: rows.reduce((sum, row) => sum + row.balanceAmount, 0),
      buyers: rows.filter(
        (row) => row.purchaseKind === "FULL" || row.purchaseKind === "LAYAWAY",
      ).length,
    };
  });
  const actualRows = base.rows.filter(
    (row) =>
      monthKey(localDateKey(row.appointmentStartsAt, "America/Mexico_City")) ===
      input.targetMonth,
  );
  const historicalAverage =
    historical.reduce((sum, item) => sum + item.saleAmount, 0) / lookbackMonths;
  const previousMonth =
    historical.find((item) => item.month === lastHistoricalMonth)?.saleAmount ??
    0;
  const penultimateMonth =
    historical.find(
      (item) => item.month === shiftMonth(lastHistoricalMonth, -1),
    )?.saleAmount ?? 0;
  const trend = penultimateMonth
    ? Math.max(-0.3, Math.min(0.3, previousMonth / penultimateMonth - 1))
    : 0;
  const projectedAmount = Math.round(historicalAverage * (1 + trend));
  const monthsWithData = historical.filter(
    (item) => item.saleAmount > 0,
  ).length;
  const scopedBranches = state.catalog.branches.filter((branch) =>
    base.filters.branchIds.includes(branch.branchId),
  );
  const byBranch = scopedBranches
    .map((branch) => {
      const branchHistory = historical.map((point) => {
        const rows = base.rows.filter(
          (row) =>
            row.branchId === branch.branchId &&
            monthKey(
              localDateKey(row.appointmentStartsAt, "America/Mexico_City"),
            ) === point.month,
        );
        return rows.reduce((sum, row) => sum + row.saleAmount, 0);
      });
      const branchAverage =
        branchHistory.reduce((sum, amount) => sum + amount, 0) / lookbackMonths;
      const branchPrevious = branchHistory.at(-1) ?? 0;
      const branchPenultimate = branchHistory.at(-2) ?? 0;
      const branchTrend = branchPenultimate
        ? Math.max(-0.3, Math.min(0.3, branchPrevious / branchPenultimate - 1))
        : 0;
      const branchProjected = Math.round(branchAverage * (1 + branchTrend));
      return {
        branchId: branch.branchId,
        branchName: branch.branchName,
        historicalAverage: Math.round(branchAverage),
        previousMonth: branchPrevious,
        projectedAmount: branchProjected,
        changePercent: roundRate(
          branchProjected - branchPrevious,
          branchPrevious,
        ),
      };
    })
    .sort((left, right) => right.projectedAmount - left.projectedAmount);
  return {
    generatedAt: new Date().toISOString(),
    filters: {
      targetMonth: input.targetMonth,
      branchIds: base.filters.branchIds,
      lookbackMonths,
    },
    summary: {
      historicalAverage: Math.round(historicalAverage),
      previousMonth,
      projectedAmount,
      actualToDate: actualRows.reduce((sum, row) => sum + row.saleAmount, 0),
      changePercent: roundRate(projectedAmount - previousMonth, previousMonth),
      monthsWithData,
      confidenceLabel:
        monthsWithData >= 6 ? "ALTA" : monthsWithData >= 3 ? "MEDIA" : "BAJA",
    },
    historical,
    byBranch,
    methodology:
      "Estimación demo: promedio de los meses seleccionados ajustado por la variación del último mes contra el anterior, limitada a ±30 %. No es una meta ni una venta confirmada.",
  };
}

export function advancedCustomerSearch(
  state: ReportData,
  input: DesignCustomerAdvancedFilters,
): DesignCustomerAdvancedPage {
  const canViewPhone = state.showPhone;
  const branchIds = new Set(input.branchIds.filter(Boolean));
  const statuses = new Set(input.appointmentStatuses);
  const serviceIds = new Set(input.serviceProfileIds);
  const sellerNames = new Set(input.sellerNames.map(textKey));
  const referenceTime = new Date(state.now).getTime();
  const inactivityBoundary = input.noAppointmentWithinDays
    ? referenceTime - input.noAppointmentWithinDays * 86_400_000
    : null;

  const matched = state.customers
    .filter((item) => {
      if (!item.active) return false;
      const customerAppointments = state.appointments.filter(
        (appointment) => appointment.customerId === item.id,
      );
      const historicalAppointments = customerAppointments.filter(
        (appointment) =>
          new Date(appointment.startsAt).getTime() <= referenceTime,
      );
      if (
        branchIds.size > 0 &&
        !item.currentPortfolios.some((portfolio) =>
          branchIds.has(portfolio.branchId ?? ""),
        ) &&
        !customerAppointments.some((appointment) =>
          branchIds.has(appointment.branchId),
        )
      ) {
        return false;
      }
      if (input.sourceId && item.source?.id !== input.sourceId) return false;
      if (
        input.query.trim() &&
        ![
          item.displayName,
          canViewPhone ? item.phone : null,
          item.email,
          ...item.aliases,
        ].some((value) => textKey(value).includes(textKey(input.query)))
      ) {
        return false;
      }
      if (
        inactivityBoundary !== null &&
        historicalAppointments.some(
          (appointment) =>
            new Date(appointment.startsAt).getTime() >= inactivityBoundary,
        )
      ) {
        return false;
      }
      if (
        statuses.size > 0 &&
        !customerAppointments.some((appointment) =>
          statuses.has(appointment.status),
        )
      ) {
        return false;
      }
      if (
        serviceIds.size > 0 &&
        !customerAppointments.some((appointment) =>
          appointment.services.some((service) =>
            serviceIds.has(service.serviceProfileId),
          ),
        )
      ) {
        return false;
      }
      if (input.birthdayMonth) {
        const birthDate = item.customFields.find((field) =>
          [
            "fecha_nacimiento",
            "fecha_de_nacimiento",
            "birthday",
            "birth_date",
          ].includes(field.key),
        )?.value;
        const month = Number(String(birthDate ?? "").slice(5, 7));
        if (month !== input.birthdayMonth) return false;
      }
      if (sellerNames.size > 0) {
        const assignedSellers = [
          ...item.currentPortfolios.map((portfolio) => portfolio.ownerName),
          item.customFields.find((field) =>
            ["vendedor", "sales_owner"].includes(field.key),
          )?.value,
        ].map(textKey);
        if (!assignedSellers.some((seller) => sellerNames.has(seller))) {
          return false;
        }
      }
      return input.customFields.every((filter) => {
        if (!filter.value.trim()) return true;
        const value = item.customFields.find(
          (field) => field.definitionId === filter.definitionId,
        )?.value;
        return textKey(value).includes(textKey(filter.value));
      });
    })
    .map((item) => {
      const appointments = state.appointments.filter(
        (appointment) => appointment.customerId === item.id,
      );
      const historical = appointments.filter(
        (appointment) =>
          new Date(appointment.startsAt).getTime() <= referenceTime,
      );
      const lastAppointmentAt = historical.reduce<string | null>(
        (latest, appointment) =>
          !latest || appointment.startsAt > latest
            ? appointment.startsAt
            : latest,
        null,
      );
      return {
        ...item,
        agenda: {
          appointmentCount: appointments.length,
          attendedCount: appointments.filter(
            (appointment) => appointment.status === "ATTENDED",
          ).length,
          canceledCount: appointments.filter(
            (appointment) => appointment.status === "CANCELED",
          ).length,
          noShowCount: appointments.filter(
            (appointment) => appointment.status === "NO_SHOW",
          ).length,
          lastAppointmentAt,
        },
      };
    })
    .sort((left, right) =>
      left.displayName.localeCompare(right.displayName, "es-MX"),
    );

  const pageNumber = Math.max(1, Number(input.page) || 1);
  const pageSize = Math.min(5000, Math.max(1, Number(input.pageSize) || 20));
  const offset = (pageNumber - 1) * pageSize;
  return {
    items: matched
      .slice(offset, offset + pageSize)
      .map((item) => protectCustomerPhone(state, item)),
    page: pageNumber,
    pageSize,
    total: matched.length,
  };
}

export function customerDuplicateCandidates(
  state: ReportData,
  branchIds: string[],
): DesignCustomerDuplicateCandidate[] {
  const allowedBranchIds = new Set(
    branchIds.length ? branchIds : state.branchIds,
  );
  for (const branchId of allowedBranchIds) inScope(state, branchId);
  const candidates = state.customers.filter(
    (item) =>
      item.active &&
      item.currentPortfolios.some(
        (portfolio) =>
          portfolio.branchId && allowedBranchIds.has(portfolio.branchId),
      ),
  );
  const pairs: DesignCustomerDuplicateCandidate[] = [];
  for (let leftIndex = 0; leftIndex < candidates.length; leftIndex += 1) {
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < candidates.length;
      rightIndex += 1
    ) {
      const left = candidates[leftIndex]!;
      const right = candidates[rightIndex]!;
      const reasons: DesignCustomerDuplicateCandidate["reasons"] = [];
      const leftPhone = phoneKey(left.phone);
      const rightPhone = phoneKey(right.phone);
      if (leftPhone && leftPhone === rightPhone) {
        reasons.push({
          kind: "PHONE",
          label: "Mismo teléfono",
          value: leftPhone,
        });
      }
      const leftEmail = textKey(left.email).trim();
      const rightEmail = textKey(right.email).trim();
      if (leftEmail && leftEmail === rightEmail) {
        reasons.push({
          kind: "EMAIL",
          label: "Mismo correo",
          value: left.email!,
        });
      }
      const leftName = textKey(left.displayName).trim().replace(/\s+/g, " ");
      const rightName = textKey(right.displayName).trim().replace(/\s+/g, " ");
      if (
        leftName === rightName &&
        leftName.split(" ").filter(Boolean).length >= 2
      ) {
        reasons.push({
          kind: "FULL_NAME",
          label: "Mismo nombre y apellidos",
          value: left.displayName,
        });
      }
      if (!reasons.length) continue;
      pairs.push({
        id: `${left.id}:${right.id}`,
        confidence: reasons.some((reason) => reason.kind === "PHONE")
          ? "HIGH"
          : "REVIEW",
        reasons: reasons.map((reason) =>
          reason.kind === "PHONE" && !state.showPhone
            ? { ...reason, value: "Confidencial" }
            : reason,
        ),
        customers: [
          protectCustomerPhone(state, left),
          protectCustomerPhone(state, right),
        ],
      });
    }
  }
  return pairs.sort((left, right) =>
    left.confidence === right.confidence
      ? left.customers[0].displayName.localeCompare(
          right.customers[0].displayName,
          "es-MX",
        )
      : left.confidence === "HIGH"
        ? -1
        : 1,
  );
}

export function customerRecoveryCases(
  state: ReportData,
  branchIds: string[],
): DesignCustomerRecoveryCase[] {
  const allowedBranchIds = new Set(
    branchIds.length ? branchIds : state.branchIds,
  );
  for (const branchId of allowedBranchIds) inScope(state, branchId);
  const thresholdByReason = (
    settings: DesignCustomerRecoverySettings,
    reason: DesignCustomerRecoveryReason,
  ) =>
    ({
      NEVER_ATTENDED: settings.neverAttendedDays,
      MEMBERSHIP_ENDED: settings.membershipEndedDays,
      TREATMENT_ENDED: settings.treatmentEndedDays,
    })[reason];
  const now = new Date(state.now).getTime();
  return state.customerRecoveryCases
    .filter((item) => {
      if (!allowedBranchIds.has(item.branchId)) return false;
      if (item.status !== "PENDING") return true;
      const settings = state.customerRecoverySettings[item.branchId];
      if (!settings) return true;
      const elapsedDays = Math.max(
        0,
        Math.floor((now - new Date(item.eligibilityAt).getTime()) / 86_400_000),
      );
      return elapsedDays >= thresholdByReason(settings, item.reason);
    })
    .map((item) =>
      protectCustomerPhone(state, customerRecoveryActivity(state, item)),
    )
    .sort(
      (left, right) =>
        right.eligibilityAt.localeCompare(left.eligibilityAt) ||
        left.customerName.localeCompare(right.customerName, "es-MX"),
    );
}

function recoveryReferenceAt(item: DesignCustomerRecoveryCase): string {
  return (
    item.assignedAt ??
    item.history.find((entry) => entry.toStatus === "RECOVERED")?.createdAt ??
    item.eligibilityAt
  );
}

function recoveryAppointments(
  state: ReportData,
  item: DesignCustomerRecoveryCase,
) {
  const referenceAt = recoveryReferenceAt(item);
  const referenceDate = referenceAt.slice(0, 10);
  return state.appointments
    .filter(
      (appointmentItem) =>
        appointmentItem.customerId === item.customerId &&
        appointmentItem.branchId === item.branchId &&
        appointmentItem.startsAt.slice(0, 10) >= referenceDate,
    )
    .sort((left, right) => left.startsAt.localeCompare(right.startsAt));
}

function recoveryPurchaseForAppointment(
  state: ReportData,
  item: DesignCustomerRecoveryCase,
  appointmentId: string,
) {
  const visit = state.appointmentCabinVisits[appointmentId];
  const visitor =
    visit?.visitors.find(
      (candidate) => candidate.customerId === item.customerId,
    ) ?? visit?.visitors[0];
  if (!visitor || !["FULL", "LAYAWAY"].includes(String(visitor.purchaseKind))) {
    return null;
  }
  const saleAmount = Number(visitor.saleAmount ?? visitor.purchaseAmount ?? 0);
  if (saleAmount <= 0) return null;
  const depositAmount = Number(
    visitor.purchaseKind === "FULL" ? saleAmount : (visitor.depositAmount ?? 0),
  );
  return {
    visit: visit!,
    visitor,
    purchaseKind: visitor.purchaseKind as "FULL" | "LAYAWAY",
    saleAmount,
    depositAmount,
    balanceAmount: Math.max(0, saleAmount - depositAmount),
  };
}

function customerRecoveryActivity(
  state: ReportData,
  item: DesignCustomerRecoveryCase,
): DesignCustomerRecoveryCase {
  const appointments = recoveryAppointments(state, item);
  if (!appointments.length) {
    return structuredClone({
      ...item,
      activityStatus: "AWAITING_APPOINTMENT",
      activityUpdatedAt: item.assignedAt ?? item.updatedAt,
      recoveryAppointmentId: null,
    });
  }
  const firstAttended = appointments.find(
    (appointmentItem) => appointmentItem.status === "ATTENDED",
  );
  const purchase = firstAttended
    ? recoveryPurchaseForAppointment(state, item, firstAttended.id)
    : null;
  if (firstAttended && purchase) {
    return structuredClone({
      ...item,
      activityStatus:
        purchase.purchaseKind === "LAYAWAY" ? "LAYAWAY" : "PURCHASED",
      activityUpdatedAt: purchase.visit.updatedAt,
      recoveryAppointmentId: firstAttended.id,
    });
  }
  if (firstAttended) {
    return structuredClone({
      ...item,
      activityStatus: "ATTENDED",
      activityUpdatedAt: firstAttended.updatedAt,
      recoveryAppointmentId: firstAttended.id,
    });
  }
  const latest = appointments.at(-1)!;
  const reschedule = state.appointmentJournal
    .filter(
      (entry) =>
        entry.appointmentId === latest.id && entry.kind === "RESCHEDULE_REASON",
    )
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
  let activityStatus: DesignCustomerRecoveryActivityStatus = "SCHEDULED";
  if (reschedule) activityStatus = "RESCHEDULED";
  else if (latest.status === "CANCELED") activityStatus = "CANCELED";
  else if (latest.status === "NO_SHOW") activityStatus = "NO_SHOW";
  else if (["ARRIVED", "WAITING"].includes(latest.status))
    activityStatus = "ATTENDED";
  return structuredClone({
    ...item,
    activityStatus,
    activityUpdatedAt: reschedule?.createdAt ?? latest.updatedAt,
    recoveryAppointmentId: latest.id,
  });
}

export function customerRecoveryPurchaseReport(
  state: ReportData,
  branchIds: string[],
): DesignCustomerRecoveryPurchaseReport {
  const cases = customerRecoveryCases(state, branchIds);
  const rows = cases.flatMap((item) => {
    const firstAttended = recoveryAppointments(state, item).find(
      (appointmentItem) => appointmentItem.status === "ATTENDED",
    );
    if (!firstAttended) return [];
    const purchase = recoveryPurchaseForAppointment(
      state,
      item,
      firstAttended.id,
    );
    if (!purchase) return [];
    const specialistName =
      state.catalog.professionals.find(
        (professional) =>
          professional.id === purchase.visitor.specialistProfileId,
      )?.name ?? "Sin especialista";
    return [
      {
        recoveryCaseId: item.id,
        customerId: item.customerId,
        customerName: item.customerName,
        branchId: item.branchId,
        branchName: item.branchName,
        appointmentId: firstAttended.id,
        appointmentStartsAt: firstAttended.startsAt,
        purchaseKind: purchase.purchaseKind,
        saleAmount: purchase.saleAmount,
        depositAmount: purchase.depositAmount,
        balanceAmount: purchase.balanceAmount,
        specialistName,
        portfolioOwnerName: item.portfolioOwnerName,
        assignedTeamName: item.assignedTeamName ?? "Sin grupo",
        assignedAgentName: item.assignedAgentName ?? "Sin persona asignada",
      },
    ];
  });
  const saleAmount = rows.reduce((sum, row) => sum + row.saleAmount, 0);
  const depositAmount = rows.reduce((sum, row) => sum + row.depositAmount, 0);
  return {
    rows,
    summary: {
      customers: rows.length,
      saleAmount,
      depositAmount,
      balanceAmount: Math.max(0, saleAmount - depositAmount),
      averageTicket: rows.length ? Math.round(saleAmount / rows.length) : 0,
    },
  };
}

export function buildCommissionReport(
  state: ReportData,
  filters: DesignCommissionReportFilters,
): DesignCommissionReport {
  if (
    !filters.dateFrom ||
    !filters.dateTo ||
    filters.dateFrom > filters.dateTo
  ) {
    fail(400, "Selecciona un periodo válido para calcular comisiones.");
  }
  const allowedBranches = new Set(state.branchIds);
  const branchIds = filters.branchIds.length
    ? filters.branchIds
    : [...allowedBranches];
  branchIds.forEach((branchId) => inScope(state, branchId));
  const requestedEmployees = new Set(filters.employeeIds ?? []);
  const accountId = state.viewerId;
  const visibleSchemes = state.commissionSchemes.filter(
    (scheme) => scheme.active && scheme.viewerProfileIds.includes(accountId),
  );
  const reportRows: DesignCommissionReportRow[] = [];

  const appointmentIncludesAttendedCustomer = (
    appointmentItem: SchedulerAppointmentDto,
    customerId: string,
  ) => {
    const visit = state.appointmentCabinVisits[appointmentItem.id];
    if (visit) {
      return visit.visitors.some(
        (visitor) =>
          visitor.customerId === customerId &&
          resolveAttendance(
            visitor.attendanceStatus,
            appointmentItem.status,
          ) === "ATTENDED",
      );
    }
    return (
      appointmentItem.customerId === customerId &&
      appointmentItem.status === "ATTENDED"
    );
  };
  const segmentFor = (
    appointmentItem: SchedulerAppointmentDto,
    customerId: string | null,
  ): DesignCommissionCustomerSegment => {
    if (!customerId) return "RETURNING";
    if (
      state.customerRecoveryCases.some(
        (item) => item.customerId === customerId && item.status === "RECOVERED",
      )
    ) {
      return "RECOVERED";
    }
    return state.appointments.some(
      (candidate) =>
        candidate.id !== appointmentItem.id &&
        candidate.startsAt < appointmentItem.startsAt &&
        appointmentIncludesAttendedCustomer(candidate, customerId),
    )
      ? "RETURNING"
      : "NEW";
  };
  const facts = state.appointments.flatMap((appointmentItem) => {
    if (
      !branchIds.includes(appointmentItem.branchId) ||
      appointmentItem.startsAt.slice(0, 10) < filters.dateFrom ||
      appointmentItem.startsAt.slice(0, 10) > filters.dateTo
    ) {
      return [];
    }
    const visit = state.appointmentCabinVisits[appointmentItem.id];
    if (!visit) return [];
    return visit.visitors.map((visitor) => {
      const membershipLines = visitor.posTicket?.lines.filter(
        (line) => line.kind === "MEMBERSHIP",
      );
      const membershipAmount = membershipLines?.length
        ? membershipLines.reduce((total, line) => total + line.total, 0)
        : visitor.saleCategory === "MEMBERSHIP"
          ? Number(visitor.saleAmount ?? 0)
          : 0;
      return {
        key: `${appointmentItem.id}:${visitor.id}`,
        appointmentId: appointmentItem.id,
        branchId: appointmentItem.branchId,
        customerSegment: segmentFor(appointmentItem, visitor.customerId),
        attendanceStatus: resolveAttendance(
          visitor.attendanceStatus,
          appointmentItem.status,
        ),
        specialistProfileId: visitor.specialistProfileId,
        saleOwnerSpecialistProfileId:
          visitor.saleOwnerSpecialistProfileId ?? visitor.specialistProfileId,
        membershipSellerSpecialistProfileId:
          visitor.membershipSellerSpecialistProfileId ??
          visitor.saleOwnerSpecialistProfileId ??
          visitor.specialistProfileId,
        salesAmount: ["FULL", "LAYAWAY"].includes(visitor.purchaseKind ?? "")
          ? Number(visitor.saleAmount ?? 0)
          : 0,
        membershipAmount,
        membershipKey:
          membershipAmount > 0
            ? (visitor.posTicket?.ticketId ??
              `${appointmentItem.id}:${visitor.id}`)
            : null,
      };
    });
  });

  for (const scheme of visibleSchemes) {
    for (const employeeId of scheme.employeeIds) {
      if (requestedEmployees.size && !requestedEmployees.has(employeeId))
        continue;
      const professional = state.catalog.professionals.find(
        (candidate) => candidate.employeeId === employeeId,
      );
      if (!professional) continue;

      const targets =
        scheme.calculationScope === "COMPANY_TOTAL"
          ? [
              {
                branchId: "ALL",
                branchName: "Todas las sucursales",
                branchIds,
              },
            ]
          : branchIds.flatMap((targetBranchId) => {
              const branch = state.catalog.branches.find(
                (candidate) => candidate.branchId === targetBranchId,
              );
              return branch
                ? [
                    {
                      branchId: targetBranchId,
                      branchName: branch.branchName,
                      branchIds: [targetBranchId],
                    },
                  ]
                : [];
            });

      for (const target of targets) {
        const segmentedFacts = facts.filter(
          (fact) =>
            target.branchIds.includes(fact.branchId) &&
            (scheme.customerSegment === "ALL" ||
              fact.customerSegment === scheme.customerSegment),
        );
        const scopedFacts =
          scheme.calculationScope === "INDIVIDUAL"
            ? segmentedFacts.filter(
                (fact) =>
                  fact.specialistProfileId === professional.id ||
                  fact.saleOwnerSpecialistProfileId === professional.id ||
                  fact.membershipSellerSpecialistProfileId === professional.id,
              )
            : segmentedFacts;
        const attendedKeys = new Set(
          scopedFacts
            .filter(
              (fact) =>
                fact.attendanceStatus === "ATTENDED" &&
                (scheme.calculationScope !== "INDIVIDUAL" ||
                  fact.specialistProfileId === professional.id),
            )
            .map((fact) => fact.key),
        );
        const salesAmount = scopedFacts.reduce(
          (total, fact) =>
            total +
            (scheme.calculationScope !== "INDIVIDUAL" ||
            fact.saleOwnerSpecialistProfileId === professional.id
              ? fact.salesAmount
              : 0),
          0,
        );
        const membershipFacts = scopedFacts.filter(
          (fact) =>
            fact.membershipAmount > 0 &&
            (scheme.calculationScope !== "INDIVIDUAL" ||
              fact.membershipSellerSpecialistProfileId === professional.id),
        );
        const membershipSalesAmount = membershipFacts.reduce(
          (total, fact) => total + fact.membershipAmount,
          0,
        );
        const membershipsSold = new Set(
          membershipFacts.map((fact) => fact.membershipKey).filter(Boolean),
        ).size;
        const appointmentCommission = scheme.rules
          .filter((rule) => rule.mode === "ATTENDED_APPOINTMENT")
          .reduce((total, rule) => total + attendedKeys.size * rule.amount, 0);
        const salesCommission = scheme.rules
          .filter((rule) => rule.mode === "SALES_AMOUNT")
          .reduce(
            (total, rule) => total + salesAmount * (rule.percentage / 100),
            0,
          );
        const membershipCommission = scheme.rules
          .filter((rule) => rule.mode === "MEMBERSHIP_SALES")
          .reduce(
            (total, rule) =>
              total + membershipSalesAmount * (rule.percentage / 100),
            0,
          );
        if (!attendedKeys.size && !salesAmount && !membershipSalesAmount)
          continue;
        reportRows.push({
          id: `${scheme.id}:${target.branchId}:${employeeId}`,
          schemeId: scheme.id,
          schemeName: scheme.name,
          calculationScope: scheme.calculationScope,
          customerSegment: scheme.customerSegment,
          branchId: target.branchId,
          branchName: target.branchName,
          employeeId,
          employeeName: professional.name,
          attendedAppointments: attendedKeys.size,
          salesAmount,
          membershipSalesAmount,
          membershipsSold,
          appointmentCommission,
          salesCommission,
          membershipCommission,
          totalCommission:
            appointmentCommission + salesCommission + membershipCommission,
        });
      }
    }
  }

  reportRows.sort(
    (left, right) =>
      left.branchName.localeCompare(right.branchName, "es-MX") ||
      left.employeeName.localeCompare(right.employeeName, "es-MX") ||
      left.schemeName.localeCompare(right.schemeName, "es-MX"),
  );
  return {
    generatedAt: new Date().toISOString(),
    filters,
    summary: {
      branches: new Set(reportRows.map((row) => row.branchId)).size,
      employees: new Set(reportRows.map((row) => row.employeeId)).size,
      attendedAppointments: reportRows.reduce(
        (total, row) => total + row.attendedAppointments,
        0,
      ),
      salesAmount: reportRows.reduce(
        (total, row) => total + row.salesAmount,
        0,
      ),
      membershipSalesAmount: reportRows.reduce(
        (total, row) => total + row.membershipSalesAmount,
        0,
      ),
      membershipsSold: reportRows.reduce(
        (total, row) => total + row.membershipsSold,
        0,
      ),
      totalCommission: reportRows.reduce(
        (total, row) => total + row.totalCommission,
        0,
      ),
    },
    filterOptions: {
      branches: state.catalog.branches
        .filter((branch) => allowedBranches.has(branch.branchId))
        .map((branch) => ({ id: branch.branchId, name: branch.branchName })),
      employees: state.catalog.professionals
        .filter((professional) =>
          visibleSchemes.some((scheme) =>
            scheme.employeeIds.includes(professional.employeeId),
          ),
        )
        .map((professional) => ({
          id: professional.employeeId,
          name: professional.name,
        })),
    },
    rows: reportRows,
  };
}
