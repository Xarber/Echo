// SPDX-License-Identifier: AGPL-3.0-only
import { AccountOverview } from "@authnjs/expo/account-overview";
import {
  CryptoDigestAlgorithm,
  digestStringAsync,
  getRandomBytesAsync,
} from "expo-crypto";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import {
  activeApiUrl,
  api,
  bindSyncSession,
  logout,
  preferences,
  useStore,
  getSyncSessionForOrigin,
} from "./store";

import { Button, Label, Row } from "./ui";

const storageKey = "echo-xcenter-signin";
type Pickup = { origin: string; id: string; proof: string };
type BrowserStart = Pickup & { url: string };

async function prepare(origin: string): Promise<BrowserStart> {
  const endpoint = new URL(origin);
  if (endpoint.protocol !== "https:" || endpoint.pathname !== "/api")
    throw new Error("Secure sign-in is unavailable for this server.");
  const proof = Array.from(await getRandomBytesAsync(32), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const challenge = await digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    proof,
  );
  const result = await api("/auth/xcenter/prepare", { challenge });
  const url = new URL(result.url);
  if (
    url.origin !== endpoint.origin ||
    url.pathname !== `/api/auth/xcenter/start/${result.id}`
  )
    throw new Error("Unexpected sign-in destination.");
  return { origin, id: result.id, proof, url: url.href };
}

async function claim({ origin, id, proof }: Pickup, signal?: AbortSignal) {
  const session = await getSyncSessionForOrigin(origin);
  const response = await fetch(`${origin}/auth/xcenter/claim`, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session}` } : {}),
    },
    body: JSON.stringify({ id, proof, web: Platform.OS === "web" }),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      : AbortSignal.timeout(15_000),
  });
  if (response.status === 202) return false;
  if (!response.ok)
    throw new Error("Sign-in could not be completed. Try again.");
  const { userId, token } = await response.json();
  if (
    typeof userId !== "string" ||
    (Platform.OS !== "web" && typeof token !== "string")
  )
    throw new Error("The server returned an invalid session.");
  if (signal?.aborted) return false;
  await bindSyncSession(origin, { userId, token });
  return true;
}

/** Resume the browser handoff at the app root, independently of the active tab. */
export function resumeXCenterWebSignIn() {
  if (Platform.OS !== "web") return;
  const target = new URL(window.location.href);
  const result = target.searchParams.get("echoAccount");
  if (!result) return;
  target.searchParams.delete("echoAccount");
  window.history.replaceState(window.history.state, "", target.href);
  const stored = sessionStorage.getItem(storageKey);
  sessionStorage.removeItem(storageKey);
  if (result === "retry" && stored)
    throw new Error("X-Center ID sign-in could not be completed.");
  if (result !== "complete" || !stored) return;
  const pickup = JSON.parse(stored) as Pickup;
  if (pickup.origin !== `${window.location.origin}/api`)
    throw new Error("Unexpected sign-in server.");
  return claim(pickup);
}

export function XCenterAccount({
  notify,
}: {
  notify: (message: string) => void;
}) {
  const { meta, sessionGeneration } = useStore();
  const origin = activeApiUrl(meta.preferences);
  const [clientId, setClientId] = useState<string>();
  const [profile, setProfile] = useState<{
    name: string;
    username: string;
    photo?: { uri: string };
  } | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  async function loadProfile() {
    const account = await api("/account");
    const value = account?.profile;
    const profile =
      value &&
      typeof value.name === "string" &&
      typeof value.username === "string"
        ? {
            name: value.name,
            username: value.username,
            photo:
              typeof value.picture === "string" &&
              /^data:image\/(?:png|jpeg|webp|gif|avif);base64,/.test(
                value.picture,
              )
                ? { uri: value.picture }
                : undefined,
          }
        : null;
    return { signedIn: account?.xcenter === true, profile };
  }
  useEffect(() => {
    let active = true;
    setClientId(undefined);
    setSignedIn(false);
    setProfile(null);
    if (origin.startsWith("https://"))
      void api("/auth/xcenter")
        .then((config) => {
          if (active) setClientId(config.clientId);
        })
        .catch(() => {});
    if (meta.accountId)
      void loadProfile()
        .then((account) => {
          if (active) {
            setSignedIn(account.signedIn);
            setProfile(account.profile);
          }
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [origin, meta.accountId, sessionGeneration]);
  if (!clientId || (Platform.OS !== "ios" && Platform.OS !== "web"))
    return null;

  return (
    <>
      {signedIn && !profile && (
        <Label muted>
          Continue with X-Center ID to load your profile on this device.
        </Label>
      )}
      <AccountOverview
        clientId={clientId}
        profile={profile}
        settings={signedIn ? <SyncedSettings notify={notify} /> : undefined}
        onSignOut={async () => {
          await logout();
          setSignedIn(false);
          setProfile(null);
          notify("Signed out");
        }}
        onSignIn={
          Platform.OS === "web"
            ? async () => {
                if (origin !== `${window.location.origin}/api`)
                  throw new Error("Sign-in requires Echo’s own website.");
                const { url, ...pickup } = await prepare(origin);
                sessionStorage.setItem(storageKey, JSON.stringify(pickup));
                window.location.assign(url);
              }
            : undefined
        }
        iosBackendSignIn={{
          begin: async () => {
            const pickup = await prepare(origin);
            return {
              url: pickup.url,
              complete: async (signal) => {
                while (!signal.aborted) {
                  if (await claim(pickup, signal)) {
                    const account = await loadProfile();
                    setSignedIn(account.signedIn);
                    setProfile(account.profile);
                    return;
                  }
                  await new Promise((resolve) => setTimeout(resolve, 1800));
                }
              },
            };
          },
        }}
      />
    </>
  );
}

function SyncedSettings({ notify }: { notify: (message: string) => void }) {
  const { meta } = useStore();
  const [revision, setRevision] = useState<number>();
  const [busy, setBusy] = useState(false);

  async function transfer(save: boolean) {
    setBusy(true);
    try {
      if (save) {
        const { theme, autoCheck } = meta.preferences;
        const result = await api(
          "/auth/xcenter/settings",
          { revision, settings: { theme, autoCheck } },
          "PUT",
        );
        setRevision(result.revision);
        notify("Settings saved to your Echo account.");
      } else {
        const result = await api("/auth/xcenter/settings");
        if (result.settings) {
          const { theme, autoCheck } = result.settings;
          if (
            !["system", "light", "dark"].includes(theme) ||
            typeof autoCheck !== "boolean"
          )
            throw new Error("Account settings are invalid.");
          await preferences({ theme, autoCheck });
        }
        setRevision(result.revision);
        notify(
          result.settings
            ? "Account settings loaded."
            : "Your account has no saved settings yet.",
        );
      }
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Could not transfer settings.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Label muted>
        Transfer appearance and update preferences between devices.
      </Label>
      <Row>
        <Button disabled={busy} onPress={() => void transfer(false)}>
          Load account settings
        </Button>
        <Button
          disabled={busy || revision === undefined}
          onPress={() => void transfer(true)}
        >
          Save current settings
        </Button>
      </Row>
    </>
  );
}
