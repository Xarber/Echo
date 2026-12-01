// SPDX-License-Identifier: AGPL-3.0-only
// The app session must survive the same-tab HTTPS sign-in redirect.
// It remains scoped to this origin and tab and is excluded from all backups.
const key = "echo-api-session";
let token: string | null = null;
export async function getSession() {
  try {
    return sessionStorage.getItem(key) ?? token;
  } catch {
    return token;
  }
}
export async function saveSession(value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // The in-memory session still works while the page remains open.
  }
  token = value;
}
export async function clearSession() {
  try {
    sessionStorage.removeItem(key);
  } finally {
    token = null;
  }
}
