import { getSchedulerAccessToken } from "@cosmetics/api-client";
import type {
  DesignAppointmentAnswer,
  DesignAppointmentCabinVisit,
  DesignAppointmentContext,
  DesignAppointmentJournalEntry,
  DesignAppointmentJournalReport,
  DesignAuthorizationPolicy,
  DesignBranchCommercialModel,
  DesignCabinSalesReport,
  DesignCommissionReport,
  DesignCommissionCut,
  DesignCommissionScheme,
  DesignCommissionSchemeInput,
  DesignSalesProjectionReport,
  DesignSmartPricingRecommendation,
  DesignSmartPricingStrategy,
  DesignSmartPricingStrategyInput,
  DesignCustomerAdvancedPage,
  DesignCustomerDuplicateCandidate,
  DesignCustomerRecoveryCase,
  DesignCustomerRecoverySettings,
  DesignCustomerRecoveryTeam,
  DesignCustomerRecoveryPurchaseReport,
  DesignCustomerLayawaySummary,
  DesignCustomerSpecialistPreference,
  DesignMovementRecord,
  DesignOperationAgent,
  DesignOperationGrant,
  DesignProposalClient,
  DesignStatusCatalog,
  DesignStatusDefinition,
} from "@cosmetics/types";

export function createSchedulerWorkspaceClient(
  apiUrl: string,
  design = false,
): DesignProposalClient {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const token = getSchedulerAccessToken();
    const headers = new Headers({ "content-type": "application/json" });
    if (token) headers.set("authorization", "Bearer " + token);
    new Headers(init?.headers).forEach((value, key) =>
      headers.set(
        design ? key.replace("x-scheduler-", "x-design-") : key,
        value,
      ),
    );
    const response = await fetch(`${apiUrl}${path}`, {
      ...init,
      headers,
    });
    const payload = (await response.json()) as {
      success: boolean;
      data?: T;
      message?: string;
    };
    if (!response.ok || !payload.success) {
      throw new Error(
        payload.message ??
          (design
            ? "No fue posible completar la propuesta."
            : "No fue posible guardar o consultar los datos de Agenda."),
      );
    }
    return payload.data as T;
  }

  return {
    available: true,
    listBranchCommercialModels: () =>
      request<DesignBranchCommercialModel[]>("/branch-commercial-models"),
    saveBranchCommercialModel: (input) =>
      request<DesignBranchCommercialModel>("/branch-commercial-models", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    listAuthorizationAgents: () =>
      request<DesignOperationAgent[]>("/authorization-agents"),
    saveAuthorizationAgent: (input) =>
      request<DesignOperationAgent>(
        `/authorization-agents${input.id ? `/${input.id}` : ""}`,
        { method: input.id ? "PUT" : "POST", body: JSON.stringify(input) },
      ),
    authorizationPolicy: () =>
      request<DesignAuthorizationPolicy>("/authorization-policy"),
    saveAuthorizationPolicy: (input) =>
      request<DesignAuthorizationPolicy>("/authorization-policy", {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    authorizeOperation: (input) =>
      request<DesignOperationGrant>("/operation-authorizations", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    commitOperation: (input) =>
      request<DesignMovementRecord>("/operation-authorizations/commit", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    listMovements: () => request<DesignMovementRecord[]>("/movements"),
    statusDefinitions: (commerceId) =>
      request<DesignStatusCatalog>(
        `/status-definitions?commerceId=${encodeURIComponent(commerceId)}`,
      ),
    saveStatusDefinition: (input) =>
      request<DesignStatusDefinition>(
        `/status-definitions${input.id ? `/${input.id}` : ""}`,
        {
          method: input.id ? "PUT" : "POST",
          body: JSON.stringify(input),
        },
      ),
    searchCustomersAdvanced: (input) =>
      request<DesignCustomerAdvancedPage>("/customers/advanced-search", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    customerDuplicateCandidates: (input) =>
      request<DesignCustomerDuplicateCandidate[]>("/customers/duplicates", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    customerRecoveryCases: (input) =>
      request<DesignCustomerRecoveryCase[]>("/customers/recovery", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    customerRecoveryTeams: (input) =>
      request<DesignCustomerRecoveryTeam[]>("/customers/recovery-teams", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    saveCustomerRecoveryAssignment: (recoveryCaseId, input) =>
      request<DesignCustomerRecoveryCase>(
        `/customers/recovery/${recoveryCaseId}/assignment`,
        { method: "PUT", body: JSON.stringify(input) },
      ),
    customerRecoveryPurchaseReport: (input) =>
      request<DesignCustomerRecoveryPurchaseReport>(
        "/customers/recovery-purchases",
        { method: "POST", body: JSON.stringify(input) },
      ),
    customerRecoverySettings: (branchId) =>
      request<DesignCustomerRecoverySettings>(
        `/customers/recovery-settings?branchId=${encodeURIComponent(branchId)}`,
      ),
    saveCustomerRecoverySettings: (input) =>
      request<DesignCustomerRecoverySettings>("/customers/recovery-settings", {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    updateCustomerRecoveryStatus: (recoveryCaseId, input) =>
      request<DesignCustomerRecoveryCase>(
        `/customers/recovery/${recoveryCaseId}`,
        { method: "PUT", body: JSON.stringify(input) },
      ),
    appointmentAnswers: (appointmentId) =>
      request<DesignAppointmentAnswer[]>(
        `/appointments/${appointmentId}/answers`,
      ),
    saveAppointmentAnswers: (appointmentId, answers) =>
      request<DesignAppointmentAnswer[]>(
        `/appointments/${appointmentId}/answers`,
        { method: "PUT", body: JSON.stringify({ answers }) },
      ),
    appointmentCabinVisit: (appointmentId) =>
      request<DesignAppointmentCabinVisit | null>(
        `/appointments/${appointmentId}/cabin-visit`,
      ),
    appointmentContexts: (appointmentIds) =>
      request<Record<string, DesignAppointmentContext>>(
        "/appointments/contexts",
        { method: "POST", body: JSON.stringify({ appointmentIds }) },
      ),
    customerOpenLayaways: (customerId, currentAppointmentId) =>
      request<DesignCustomerLayawaySummary[]>(
        `/customers/${customerId}/layaways?currentAppointmentId=${encodeURIComponent(currentAppointmentId)}`,
      ),
    applyLayawayPayment: (customerId, sourceAppointmentId, input) =>
      request<DesignCustomerLayawaySummary>(
        `/customers/${customerId}/layaways/${sourceAppointmentId}/payments`,
        { method: "POST", body: JSON.stringify(input) },
      ),
    saveAppointmentCabinVisit: (
      appointmentId,
      input,
      purchaseAuthorizationToken,
      attendanceAuthorizationToken,
    ) =>
      request<DesignAppointmentCabinVisit>(
        `/appointments/${appointmentId}/cabin-visit`,
        {
          method: "PUT",
          body: JSON.stringify(input),
          ...(purchaseAuthorizationToken || attendanceAuthorizationToken
            ? {
                headers: {
                  ...(purchaseAuthorizationToken
                    ? {
                        "x-scheduler-operation-authorization":
                          purchaseAuthorizationToken,
                      }
                    : {}),
                  ...(attendanceAuthorizationToken
                    ? {
                        "x-scheduler-attendance-authorization":
                          attendanceAuthorizationToken,
                      }
                    : {}),
                },
              }
            : {}),
        },
      ),
    appointmentJournal: (appointmentId) =>
      request<DesignAppointmentJournalEntry[]>(
        `/appointments/${appointmentId}/journal`,
      ),
    addAppointmentJournalEntry: (appointmentId, input) =>
      request<DesignAppointmentJournalEntry>(
        `/appointments/${appointmentId}/journal`,
        { method: "POST", body: JSON.stringify(input) },
      ),
    appointmentJournalReport: (input) =>
      request<DesignAppointmentJournalReport>("/reports/appointment-journal", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    recordAppointmentFollowUp: (id) =>
      request<{ contactedAt: string }>("/appointment-follow-up", {
        method: "POST",
        body: JSON.stringify({ id }),
      }),
    customerSpecialistPreference: (customerId) =>
      request<DesignCustomerSpecialistPreference | null>(
        `/customers/${customerId}/specialist-preference`,
      ),
    saveCustomerSpecialistPreference: (customerId, specialistProfileId) =>
      request<DesignCustomerSpecialistPreference | null>(
        `/customers/${customerId}/specialist-preference`,
        {
          method: "PUT",
          body: JSON.stringify({ specialistProfileId }),
        },
      ),
    cabinSalesReport: (input) =>
      request<DesignCabinSalesReport>("/reports/cabin-sales", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    salesProjectionReport: (input) =>
      request<DesignSalesProjectionReport>("/reports/sales-projections", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    commissionSchemes: () =>
      request<DesignCommissionScheme[]>("/commission-schemes"),
    saveCommissionScheme: (input: DesignCommissionSchemeInput) =>
      request<DesignCommissionScheme>(
        `/commission-schemes${input.id ? `/${input.id}` : ""}`,
        { method: input.id ? "PUT" : "POST", body: JSON.stringify(input) },
      ),
    commissionReport: (input) =>
      request<DesignCommissionReport>("/reports/commissions", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    commissionCuts: () => request<DesignCommissionCut[]>("/commission-cuts"),
    createCommissionCut: (input) =>
      request<DesignCommissionCut>("/commission-cuts", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    smartPricingStrategies: () =>
      request<DesignSmartPricingStrategy[]>("/smart-pricing-strategies"),
    smartPricingRecommendations: () =>
      request<DesignSmartPricingRecommendation[]>(
        "/smart-pricing-recommendations",
      ),
    saveSmartPricingStrategy: (input: DesignSmartPricingStrategyInput) =>
      request<DesignSmartPricingStrategy>(
        `/smart-pricing-strategies${input.id ? `/${input.id}` : ""}`,
        { method: input.id ? "PUT" : "POST", body: JSON.stringify(input) },
      ),
  };
}
