import type { DesignDemoAccountOption } from "./contracts";
import { designDemoAccounts } from "./store";
import { createSchedulerWorkspaceClient } from "../src/lib/scheduler-workspace-client";

export const schedulerDesignDemoAccounts: readonly DesignDemoAccountOption[] =
  designDemoAccounts.map(account => ({
    id: account.id, email: account.email, name: account.name,
    access: account.accessLabel, code: account.authorizationCode,
  }));

export const schedulerDesignProposals = createSchedulerWorkspaceClient(
  "https://scheduler-design.invalid/api/scheduler/design-proposals", true,
);
