import type {
  SchedulerAppointmentStatus,
  SchedulerCustomerFieldDefinitionDto,
  SchedulerCustomerSummaryDto,
  SchedulerCustomerVisitHistoryDto,
  SchedulerServiceMarketingType,
  SchedulerWeekday,
} from "./scheduler";

export type DesignOperationPurpose =
  | "APPOINTMENT_CREATE"
  | "APPOINTMENT_UPDATE"
  | "APPOINTMENT_MOVE"
  | "APPOINTMENT_STATUS_CHANGE"
  | "APPOINTMENT_CANCEL"
  | "SCHEDULE_BLOCK_CREATE"
  | "SCHEDULE_BLOCK_UPDATE"
  | "SCHEDULE_BLOCK_DELETE"
  | "CUSTOMER_UPDATE"
  | "CUSTOMER_RECOVERY_STATUS_CHANGE"
  | "PURCHASE_CAPTURE"
  | "PURCHASE_CORRECTION"
  | "APPOINTMENT_COMMENT_CREATE"
  | "POST_SALE_COMMENT_CREATE";

export type DesignOperationAgentSource = "SCHEDULER" | "POS_CRM";

export type DesignAuthorizationScopeKey =
  | `STATUS:${SchedulerAppointmentStatus}`
  | "PURCHASE_CAPTURE"
  | "PURCHASE_CORRECTION";

export interface DesignAuthorizationRoleOption {
  id: string;
  label: string;
  source: DesignOperationAgentSource;
  activeAgents: number;
}

export interface DesignAuthorizationPolicyRule {
  scopeKey: DesignAuthorizationScopeKey;
  label: string;
  kind: "STATUS" | "PURCHASE";
  roleIds: string[];
}

export interface DesignAuthorizationPolicy {
  roles: DesignAuthorizationRoleOption[];
  rules: DesignAuthorizationPolicyRule[];
  version: number;
  updatedAt: string;
}

export interface DesignDemoAccountOption {
  id: string;
  email: string;
  name: string;
  access: string;
  code: string;
}

export interface DesignOperationAgent {
  id: string;
  externalId: string;
  name: string;
  role: string;
  source: DesignOperationAgentSource;
  active: boolean;
  codeConfigured: boolean;
  canAuthorizePurchases: boolean;
  allowedPurposes: DesignOperationPurpose[];
  updatedAt: string;
}

export interface DesignOperationGrant {
  token: string;
  purpose: DesignOperationPurpose;
  scopeKey: DesignAuthorizationScopeKey | null;
  expiresAt: string;
  actor: Pick<DesignOperationAgent, "id" | "name" | "role" | "source">;
}

export interface DesignAppointmentAnswer {
  definitionId: string;
  value: string | number | boolean;
}

