# XunClaw 独立发信服务

## 为什么需要它

Cloudflare Pages Functions 运行在 V8 隔离环境中，**没有 Node 的 net/tls 能力，且封禁 SMTP 端口**，因此 Resend、nodemailer、PHPMailer 都无法在 Pages 里直接发信。

解决方法：把发信单独拆成一个 Node 服务，部署到腾讯云函数（国内节点），通过 QQ/163 邮箱的 SMTP 授权码发信。网站主体仍留在 Cloudflare Pages，前端和 D1 数据库逻辑都不用改。

> 费用提示：QQ/163 邮箱 SMTP 发信本身完全免费；腾讯云函数仅对**新用户开通后的前三个月**免费，之后按量计费（详见文末「费用说明」）。请据此评估。

## 架构

```
用户浏览器
  │  ① POST /send-code {email}
  ▼
Cloudflare Pages 函数 send-code.js
  │  ② 生成验证码、写入 D1、60 秒限流
  │  ③ POST MAIL_API_URL/send {email, code} + X-Mail-Token
  ▼
本服务（腾讯云函数，Node + nodemailer）
  │  ④ 校验 token → 通过 QQ/163 SMTP 发信
  ▼
用户邮箱
```

前端 `login.html` 无需改动；`register.js`、`login.js`、`_middleware.js`、D1 表结构全部保持不变。

## 一、准备邮箱授权码（关键）

以 QQ 邮箱为例（163 类似）：

1. 登录 QQ 邮箱网页版 → **设置 → 账户**
2. 找到 **POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务**，开启 **IMAP/SMTP 服务**
3. 按提示短信验证，获得 **16 位授权码**
4. 授权码不是邮箱登录密码，务必保存好

163 邮箱：设置 → POP3/SMTP/IMAP → 开启 SMTP 服务 → 短信验证 → 获得授权码。

## 二、本地测试（可选，真实发信）

```bash
cd mail-service
npm install
# 用你真实的邮箱和授权码启动，会真实发出邮件
SMTP_HOST=smtp.163.com SMTP_USER=你的邮箱@163.com SMTP_PASS=你的授权码 \
MAIL_TOKEN=my-secret-123 node index.js
```

另开一个终端测试：

```bash
curl http://localhost:3000/health
# 期望：{"ok":true,"smtpConfigured":true,"smtpHost":"smtp.163.com"}

curl -X POST http://localhost:3000/send \
  -H "Content-Type: application/json" \
  -H "X-Mail-Token: my-secret-123" \
  -d '{"email":"你的测试邮箱@example.com","code":"123456"}'
# 期望：{"ok":true}，收件箱收到验证码邮件
```

## 三、部署到腾讯云函数 SCF

1. 进入腾讯云控制台 → **云函数 SCF** → 创建函数
2. 选择 **从头开始**，运行环境 **Node.js 18/20**，函数类型 **HTTP 函数**（Web 函数）
3. 将本目录（`mail-service`）全部文件上传（或打包 zip 上传，需包含 `node_modules`；也可在控制台上传后在线安装依赖）
4. 配置 **环境变量**：

| 变量名 | 示例值 | 说明 |
|--------|--------|------|
| `SMTP_HOST` | `smtp.qq.com` | 163 用 `smtp.163.com` |
| `SMTP_PORT` | `465` | 一般保持 465 |
| `SMTP_USER` | `123456@qq.com` | 发件邮箱账号 |
| `SMTP_PASS` | `xxxxxxxxxxxxxxxx` | 16 位 SMTP 授权码 |
| `SENDER_NAME` | `XunClaw` | 发件人显示名 |
| `MAIL_TOKEN` | `my-secret-123` | 自定义鉴权令牌，与 CF 端一致 |

5. 部署完成后，在函数详情页获取 **函数 URL**（形如 `https://xxx.sc2.tencentcloudapi.com` 或自定义的访问路径）。这就是后面要填的 `MAIL_API_URL`。

> 注意：函数 URL 必须能公网匿名访问（鉴权由代码里的 `X-Mail-Token` 负责，不要依赖平台鉴权，否则 Pages 端无法带自定义 header）。

## 四、在 Cloudflare Pages 配置环境变量

进入 Pages 项目 **XCSYWEB** → **设置 → 环境变量**，新增：

| 变量名 | 示例值 | 类型 | 说明 |
|--------|--------|------|------|
| `MAIL_API_URL` | `https://你的函数URL` | 文本 | 第三步获取的函数 URL，不要带结尾斜杠 |
| `MAIL_TOKEN` | `my-secret-123` | 密钥 | 与腾讯云函数端完全一致 |

**删除旧变量**：`RESEND_API_KEY`、`EMAIL_FROM`、`BREVO_API_KEY`、`SENDER_EMAIL`（代码已不再读取）。

**保留不动**：`DB`（D1 绑定）、`JWT_SECRET`（登录签名）。

配置后重新部署 XCSYWEB。

## 五、验证

1. 打开登录页 → 注册 → 输入邮箱 → 点击"发送验证码"
2. 检查收件箱（含垃圾箱）
3. 若失败：
   - `curl https://你的函数URL/health` 应返回 `smtpConfigured: true`
   - 查看腾讯云函数日志，常见错误：授权码错误、SMTP 未开启、函数 URL 鉴权拦截

## 安全说明

- `MAIL_TOKEN` 是共享密钥，两端必须一致。代码片段中的 `/health` 接口不校验 token，仅返回配置项状态（不含密钥明文），可放心用于探活。
- 验证码由 Cloudflare 端生成并存 D1，发信服务只负责发送，不存储验证码，因此无法被绕过去伪造校验。
- 建议为 `MAIL_TOKEN` 使用随机长字符串（如 `openssl rand -hex 24` 生成）。

## 费用说明（以官方最新政策为准）

**邮箱 SMTP：完全免费。** QQ 邮箱、163 邮箱开启 SMTP 服务获取授权码不收费。发信量限制：QQ 普通用户约 100 封/天、会员约 500 封/天；163 普通用户约 300–400 封/天。验证码场景远低于此上限。

**腾讯云函数 SCF：并非永久免费。**

| 阶段 | 调用次数 | 资源使用量 | 说明 |
|------|----------|-----------|------|
| 开通后前三个月（含当月），每月 | 事件/Web 函数各 100 万次 | 100 万 GB·秒 | 需实名认证；免费额度每月重置、不累积 |
| 三个月之后 | 免费额度归零，系统发放基础套餐 | 10 万 GB·秒 | **每天扣 0.06 美元（约 12.8 元/月）** |

- 若上个月调用次数、资源使用量、外网流量**全部为 0**，本月不扣基础套餐费；一旦产生用量，下月继续扣。
- 验证码场景用量极小，超出前三个月后实际成本约每月十余元。若在意这笔费用，可考虑：
  - 换用仍有长期免费层的平台承载这个 Node 服务（如 Vercel Hobby、Render 免费层等），代码无需改动，只需改部署位置；
  - 或接受 Cloudflare Email Service 免费版（但收件人须预先加入白名单，不适合开放注册）。

政策会调整，请以腾讯云控制台购买页实时显示为准。
