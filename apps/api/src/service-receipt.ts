// SPDX-License-Identifier: AGPL-3.0-only
import { createServiceClient, XCenterError } from "@xcenter-id/server";
import { z } from "zod";

const commit = z
  .string()
  .regex(/^[0-9a-f]{40}$/)
  .parse(process.env.BUILD_COMMIT);
const databaseKey = z.string().min(1).parse(process.env.XCENTER_DATABASE_KEY);
const clientId = z.string().min(1).parse(process.env.XCENTER_CLIENT_ID);
const { records } = createServiceClient({ clientId, databaseKey, file: false });
const collection = "service_status";
const data = { commit, service: "echo-api" };
const signal = AbortSignal.timeout(10_000);

try {
  await records.put(
    collection,
    commit,
    { data, public: false },
    { revision: 0, signal },
  );
} catch (error) {
  if (!(error instanceof XCenterError) || ![409, 412].includes(error.status))
    throw error;
}
const stored = await records.get(collection, commit, { signal });
if (
  stored.public ||
  !z
    .object({ commit: z.literal(commit), service: z.literal(data.service) })
    .safeParse(stored.data).success
)
  throw new Error("Stored Echo deployment receipt did not match.");
console.log("Private Echo deployment receipt verified.");
