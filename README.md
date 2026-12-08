# ListenFeed

一个类 TikTok 的英语听力无限下滑流开源网站。每条内容是一道听力题：进入即自动播放，音频接近尾声时选项自然淡入，单击即选，支持无限次回放。

**在线体验**：[listenfeed-tau.vercel.app](https://listenfeed-tau.vercel.app)

## 特性

- **沉浸刷题流**：无限下滑切换，当前卡片自动播放，支持无限次回放。
- **先听后选**：先专注听音频，接近尾声时选项淡入，单击即可作答。
- **纯静态架构**：前端纯静态导出，音频与分页快照通过 CDN 分发，运行时零数据库查询。
- **智能去重**：客户端记录已刷内容，优先展示最新未听题目。

## 技术栈

- **前端**：Next.js (Static Export) · React · TypeScript
- **存储与分发**：Cloudflare R2 · Neon Postgres · Vercel

## 本地开发

```bash
npm install
npm run dev
```

环境变量配置参考 `.env.example`（设置 `NEXT_PUBLIC_MEDIA_BASE_URL` 指向公开媒体地址）。

```bash
npm test       # 运行单元测试
npm run build  # 静态构建（输出至 out/）
```

## 参与贡献

欢迎提交 Issue 或 Pull Request 一起完善 ListenFeed。
