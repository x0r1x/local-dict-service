import { getToken } from "@/shared/auth/session";

const NETWORK_MESSAGE = "Сервис недоступен. Повторите попытку позже.";

function apiPath(path: string): string {
  if (path.startsWith("/")) return path.split("?")[0] ?? path;
  try {
    return new URL(path).pathname;
  } catch {
    return path;
  }
}

export async function http(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  const pathname = apiPath(path);
  if (
    !headers.has("Authorization") &&
    pathname.startsWith("/api/") &&
    pathname !== "/api/v1/config"
  ) {
    headers.set("Authorization", `Bearer ${await getToken()}`);
  }
  try {
    return await fetch(path, { ...init, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    throw new Error(NETWORK_MESSAGE, { cause: error });
  }
}
