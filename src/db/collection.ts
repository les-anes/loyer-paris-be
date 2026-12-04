import { Schema } from 'effect'
import type { Collection, Document, Filter, Sort } from 'mongodb'

import { PrettyLog } from '@services/helpers/pretty-log'

/**
 * Collection adossée au driver natif MongoDB, documents décodés via
 * Effect Schema. Remplace un modèle mongoose : `find` renvoie des objets
 * simples (plus de `.lean()`), `insertOne` remplace `new Model().save()`.
 */
export class MongoCollection<T> {
  private readonly decodeOne: (u: unknown) => T
  private readonly decodeLenientOne: (u: unknown) => T
  private readonly encodeForWrite: (u: unknown) => Record<string, unknown>

  constructor(
    private readonly collection: () => Promise<Collection<Document>>,
    schema: Schema.Schema<T>,
  ) {
    const decode = Schema.decodeUnknownSync as (
      s: unknown,
    ) => (u: unknown) => unknown
    this.decodeOne = (u) => decode(schema)(u) as T
    const fields = (schema as unknown as { fields: Record<string, unknown> })
      .fields
    // `find` accepte une projection : on décode en mode "champs optionnels"
    // pour tolérer les documents partiels.
    const lenient = Schema.Struct(
      Object.fromEntries(
        Object.entries(fields).map(([key, field]) => [
          key,
          Schema.optional(field as never),
        ]),
      ),
    )
    this.decodeLenientOne = (u) => decode(lenient)(u) as T
    // Écriture : on encode via le schéma (champs requis validés, casts
    // appliqués, `undefined` lâchés) — seul `_id` devient optionnel.
    const writable = Schema.Struct(
      Object.fromEntries(
        Object.entries(fields).map(([key, field]) => [
          key,
          key === '_id' ? Schema.optional(field as never) : (field as never),
        ]),
      ),
    )
    const encode = Schema.encodeSync as (s: unknown) => (u: unknown) => unknown
    this.encodeForWrite = (u) => {
      const out = encode(writable)(u) as Record<string, unknown>
      // `encodeSync` conserve les clés `undefined` ; BSON les sérialiserait
      // en null — on les lâche ici.
      for (const key of Object.keys(out)) {
        if (out[key] === undefined) delete out[key]
      }
      return out
    }
  }

  /**
   * Les lectures ne fail pas closed : un document legacy invalide (ex :
   * `{renter: null}`, `yearBuilt` scalaire) est ignoré et loggé avec son
   * `_id` et le champ en cause, les documents valides sont retournés.
   */
  private logSkippedDocument(doc: unknown, error: unknown): void {
    const id = (doc as { _id?: unknown } | null)?._id
    const message = String((error as Error)?.message ?? error)
    const fields = [
      ...message.matchAll(/at \["([^"]+)"\]/g),
    ].map((m) => m[1])
    PrettyLog.call(
      `MongoDB :: document ignoré (schéma invalide) _id=${String(id)} champ(s)=${fields.length ? fields.join(', ') : 'inconnu'} :: ${message.split('\n')[0]}`,
      'red',
    )
  }

  async find(
    filter: Filter<Document> = {},
    projection?: object,
    options?: { sort?: Sort; skip?: number; limit?: number },
  ): Promise<T[]> {
    const col = await this.collection()
    const cursor = col.find(filter, {
      projection: projection as Record<string, 0 | 1>,
      ...options,
    })
    const docs = await cursor.toArray()
    const out: T[] = []
    for (const doc of docs) {
      try {
        out.push(this.decodeLenientOne(doc))
      } catch (error) {
        this.logSkippedDocument(doc, error)
      }
    }
    return out
  }

  async findOne(filter: Filter<Document>): Promise<T | null> {
    const col = await this.collection()
    const doc = await col.findOne(filter)
    if (!doc) return null
    try {
      return this.decodeOne(doc)
    } catch (error) {
      this.logSkippedDocument(doc, error)
      return null
    }
  }

  async aggregate<R extends object = Document>(
    pipeline: Document[],
  ): Promise<R[]> {
    const col = await this.collection()
    return (await col.aggregate(pipeline).toArray()) as R[]
  }

  async countDocuments(filter: Filter<Document>): Promise<number> {
    const col = await this.collection()
    return await col.countDocuments(filter)
  }

  /** Sémantique mongoose : un update sans opérateurs est un `$set`. */
  async updateOne(
    filter: Filter<Document>,
    update: Record<string, unknown>,
  ): Promise<unknown> {
    const col = await this.collection()
    const hasOperators = Object.keys(update).some((key) => key.startsWith('$'))
    return await col.updateOne(
      filter,
      (hasOperators ? update : { $set: update }) as never,
    )
  }

  /**
   * Validation/encodage via le schéma avant insertion (équivalent du cast
   * mongoose à l'écriture) : un document invalide est rejeté avant d'atteindre
   * Mongo, et ne pourra donc pas casser le décodage des lectures.
   */
  async insertOne(doc: Record<string, unknown>): Promise<unknown> {
    const col = await this.collection()
    return await col.insertOne(this.encodeForWrite(doc) as never)
  }
}
