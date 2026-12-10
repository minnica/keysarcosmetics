export const SCHEDULER_SCREEN_KEYS = [
  "scheduler/agenda",
  "scheduler/clients",
  "scheduler/services",
  "scheduler/reports/summary",
  "scheduler/reports/reservations",
  "scheduler/reports/sales",
  "scheduler/administration/locals",
  "scheduler/administration/professionals",
  "scheduler/administration/services",
  "scheduler/administration/commissions",
  "scheduler/administration/resources",
  "scheduler/administration/surveys",
  "scheduler/administration/consents",
  "scheduler/administration/whatsapp",
  "scheduler/administration/gift-cards",
  "scheduler/administration/status-colors",
  "scheduler/settings/company",
  "scheduler/settings/website",
  "scheduler/settings/agenda",
  "scheduler/settings/payments",
  "scheduler/settings/reminders",
  "scheduler/settings/records",
  "scheduler/settings/emails",
  "scheduler/settings/integrations",
  "scheduler/settings/notifications",
  "scheduler/settings/clients",
  "scheduler/settings/surveys",
  "scheduler/settings/authorizations",
] as const;

export type SchedulerScreenKey = (typeof SCHEDULER_SCREEN_KEYS)[number];

export const SCHEDULER_CAPABILITIES = [
  "READ",
  "WRITE",
  "ADMIN",
  "EXPORT",
  "EXCEPTION",
] as const;

export type SchedulerCapability = (typeof SCHEDULER_CAPABILITIES)[number];

export const SCHEDULER_AUTHORIZATION_PURPOSES = [
  "CLIENT_RECORD_VIEW",
  "CLIENT_VISIT_HISTORY_VIEW",
  "CLIENT_FINANCIAL_HISTORY_VIEW",
  "CLIENT_MERGE",
  "STATUS_COLORS_CHANGE",
  "AVAILABILITY_OVERRIDE",
  "SENSITIVE_EXPORT",
  "MEDICAL_RECORD_VIEW",
  "MEDICAL_RECORD_EDIT",
  "AESTHETIC_RECORD_VIEW",
  "AESTHETIC_RECORD_EDIT",
  "PRIVATE_DOCUMENT_DOWNLOAD",
  "MEDICAL_DOCUMENT_DOWNLOAD",
] as const;

export type SchedulerAuthorizationPurpose =
  (typeof SCHEDULER_AUTHORIZATION_PURPOSES)[number];

export interface SchedulerPermissionDto {
  screenKey: SchedulerScreenKey;
  capabilities: SchedulerCapability[];
}

export interface SchedulerAuthorizedBranchDto {
  id: string;
  name: string;
  active: boolean;
}

export type SchedulerBranchScope =
  | "ALL_ACTIVE"
  | "ASSIGNED"
  | "OWN_BRANCH"
  | "NONE";

export interface SchedulerBootstrapDto {
  user: {
    id: string;
    name: string;
    email: string;
    role: "SUPER_ADMIN" | "GERENTE" | "CAPTURISTA";
    employeeId: string | null;
    positionId: string | null;
    positionName: string | null;
  };
  canManageAccess: boolean;
  selfProfessionalOnly: boolean;
  professionalEmployeeId: string | null;
  permissions: SchedulerPermissionDto[];
  authorizedBranches: SchedulerAuthorizedBranchDto[];
  authorizedBranchIds: string[];
  branchScope: SchedulerBranchScope;
  secondaryAuthorizationConfigured: boolean;
  mockModeEnabled: boolean;
}

export interface SchedulerSecondarySecretRequestDto {
  currentPassword: string;
  secret: string;
}

export interface SchedulerAuthorizationRequestDto {
  secret: string;
  purpose: SchedulerAuthorizationPurpose;
  screenKey: SchedulerScreenKey;
  branchId?: string;
  targetType?: string;
  targetId?: string;
}

export interface SchedulerAuthorizationDto {
  token: string;
  purpose: SchedulerAuthorizationPurpose;
  expiresAt: string;
  actor: {
    userId: string;
    name: string;
  };
}

export interface SchedulerAuthorizationConsumeRequestDto {
  token: string;
  purpose: SchedulerAuthorizationPurpose;
  screenKey: SchedulerScreenKey;
  branchId?: string;
  targetType?: string;
  targetId?: string;
}

