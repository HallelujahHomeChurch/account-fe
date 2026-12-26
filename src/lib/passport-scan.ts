import { scanPassport as scan, type PassportLighting, type PassportReading as Reading } from '@hallelujahhomechurch/passport-scanner'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'

export type PassportReading = Reading & { family: string; given: string }

export async function scanPassport(file: File, signal: AbortSignal, onUnreadable?: (issue: PassportLighting) => void): Promise<PassportReading | undefined> {
  const result = await scan(file, signal, { workerPath, corePath, langPath: '/assets/mrz-2.0.6' }, onUnreadable)
  // Account requires both name parts before offering any fields for review.
  if (!result?.family || !result.given) return
  return { ...result, family: result.family, given: result.given }
}
