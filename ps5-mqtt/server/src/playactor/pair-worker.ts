import { parentPort, workerData } from "node:worker_threads"
import { OauthCredentialRequester } from "playactor/dist/credentials/oauth/requester"
import { offlineRequester } from "./offline"
import type { PairRequest } from "./pairing"

async function pair(request: PairRequest) {
  const requester =
    "accountId" in request
      ? offlineRequester(request.accountId, request.pin)
      : new OauthCredentialRequester(
          {
            prompt: async () => request.pin,
            logError: () => {},
            logInfo: () => {},
            logResult: () => {},
          },
          { performLogin: async () => request.url },
        )
  return requester.requestForDevice(request.device)
}

pair(workerData).then(
  (credentials) => parentPort?.postMessage(credentials),
  () => parentPort?.postMessage(null),
)
