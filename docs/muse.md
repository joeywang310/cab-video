## 视频任务（交给 Muse 做）

网站本身不接视频模型。CAB 连接模式下的 Muse 工作流挑 1–6 张图提交后，任务进 `video_jobs` 队列，
Muse 定时来取：领取 → 用自己的视频模型每张图出一段约 10 秒的视频 → 需要时拼成一条 → 直传 R2 → 回填。

- 确认共享数据库已有 `0013_video_jobs.sql` 对应的表，并在 CAB Video 服务配置 `AGENT_API_TOKEN`。Muse 需使用新服务的基地址，旧 CAB 移除接口前先验证新地址的任务查询。
- 接口（都要 `Authorization: Bearer <AGENT_API_TOKEN>`）：
  - `GET /api/agent/video-jobs?status=pending` 列任务，带图片、人物描述和主参考照的签名地址（2 小时有效）
  - `GET /api/agent/video-jobs/:id` 单个任务
  - `POST /api/agent/video-jobs/:id/claim` 领取（不是排队中返回 409）
  - `POST /api/agent/video-jobs/:id/upload-url` `{"video_bytes": n, "cover_bytes": n}` 拿 R2 直传地址（PUT，30 分钟有效，过期重新调用即可）
  - `POST /api/agent/video-jobs/:id/complete` `{"video_key": "...", "cover_key": "..."}` 完成（服务端会确认文件已在 R2）
  - `POST /api/agent/video-jobs/:id/fail` `{"error": "原因"}`
- 领取超过 2 小时没完成的任务，下次查询时自动放回队列
