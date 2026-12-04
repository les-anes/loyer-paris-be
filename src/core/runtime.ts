import { Layer, ManagedRuntime } from 'effect'
import { NodeHttpClient } from '@effect/platform-node'
import { ConfigLive } from './config'
import { Geocoder } from './geocoder'

/** Pont pour le code Promise historique : un seul runtime, un seul graphe de services. */
export const GeocoderLayer = Geocoder.layer.pipe(
  Layer.provide(NodeHttpClient.layerUndici),
  Layer.provide(ConfigLive),
)

export const runtime = ManagedRuntime.make(GeocoderLayer)
