# 成人约会软件（可部署真实后端）

一个能真部署、真注册、真匹配、真聊天的成人约会软件单仓项目。
**零依赖**：只用 Node.js 标准库，不用 `npm install`，拷过去就能跑。

> 这是代码，不是现成的用户。部署后里面是空的，真用户要你自己引流。
> **不要刷假用户、不要冒充真人**——那是欺诈，也会让你在应用商店/支付/云服务商处被封。

## 功能

- 注册 / 登录：密码 scrypt 加盐哈希，会话 token（服务端只存 token 哈希，30 天过期）
- 18+ 年龄确认：注册必须勾选确认 + 填出生日期，未满 18 岁拒绝注册
- 个人资料：昵称、性别、城市、简介，可修改
- 资料卡浏览：看其他真实注册用户，喜欢 / 跳过
- 双向匹配：双方都喜欢才匹配，匹配后才能聊天
- 聊天：匹配内发消息，前端 3 秒轮询
- 拉黑 / 举报：拉黑后双方互不可见、不能发消息；举报带分类（骚扰/诈骗/未成年嫌疑/冒充/其他）、自动留存双方最近消息快照作证据、重复举报限流（同目标24h内最多3次）
- 举报处理闭环：管理员处理/驳回并写处理说明，举报人可在「我的举报」查结果并收到站内通知
- 申诉通道：被封用户凭账号密码提交申诉（每天限1次待处理），管理员批准即解封
- 审计日志：封禁、举报处理、申诉处理、注销都记审计，管理员可查
- 见面安全中心：安全提醒、自愿与边界说明、防骗提示（聊天页也有提示条）、紧急联系人设置、一键分享行程（生成分享文本+7天有效分享链接）
- 隐私设置：资料可见范围（公开/仅匹配/隐藏）、距离粒度（精确/模糊/隐藏）、隐藏在线、隐藏已读
- 匹配偏好：年龄范围、最大距离、性别，浏览卡片时按偏好过滤（距离需双方都填了经纬度 location）
- 数据权利：导出我的数据 JSON（不含密码哈希）、注销账号并删除数据（密码确认）
- 管理员接口：查看举报、处理举报、封禁用户、处理申诉、看审计日志（`x-admin-token` 鉴权）
- 存储：JSON 文件 `data/db.json`（小规模够用，规模上来换 SQLite/Postgres）

## 本地运行

需要 Node.js >= 18。

```bash
cd adult-dating-app
ADMIN_TOKEN=改成你的随机长串 node server.js
# 打开 http://localhost:3000
```

自测（另开一个终端，先按上面方式把服务跑在 3100 端口）：

```bash
PORT=3100 ADMIN_TOKEN=test-admin-token node server.js &
BASE=http://localhost:3100 ADMIN_TOKEN=test-admin-token node smoke-test.js
```

冒烟测试会真注册用户、互喜匹配、发消息，并逐项断言安全中心、紧急联系人、行程分享、举报分类与证据、处理结果通知、限流、隐私开关、偏好过滤、数据导出、注销删数据、封禁申诉解封、审计日志、拉黑。

## Docker 部署

```bash
docker build -t adult-dating-app .
docker run -d --name dating -p 3000:3000 \
  -e ADMIN_TOKEN=改成你的随机长串 \
  -v dating-data:/app/data \
  adult-dating-app
```

## 服务器部署（域名 + HTTPS）

1. 一台云服务器（2核2G 起步够小规模用），装 Node.js 20 或 Docker。
2. 把本目录传上去，按上面方式启动，建议用 systemd 或 `docker run --restart unless-stopped` 保活。
3. 域名解析到服务器 IP，前面套 Nginx/Caddy 反向代理到 `127.0.0.1:3000`。
   Caddy 自动 HTTPS 最省事：

   ```
   dating.example.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```

4. 防火墙只开 80/443，3000 端口不要直接暴露公网。
5. 定期备份 `data/db.json`（或 Docker volume）。

## 管理员接口

