import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/shared/api/queryKeys";

export async function invalidateDictionaryQueries(
  queryClient: QueryClient,
  name: string,
) {
  await queryClient.invalidateQueries({ queryKey: queryKeys.dictionary(name) });
  await queryClient.invalidateQueries({ queryKey: ["records", name] });
}
