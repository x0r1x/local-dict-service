import { api } from "@/shared/api/client";
import type { Snapshot } from "@/shared/api/types";

export async function fetchSnapshots(name: string): Promise<Snapshot[]> {
  return api.listSnapshots(name);
}
