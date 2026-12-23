import type { ConnectorDriver, DriverId } from '../types'
import { anthropicDriver } from './anthropic'
import { manualDriver } from './manual'
import { openaiCompatibleDriver } from './openai-compatible'

const drivers: Record<DriverId, ConnectorDriver> = {
  manual: manualDriver,
  openai_compatible: openaiCompatibleDriver,
  anthropic: anthropicDriver,
}

export function getDriver(id: DriverId): ConnectorDriver {
  return drivers[id]
}
