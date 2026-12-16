import { WORKBENCH_NAMESPACE, type Entity } from "@classmemo/shared";
import { digest, utf8 } from "../sync/wire";

// Mobile uses native crypto instead of browser crypto.subtle. This matches
// workstationId("extension", "settings", "ai") in the desktop workbench.
const key = { namespace: WORKBENCH_NAMESPACE, collection: "settings", key: "ai" };
export const aiSettingsId = "ws_" + digest(utf8(JSON.stringify([key.namespace, "extension", key.collection, key.key])));

export function nameProtection(row: Entity | null): boolean {
  return !row || !!row.deletedAt || row.kind !== "workstation" ||
    row.data.namespace !== key.namespace || row.data.collection !== key.collection ||
    row.data.key !== key.key || (row.data.value as {mask?: unknown} | null)?.mask !== false;
}

export function nameProtectionWrite(row: Entity | null, mask: boolean) {
  const expectedRevision = row?.revision ?? 0;
  const value = row?.data.value;
  const put = {
    method: "entity.put" as const,
    params: {
      kind: "workstation", id: aiSettingsId, expectedRevision: expectedRevision + (row?.deletedAt ? 1 : 0),
      data: { ...key, value: { ...(value && typeof value === "object" && !row?.deletedAt ? value : {}), mask } },
    },
  };
  return row?.deletedAt ? {method: "entity.batch" as const, params: {operations: [
    {method: "entity.restore", params: {id: row.id, expectedRevision}}, put,
  ]}} : put;
}
