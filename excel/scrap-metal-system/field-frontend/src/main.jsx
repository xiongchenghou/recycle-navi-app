import React from "react";
import { BubbleSizeProvider } from "./BubbleSize.jsx";
import { createRoot } from "react-dom/client";
import "./tokens.css";
import "./ui.css";
import { App } from "./App.jsx";
import "./TouchScreens.css";
import "./ViewportLayout.css";
import "./Locale.css";
import { FieldConnectionEntry } from "./FieldConnectionEntry.jsx";
import { resolveFieldConnection } from "./connectionConfig.mjs";
import { createFieldPairingPorts } from "./fieldPairingPorts.mjs";
import { createFieldPairingSession } from "./fieldPairingSession.mjs";
import { createFieldPersistentComposition } from "./fieldPersistentComposition.mjs";
import { createQualifiedFieldKernelClient } from "./fieldQualifiedClient.mjs";
import { createFieldWorkConnection } from "./fieldWorkConnection.mjs";
import { bindFieldWorkReadActivity } from "./fieldWorkActivity.mjs";
import { createFieldEnterClient, createFieldEntry, localFieldTerminalKeyStore, observedJoinPorts } from "./fieldTerminalEntry.mjs";

// Only controlled build configuration chooses the real API; never a URL/query host.
// The demo cannot become real work just because a pairing receipt was accepted.
const connection = resolveFieldConnection({
  apiBaseUrl: import.meta.env.VITE_FIELD_API_BASE_URL,
  createPorts: createFieldPairingPorts,
});
// Persistent recovery (qualification, recovery lifetime and reading journal in this device's IndexedDB) is opt-in per
// build: a durable page cannot yet create work or write to a work it did not journal from its first request, so the
// default real build keeps the in-memory behaviour. Controlled configuration only; never a URL or query parameter.
// ON by default in a real build (a refresh must not lose the pairing or the readings); set VITE_FIELD_PERSISTENT_RECOVERY=0 to opt out.
const persistent = connection.mode === "real" && import.meta.env.VITE_FIELD_PERSISTENT_RECOVERY !== "0";
// The session is created synchronously and the composition needs it, hence the late-bound getter.
let session;
// Fixed-terminal entry (D 草稿 v1・大王 10-20): a registered device comes in with its key; a 6-digit code may be a registration
// code. The entry hands its field-join/1 receipt to the same session through these ports (never on the wire), and they also
// remember whether the last qualification check said 401 (the shift closed / this device was removed).
const observed = connection.mode === "real" ? observedJoinPorts(connection.ports) : undefined;
const composition = persistent ? createFieldPersistentComposition({
  apiBaseUrl: import.meta.env.VITE_FIELD_API_BASE_URL, getPairingSession: () => session }) : undefined;
session = connection.mode !== "real" ? undefined : createFieldPairingSession({
  ports: observed.ports,
  ...(composition ? { qualificationStore: composition.qualificationStore, createWorkClient: composition.createWorkClient } : {
    createWorkClient: receipt => createQualifiedFieldKernelClient({ pairingSession: session, baseUrl: import.meta.env.VITE_FIELD_API_BASE_URL,
      session: receipt, clientSessionKey: crypto.randomUUID() }) }),
});
// A refused restore (second tab, storage unavailable) leaves the session unpaired; the entry shows the pairing form.
if (composition) session.restore().catch(() => {});
// When giving up an unknown request becomes possible (see fieldAbandonPolicy.mjs). Controlled build configuration only.
const abandonPolicy = () => {
  const number = value => (value !== undefined && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : undefined);
  return { minUnknownQueries: number(import.meta.env.VITE_FIELD_ABANDON_MIN_UNKNOWN_QUERIES), minAgeMs: number(import.meta.env.VITE_FIELD_ABANDON_MIN_AGE_MS) };
};
const workConnection = session ? createFieldWorkConnection({ session, leaseRenewMs: Number(import.meta.env.VITE_FIELD_LEASE_RENEW_MS) || undefined, ...(composition ? { getRecoveryContext: composition.getRecoveryContext, abandonPolicy: abandonPolicy() } : {}) }) : undefined;
if (workConnection) bindFieldWorkReadActivity({ connection: workConnection, page: document, events: window, network: navigator });
const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const entry = session ? createFieldEntry({ client: createFieldEnterClient({ apiBaseUrl: import.meta.env.VITE_FIELD_API_BASE_URL }), observed, session,
  keys: localFieldTerminalKeyStore(storage, () => navigator.storage?.persist?.()) }) : undefined;

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BubbleSizeProvider><FieldConnectionEntry connection={connection} session={session} entry={entry} workConnection={workConnection} Demo={App} showIds={import.meta.env.VITE_FIELD_SHOW_IDS === "1"} /></BubbleSizeProvider>
  </React.StrictMode>,
);