export interface SchedulerManagedPositionDto {
  id: string;
  name: string;
  description?: string | null;
  active: boolean;
  canManageSchedulerAccess: boolean;
  selfProfessionalOnly: boolean;
  branchIds: string[];
  permissions: SchedulerPermissionDto[];
  version?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface SchedulerManagedRoleWriteDto {
  name: string;
  description?: string | null;
  active: boolean;
  canManageSchedulerAccess: boolean;
  selfProfessionalOnly: boolean;
  branchIds: string[];
  permissions: SchedulerPermissionDto[];
  expectedVersion?: number;
}

export interface SchedulerManagedUserDto {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  roleId: string;
  roleName: string;
  branchIds: string[];
  active: boolean;
  twoFactorEnabled: boolean;
  passwordResetSentAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SchedulerManagedUserWriteDto {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  roleId: string;
  branchIds: string[];
  active: boolean;
  twoFactorEnabled: boolean;
  expectedVersion?: number;
}

export interface SchedulerPasswordResetDispatchDto {
  userId: string;
  email: string;
  sentAt: string;
  delivery: "QUEUED" | "SENT";
  previewUrl?: string;
}

export interface SchedulerPasswordResetConfirmDto {
  token: string;
  password: string;
  passwordConfirmation: string;
}

export interface SchedulerUserAccessManagementDto {
  users: SchedulerManagedUserDto[];
  roles: SchedulerManagedPositionDto[];
  branches: SchedulerAuthorizedBranchDto[];
  screens: readonly SchedulerScreenKey[];
  capabilities: readonly SchedulerCapability[];
}

export interface SchedulerAccessManagementDto {
  screens: readonly SchedulerScreenKey[];
  capabilities: readonly SchedulerCapability[];
  branches: SchedulerAuthorizedBranchDto[];
  positions: SchedulerManagedPositionDto[];
}

export const SCHEDULER_WEEKDAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;
export type SchedulerWeekday = (typeof SCHEDULER_WEEKDAYS)[number];

export const SCHEDULER_RESOURCE_KINDS = [
  "ROOM",
  "EQUIPMENT",
  "STATION",
  "OTHER",
] as const;
export type SchedulerResourceKind = (typeof SCHEDULER_RESOURCE_KINDS)[number];
export type SchedulerServiceMode = "INDIVIDUAL" | "CLASS";
export type SchedulerServiceMarketingType =
  | "STANDARD"
  | "PROMOTION"
  | "CAMPAIGN";
export type SchedulerAvailabilityOwnerType =
  | "BRANCH"
  | "PROFESSIONAL"
  | "RESOURCE";

export interface SchedulerOperationalCandidatesDto {
  branches: Array<{
    id: string;
    name: string;
    active: boolean;
    profileId: string | null;
    profileActive: boolean | null;
  }>;
  employees: Array<{
    id: string;
    name: string;
    active: boolean;
    positionName: string | null;
    branchId: string | null;
    allBranches: boolean;
    profileId: string | null;
    profileActive: boolean | null;
  }>;
  services: Array<{
    id: string;
    sku: string;
    name: string;
    active: boolean;
    published: boolean;
    profileId: string | null;
    profileActive: boolean | null;
    durationMinutes: number | null;
  }>;
}

export interface SchedulerCommerceDto {
  id: string;
  name: string;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerBranchProfileDto {
  id: string;
  branchId: string;
  branchName: string;
  branchActive: boolean;
  commerceId: string;
  timezone: string;
  bookingEnabled: boolean;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
}

export interface SchedulerProfessionalProfileDto {
  id: string;
  employeeId: string;
  name: string;
  employeeActive: boolean;
  biography: string | null;
  acceptsOnline: boolean;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  branchProfileIds: string[];
  specialtyIds: string[];
}

export interface SchedulerServiceProfileDto {
  id: string;
  catalogItemId: string;
  sku: string;
  name: string;
  catalogActive: boolean;
  durationMinutes: number;
  preparationMinutes: number;
  cleanupMinutes: number;
  capacity: number;
  mode: SchedulerServiceMode;
  acceptsOnline: boolean;
  active: boolean;
  listPrice: string;
  categoryId: string;
  marketingType: SchedulerServiceMarketingType;
  campaignName: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  branchProfileIds: string[];
}

export interface SchedulerResourceDto {
  id: string;
  branchProfileId: string;
  name: string;
  kind: SchedulerResourceKind;
  capacity: number;
  exclusive: boolean;
  acceptsOnline: boolean;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
}

export interface SchedulerSpecialtyDto {
  id: string;
  commerceId: string;
  name: string;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerProfessionalGroupDto {
  id: string;
  commerceId: string;
  branchProfileId: string;
  name: string;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  professionalProfileIds: string[];
}

export interface SchedulerProfessionalServiceDto {
  professionalProfileId: string;
  serviceProfileId: string;
  branchProfileId: string;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerServiceResourceRequirementDto {
  serviceProfileId: string;
  resourceId: string;
  requiredUnits: number;
  exclusive: boolean;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerAvailabilityRuleDto {
  id: string;
  branchProfileId: string;
  ownerType: SchedulerAvailabilityOwnerType;
  ownerId: string;
  kind: "WORKING" | "BREAK";
  weekday: SchedulerWeekday;
  startMinute: number;
  endMinute: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerAvailabilityExceptionDto {
  id: string;
  branchProfileId: string;
  ownerType: SchedulerAvailabilityOwnerType;
  ownerId: string;
  kind: "AVAILABLE" | "UNAVAILABLE";
  date: string;
  startMinute: number | null;
  endMinute: number | null;
  reason: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerOperationalCatalogDto {
  commerces: SchedulerCommerceDto[];
  branches: SchedulerBranchProfileDto[];
  professionals: SchedulerProfessionalProfileDto[];
  services: SchedulerServiceProfileDto[];
  serviceCategories: SchedulerServiceCategoryDto[];
  resources: SchedulerResourceDto[];
  specialties: SchedulerSpecialtyDto[];
  groups: SchedulerProfessionalGroupDto[];
  professionalServices: SchedulerProfessionalServiceDto[];
  resourceRequirements: SchedulerServiceResourceRequirementDto[];
  availabilityRules: SchedulerAvailabilityRuleDto[];
  availabilityExceptions: SchedulerAvailabilityExceptionDto[];
}

export interface SchedulerMutationResultDto {
  id: string;
}

export interface SchedulerCommerceWriteDto {
  name: string;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export interface SchedulerBranchProfileWriteDto {
  commerceId: string;
  timezone: string;
  bookingEnabled: boolean;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  expectedVersion?: number;
}

export interface SchedulerProfessionalProfileWriteDto {
  biography?: string | null;
  acceptsOnline: boolean;
  active: boolean;
  branchProfileIds: string[];
  specialtyIds: string[];
  effectiveFrom?: string;
  effectiveTo?: string | null;
  expectedVersion?: number;
}

export interface SchedulerServiceProfileWriteDto {
  durationMinutes: number;
  preparationMinutes: number;
  cleanupMinutes: number;
  capacity: number;
  mode: SchedulerServiceMode;
  acceptsOnline: boolean;
  active: boolean;
  listPrice: string;
  categoryId: string;
  marketingType: SchedulerServiceMarketingType;
  campaignName?: string | null;
  branchProfileIds: string[];
  effectiveFrom?: string;
  effectiveTo?: string | null;
  expectedVersion?: number;
}

export interface SchedulerServiceCategoryDto {
  id: string;
  commerceId: string;
  name: string;
  description: string | null;
  color: string;
  active: boolean;
  version: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerServiceCategoryWriteDto {
  commerceId: string;
  name: string;
  description?: string | null;
  color: string;
  active: boolean;
  expectedVersion?: number;
}

export interface SchedulerServiceCreateDto extends Omit<
  SchedulerServiceProfileWriteDto,
  "expectedVersion"
> {
  name: string;
}

export interface SchedulerResourceWriteDto {
  branchProfileId: string;
  name: string;
  kind: SchedulerResourceKind;
  capacity: number;
  exclusive: boolean;
  acceptsOnline: boolean;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  expectedVersion?: number;
}

export interface SchedulerSpecialtyWriteDto {
  commerceId: string;
  name: string;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export interface SchedulerProfessionalGroupWriteDto {
  commerceId: string;
  branchProfileId: string;
  name: string;
  active: boolean;
  professionalProfileIds: string[];
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export interface SchedulerProfessionalServiceWriteDto {
  professionalProfileId: string;
  serviceProfileId: string;
  branchProfileId: string;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export interface SchedulerServiceResourceRequirementWriteDto {
  serviceProfileId: string;
  resourceId: string;
  requiredUnits: number;
  exclusive: boolean;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export interface SchedulerAvailabilityRulesWriteDto {
  branchProfileId: string;
  ownerType: SchedulerAvailabilityOwnerType;
  ownerId: string;
  effectiveFrom?: string;
  rules: Array<{
    kind: "WORKING" | "BREAK";
    weekday: SchedulerWeekday;
    startMinute: number;
    endMinute: number;
  }>;
}

export interface SchedulerAvailabilityExceptionsWriteDto {
  branchProfileId: string;
  ownerType: SchedulerAvailabilityOwnerType;
  ownerId: string;
  effectiveFrom?: string;
  exceptions: Array<{
    kind: "AVAILABLE" | "UNAVAILABLE";
    date: string;
    startMinute?: number | null;
    endMinute?: number | null;
    reason?: string | null;
  }>;
}

export const SCHEDULER_APPOINTMENT_STATUSES = [
  "PENDING",
  "RESERVED",
  "CONFIRMED",
  "ARRIVED",
  "WAITING",
  "ATTENDED",
  "NO_SHOW",
  "CANCELED",
] as const;
export type SchedulerAppointmentStatus =
  (typeof SCHEDULER_APPOINTMENT_STATUSES)[number];

export type SchedulerAppointmentOrigin =
  | "SCHEDULER"
  | "CUSTOMER_PORTAL"
  | "POS"
  | "INTERNAL_API"
  | "IMPORT";

export type SchedulerAvailabilityConflictCode =
  | "BRANCH_CLOSED"
  | "PROFESSIONAL_UNAVAILABLE"
  | "RESOURCE_UNAVAILABLE"
  | "PROFESSIONAL_BUSY"
  | "RESOURCE_BUSY"
  | "SERVICE_CAPACITY_EXHAUSTED"
  | "SCHEDULE_BLOCKED"
  | "MEMBERSHIP_NOT_ELIGIBLE"
  | "VERSION_CONFLICT"
  | "SERVICE_NOT_AVAILABLE"
  | "CLASS_NOT_SCHEDULED"
  | "INVALID_STATUS_TRANSITION"
  | "LOCAL_TIME_GAP"
  | "INVALID_OVERRIDE_AUTHORIZATION"
  | "IDEMPOTENCY_CONFLICT"
  | "CONCURRENT_WRITE";

export interface SchedulerAppointmentServiceWriteDto {
  serviceProfileId: string;
  professionalProfileIds: string[];
  resourceIds?: string[];
  startsAt?: string;
  capacityUnits?: number;
  membershipId?: string | null;
}

export interface SchedulerAppointmentWorkspaceCapture {
  visit: Parameters<import("./scheduler-workspace").DesignProposalClient["saveAppointmentCabinVisit"]>[1];
  answers?: import("./scheduler-workspace").DesignAppointmentAnswer[];
  rememberSpecialist?: boolean;
  purchaseAuthorizationToken?: string;
}
export interface SchedulerAppointmentCreateDto {
  capture?: SchedulerAppointmentWorkspaceCapture;
  authorizationToken?: string;
  branchId: string;
  customerId: string;
  startsAt: string;
  status?: "PENDING" | "RESERVED" | "CONFIRMED";
  notes?: string | null;
  services: SchedulerAppointmentServiceWriteDto[];
  override?: {
    authorizationToken: string;
    reason: string;
  };
}

export interface SchedulerAppointmentUpdateDto extends SchedulerAppointmentCreateDto {
  expectedVersion: number;
}

export interface SchedulerAppointmentMoveDto {
  authorizationToken?: string;

  startsAt: string;
  expectedVersion: number;
  services?: SchedulerAppointmentServiceWriteDto[];
  override?: {
    authorizationToken: string;
    reason: string;
  };
}

export interface SchedulerAppointmentStatusWriteDto {
  authorizationToken?: string;
  capture?: SchedulerAppointmentWorkspaceCapture;

  status: SchedulerAppointmentStatus;
  expectedVersion: number;
  reason?: string | null;
}

export interface SchedulerAppointmentCancelDto {
  authorizationToken?: string;
  journal?: {comment: string; tentativeDate?: string};

  expectedVersion: number;
  reason: string;
}

export interface SchedulerAppointmentServiceDto {
  id: string;
  sequence: number;
  serviceProfileId: string;
  serviceName: string;
  serviceVersion: number;
  durationMinutes: number;
  preparationMinutes: number;
  cleanupMinutes: number;
  capacityUnits: number;
  startsAt: string;
  endsAt: string;
  occupiesFrom: string;
  occupiesUntil: string;
  professionals: Array<{
    professionalProfileId: string;
    name: string;
    role: "PRIMARY" | "SUPPORT";
  }>;
  resources: Array<{
    resourceId: string;
    name: string;
    units: number;
    exclusive: boolean;
  }>;
  membership: {
    membershipId: string;
    name: string;
    status: "RESERVED" | "CONSUMED" | "RELEASED";
  } | null;
}

export interface SchedulerAppointmentDto {
  id: string;
  branchId: string;
  branchProfileId: string;
  branchName: string;
  customerId: string;
  customerName: string;
  status: SchedulerAppointmentStatus;
  origin: SchedulerAppointmentOrigin;
  timezone: string;
  startsAt: string;
  endsAt: string;
  notes: string | null;
  cancellationReason: string | null;
  version: number;
  services: SchedulerAppointmentServiceDto[];
  stateHistory: Array<{
    fromStatus: SchedulerAppointmentStatus | null;
    toStatus: SchedulerAppointmentStatus;
    reason: string | null;
    version: number;
    actorUserId: string;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface SchedulerAppointmentPageDto {
  items: SchedulerAppointmentDto[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SchedulerAppointmentListRequest {
  branchId?: string;
  from: string;
  to: string;
  professionalProfileId?: string;
  customerId?: string;
  status?: SchedulerAppointmentStatus;
  page?: number;
  pageSize?: number;
}

export interface SchedulerAvailabilityRequestDto {
  branchId: string;
  serviceProfileId: string;
  date: string;
  professionalProfileId?: string;
  resourceId?: string;
}

export interface SchedulerAvailabilitySlotDto {
  startsAt: string;
  endsAt: string;
  professionalProfileId: string;
  professionalName: string;
  resourceIds: string[];
  remainingCapacity: number;
}

export interface SchedulerAvailabilityDto {
  branchId: string;
  serviceProfileId: string;
  date: string;
  timezone: string;
  intervalMinutes: 15;
  slots: SchedulerAvailabilitySlotDto[];
}

export interface SchedulerScheduleBlockWriteDto {
  authorizationToken?: string;

  branchId: string;
  professionalProfileId?: string | null;
  resourceId?: string | null;
  startsAt: string;
  endsAt: string;
  reason: string;
  expectedVersion?: number;
}

export interface SchedulerScheduleBlockDto {
  id: string;
  branchId: string;
  branchProfileId: string;
  professionalProfileId: string | null;
  resourceId: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  reason: string;
  status: "ACTIVE" | "CANCELED";
  version: number;
  createdAt: string;
  canceledAt: string | null;
}

export const SCHEDULER_COMMISSION_TARGET_TYPES = [
  "DEFAULT",
  "PROFESSIONAL",
  "CATALOG_ITEM",
] as const;
export type SchedulerCommissionTargetType =
  (typeof SCHEDULER_COMMISSION_TARGET_TYPES)[number];

export const SCHEDULER_COMMISSION_MODES = [
  "APPOINTMENT",
  "ATTENDED_APPOINTMENT",
  "SALES_PERCENTAGE",
  "BRANCH_SALES_TIER",
] as const;
export type SchedulerCommissionMode =
  (typeof SCHEDULER_COMMISSION_MODES)[number];

export const SCHEDULER_COMMISSION_PERIODS = [
  "DAY",
  "WEEK",
  "FORTNIGHT",
  "MONTH",
] as const;
export type SchedulerCommissionPeriod =
  (typeof SCHEDULER_COMMISSION_PERIODS)[number];

export const SCHEDULER_GIFT_CARD_STATUSES = [
  "DRAFT",
  "ACTIVE",
  "INACTIVE",
] as const;
export type SchedulerGiftCardStatus =
  (typeof SCHEDULER_GIFT_CARD_STATUSES)[number];
export type SchedulerGiftCardType = "SERVICE" | "AMOUNT";
export type SchedulerSettingScope = "COMMERCE" | "BRANCH" | "USER";

export const SCHEDULER_SETTING_SECTIONS = [
  "company",
  "website",
  "agenda",
  "payments",
  "reminders",
  "records",
  "emails",
  "integrations",
  "notifications",
  "clients",
  "surveys",
] as const;
export type SchedulerSettingSection =
  (typeof SCHEDULER_SETTING_SECTIONS)[number];

export interface SchedulerPackageProfileDto {
  id: string;
  posPackageId: string;
  commerceId: string;
  name: string;
  sku: string;
  price: string;
  posStatus: "DRAFT" | "PUBLISHED" | "INACTIVE";
  kind: "PACKAGE" | "MEMBERSHIP";
  acceptsOnline: boolean;
  simultaneous: boolean;
  sessions: number;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  branchProfileIds: string[];
  serviceLines: Array<{
    serviceProfileId: string;
    serviceName: string;
    quantity: number;
    priceOverride: string | null;
    sortOrder: number;
  }>;
}

export interface SchedulerPackageProfileWriteDto {
  commerceId: string;
  name: string;
  sku: string;
  price: string;
  kind: "PACKAGE" | "MEMBERSHIP";
  acceptsOnline: boolean;
  simultaneous: boolean;
  sessions: number;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  expectedVersion?: number;
  branchProfileIds: string[];
  serviceLines: Array<{
    serviceProfileId: string;
    quantity: number;
    priceOverride?: string | null;
    sortOrder: number;
  }>;
}

export type SchedulerPackageProfileCreateDto = Omit<
  SchedulerPackageProfileWriteDto,
  "sku" | "expectedVersion"
>;

export interface SchedulerAddonProfileDto {
  id: string;
  catalogItemId: string;
  commerceId: string;
  name: string;
  sku: string;
  listPrice: string;
  durationMinutes: number;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  serviceProfileIds: string[];
}

export interface SchedulerAddonProfileWriteDto {
  commerceId: string;
  durationMinutes: number;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  expectedVersion?: number;
  serviceProfileIds: string[];
}

export interface SchedulerClassScheduleDto {
  id: string;
  serviceProfileId: string;
  branchProfileId: string;
  professionalProfileId: string;
  weekday: SchedulerWeekday;
  startMinute: number;
  endMinute: number;
  capacity: number;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerClassSchedulesWriteDto {
  effectiveFrom?: string;
  schedules: Array<{
    branchProfileId: string;
    professionalProfileId: string;
    weekday: SchedulerWeekday;
    startMinute: number;
    endMinute: number;
    capacity: number;
  }>;
}

export interface SchedulerCommissionRuleWriteDto {
  mode: SchedulerCommissionMode;
  amount?: string | null;
  percentage?: string | null;
  tiers?: Array<{
    fromAmount: string;
    toAmount: string | null;
    percentage: string;
  }>;
}

export interface SchedulerCommissionPolicyWriteDto {
  commerceId: string;
  targetType: SchedulerCommissionTargetType;
  targetId?: string | null;
  period: SchedulerCommissionPeriod;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  expectedVersion?: number;
  rules: SchedulerCommissionRuleWriteDto[];
}

export interface SchedulerCommissionPolicyDto {
  id: string;
  commerceId: string;
  targetType: SchedulerCommissionTargetType;
  targetId: string | null;
  targetName: string;
  active: boolean;
  currentVersion: number;
  period: SchedulerCommissionPeriod;
  effectiveFrom: string;
  effectiveTo: string | null;
  payrollAuthority: "PAYROLL";
  rules: Array<{
    mode: SchedulerCommissionMode;
    amount: string | null;
    percentage: string | null;
    tiers: Array<{
      fromAmount: string;
      toAmount: string | null;
      percentage: string;
    }>;
  }>;
}

export interface SchedulerGiftCardTemplateWriteDto {
  commerceId: string;
  name: string;
  type: SchedulerGiftCardType;
  amount?: string | null;
  salePrice: string;
  validityDays: number;
  description?: string | null;
  designKey: string;
  status: SchedulerGiftCardStatus;
  serviceProfileIds: string[];
  expectedVersion?: number;
}

export interface SchedulerGiftCardTemplateDto extends Omit<
  SchedulerGiftCardTemplateWriteDto,
  "expectedVersion"
> {
  id: string;
  amount: string | null;
  description: string | null;
  version: number;
}

export interface SchedulerStatusColorDto {
  status: SchedulerAppointmentStatus;
  color: string;
  version: number;
}

export interface SchedulerStatusColorsWriteDto {
  authorizationToken: string;
  expectedVersions: Partial<Record<SchedulerAppointmentStatus, number>>;
  colors: Array<{ status: SchedulerAppointmentStatus; color: string }>;
}

export interface SchedulerSettingWriteDto {
  scope: SchedulerSettingScope;
  commerceId: string;
  branchProfileId?: string | null;
  document: Record<string, unknown>;
  expectedVersion?: number;
}

export interface SchedulerResolvedSettingDto {
  section: SchedulerSettingSection;
  precedence: readonly ["COMMERCE", "BRANCH", "USER"];
  document: Record<string, unknown>;
  layers: Array<{
    scope: SchedulerSettingScope;
    scopeReferenceId: string;
    version: number;
    document: Record<string, unknown>;
  }>;
}

export interface SchedulerPosReferencesDto {
  source: "POS";
  readOnly: true;
  paymentMethods: Array<{
    id: string;
    name: string;
    type: "EFECTIVO" | "TARJETA" | "TRANSFERENCIA" | "OTRO";
    requiresReference: boolean;
    referenceLabel: string | null;
    minAmount: string | null;
    maxAmount: string | null;
  }>;
  ticketConfigurations: Array<{
    id: string;
    branchId: string | null;
    companyName: string;
    policies: string | null;
    footerMessage: string | null;
    showVatBreakdown: boolean;
  }>;
  policies: Array<{
    id: string;
    name: string;
    description: string | null;
    requiresCustomer: boolean;
    requiresAuthorization: boolean;
  }>;
  packages: Array<{
    id: string;
    name: string;
    sku: string;
    price: string;
    status: "DRAFT" | "PUBLISHED" | "INACTIVE";
  }>;
}

export interface SchedulerAdministrationCatalogDto {
  packages: SchedulerPackageProfileDto[];
  addons: SchedulerAddonProfileDto[];
  classSchedules: SchedulerClassScheduleDto[];
  commissionPolicies: SchedulerCommissionPolicyDto[];
  giftCards: SchedulerGiftCardTemplateDto[];
  statusColors: Array<{
    commerceId: string;
    colors: SchedulerStatusColorDto[];
  }>;
}

export const SCHEDULER_CUSTOMER_CONTACT_PREFERENCES = [
  "PHONE",
  "WHATSAPP",
  "EMAIL",
  "NONE",
] as const;
export type SchedulerCustomerContactPreference =
  (typeof SCHEDULER_CUSTOMER_CONTACT_PREFERENCES)[number];

export const SCHEDULER_CUSTOMER_FIELD_TYPES = [
  "TEXT",
  "NUMBER",
  "BOOLEAN",
  "DATE",
  "SELECT",
] as const;
export type SchedulerCustomerFieldType =
  (typeof SCHEDULER_CUSTOMER_FIELD_TYPES)[number];

export interface SchedulerCustomerSourceDto {
  id: string;
  name: string;
  active: boolean;
  companyOwnedByDefault: boolean;
}

export interface SchedulerCustomerPortfolioDto {
  id: string;
  branchId: string | null;
  branchName: string | null;
  employeeId: string | null;
  ownerName: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerCustomerSummaryDto {
  id: string;
  displayName: string;
  preferredName: string | null;
  phone: string | null;
  email: string | null;
  source: SchedulerCustomerSourceDto | null;
  active: boolean;
  version: number;
  aliases: string[];
  currentPortfolios: SchedulerCustomerPortfolioDto[];
}

export interface SchedulerCustomerFieldDefinitionDto {
  id: string;
  commerceId: string;
  key: string;
  label: string;
  type: SchedulerCustomerFieldType;
  options: string[] | null;
  required: boolean;
  active: boolean;
  version: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface SchedulerCustomerFieldValueDto {
  definitionId: string;
  definitionVersion: number;
  key: string;
  label: string;
  type: SchedulerCustomerFieldType;
  value: unknown;
}

export interface SchedulerCustomerDetailDto extends SchedulerCustomerSummaryDto {
  notes: string | null;
  profile: {
    preferredLocale: string;
    contactPreference: SchedulerCustomerContactPreference;
    notes: string | null;
    version: number;
  } | null;
  emails: Array<{
    email: string;
    isPrimary: boolean;
    verifiedAt: string | null;
  }>;
  customFields: SchedulerCustomerFieldValueDto[];
  mergeHistory: Array<{
    id: string;
    sourceCustomerId: string;
    targetCustomerId: string;
    reason: string;
    createdAt: string;
  }>;
}

export interface SchedulerCustomerSearchRequest {
  query: string;
  page?: number;
  pageSize?: number;
  branchId?: string;
  sourceId?: string;
}

export interface SchedulerCustomerFieldDefinitionRequest {
  branchId?: string;
}

export interface SchedulerCustomerPageDto {
  items: SchedulerCustomerSummaryDto[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SchedulerCustomerWriteDto {
  displayName: string;
  phone?: string | null;
  email?: string | null;
  sourceId?: string | null;
  branchId: string;
  notes?: string | null;
  active?: boolean;
  expectedVersion?: number;
  profile?: {
    preferredName?: string | null;
    preferredLocale?: string;
    contactPreference?: SchedulerCustomerContactPreference;
    notes?: string | null;
  };
  aliases?: string[];
  alternateEmails?: string[];
  customFields?: Array<{ definitionId: string; value: unknown }>;
}

export interface SchedulerCustomerMergeRequestDto {
  sourceCustomerId: string;
  targetCustomerId: string;
  expectedSourceVersion: number;
  expectedTargetVersion: number;
  reason: string;
  authorizationToken: string;
}

export interface SchedulerCustomerMergeResultDto {
  mergeEventId: string;
  sourceCustomerId: string;
  targetCustomerId: string;
  targetVersion: number;
  reassignedRelations: Record<string, number>;
}

export interface SchedulerCustomerVisitHistoryDto {
  items: Array<{
    id: string;
    origin: "SCHEDULER_APPOINTMENT" | "POS_APPOINTMENT";
    branchId: string;
    branchName: string;
    serviceName: string;
    status: string;
    scheduledAt: string | null;
    createdAt: string;
  }>;
  page: number;
  pageSize: number;
  total: number;
  legacyRegistroCitaLinked: false;
}

export interface SchedulerCustomerFinancialHistoryDto {
  items: Array<{
    ticketId: string;
    folio: string;
    branchId: string;
    branchName: string;
    businessDate: string;
    status: string;
    settlementStatus: string;
    total: string;
    amountPaid: string;
    pendingAmount: string;
    payments: Array<{
      operationId: string;
      operationKind: string;
      operationFolio: string;
      method: string;
      amount: string;
      createdAt: string;
    }>;
  }>;
  page: number;
  pageSize: number;
  total: number;
  authority: "POS_READ_ONLY";
}

export interface SchedulerCustomerFieldDefinitionWriteDto {
  commerceId: string;
  key: string;
  label: string;
  type: SchedulerCustomerFieldType;
  options?: string[] | null;
  required?: boolean;
  active?: boolean;
  expectedVersion?: number;
}

export const SCHEDULER_MESSAGE_CHANNELS = [
  "WHATSAPP",
  "EMAIL",
  "SMS",
  "IN_APP",
] as const;
export type SchedulerMessageChannel =
  (typeof SCHEDULER_MESSAGE_CHANNELS)[number];

export const SCHEDULER_NOTIFICATION_EVENTS = [
  "APPOINTMENT_CREATED",
  "APPOINTMENT_UPDATED",
  "APPOINTMENT_CANCELED",
  "APPOINTMENT_ARRIVAL",
  "PAYMENT_RECEIVED",
] as const;
export type SchedulerNotificationEvent =
  (typeof SCHEDULER_NOTIFICATION_EVENTS)[number];

export const SCHEDULER_NOTIFICATION_ACTIONS = [
  "CONFIRM",
  "CANCEL",
  "RESCHEDULE",
] as const;
export type SchedulerNotificationAction =
  (typeof SCHEDULER_NOTIFICATION_ACTIONS)[number];

export interface SchedulerNotificationRuleDto {
  id: string;
  commerceId: string;
  name: string;
  event: SchedulerNotificationEvent;
  scope: "COMPANY" | "BRANCH" | "PROFESSIONAL";
  branchId: string | null;
  professionalId: string | null;
  templateId: string;
  channels: SchedulerMessageChannel[];
  timingMinutes: number;
  allowedActions: SchedulerNotificationAction[];
  active: boolean;
  version: number;
  updatedAt: string;
}

export interface SchedulerNotificationRuleWriteDto {
  commerceId: string;
  name: string;
  event: SchedulerNotificationEvent;
  scope: SchedulerNotificationRuleDto["scope"];
  branchId?: string | null;
  professionalId?: string | null;
  templateId: string;
  channels: SchedulerMessageChannel[];
  timingMinutes: number;
  allowedActions: SchedulerNotificationAction[];
  active?: boolean;
  expectedVersion?: number;
}

export interface SchedulerNotificationSummaryDto {
  monthlyLimit: number;
  monthlyUsed: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  appointmentsConfirmed: number;
  confirmationsAttributedToNotifications: number;
}

export interface SchedulerCustomerPortalAccessChallengeDto {
  challengeId: string;
  destinationHint: string;
  expiresAt: string;
}

export interface SchedulerCustomerPortalSessionDto {
  portalToken: string;
  expiresAt: string;
}

export interface SchedulerCustomerPortalPolicyDto {
  minimumBookingLeadMinutes: number;
  bookingHorizonDays: number;
  cancellationWindowHours: number;
  rescheduleWindowHours: number;
  maximumReschedules: number;
}

export interface SchedulerCustomerPortalAppointmentDto {
  id: string;
  branchId: string;
  branchName: string;
  serviceProfileId: string;
  serviceName: string;
  professionalName: string | null;
  startsAt: string;
  endsAt: string;
  status: SchedulerAppointmentStatus;
  originalPrice: number;
  finalPrice: number;
  smartPricingApplied: boolean;
  rescheduleCount: number;
  canConfirm: boolean;
  canCancel: boolean;
  canReschedule: boolean;
}

export interface SchedulerCustomerPortalMembershipDto {
  id: string;
  name: string;
  usedSessions: number;
  totalSessions: number;
  expiresAt: string | null;
  status: "ACTIVE" | "EXHAUSTED" | "EXPIRED";
}

export interface SchedulerCustomerPortalBalanceDto {
  id: string;
  description: string;
  saleAmount: number;
  receivedAmount: number;
  balanceAmount: number;
  status: "OPEN" | "PAID";
}

export interface SchedulerCustomerPortalDocumentDto {
  id: string;
  name: string;
  kind: "CONSENT" | "RECOMMENDATION" | "RECEIPT";
  version: number;
  status: "PENDING_SIGNATURE" | "SIGNED" | "AVAILABLE";
  signedAt: string | null;
  signerDisplayName: string | null;
  updatedAt: string;
}

export interface SchedulerCustomerPortalServiceDto {
  id: string;
  name: string;
  durationMinutes: number;
  price: number;
}

export interface SchedulerCustomerPortalBranchDto {
  id: string;
  name: string;
  address: string;
}

export interface SchedulerCustomerPortalOverviewDto {
  customer: {
    id: string;
    displayName: string;
    contactHint: string;
  };
  policy: SchedulerCustomerPortalPolicyDto;
  upcomingAppointments: SchedulerCustomerPortalAppointmentDto[];
  appointmentHistory: SchedulerCustomerPortalAppointmentDto[];
  memberships: SchedulerCustomerPortalMembershipDto[];
  balances: SchedulerCustomerPortalBalanceDto[];
  documents: SchedulerCustomerPortalDocumentDto[];
  services: SchedulerCustomerPortalServiceDto[];
  branches: SchedulerCustomerPortalBranchDto[];
}

export interface SchedulerCustomerPortalAvailabilitySlotDto {
  startsAt: string;
  endsAt: string;
  professionalProfileId: string;
  professionalName: string;
  originalPrice: number;
  finalPrice: number;
  smartPricingApplied: boolean;
}

export const SCHEDULER_CONTACT_CHANNEL_STATUSES = [
  "UNVERIFIED",
  "OPTED_IN",
  "OPTED_OUT",
] as const;
export type SchedulerContactChannelStatus =
  (typeof SCHEDULER_CONTACT_CHANNEL_STATUSES)[number];

export interface SchedulerMessageTemplateDto {
  id: string;
  commerceId: string;
  name: string;
  channel: SchedulerMessageChannel;
  active: boolean;
  currentVersion: number;
  subject: string | null;
  body: string;
  variables: string[];
  updatedAt: string;
}

export interface SchedulerMessageTemplateWriteDto {
  commerceId: string;
  name: string;
  channel: SchedulerMessageChannel;
  active?: boolean;
  subject?: string | null;
  body: string;
  variables: string[];
  expectedVersion?: number;
}

export interface SchedulerContactChannelDto {
  customerId: string;
  channel: SchedulerMessageChannel;
  status: SchedulerContactChannelStatus;
  available: boolean;
  verifiedAt: string | null;
  consentedAt: string | null;
  optedOutAt: string | null;
  source: string | null;
  version: number;
}

export interface SchedulerMessageOutboxDto {
  id: string;
  idempotencyKey: string;
  appointmentId: string | null;
  customerId: string;
  branchId: string;
  templateVersionId: string;
  channel: SchedulerMessageChannel;
  status:
    | "PENDING"
    | "PROCESSING"
    | "RETRY"
    | "SENT"
    | "DELIVERED"
    | "READ"
    | "FAILED"
    | "CANCELED";
  scheduledAt: string;
  attempts: number;
  lastErrorCode: string | null;
  createdAt: string;
  event?: SchedulerNotificationEvent | null;
  customerName?: string | null;
  branchName?: string | null;
  templateName?: string | null;
  appointmentStartsAt?: string | null;
  sentAt?: string | null;
  deliveredAt?: string | null;
  readAt?: string | null;
  responseAction?: SchedulerNotificationAction | null;
  responseAt?: string | null;
}

export interface SchedulerDocumentDto {
  id: string;
  customerId?: string;
  branchId?: string;
  name?: string;
  kind?: "CONSENT_SUPPORT" | "MEDICAL_SUPPORT" | "OTHER";
  version?: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

export interface SchedulerConsentTemplateDto {
  id: string;
  commerceId: string;
  name: string;
  active: boolean;
  currentVersion: number;
  document: (SchedulerDocumentDto & { version: number }) | null;
}

export interface SchedulerConsentRecordDto {
  id: string;
  status: "PENDING" | "SIGNED" | "DECLINED" | "REVOKED";
  templateName?: string;
  templateVersion?: number;
  appointmentId?: string | null;
  signedAt?: string | null;
  declinedAt?: string | null;
  revokedAt?: string | null;
  hasSignedDocument?: boolean;
  createdAt?: string;
}

export interface SchedulerMedicalRecordDto {
  customerId: string;
  commerceId: string;
  fields: Record<string, unknown>;
  version: number;
  updatedAt: string;
}

export type SchedulerAestheticFieldType =
  | "TEXT"
  | "NUMBER"
  | "BOOLEAN"
  | "SELECT";

export interface SchedulerAestheticFieldDefinitionDto {
  key: string;
  label: string;
  type: SchedulerAestheticFieldType;
  required: boolean;
  options: string[];
}

export interface SchedulerAestheticCategoryDefinitionDto {
  id: string;
  name: string;
  fields: SchedulerAestheticFieldDefinitionDto[];
}

export interface SchedulerAestheticRecordTemplateDto {
  id: string;
  commerceId: string;
  serviceProfileId: string;
  serviceName: string;
  name: string;
  version: number;
  active: boolean;
  categories: SchedulerAestheticCategoryDefinitionDto[];
}

export interface SchedulerAestheticVisitPhotoDto {
  id: string;
  kind: "BEFORE" | "AFTER" | "DETAIL";
  area: string;
  fileName: string;
  mimeType: "image/jpeg" | "image/png";
  sizeBytes: number;
  capturedAt: string;
}

export interface SchedulerAestheticVisitCategoryDto {
  id: string;
  name: string;
  fields: Array<
    SchedulerAestheticFieldDefinitionDto & {
      value: string | number | boolean | null;
    }
  >;
}

export interface SchedulerAestheticVisitRecordDto {
  id: string;
  customerId: string;
  appointmentId: string;
  appointmentAt: string;
  branchId: string;
  branchName: string;
  serviceProfileId: string;
  serviceName: string;
  specialistProfileId: string;
  specialistName: string;
  templateId: string;
  templateName: string;
  templateVersion: number;
  categories: SchedulerAestheticVisitCategoryDto[];
  products: string[];
  techniques: string[];
  recommendations: string;
  photos: SchedulerAestheticVisitPhotoDto[];
  status: "DRAFT" | "SIGNED";
  signedAt: string | null;
  signedBy: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SchedulerAestheticEligibleAppointmentDto {
  id: string;
  startsAt: string;
  branchId: string;
  branchName: string;
  serviceProfileId: string;
  serviceName: string;
  specialistProfileId: string;
  specialistName: string;
  templateId: string | null;
}

export interface SchedulerAestheticWorkspaceDto {
  templates: SchedulerAestheticRecordTemplateDto[];
  eligibleAppointments: SchedulerAestheticEligibleAppointmentDto[];
  records: SchedulerAestheticVisitRecordDto[];
}

export interface SchedulerAestheticVisitRecordWriteDto {
  appointmentId: string;
  templateId: string;
  fieldValues: Record<string, string | number | boolean | null>;
  products: string[];
  techniques: string[];
  recommendations: string;
  photos: Array<Pick<SchedulerAestheticVisitPhotoDto,"kind" | "area" | "fileName" | "mimeType" | "sizeBytes"> & { id?: string }>;
  expectedVersion?: number;
  authorizationToken: string;
}

export interface SchedulerSurveyQuestionWriteDto {
  type: "RATING" | "COMMENT";
  prompt: string;
  required: boolean;
}

export interface SchedulerSurveyDto {
  id: string;
  commerceId: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "INACTIVE";
  currentVersion: number;
  title: string;
  introduction: string | null;
  questions: Array<
    SchedulerSurveyQuestionWriteDto & { id: string; sortOrder: number }
  >;
  serviceProfileIds: string[];
}

export interface SchedulerSurveyWriteDto {
  commerceId: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "INACTIVE";
  title: string;
  introduction?: string | null;
  questions: SchedulerSurveyQuestionWriteDto[];
  serviceProfileIds: string[];
  expectedVersion?: number;
}

export interface SchedulerSurveyPublicDto {
  title: string;
  introduction: string | null;
  expiresAt: string;
  questions: Array<{
    id: string;
    type: "RATING" | "COMMENT";
    prompt: string;
    required: boolean;
  }>;
}

export const SCHEDULER_REPORT_KEYS = [
  "APPOINTMENTS",
  "OCCUPANCY",
  "CANCELLATIONS",
  "NO_SHOW",
  "CUSTOMERS",
  "SERVICES",
  "PROFESSIONALS",
  "COMMISSIONS",
  "SURVEYS",
  "COMMUNICATIONS",
  "SALES",
  "PAYMENTS",
] as const;

export type SchedulerReportKey = (typeof SCHEDULER_REPORT_KEYS)[number];
export type SchedulerReportSource = "CANONICAL" | "LEGACY";
export type SchedulerReportCell = string | number | boolean | null;

export interface SchedulerReportRequest {
  dateFrom: string;
  dateTo: string;
  branchIds?: string[];
  professionalProfileId?: string;
  serviceProfileId?: string;
  status?: SchedulerAppointmentStatus;
  channel?: SchedulerMessageChannel;
  source?: SchedulerReportSource;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface SchedulerReportDatasetDto {
  key: SchedulerReportKey;
  dateFrom: string;
  dateTo: string;
  interval: "[dateFrom, dateTo + 1 day)";
  source: SchedulerReportSource;
  sourceAuthority: "SCHEDULER" | "ENVELOPE_LEGACY" | "POS";
  sourceAuthorities: Array<"SCHEDULER" | "ENVELOPE_LEGACY" | "POS">;
  generatedAt: string;
  branchIds: string[];
  timeZones: Record<string, string>;
  filters: {
    professionalProfileId: string | null;
    serviceProfileId: string | null;
    status: SchedulerAppointmentStatus | null;
    channel: SchedulerMessageChannel | null;
    searchApplied: boolean;
  };
  summary: Record<string, SchedulerReportCell>;
  columns: string[];
  rows: Array<Record<string, SchedulerReportCell>>;
  page: number;
  pageSize: number;
  total: number;
  notes: string[];
}
