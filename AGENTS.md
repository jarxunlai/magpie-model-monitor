项目类型：software

# Magpie Model Monitor

## 协作
中文沟通。先读 README.md 和 docs/开发方案.md，再按需读 docs/ai_context/tasks/。
当前目标是独立页面插件，每个测试请求都须校验实际路由。用 TypeScript 与独立 worker，宿主入口只导出一个插件函数。

## 权限
不改宿主、账号状态和供应商配置。用合成测试夹具，不把私人对话、登录标识、令牌或完整请求写到仓库。
真实模型测试按任务授权的范围和预算执行，不能自动重放或更换目标。未知归属禁止计分。

## 记忆与任务记录
任务结束在 docs/ai_context/tasks/ 中记录成果、证据、未决项和下一步。项目记录以仓库文件为准。

## 验证
npm ci --ignore-scripts 后运行 npm test，在官方 Magpie Bun 中复核。确认实际页面、路由与导出，明确区分模拟和真实覆盖。
