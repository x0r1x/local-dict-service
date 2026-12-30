export function roleLabel(role: string) {
  if (role === "admin") return "Администратор";
  if (role === "user") return "Редактор";
  if (role === "viewer") return "Наблюдатель";
  return role;
}

export function environmentLabel(environment: string) {
  if (environment === "prod" || environment === "production") return "Пром";
  if (environment === "stand" || environment === "dev") return "Стенд";
  return environment;
}

export function isProductionEnvironment(environment: string) {
  return environment === "prod" || environment === "production";
}
