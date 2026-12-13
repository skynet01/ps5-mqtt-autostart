import bodyParser from "body-parser"
import createDebugger from "debug"
import express, { Express } from "express"
import path from "path"

import { IDiscoveredDevice } from "playactor/dist/discovery/model"
import { OauthCredentialRequester } from "playactor/dist/credentials/oauth/requester"

import { createPairingQueue } from "./playactor/pairing"
import { validAccountId } from "./playactor/offline"
import { discoverDevices } from "./playactor/discovery"
import { Settings } from "./services"
import { createErrorLogger } from "./util/error-logger"

const debug = createDebugger("@ha:ps5:webserver")
const logError = createErrorLogger()

let app: Express | undefined = undefined

export function setupWebserver(
  port: number | string,
  {
    allowPs4Devices,
    credentialStoragePath,
    deviceDiscoveryBroadcastAddress,
  }: Settings,
): Express {
  if (app !== undefined) {
    throw Error("web server is already running")
  }

  app = express()

  // host client files
  app.use(
    "/",
    express.static(path.join(__dirname, "..", "..", "client", "dist")),
  )
  app.use(bodyParser.json())

  const pair = createPairingQueue(credentialStoragePath)
  let discovered: IDiscoveredDevice[] = []
  app.get("/api/discover", async (req, res) => {
    try {
      const devices: IDiscoveredDevice[] = await discoverDevices({
        allowPs4Devices,
        deviceDiscoveryBroadcastAddress,
        timeoutMillis: 5000,
      })

      discovered = devices
      res.send({
        devices,
      })
    } catch (e) {
      logError(e)
      res.status(500).send()
    }
  })

  app.post("/api/acquire-authentication-link", async (req, res) => {
    // Playactor exposes its login URL only through performLogin.
    const requester = new OauthCredentialRequester(
      {
        logInfo: () => {},
        logError: () => {},
        logResult: () => {},
        prompt: async () => "",
      },
      {
        performLogin: async (url) => {
          res.status(200).send(url)
          throw new Error("Login URL returned")
        },
      },
    )
    try {
      await requester.requestForDevice(req.body.device)
    } catch {
      if (!res.headersSent) res.status(500).send("Could not start PSN sign-in.")
    }
  })

  app.post("/api/connect-offline", async (req, res) => {
    const { id, accountId, pin } = req.body ?? {}
    const device = discovered.find((d) => d.id === id && d.type === "PS5")
    if (!device || device.status !== "AWAKE") {
      res.status(400).send("Wake the PS5 and refresh the device list.")
      return
    }
    if (
      !validAccountId(accountId) ||
      typeof pin !== "string" ||
      !/^\d{8}$/.test(pin)
    ) {
      res.status(400).send("Enter a Base64 account ID and an eight-digit PIN.")
      return
    }
    try {
      await pair({ device, accountId, pin })
      res.status(201).end()
    } catch {
      res
        .status(502)
        .send(
          "Pairing failed. Check the account ID and try a new Remote Play PIN.",
        )
    }
  })

  app.post("/api/connect", async (req, res) => {
    try {
      const { device, url, pin } = req.body as {
        device: IDiscoveredDevice
        url: string
        pin: string
      }
      debug(`connecting to device: '${device.id}'`)

      await pair({ device, url, pin })
      res.status(201).send()
    } catch (e) {
      logError(e)
      res.status(500).send(e?.toString())
    }
  })

  app.listen(port, () => {
    debug("Server listening on PORT:", port)
  })

  return app
}
