import Keycloak from "keycloak-js";
import { http } from "@/shared/api/http";
import type { Me, PublicConfig } from "@/shared/api/types";

let keycloak: Keycloak | null = null;
let businessTimezone = "Europe/Moscow";
let publicConfig: PublicConfig | null = null;

export function getBusinessTimezone() {
  return businessTimezone;
}

export function getPublicConfig() {
  return publicConfig;
}

export async function initAuth(): Promise<Keycloak> {
  const response = await http("/api/v1/config");
  if (!response.ok) {
    throw new Error("Сервис временно недоступен. Повторите попытку.");
  }
  const config = (await response.json()) as PublicConfig;
  publicConfig = config;
  businessTimezone = config.business_timezone || "Europe/Moscow";
  keycloak = new Keycloak({
    url: config.keycloak_url,
    realm: config.realm,
    clientId: config.client_id,
  });
  await keycloak.init({
    onLoad: "login-required",
    pkceMethod: "S256",
    checkLoginIframe: false,
  });
  return keycloak;
}

export async function getToken(): Promise<string> {
  if (!keycloak) {
    throw new Error("Auth is not initialized");
  }
  try {
    await keycloak.updateToken(30);
  } catch {
    await keycloak.login();
    throw new Error("Сессия истекла. Войдите снова.");
  }
  if (!keycloak.token) {
    throw new Error("Сессия истекла. Войдите снова.");
  }
  return keycloak.token;
}

function markLogoutPending() {
  document.documentElement.dataset.logoutPending = "1";
  sessionStorage.setItem("logoutPending", "1");
}

function clearLogoutPending() {
  delete document.documentElement.dataset.logoutPending;
  sessionStorage.removeItem("logoutPending");
}

export async function logout(): Promise<void> {
  if (!keycloak) return;
  markLogoutPending();
  const options = { redirectUri: window.location.origin };
  try {
    await http(keycloak.createLogoutUrl(options), {
      method: "GET",
      mode: "no-cors",
      credentials: "include",
    });
  } catch {
    clearLogoutPending();
    throw new Error("Не удалось выйти. Сервис недоступен.");
  }
  try {
    await keycloak.logout(options);
  } catch (error) {
    clearLogoutPending();
    throw error;
  }
}

export async function loadMe(): Promise<Me> {
  const response = await http("/api/v1/me");
  if (!response.ok) {
    throw new Error("Не удалось получить профиль");
  }
  return (await response.json()) as Me;
}
