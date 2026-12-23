/** 固定东八区，避免服务端（Vercel 为 UTC）和浏览器渲染结果不一致 */
export function formatTime(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}