export interface DesignStatusDefinition {
  id: string;
  commerceId: string;
  key: string;
  canonicalStatus: SchedulerAppointmentStatus | null;
  label: string;
  color: string;
  active: boolean;
  visibleInAgenda: boolean;
  system: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface DesignStatusDefinitionRevision extends DesignStatusDefinition {
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface DesignStatusCatalog {
  items: DesignStatusDefinition[];
  revisions: DesignStatusDefinitionRevision[];
}

export type DesignBranchCommercialMode = "POS_LINKED" | "SCHEDULER_STANDALONE";

export interface DesignBranchCommercialModel {
  id: string;
  branchProfileId: string;
  branchId: string;
  branchName: string;
  commerceId: string;
  mode: DesignBranchCommercialMode;
  posBranchId: string | null;
  cabinCount: number;
  cabinCapacity: number;
  branchMonthlyAmount: number | null;
  cabinMonthlyAmount: number | null;
  estimatedMonthlyAmount: number | null;
  currency: "MXN";
  updatedAt: string;
}

export interface DesignBranchCommercialModelInput {
  id?: string;
  commerceId: string;
  mode: DesignBranchCommercialMode;
  posBranchId?: string;
  branchName?: string;
  timezone: string;
  cabinCount: number;
  cabinCapacity: number;
  branchMonthlyAmount?: number;
  cabinMonthlyAmount?: number;
}

export type DesignPurchaseKind = "NONE" | "FULL" | "LAYAWAY" | null;
export type DesignSaleSettlementStatus = "NOT_APPLICABLE" | "OPEN" | "PAID";
export type DesignVisitAttendanceStatus =
  | "PENDING"
  | "ARRIVED"
  | "ATTENDED"
  | "NO_SHOW";

export type DesignSaleCategory = "SERVICE" | "MEMBERSHIP" | null;

export interface DesignPosTicketLineSnapshot {
  id: string;
  kind: "SERVICE" | "PRODUCT" | "MEMBERSHIP";
  name: string;
  quantity: number;
  total: number;
  membershipId: string | null;
}

export interface DesignPosTicketSnapshot {
  ticketId: string;
  folio: string;
  status: "COMPLETED" | "LAYAWAY";
  businessDate: string;
  total: number;
  appointmentCreatedFromPos: boolean;
  lines: DesignPosTicketLineSnapshot[];
}

export interface DesignCabinVisitPerson {
  id: string;
  customerId: string | null;
  name: string;
  specialistProfileId: string;
  attendanceStatus?: DesignVisitAttendanceStatus;
  noShowReason?: string;
  noShowAt?: string;
  courtesyFacial?: boolean;
  purchased: boolean | null;
  purchaseAmount: number | null;
  purchaseKind: DesignPurchaseKind;
  saleAmount: number | null;
  depositAmount: number | null;
  saleCategory: DesignSaleCategory;
  membershipName: string | null;
  membershipSellerSpecialistProfileId: string | null;
  saleOwnerSpecialistProfileId: string | null;
  settlementStatus: DesignSaleSettlementStatus;
  settledAt: string | null;
  posTicket: DesignPosTicketSnapshot | null;
}

export type DesignCabinVisitPersonInput = Omit<
  DesignCabinVisitPerson,
  | "saleOwnerSpecialistProfileId"
  | "settlementStatus"
  | "settledAt"
  | "posTicket"
  | "noShowAt"
>;

export interface DesignAppointmentCabinVisit {
  appointmentId: string;
  cabinResourceId: string;
  cabinName: string;
  cabinCapacity: number;
  representativeId: string;
  representativeName: string;
  representativeRole: string;
  representativeSource: DesignOperationAgentSource;
  visitors: DesignCabinVisitPerson[];
  updatedAt: string;
}

export interface DesignLayawayPayment {
  id: string;
  sourceAppointmentId: string;
  visitAppointmentId: string;
  customerId: string;
  amount: number;
  kind: "PAYMENT" | "SETTLEMENT";
  actorId: string;
  actorName: string;
  actorRole: string;
  createdAt: string;
}

export interface DesignCustomerLayawaySummary {
  sourceAppointmentId: string;
  customerId: string;
  customerName: string;
  sourceStartsAt: string;
  branchName: string;
  saleAmount: number;
  paidAmount: number;
  balanceAmount: number;
  settlementStatus: DesignSaleSettlementStatus;
  payments: DesignLayawayPayment[];
}

export interface DesignAppointmentAttendeeContext {
  visitorId: string;
  customerId: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  specialistProfileId: string | null;
  specialistName: string | null;
  attendanceStatus: DesignVisitAttendanceStatus;
  purchaseKind: DesignPurchaseKind | null;
  saleAmount: number;
  depositAmount: number;
  balanceAmount: number;
  saleCategory: DesignSaleCategory;
  membershipName: string | null;
  membershipSellerSpecialistName: string | null;
  settlementStatus: DesignSaleSettlementStatus;
  posTicket: DesignPosTicketSnapshot | null;
  portfolioSellerName: string | null;
  nextAppointmentId: string | null;
  nextAppointmentAt: string | null;
}

export interface DesignAppointmentContext {
  appointmentId: string;
  appointmentOrigin:
    | "SCHEDULER"
    | "CUSTOMER_PORTAL"
    | "POS"
    | "INTERNAL_API"
    | "IMPORT";
  attendeeNames: string[];
  attendees: DesignAppointmentAttendeeContext[];
  attendingSpecialistProfileIds: string[];
  representativeId: string | null;
  representativeName: string | null;
  representativeRole: string | null;
  representativeSource: DesignOperationAgentSource | null;
  portfolioSellerName: string | null;
  hasPurchase: boolean;
  purchaseKind: DesignPurchaseKind | null;
  saleAmount: number;
  depositAmount: number;
  nextAppointmentId: string | null;
  nextAppointmentAt: string | null;
  openLayaways: DesignCustomerLayawaySummary[];
}

export interface DesignCustomerVisitPurchaseSnapshot {
  purchaseKind: Exclude<DesignPurchaseKind, null>;
  saleAmount: number;
  depositAmount: number;
  balanceAmount: number;
  settlementStatus: DesignSaleSettlementStatus;
  payments: DesignLayawayPayment[];
}

export type DesignCustomerVisitHistoryDto = Omit<
  SchedulerCustomerVisitHistoryDto,
  "items"
> & {
  items: Array<
    SchedulerCustomerVisitHistoryDto["items"][number] & {
      purchase?: DesignCustomerVisitPurchaseSnapshot | null;
    }
  >;
};

export type DesignAppointmentJournalKind =
  | "SELLER_COMMENT"
  | "POST_SALE_COMMENT"
  | "CANCELLATION_REASON"
  | "RESCHEDULE_REASON";

export interface DesignAppointmentJournalEntry {
  id: string;
  appointmentId: string;
  kind: DesignAppointmentJournalKind;
  comment: string;
  categoryId: string | null;
  categoryLabel: string | null;
  categoryVersion: number | null;
  tentativeDate: string | null;
  actorId: string;
  actorName: string;
  actorRole: string;
  customerId: string;
  customerName: string;
  branchId: string;
  branchName: string;
  serviceNames: string[];
  appointmentStartsAt: string;
  appointmentStatus: SchedulerAppointmentStatus;
  createdAt: string;
}

export interface DesignAppointmentJournalFilters {
  dateFrom: string;
  dateTo: string;
  branchIds: string[];
  kinds: DesignAppointmentJournalKind[];
  query?: string;
  marketingType?: SchedulerServiceMarketingType;
}

export interface DesignAppointmentJournalReport {
  generatedAt: string;
  filters: DesignAppointmentJournalFilters;
  summary: {
    appointments: number;
    entries: number;
    sellerComments: number;
    postSaleComments: number;
    cancellations: number;
    reschedules: number;
  };
  rows: DesignAppointmentJournalEntry[];
  followUps: DesignAppointmentFollowUp[];
  openAlerts: DesignAppointmentFollowUp[];
}

export interface DesignAppointmentFollowUp {
  id: string;
  appointmentId: string;
  customerId: string | null;
  customerName: string;
  branchId: string;
  branchName: string;
  appointmentStartsAt: string;
  occurredAt: string;
  status: "CANCELED" | "NO_SHOW";
  reason: string | null;
  automatic: boolean;
  serviceProfileId: string | null;
  hasNextAppointment: boolean;
  nextAppointmentAt: string | null;
  nextFollowUpAt: string | null;
  lastContactAt: string | null;
  needsFollowUp: boolean;
  weekly: boolean;
}

export interface DesignCustomerSpecialistPreference {
  customerId: string;
  specialistProfileId: string;
  specialistName: string;
  updatedAt: string;
}

export interface DesignCabinSalesReportFilters {
  dateFrom: string;
  dateTo: string;
  branchIds: string[];
  cabinResourceId?: string;
  status?: SchedulerAppointmentStatus;
  purchaseKind?: Exclude<DesignPurchaseKind, null>;
  serviceProfileId?: string;
  marketingType?: SchedulerServiceMarketingType;
  specialistProfileId?: string;
  sellerName?: string;
  minSaleAmount?: number;
  maxSaleAmount?: number;
  query?: string;
}

export interface DesignCabinSalesReportRow {
  appointmentId: string;
  visitorId: string;
  appointmentCreatedAt: string;
  confirmedAt: string | null;
  appointmentStartsAt: string;
  appointmentEndsAt: string;
  branchId: string;
  branchName: string;
  cabinResourceId: string;
  cabinName: string;
  cabinCapacity: number;
  customerId: string;
  customerName: string;
  visitorName: string;
  serviceProfileIds: string[];
  serviceNames: string[];
  serviceMarketingTypes: SchedulerServiceMarketingType[];
  promotionLabels: string[];
  hasPromotion: boolean;
  sellerName: string;
  representativeName: string;
  representativeSource: DesignOperationAgentSource;
  nextAppointmentAt: string | null;
  specialistProfileId: string;
  specialistName: string;
  attendingSpecialistProfileId: string;
  attendingSpecialistName: string;
  saleOwnerSpecialistProfileId: string | null;
  saleOwnerSpecialistName: string;
  settlementStatus: DesignSaleSettlementStatus;
  settledAt: string | null;
  purchaseKind: DesignPurchaseKind;
  saleAmount: number;
  depositAmount: number;
  balanceAmount: number;
  notes: string;
  status: SchedulerAppointmentStatus;
  origin: string;
  cancellationReason: string;
  updatedAt: string;
}

export interface DesignCabinSalesReportBreakdown {
  key: string;
  label: string;
  appointments: number;
  visitors: number;
  buyers: number;
  saleAmount: number;
  depositAmount: number;
  balanceAmount: number;
}

export interface DesignCabinSalesSpecialistBreakdown extends DesignCabinSalesReportBreakdown {
  branchId: string;
  branchName: string;
  specialistProfileId: string;
  specialistName: string;
  conversionRate: number;
}

export interface DesignCabinServiceAnalytics {
  serviceProfileId: string;
  serviceName: string;
  marketingType: SchedulerServiceMarketingType;
  campaignName: string | null;
  appointments: number;
  visitors: number;
  attended: number;
  canceled: number;
  noShow: number;
  attendanceRate: number;
  cancellationRate: number;
}

export interface DesignCabinSalesFilterOptions {
  cabins: Array<{ id: string; name: string }>;
  services: Array<{ id: string; name: string }>;
  specialists: Array<{ id: string; name: string }>;
  sellers: string[];
}

export interface DesignCabinSalesReport {
  generatedAt: string;
  filters: DesignCabinSalesReportFilters;
  summary: {
    branches: number;
    cabins: number;
    appointments: number;
    visitors: number;
    buyers: number;
    fullSales: number;
    layaways: number;
    saleAmount: number;
    depositAmount: number;
    balanceAmount: number;
    conversionRate: number;
    appointmentsWithoutNextVisit: number;
  };
  byBranch: DesignCabinSalesReportBreakdown[];
  byCabin: DesignCabinSalesReportBreakdown[];
  byDay: DesignCabinSalesReportBreakdown[];
  byWeek: DesignCabinSalesReportBreakdown[];
  byMonth: DesignCabinSalesReportBreakdown[];
  bySpecialist: DesignCabinSalesSpecialistBreakdown[];
  serviceAnalytics: DesignCabinServiceAnalytics[];
  filterOptions: DesignCabinSalesFilterOptions;
  rows: DesignCabinSalesReportRow[];
}

export interface DesignSalesProjectionFilters {
  targetMonth: string;
  branchIds: string[];
  lookbackMonths: number;
}

export interface DesignMonthlyProjectionPoint {
  month: string;
  label: string;
  saleAmount: number;
  depositAmount: number;
  balanceAmount: number;
  buyers: number;
}

export interface DesignBranchProjection {
  branchId: string;
  branchName: string;
  historicalAverage: number;
  previousMonth: number;
  projectedAmount: number;
  changePercent: number;
}

export interface DesignSalesProjectionReport {
  generatedAt: string;
  filters: DesignSalesProjectionFilters;
  summary: {
    historicalAverage: number;
    previousMonth: number;
    projectedAmount: number;
    actualToDate: number;
    changePercent: number;
    monthsWithData: number;
    confidenceLabel: "BAJA" | "MEDIA" | "ALTA";
  };
  historical: DesignMonthlyProjectionPoint[];
  byBranch: DesignBranchProjection[];
  methodology: string;
}

export type DesignCommissionRuleMode =
  | "ATTENDED_APPOINTMENT"
  | "SALES_AMOUNT"
  | "MEMBERSHIP_SALES";

export type DesignCommissionCalculationScope =
  | "INDIVIDUAL"
  | "BRANCH_TOTAL"
  | "COMPANY_TOTAL";

export type DesignCommissionCustomerSegment =
  | "ALL"
  | "NEW"
  | "RETURNING"
  | "RECOVERED";

export interface DesignCommissionSchemeRule {
  mode: DesignCommissionRuleMode;
  amount: number;
  percentage: number;
}

export interface DesignCommissionScheme {
  id: string;
  commerceId: string;
  name: string;
  period: "DAY" | "WEEK" | "FORTNIGHT" | "MONTH";
  calculationScope: DesignCommissionCalculationScope;
  customerSegment: DesignCommissionCustomerSegment;
  active: boolean;
  employeeIds: string[];
  employeeNames: string[];
  viewerProfileIds: string[];
  currentVersion: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  rules: DesignCommissionSchemeRule[];
}

export interface DesignCommissionSchemeInput {
  id?: string;
  commerceId: string;
  name: string;
  period: DesignCommissionScheme["period"];
  calculationScope: DesignCommissionCalculationScope;
  customerSegment: DesignCommissionCustomerSegment;
  active: boolean;
  employeeIds: string[];
  viewerProfileIds: string[];
  expectedVersion?: number;
  rules: DesignCommissionSchemeRule[];
}

export interface DesignCommissionReportFilters {
  dateFrom: string;
  dateTo: string;
  branchIds: string[];
  employeeIds?: string[];
}

export interface DesignCommissionReportRow {
  id: string;
  schemeId: string;
  schemeName: string;
  calculationScope: DesignCommissionCalculationScope;
  customerSegment: DesignCommissionCustomerSegment;
  branchId: string;
  branchName: string;
  employeeId: string;
  employeeName: string;
  attendedAppointments: number;
  salesAmount: number;
  membershipSalesAmount: number;
  membershipsSold: number;
  appointmentCommission: number;
  salesCommission: number;
  membershipCommission: number;
  totalCommission: number;
}

export interface DesignCommissionReport {
  generatedAt: string;
  filters: DesignCommissionReportFilters;
  summary: {
    branches: number;
    employees: number;
    attendedAppointments: number;
    salesAmount: number;
    membershipSalesAmount: number;
    membershipsSold: number;
    totalCommission: number;
  };
  filterOptions: {
    branches: Array<{ id: string; name: string }>;
    employees: Array<{ id: string; name: string }>;
  };
  rows: DesignCommissionReportRow[];
}

export interface DesignCommissionCut {
  id: string;
  label: string;
  createdAt: string;
  createdByName: string;
  report: DesignCommissionReport;
}

export type DesignSmartPricingDiscountType = "PERCENTAGE" | "FIXED_AMOUNT";

export interface DesignSmartPricingWindow {
  id: string;
  weekday: SchedulerWeekday;
  startMinute: number;
  endMinute: number;
  discountType: DesignSmartPricingDiscountType;
  maximumDiscount: number;
}

export interface DesignSmartPricingPerformance {
  marketplaceReservations: number;
  generatedRevenue: number;
  averageDiscount: number;
  filledHours: number;
}

export interface DesignSmartPricingStrategy {
  id: string;
  commerceId: string;
  branchProfileId: string;
  branchName: string;
  name: string;
  active: boolean;
  serviceProfileIds: string[];
  serviceNames: string[];
  professionalProfileIds: string[];
  professionalNames: string[];
  windows: DesignSmartPricingWindow[];
  validFrom: string | null;
  validTo: string | null;
  bookingOrigin: "MARKETPLACE";
  currentVersion: number;
  updatedAt: string;
  performance: DesignSmartPricingPerformance;
}

export interface DesignSmartPricingStrategyInput {
  id?: string;
  commerceId: string;
  branchProfileId: string;
  name: string;
  active: boolean;
  serviceProfileIds: string[];
  professionalProfileIds: string[];
  windows: Array<Omit<DesignSmartPricingWindow, "id"> & { id?: string }>;
  validFrom: string | null;
  validTo: string | null;
  expectedVersion?: number;
}

export interface DesignSmartPricingRecommendation {
  branchProfileId: string;
  branchName: string;
  occupancyPercent: number;
  suggestedDiscountPercent: number;
  estimatedReservations: number;
  windows: DesignSmartPricingWindow[];
}

export interface DesignMovementRecord {
  id: string;
  actorId: string;
  actor: string;
  actorRole: string;
  actorSource: DesignOperationAgentSource | "SESSION";
  action: string;
  purpose: DesignOperationPurpose | "SYSTEM_WRITE";
  targetType: string;
  targetId: string;
  createdAt: string;
  metadata: Record<string, string>;
}

export interface DesignQuestionConfiguration {
  definitions: SchedulerCustomerFieldDefinitionDto[];
  appliesTo: readonly ["CUSTOMER", "APPOINTMENT"];
}

export interface DesignCustomerAdvancedFilters {
  query: string;
  branchIds: string[];
  sourceId?: string;
  noAppointmentWithinDays?: number;
  appointmentStatuses: SchedulerAppointmentStatus[];
  serviceProfileIds: string[];
  birthdayMonth?: number;
  sellerNames: string[];
  customFields: Array<{ definitionId: string; value: string }>;
  page: number;
  pageSize: number;
}

export interface DesignCustomerAgendaInsights {
  appointmentCount: number;
  attendedCount: number;
  canceledCount: number;
  noShowCount: number;
  lastAppointmentAt: string | null;
}

export interface DesignCustomerAdvancedResult extends SchedulerCustomerSummaryDto {
  agenda: DesignCustomerAgendaInsights;
}

export interface DesignCustomerAdvancedPage {
  items: DesignCustomerAdvancedResult[];
  page: number;
  pageSize: number;
  total: number;
}

export interface DesignCustomerDuplicateCandidate {
  id: string;
  confidence: "HIGH" | "REVIEW";
  reasons: Array<{
    kind: "PHONE" | "EMAIL" | "FULL_NAME";
    label: string;
    value: string;
  }>;
  customers: [SchedulerCustomerSummaryDto, SchedulerCustomerSummaryDto];
}

export type DesignCustomerRecoveryReason =
  | "NEVER_ATTENDED"
  | "MEMBERSHIP_ENDED"
  | "TREATMENT_ENDED";

export type DesignCustomerRecoveryStatus = "PENDING" | "RECOVERED" | "LOST";

export type DesignCustomerRecoveryActivityStatus =
  | "AWAITING_APPOINTMENT"
  | "SCHEDULED"
  | "RESCHEDULED"
  | "CANCELED"
  | "NO_SHOW"
  | "ATTENDED"
  | "PURCHASED"
  | "LAYAWAY";

export interface DesignCustomerRecoveryTeam {
  id: string;
  branchId: string;
  name: string;
  memberAgentIds: string[];
  active: boolean;
  updatedAt: string;
}

export interface DesignCustomerRecoveryHistoryEntry {
  id: string;
  fromStatus: DesignCustomerRecoveryStatus;
  toStatus: DesignCustomerRecoveryStatus;
  notes: string;
  recoveryAgentId: string;
  recoveryAgentName: string;
  recoveryAgentRole: string;
  actorName: string;
  actorRole: string;
  createdAt: string;
}

export interface DesignCustomerRecoveryCase {
  id: string;
  customerId: string;
  customerName: string;
  phone: string | null;
  branchId: string;
  branchName: string;
  portfolioOwnerName: string;
  reason: DesignCustomerRecoveryReason;
  reasonDetail: string;
  eligibilityAt: string;
  lastAppointmentAt: string | null;
  attendedCount: number;
  assignedTeamId: string | null;
  assignedTeamName: string | null;
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  assignedAt: string | null;
  activityStatus: DesignCustomerRecoveryActivityStatus;
  activityUpdatedAt: string;
  recoveryAppointmentId: string | null;
  status: DesignCustomerRecoveryStatus;
  updatedAt: string;
  history: DesignCustomerRecoveryHistoryEntry[];
}

export interface DesignCustomerRecoverySettings {
  branchId: string;
  neverAttendedDays: number;
  membershipEndedDays: number;
  treatmentEndedDays: number;
  updatedAt: string;
}

export interface DesignCustomerRecoveryPurchaseRow {
  recoveryCaseId: string;
  customerId: string;
  customerName: string;
  branchId: string;
  branchName: string;
  appointmentId: string;
  appointmentStartsAt: string;
  purchaseKind: "FULL" | "LAYAWAY";
  saleAmount: number;
  depositAmount: number;
  balanceAmount: number;
  specialistName: string;
  portfolioOwnerName: string;
  assignedTeamName: string;
  assignedAgentName: string;
}

export interface DesignCustomerRecoveryPurchaseReport {
  rows: DesignCustomerRecoveryPurchaseRow[];
  summary: {
    customers: number;
    saleAmount: number;
    depositAmount: number;
    balanceAmount: number;
    averageTicket: number;
  };
}

export interface DesignProposalClient {
  available: boolean;
  listBranchCommercialModels(): Promise<DesignBranchCommercialModel[]>;
  saveBranchCommercialModel(
    input: DesignBranchCommercialModelInput,
  ): Promise<DesignBranchCommercialModel>;
  listAuthorizationAgents(): Promise<DesignOperationAgent[]>;
  saveAuthorizationAgent(input: {
    id?: string;
    externalId: string;
    name: string;
    role: string;
    source: DesignOperationAgentSource;
    active: boolean;
    code?: string;
    allowedPurposes: DesignOperationPurpose[];
  }): Promise<DesignOperationAgent>;
  authorizationPolicy(): Promise<DesignAuthorizationPolicy>;
  saveAuthorizationPolicy(input: {
    rules: Array<Pick<DesignAuthorizationPolicyRule, "scopeKey" | "roleIds">>;
    expectedVersion: number;
  }): Promise<DesignAuthorizationPolicy>;
  authorizeOperation(input: {
    branchId?: string;
    code: string;
    purpose: DesignOperationPurpose;
    scopeKey?: DesignAuthorizationScopeKey;
    targetType: string;
    targetId?: string;
  }): Promise<DesignOperationGrant>;
  commitOperation(input: {
    token: string;
    action: string;
    targetType: string;
    targetId: string;
    metadata?: Record<string, string>;
  }): Promise<DesignMovementRecord>;
  listMovements(): Promise<DesignMovementRecord[]>;
  statusDefinitions(commerceId: string): Promise<DesignStatusCatalog>;
  saveStatusDefinition(input: {
    id?: string;
    commerceId: string;
    label: string;
    color: string;
    active: boolean;
    visibleInAgenda: boolean;
    expectedVersion?: number;
    authorizationToken: string;
  }): Promise<DesignStatusDefinition>;
  searchCustomersAdvanced(
    input: DesignCustomerAdvancedFilters,
  ): Promise<DesignCustomerAdvancedPage>;
  customerDuplicateCandidates(input: {
    branchIds: string[];
  }): Promise<DesignCustomerDuplicateCandidate[]>;
  customerRecoveryCases(input: {
    branchIds: string[];
  }): Promise<DesignCustomerRecoveryCase[]>;
  customerRecoveryTeams(input: {
    branchIds: string[];
  }): Promise<DesignCustomerRecoveryTeam[]>;
  saveCustomerRecoveryAssignment(
    recoveryCaseId: string,
    input: {
      mode: "TEAM" | "AGENT";
      targetId: string;
    },
  ): Promise<DesignCustomerRecoveryCase>;
  customerRecoveryPurchaseReport(input: {
    branchIds: string[];
  }): Promise<DesignCustomerRecoveryPurchaseReport>;
  customerRecoverySettings(
    branchId: string,
  ): Promise<DesignCustomerRecoverySettings>;
  saveCustomerRecoverySettings(
    input: DesignCustomerRecoverySettings,
  ): Promise<DesignCustomerRecoverySettings>;
  updateCustomerRecoveryStatus(
    recoveryCaseId: string,
    input: {
      status: DesignCustomerRecoveryStatus;
      notes: string;
      recoveryAgentId: string;
      authorizationToken: string;
    },
  ): Promise<DesignCustomerRecoveryCase>;
  appointmentAnswers(appointmentId: string): Promise<DesignAppointmentAnswer[]>;
  saveAppointmentAnswers(
    appointmentId: string,
    answers: DesignAppointmentAnswer[],
  ): Promise<DesignAppointmentAnswer[]>;
  appointmentCabinVisit(
    appointmentId: string,
  ): Promise<DesignAppointmentCabinVisit | null>;
  appointmentContexts(
    appointmentIds: string[],
  ): Promise<Record<string, DesignAppointmentContext>>;
  customerOpenLayaways(
    customerId: string,
    currentAppointmentId: string,
  ): Promise<DesignCustomerLayawaySummary[]>;
  applyLayawayPayment(
    customerId: string,
    sourceAppointmentId: string,
    input: {
      visitAppointmentId: string;
      amount: number;
      authorizationToken: string;
    },
  ): Promise<DesignCustomerLayawaySummary>;
  saveAppointmentCabinVisit(
    appointmentId: string,
    input: {
      cabinResourceId: string;
      cabinCapacity: number;
      representativeId: string;
      visitors: DesignCabinVisitPersonInput[];
    },
    purchaseAuthorizationToken?: string,
    attendanceAuthorizationToken?: string,
  ): Promise<DesignAppointmentCabinVisit>;
  appointmentJournal(
    appointmentId: string,
  ): Promise<DesignAppointmentJournalEntry[]>;
  addAppointmentJournalEntry(
    appointmentId: string,
    input: {
      kind: DesignAppointmentJournalKind;
      comment: string;
      categoryId?: string;
      categoryLabel?: string;
      categoryVersion?: number;
      tentativeDate?: string;
      authorizationToken: string;
    },
  ): Promise<DesignAppointmentJournalEntry>;
  appointmentJournalReport(
    input: DesignAppointmentJournalFilters,
  ): Promise<DesignAppointmentJournalReport>;
  recordAppointmentFollowUp(id: string): Promise<{ contactedAt: string }>;
  customerSpecialistPreference(
    customerId: string,
  ): Promise<DesignCustomerSpecialistPreference | null>;
  saveCustomerSpecialistPreference(
    customerId: string,
    specialistProfileId: string | null,
  ): Promise<DesignCustomerSpecialistPreference | null>;
  cabinSalesReport(
    input: DesignCabinSalesReportFilters,
  ): Promise<DesignCabinSalesReport>;
  salesProjectionReport(
    input: DesignSalesProjectionFilters,
  ): Promise<DesignSalesProjectionReport>;
  commissionSchemes(): Promise<DesignCommissionScheme[]>;
  saveCommissionScheme(
    input: DesignCommissionSchemeInput,
  ): Promise<DesignCommissionScheme>;
  commissionReport(
    input: DesignCommissionReportFilters,
  ): Promise<DesignCommissionReport>;
  commissionCuts(): Promise<DesignCommissionCut[]>;
  createCommissionCut(
    input: DesignCommissionReportFilters,
  ): Promise<DesignCommissionCut>;
  smartPricingStrategies(): Promise<DesignSmartPricingStrategy[]>;
  smartPricingRecommendations(): Promise<DesignSmartPricingRecommendation[]>;
  saveSmartPricingStrategy(
    input: DesignSmartPricingStrategyInput,
  ): Promise<DesignSmartPricingStrategy>;
}
