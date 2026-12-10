import type { DesignDemoAccountOption } from "@cosmetics/types";
import { createSchedulerWorkspaceClient } from "./scheduler-workspace-client";

export const schedulerDesignDemoAccounts: readonly DesignDemoAccountOption[] = [];
const apiUrl = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";
export const schedulerDesignProposals = createSchedulerWorkspaceClient(apiUrl + "/api/scheduler/workspace");
