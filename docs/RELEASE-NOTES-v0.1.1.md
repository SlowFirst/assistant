# v0.1.1

登录体验更新：不再只能使用 43 位随机令牌，可以设置自己记得住的访问密码。

## 自 v0.1.0 以来的变化

- **自定义访问密码**：`npm run user:create -- --password "你的密码"`，至少 8 位；登录页同时支持密码和原令牌。
- **登录页改进**：输入框支持显示/隐藏，文案说明如何设置和重置密码。
- **防止凭证被覆盖**：检测到服务正在运行时会拒绝写库，并提示先停服务再设置。
- **文档与素材**：README 加入界面截图和演示 GIF；新增开源发布路线图、渠道文案与首月推广计划。

## 升级方式

已有令牌可以继续使用，不强制升级。想换成密码：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1
npm run user:create -- --password "你的密码"
npm start
```

局域网访问记得用：

```powershell
$env:HOST='0.0.0.0'; npm start
```

## 快速试用（不需要模型）

```powershell
npm install
npm run demo
```

## 已知问题

- 密码只存 sha256 哈希，适合本机/局域网；建议 12 位以上，不要复用其他网站密码。
- 单账号；没有注册和找回密码界面，忘记后需在电脑上重新设置。
- 饮食入口未开放，出行建议未实现。
- 对话模型默认 1.5B，复杂表达会跑偏。

## 许可证

AGPL-3.0-only。
