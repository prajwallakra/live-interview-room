const tokenKey = "interview.accessToken";
const migratedKey = "interview.storageMigrated";

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  // Do not let an old tab restore a previous account after logout.
  const legacy = sessionStorage.getItem(tokenKey);
  if (legacy) {
    if (!localStorage.getItem(migratedKey) && !localStorage.getItem(tokenKey)) setAccessToken(legacy);
    sessionStorage.removeItem(tokenKey);
  }
  return localStorage.getItem(tokenKey);
}

export function setAccessToken(token: string) {
  localStorage.setItem(tokenKey, token);
  localStorage.setItem(migratedKey, "1");
  sessionStorage.removeItem(tokenKey);
}

export function clearAccessToken(expected: string | null) {
  if (localStorage.getItem(tokenKey) !== expected) return false;
  localStorage.setItem(migratedKey, "1");
  localStorage.removeItem(tokenKey);
  sessionStorage.removeItem(tokenKey);
  return true;
}

export function onSessionChange(callback: () => void) {
  function listener(event: StorageEvent) {
    if (event.storageArea === localStorage && (event.key === tokenKey || event.key === null)) callback();
  }
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