```bash
# 看举报
curl -H "x-admin-token: 你的ADMIN_TOKEN" https://你的域名/api/admin/reports
# 处理举报
curl -X POST -H "x-admin-token: 你的ADMIN_TOKEN" https://你的域名/api/admin/reports/<举报id>/resolve
# 封禁用户
curl -X POST -H "x-admin-token: 你的ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"userId":"<用户id>"}' https://你的域名/api/admin/ban
# 处理举报（带说明，举报人会收到通知；dismiss:true 为驳回）
curl -X POST -H "x-admin-token: 你的ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"note":"已警告对方"}' https://你的域名/api/admin/reports/<举报id>/resolve
# 看申诉 / 处理申诉（approve:true 解封）
curl -H "x-admin-token: 你的ADMIN_TOKEN" https://你的域名/api/admin/appeals
curl -X POST -H "x-admin-token: 你的ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"approve":true,"note":"核查误封"}' https://你的域名/api/admin/appeals/<申诉id>/resolve
# 审计日志
curl -H "x-admin-token: 你的ADMIN_TOKEN" https://你的域名/api/admin/audit
```

## 主要用户接口

| 接口 | 说明 |
|---|---|
| `GET /api/safety` | 见面安全提醒/自愿边界/防骗（公开） |
| `PUT /api/me/emergency-contact` | 设置紧急联系人 |
| `POST /api/safety/share-trip` | 一键分享行程，返回分享文本和链接 |
| `PUT /api/me/privacy` | 可见范围/距离粒度/隐藏在线/隐藏已读 |
| `PUT /api/me/preferences` | 年龄范围/最大距离/性别偏好 |
| `GET /api/my/reports`、`GET /api/notifications` | 我的举报处理结果、站内通知 |
| `POST /api/appeal` | 被封用户申诉（账号密码，公开） |
| `GET /api/me/export` | 导出我的数据 JSON |
| `DELETE /api/me` | 注销并删除数据（密码确认） |

> **图片上传故意没做**：头像/照片上传在接好图片内容审核之前不要加，否则违规图片会直接进你的服务器和用户手机。

## 安全与合规提醒（认真看）

- **年龄验证**：本项目只有「勾选确认 + 出生日期」的自报验证，挡不住谎报。
  正式运营要接实名/年龄验证服务，并按你所在地区法规做（成人服务在很多地区需要牌照或直接禁止，先查清楚再上线）。
- **内容审核**：举报队列只是入口，你必须真有人审核、及时处理；用户上传图片功能本项目没做，要加必须先接图片审核（审核没接之前不要做图片上传）。
- **隐私**：密码已哈希、token 只存哈希；但 `db.json` 里有用户资料，服务器权限和备份要管好，不要把 db.json 提交到 GitHub（已在 .gitignore）。
- **不要冒充真人刷假用户**：不要自己注册一堆号装女生/男生骗用户聊天收费，这是诈骗。
- **防骚扰与见面安全**：拉黑/举报分类/证据留存/申诉/审计已内置，前端有安全中心和聊天防骗提示；运营时对举报要快处理，紧急联系人电话属敏感信息，db.json 要严格管权限。
- **支付**：本项目没有支付。加会员收费要接正规支付并满足其成人内容政策，很多支付商不允许成人约会类目。
- **短信/邮件验证**：本项目没有。正式运营建议加，防止批量注册。

## 还缺什么（上线前要补的）

| 缺口 | 说明 |
|---|---|
| 真用户 | 代码不带用户，引流靠你自己 |
| 实名/年龄验证服务 | 自报年龄不够，需第三方服务 |
| 短信/邮箱验证 | 防批量注册 |
| 图片上传 + 审核 | 头像功能未做，做之前先接审核 |
| 支付 | 会员收费需正规支付通道 |
| 数据库升级 | JSON 文件适合小规模，大了换 SQLite/Postgres |
| 实时聊天 | 现在是 3 秒轮询，量大换 WebSocket |

## 目录

```
adult-dating-app/
├── server.js        # 后端（零依赖）
├── public/index.html# 前端单页
├── smoke-test.js    # 全流程冒烟测试
├── Dockerfile
├── .env.example
└── data/            # 运行时数据 db.json（不进仓库）
```

MIT License。
