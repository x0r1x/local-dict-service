import { useQuery } from "@tanstack/react-query";
import { fetchDictionary } from "@/entities/dictionary/api";
import { queryKeys } from "@/shared/api/queryKeys";

export function useDictionaryQuery(name: string) {
  return useQuery({
    queryKey: queryKeys.dictionary(name),
    queryFn: () => fetchDictionary(name),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}
