import { Request } from 'express'
import { Cache, Duration, Effect } from 'effect'

// Remplace node-cache : mêmes réglages (TTL 600 s, clés illimitées).
const ipCache = Effect.runSync(
  Cache.make<string, boolean>({
    capacity: 100_000,
    timeToLive: Duration.seconds(600),
    lookup: () => Effect.succeed(true),
  }),
)

export class IpService {
  ip: string = null

  constructor(req: Request) {
    this.ip = req.header('x-forwarded-for') || req.connection.remoteAddress
  }

  isIpCached(): boolean {
    return Effect.runSync(Cache.has(ipCache, this.ip))
  }

  saveIp(): boolean {
    Effect.runSync(Cache.set(ipCache, this.ip, true))
    return true
  }
}
