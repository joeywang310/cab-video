import { DRIVER_META } from '../meta'
import type { ConnectorDriver } from '../types'

export const manualDriver: ConnectorDriver = {
  ...DRIVER_META.manual,
  async testCapability() {
    return { ok: true, message: '手动连接器没有 API，生成后由你上传，无需测试' }
  },

  async test(connector) {
    return {
      ok: true,
      message: connector.config.website
        ? `手动连接器无需测试，生成时会提供 ${connector.config.website} 的跳转入口`
        : '手动连接器无需测试',
    }
  },
}
